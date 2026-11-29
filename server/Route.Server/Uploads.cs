using System.Collections.Concurrent;

namespace Route.Server;

/// <summary>
/// Chunked, resumable uploads (docs/api.md "Upload"). The bytes go to <c>/data/uploads/&lt;id&gt;.part</c>; finish moves the
/// partial next to its target as a dotfile, then renames it into place (so the final name appears atomically).
/// </summary>
public sealed class Uploads(PathGuard guard, Store store, Ops ops, RouteSettings opts)
{
    public const int MaxChunk = 16 * 1024 * 1024;
    public static readonly TimeSpan MaxAge = TimeSpan.FromHours(24);
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _locks = new();

    private string PartPath(string id) => Path.Combine(opts.UploadsDir, id + ".part");

    private static void CheckId(string id)
    {
        if (id.Length is 0 or > 64 || !id.All(char.IsAsciiHexDigitLower)) throw RouteException.NotFound("upload not found");
    }

    public UploadStarted Init(string user, UploadInit? body)
    {
        if (body is null) throw RouteException.BadRequest("body is required");
        var dir = guard.Resolve(body.Dir);
        if (!Directory.Exists(dir.FullPath)) throw RouteException.NotFound("folder not found");
        dir.RequireWritable();
        var target = guard.Child(dir, body.Name ?? "");
        if (body.Size < 0) throw RouteException.BadRequest("size must be >= 0");
        var mode = Ops.ParseConflict(body.Conflict, ConflictMode.Rename, allowSkip: false);
        if (mode == ConflictMode.Fail && Names.Exists(target.FullPath)) throw new ConflictException([target.Virtual]);
        Directory.CreateDirectory(opts.UploadsDir);

        var conflict = body.Conflict is { Length: > 0 } c ? c : "rename";
        if (store.FindUpload(user, dir.Virtual, target.Name, body.Size) is { } existing && File.Exists(PartPath(existing.Id)))
        {
            store.SetUploadConflict(existing.Id, conflict);
            return new UploadStarted(existing.Id, new FileInfo(PartPath(existing.Id)).Length);
        }
        var id = Convert.ToHexStringLower(System.Security.Cryptography.RandomNumberGenerator.GetBytes(8));
        File.WriteAllBytes(PartPath(id), []);
        store.AddUpload(new UploadRow(id, user, dir.Virtual, target.Name, body.Size, conflict, Iso.Format(DateTime.UtcNow)));
        return new UploadStarted(id, 0);
    }

    public async Task<long> Put(string id, long offset, Stream body, long? contentLength, CancellationToken ct)
    {
        CheckId(id);
        var gate = _locks.GetOrAdd(id, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            var row = store.Upload(id) ?? throw RouteException.NotFound("upload not found");
            Reachable(row);
            var part = PartPath(id);
            if (!File.Exists(part)) throw RouteException.NotFound("upload not found");
            await using var fs = new FileStream(part, FileMode.Open, FileAccess.Write, FileShare.None, 1 << 16, useAsync: true);
            var current = fs.Length;
            if (offset != current) throw new OffsetException(current);
            if (contentLength > MaxChunk) throw new RouteException(413, "too_large", "chunks are limited to 16 MB");
            fs.Seek(current, SeekOrigin.Begin);
            var buf = new byte[1 << 16];
            long written = 0;
            int n;
            try
            {
                while ((n = await body.ReadAsync(buf, ct)) > 0)
                {
                    written += n;
                    if (written > MaxChunk) throw new RouteException(413, "too_large", "chunks are limited to 16 MB");
                    if (current + written > row.Size) throw RouteException.BadRequest("more bytes than the declared size", "too_many_bytes");
                    await fs.WriteAsync(buf.AsMemory(0, n), ct);
                }
                await fs.FlushAsync(ct);
            }
            catch
            {
                fs.SetLength(current); // a failed chunk leaves the partial as it was
                throw;
            }
            return current + written;
        }
        finally { gate.Release(); }
    }

    public async Task<string> Finish(string id, CancellationToken ct)
    {
        CheckId(id);
        var gate = _locks.GetOrAdd(id, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            var row = store.Upload(id) ?? throw RouteException.NotFound("upload not found");
            Reachable(row);
            var part = PartPath(id);
            if (!File.Exists(part)) throw RouteException.NotFound("upload not found");
            var have = new FileInfo(part).Length;
            if (have != row.Size) throw new OffsetException(have, $"upload incomplete: {have} of {row.Size} bytes");

            var dir = guard.Resolve(row.Dir);
            dir.RequireWritable();
            if (!Directory.Exists(dir.FullPath)) throw RouteException.NotFound("folder not found");
            var mode = Ops.ParseConflict(row.Conflict, ConflictMode.Rename, allowSkip: false);
            var staging = Path.Combine(dir.FullPath, ".route-upload-" + id);
            File.Move(part, staging, overwrite: true); // may copy across devices; the final rename below is atomic
            try
            {
                var target = guard.Child(dir, row.Name);
                if (Names.Exists(target.FullPath))
                {
                    if (mode == ConflictMode.Fail) throw new ConflictException([target.Virtual]);
                    if (mode == ConflictMode.Overwrite) ops.TrashFull(dir.Root, target.FullPath, target.Virtual);
                    else target = guard.Child(dir, Names.FreeName(dir.FullPath, row.Name, false, tryPlain: false));
                }
                File.Move(staging, target.FullPath);
                store.RemoveUpload(id);
                return target.Virtual;
            }
            catch
            {
                // Keep the bytes resumable: back to the partial.
                if (File.Exists(staging)) File.Move(staging, part, overwrite: true);
                throw;
            }
        }
        finally { gate.Release(); }
    }

    /// <summary>An upload into a hidden root answers 404 without a hidden token (as an unknown id).</summary>
    private void Reachable(UploadRow row)
    {
        try { guard.RequireReachable(row.Dir); }
        catch (RouteException e) when (e.Status == 404) { throw RouteException.NotFound("upload not found"); }
    }

    public bool Cancel(string id)
    {
        CheckId(id);
        if (store.Upload(id) is { } row) Reachable(row);
        var known = store.Upload(id) is not null;
        store.RemoveUpload(id);
        Ops.TryDelete(PartPath(id));
        _locks.TryRemove(id, out _);
        return known;
    }

    /// <summary>Drops sessions whose partial was not written for 24 h (and stray partials).</summary>
    public int Cleanup(DateTime nowUtc)
    {
        var cutoff = nowUtc - MaxAge;
        var n = 0;
        foreach (var row in store.Uploads())
        {
            var part = PartPath(row.Id);
            if (File.Exists(part) && File.GetLastWriteTimeUtc(part) > cutoff) continue;
            store.RemoveUpload(row.Id);
            Ops.TryDelete(part);
            _locks.TryRemove(row.Id, out _);
            n++;
        }
        if (Directory.Exists(opts.UploadsDir))
        {
            var known = store.Uploads().Select(u => u.Id + ".part").ToHashSet();
            foreach (var f in new DirectoryInfo(opts.UploadsDir).EnumerateFiles())
            {
                if (known.Contains(f.Name) || f.LastWriteTimeUtc > cutoff) continue;
                Ops.TryDelete(f.FullName);
                n++;
            }
        }
        return n;
    }
}

/// <summary>409: the client's offset does not match the partial; the body carries the server's offset to resume from.</summary>
public sealed class OffsetException(long offset, string? message = null)
    : RouteException(409, "offset_mismatch", message ?? $"the upload is at offset {offset}")
{
    public long Offset { get; } = offset;
}

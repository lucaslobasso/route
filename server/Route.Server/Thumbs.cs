using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace Route.Server;

/// <summary>
/// JPEG thumbnails via ffmpeg (images incl. HEIC/AVIF/TIFF with their orientation applied, a video frame at 10 % / min 1 s,
/// embedded cover art for audio). Cached in <c>/data/thumbs</c> by path + mtime + size + box; one ffmpeg per key
/// (single-flight), at most 2 at once. Failures are remembered for the process lifetime (404 without re-running ffmpeg).
/// </summary>
public sealed class Thumbs(RouteSettings opts, Media media)
{
    public const int MaxConcurrent = 2;
    private readonly SemaphoreSlim _gate = new(MaxConcurrent, MaxConcurrent);
    private readonly ConcurrentDictionary<string, Lazy<Task<string?>>> _inflight = new();
    private readonly ConcurrentDictionary<string, byte> _failed = new();

    /// <summary>Smart Hub Preview tile image: 16by9, cover-cropped to this exact size (<c>Get(..., preview: true)</c>).</summary>
    public const int PreviewWidth = 444, PreviewHeight = 250;

    public static string CacheKey(FileInfo f, int size, bool preview = false) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{Media.Key(f)}|{size}{(preview ? "|pv" : "")}")))[..32];

    /// <summary>Path of the cached JPEG, or null when no thumbnail is possible.</summary>
    public async Task<string?> Get(string fullPath, int size, CancellationToken ct, bool preview = false)
    {
        var f = new FileInfo(fullPath);
        if (!f.Exists) return null;
        var kind = FileTypes.Kind(f.Name);
        if (kind is not ("image" or "video" or "audio")) return null;
        var key = CacheKey(f, size, preview);
        var file = Path.Combine(opts.ThumbsDir, key + ".jpg");
        if (File.Exists(file)) return file;
        if (_failed.ContainsKey(key) || !media.Ff.Available) return null;
        var job = _inflight.GetOrAdd(key, k => new Lazy<Task<string?>>(() => Make(fullPath, kind, size, file, k, preview)));
        try { return await job.Value.WaitAsync(ct); }
        finally { if (job.Value.IsCompleted) _inflight.TryRemove(key, out _); }
    }

    private async Task<string?> Make(string src, string kind, int size, string file, string key, bool preview)
    {
        await _gate.WaitAsync();
        try
        {
            Directory.CreateDirectory(opts.ThumbsDir);
            var temp = file + "." + Ops.NewId() + ".tmp.jpg";
            var scale = preview
                ? $"scale={PreviewWidth}:{PreviewHeight}:force_original_aspect_ratio=increase,crop={PreviewWidth}:{PreviewHeight}"
                : $"scale='min({size},iw)':'min({size},ih)':force_original_aspect_ratio=decrease";
            var args = new List<string> { "-hide_banner", "-loglevel", "error", "-nostdin", "-y" };
            switch (kind)
            {
                case "video":
                    var probe = await media.Probe(src, CancellationToken.None);
                    var at = probe.Duration >= 1 ? Math.Max(1, probe.Duration * 0.1) : 0;
                    if (at > 0) args.AddRange(["-ss", Ffmpeg.Num(at)]);
                    args.AddRange(["-i", src, "-map", "0:V:0"]);
                    break;
                case "audio":
                    args.AddRange(["-i", src, "-map", "0:v:0"]); // cover art, if any
                    break;
                default:
                    args.AddRange(["-i", src, "-map", "0:v:0"]);
                    break;
            }
            args.AddRange(["-an", "-sn", "-frames:v", "1", "-vf", scale, "-q:v", "4", "-f", "image2", "-c:v", "mjpeg", temp]);
            var r = await media.Ff.Run(args, CancellationToken.None, TimeSpan.FromSeconds(90));
            if (!r.Ok || !File.Exists(temp) || new FileInfo(temp).Length == 0)
            {
                Ops.TryDelete(temp);
                _failed[key] = 1;
                if (kind != "audio") Console.WriteLine($"thumb failed for {src}: {r.Tail}");
                return null;
            }
            File.Move(temp, file, overwrite: true);
            return file;
        }
        catch (RouteException)
        {
            _failed[key] = 1;
            return null;
        }
        finally { _gate.Release(); }
    }
}

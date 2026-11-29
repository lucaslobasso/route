using System.Security.Cryptography;

namespace Route.Server;

public enum ConflictMode { Fail, Skip, Rename, Overwrite }

/// <summary>File operations (docs/api.md "Operations") and the per-root trash.</summary>
public sealed class Ops(PathGuard guard, Store store)
{
    public const int MaxTextBytes = 2 * 1024 * 1024;
    public static readonly TimeSpan TrashMaxAge = TimeSpan.FromDays(30);

    public static ConflictMode ParseConflict(string? s, ConflictMode fallback = ConflictMode.Fail, bool allowSkip = true) => s switch
    {
        null or "" => fallback,
        "fail" => ConflictMode.Fail,
        "skip" when allowSkip => ConflictMode.Skip,
        "rename" => ConflictMode.Rename,
        "overwrite" => ConflictMode.Overwrite,
        _ => throw RouteException.BadRequest($"conflict must be fail, {(allowSkip ? "skip, " : "")}rename or overwrite"),
    };

    private static bool IsDir(string full) => Directory.Exists(full);

    private static Resolved Existing(Resolved r)
    {
        if (!Names.Exists(r.FullPath)) throw RouteException.NotFound($"{r.Virtual} not found");
        return r;
    }

    // ---- mkdir / rename / write ----

    public string Mkdir(string? path)
    {
        var r = guard.Resolve(path);
        if (r.IsRoot) throw RouteException.Conflict("the root already exists");
        r.RequireWritable();
        Names.Validate(r.Name);
        var parent = guard.Resolve(r.ParentVirtual);
        if (!Directory.Exists(parent.FullPath)) throw RouteException.NotFound("parent folder not found");
        if (Names.Exists(r.FullPath)) throw RouteException.Conflict($"{r.Name} already exists");
        Directory.CreateDirectory(r.FullPath);
        return r.Virtual;
    }

    public string Rename(string? path, string? name)
    {
        var r = Existing(guard.Resolve(path));
        if (r.IsRoot) throw RouteException.BadRequest("a root cannot be renamed");
        r.RequireWritable();
        Names.Validate(name);
        var parent = guard.Resolve(r.ParentVirtual);
        var target = guard.Child(parent, name!);
        if (target.FullPath == r.FullPath) return target.Virtual;
        var caseOnly = string.Equals(target.FullPath, r.FullPath, StringComparison.OrdinalIgnoreCase);
        if (!caseOnly && Names.Exists(target.FullPath)) throw RouteException.Conflict($"{name} already exists");
        if (IsDir(r.FullPath)) Directory.Move(r.FullPath, target.FullPath);
        else File.Move(r.FullPath, target.FullPath);
        return target.Virtual;
    }

    public string WriteText(string? path, string? text)
    {
        if (text is null) throw RouteException.BadRequest("text is required");
        var r = guard.Resolve(path);
        if (r.IsRoot) throw RouteException.BadRequest("not a file");
        r.RequireWritable();
        if (FileTypes.Kind(r.Name) != "text") throw RouteException.BadRequest("only text files can be written");
        var bytes = System.Text.Encoding.UTF8.GetBytes(text);
        if (bytes.Length > MaxTextBytes) throw new RouteException(413, "too_large", "text files are limited to 2 MB");
        if (Directory.Exists(r.FullPath)) throw RouteException.BadRequest("that is a folder");
        var dir = Path.GetDirectoryName(r.FullPath)!;
        if (!Directory.Exists(dir)) throw RouteException.NotFound("parent folder not found");
        if (!File.Exists(r.FullPath)) Names.Validate(r.Name);
        var temp = Path.Combine(dir, ".route-tmp-" + NewId());
        try
        {
            File.WriteAllBytes(temp, bytes);
            File.Move(temp, r.FullPath, overwrite: true);
        }
        finally { TryDelete(temp); }
        return r.Virtual;
    }

    // ---- move / copy ----

    public OpResult Transfer(bool move, List<string>? paths, string? to, ConflictMode mode)
    {
        if (paths is null || paths.Count == 0) throw RouteException.BadRequest("paths is required");
        var dest = guard.Resolve(to);
        if (!Directory.Exists(dest.FullPath)) throw RouteException.NotFound("destination folder not found");
        dest.RequireWritable();

        var sources = paths.Select(p => Existing(guard.Resolve(p))).ToList();
        foreach (var s in sources)
        {
            if (s.IsRoot) throw RouteException.BadRequest($"a root cannot be {(move ? "moved" : "copied")}");
            if (move) s.RequireWritable();
            if (IsDir(s.FullPath) && PathGuard.Within(s.FullPath, dest.FullPath))
                throw RouteException.BadRequest($"{s.Name} cannot be put inside itself", "into_itself");
        }

        var conflicts = new List<string>();
        foreach (var s in sources)
        {
            var target = Path.Combine(dest.FullPath, s.Name);
            if (move && target == s.FullPath) continue;
            if (Names.Exists(target)) conflicts.Add(dest.Virtual + "/" + s.Name);
        }
        if (mode == ConflictMode.Fail && conflicts.Count > 0) throw new ConflictException(conflicts);

        var done = new List<string>();
        var skipped = new List<string>();
        var seenConflicts = new List<string>();
        foreach (var s in sources)
        {
            var isDir = IsDir(s.FullPath);
            var name = s.Name;
            var target = Path.Combine(dest.FullPath, name);
            if (move && target == s.FullPath) { skipped.Add(s.Virtual); continue; }
            if (Names.Exists(target))
            {
                seenConflicts.Add(dest.Virtual + "/" + name);
                switch (mode)
                {
                    case ConflictMode.Fail:
                    case ConflictMode.Skip:
                        skipped.Add(s.Virtual);
                        continue;
                    case ConflictMode.Rename:
                        name = Names.FreeName(dest.FullPath, name, isDir, tryPlain: false);
                        target = Path.Combine(dest.FullPath, name);
                        break;
                    case ConflictMode.Overwrite:
                        if (target == s.FullPath) { skipped.Add(s.Virtual); continue; }
                        TrashFull(dest.Root, target, dest.Virtual + "/" + name);
                        break;
                }
            }
            if (move) MoveEntry(s.FullPath, target, isDir, sameRoot: s.Root == dest.Root);
            else CopyEntry(s.FullPath, target, isDir);
            done.Add(dest.Virtual + "/" + name);
        }
        return new OpResult(done, skipped, seenConflicts);
    }

    /// <summary>Rename when possible; across roots (or devices) copy then delete the source.</summary>
    public static void MoveEntry(string src, string dst, bool isDir, bool sameRoot)
    {
        if (sameRoot)
        {
            try
            {
                if (isDir) Directory.Move(src, dst);
                else File.Move(src, dst);
                return;
            }
            catch (IOException) when (!Names.Exists(dst) && Names.Exists(src)) { /* cross-device: fall through */ }
        }
        CopyEntry(src, dst, isDir);
        DeleteEntry(src, isDir);
    }

    /// <summary>Copies a file or a folder tree (links inside a folder are skipped, never followed). Removes a partial copy on failure.</summary>
    public static void CopyEntry(string src, string dst, bool isDir)
    {
        try
        {
            if (!isDir)
            {
                File.Copy(src, dst, overwrite: false);
                return;
            }
            Directory.CreateDirectory(dst);
            var stack = new Stack<(string From, string To)>();
            stack.Push((src, dst));
            while (stack.Count > 0)
            {
                var (from, toDir) = stack.Pop();
                foreach (var fsi in new DirectoryInfo(from).EnumerateFileSystemInfos("*", Files.Shallow))
                {
                    if (Files.IsLink(fsi)) continue;
                    var t = Path.Combine(toDir, fsi.Name);
                    if (fsi is DirectoryInfo d)
                    {
                        Directory.CreateDirectory(t);
                        stack.Push((d.FullName, t));
                    }
                    else File.Copy(fsi.FullName, t, overwrite: false);
                }
            }
        }
        catch
        {
            try { DeleteEntry(dst, isDir); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
            throw;
        }
    }

    public static void DeleteEntry(string full, bool isDir)
    {
        var di = new DirectoryInfo(full);
        if (di.Exists && !Files.IsLink(di)) Directory.Delete(full, recursive: true);
        else if (di.Exists && OperatingSystem.IsWindows()) Directory.Delete(full); // a junction / folder link: removes the link only
        else File.Delete(full); // a file, or a link (unlink never follows it)
    }

    // ---- delete / trash ----

    public OpResult Delete(List<string>? paths)
    {
        if (paths is null || paths.Count == 0) throw RouteException.BadRequest("paths is required");
        var items = paths.Select(p => Existing(guard.Resolve(p))).ToList();
        foreach (var r in items)
        {
            if (r.IsRoot) throw RouteException.BadRequest("a root cannot be deleted");
            r.RequireWritable();
        }
        var done = new List<string>();
        foreach (var r in items)
        {
            TrashFull(r.Root, r.FullPath, r.Virtual);
            done.Add(r.Virtual);
        }
        return new OpResult(done, [], []);
    }

    /// <summary>Moves a host path into <c>&lt;root&gt;/.route-trash/&lt;id&gt;/&lt;name&gt;</c> and records it.</summary>
    public TrashRow TrashFull(RootDef root, string full, string virtualPath)
    {
        var isDir = IsDir(full) && !Files.IsLink(new DirectoryInfo(full));
        var size = isDir ? TreeSize(full) : (File.Exists(full) ? new FileInfo(full).Length : 0);
        var id = NewId();
        var name = Path.GetFileName(full);
        var holder = Path.Combine(PathGuard.TrashOf(root), id);
        Directory.CreateDirectory(holder);
        try { MoveEntry(full, Path.Combine(holder, name), IsDir(full), sameRoot: true); }
        catch
        {
            TryDeleteDir(holder);
            throw;
        }
        var row = new TrashRow(id, root.Name, name, virtualPath, Iso.Format(DateTime.UtcNow), size, isDir);
        store.AddTrash(row);
        return row;
    }

    /// <summary>Trash items of the normal roots, or (<paramref name="hidden"/>) of the hidden roots only.</summary>
    public List<TrashItem> ListTrash(bool hidden = false)
    {
        var list = new List<TrashItem>();
        foreach (var t in store.Trash())
        {
            var root = guard.Root(t.Root);
            if ((root?.Hidden ?? false) != hidden) continue;
            if (root is null || !Names.Exists(Path.Combine(PathGuard.TrashOf(root), t.Id, t.Name)))
            {
                if (root is not null) store.RemoveTrash(t.Id); // the files are gone: drop the stale row
                continue;
            }
            list.Add(new TrashItem(t.Id, t.Name, t.OriginalPath, t.DeletedAt, t.Size, t.Dir));
        }
        return list;
    }

    /// <summary>Restores trash items. Ids of the other scope (hidden vs normal) are treated as unknown: skipped.</summary>
    public OpResult Restore(List<string>? ids, ConflictMode mode, bool hidden = false)
    {
        if (ids is null || ids.Count == 0) throw RouteException.BadRequest("ids is required");
        var items = new List<(TrashRow Row, RootDef Root, string From, Resolved To)>();
        var skipped = new List<string>();
        foreach (var id in ids)
        {
            if (store.TrashItem(id) is not { } row || guard.Root(row.Root) is not { } root || root.Hidden != hidden) { skipped.Add(id); continue; }
            var from = Path.Combine(PathGuard.TrashOf(root), row.Id, row.Name);
            if (!Names.Exists(from)) { store.RemoveTrash(row.Id); skipped.Add(id); continue; }
            Resolved to;
            try { to = guard.Resolve(row.OriginalPath); }
            catch (RouteException) { skipped.Add(id); continue; }
            to.RequireWritable();
            items.Add((row, root, from, to));
        }
        var conflicts = items.Where(i => Names.Exists(i.To.FullPath)).Select(i => i.To.Virtual).ToList();
        if (mode == ConflictMode.Fail && conflicts.Count > 0) throw new ConflictException(conflicts);

        var done = new List<string>();
        foreach (var (row, root, from, to) in items)
        {
            var target = to.FullPath;
            var targetVirtual = to.Virtual;
            var parentDir = Path.GetDirectoryName(target)!;
            if (Names.Exists(target))
            {
                switch (mode)
                {
                    case ConflictMode.Fail:
                    case ConflictMode.Skip:
                        skipped.Add(row.Id);
                        continue;
                    case ConflictMode.Rename:
                        var free = Names.FreeName(parentDir, row.Name, row.Dir, tryPlain: false);
                        target = Path.Combine(parentDir, free);
                        targetVirtual = to.ParentVirtual + "/" + free;
                        break;
                    case ConflictMode.Overwrite:
                        TrashFull(to.Root, target, to.Virtual);
                        break;
                }
            }
            Directory.CreateDirectory(parentDir);
            MoveEntry(from, target, IsDir(from), sameRoot: true);
            TryDeleteDir(Path.Combine(PathGuard.TrashOf(root), row.Id));
            store.RemoveTrash(row.Id);
            done.Add(targetVirtual);
        }
        return new OpResult(done, skipped, conflicts);
    }

    /// <summary>
    /// Deletes trash items for good: the given ids, or everything (rows and stray folders in every writable root's trash), within
    /// one scope: the normal roots (rows of unknown roots included) or (<paramref name="hidden"/>) the hidden roots.
    /// </summary>
    public int Purge(List<string>? ids, bool hidden = false)
    {
        var n = 0;
        var rows = store.Trash().Where(r => (guard.Root(r.Root)?.Hidden ?? false) == hidden).ToList();
        if (ids is { Count: > 0 }) rows = rows.Where(r => ids.Contains(r.Id)).ToList();
        foreach (var row in rows)
        {
            if (guard.Root(row.Root) is { } root)
            {
                if (root.ReadOnly) continue;
                TryDeleteDir(Path.Combine(PathGuard.TrashOf(root), row.Id));
            }
            store.RemoveTrash(row.Id);
            n++;
        }
        if (ids is null || ids.Count == 0)
            foreach (var root in guard.Roots.Where(r => !r.ReadOnly && r.Hidden == hidden))
                n += PurgeStray(root, DateTime.MaxValue);
        return n;
    }

    /// <summary>Hourly: removes trash items older than 30 days (and stray trash folders with no row, by folder time).</summary>
    public int PurgeOld(DateTime nowUtc)
    {
        var cutoff = nowUtc - TrashMaxAge;
        var n = 0;
        foreach (var row in store.Trash())
        {
            if (!DateTime.TryParse(row.DeletedAt, null, System.Globalization.DateTimeStyles.AdjustToUniversal, out var at) || at > cutoff) continue;
            if (guard.Root(row.Root) is { ReadOnly: false } root) TryDeleteDir(Path.Combine(PathGuard.TrashOf(root), row.Id));
            store.RemoveTrash(row.Id);
            n++;
        }
        foreach (var root in guard.Roots.Where(r => !r.ReadOnly)) n += PurgeStray(root, cutoff);
        return n;
    }

    private int PurgeStray(RootDef root, DateTime olderThan)
    {
        var trash = PathGuard.TrashOf(root);
        if (!Directory.Exists(trash)) return 0;
        var known = store.Trash().Where(t => t.Root == root.Name).Select(t => t.Id).ToHashSet();
        var n = 0;
        foreach (var d in new DirectoryInfo(trash).EnumerateDirectories("*", Files.Shallow))
        {
            if (known.Contains(d.Name) || d.LastWriteTimeUtc > olderThan) continue;
            TryDeleteDir(d.FullName);
            n++;
        }
        return n;
    }

    // ---- helpers ----

    public static string NewId() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(6));

    public static long TreeSize(string dir)
    {
        long total = 0;
        try
        {
            foreach (var fsi in new DirectoryInfo(dir).EnumerateFileSystemInfos("*", Files.Shallow))
            {
                if (Files.IsLink(fsi)) continue;
                if (fsi is FileInfo f) total += f.Length;
                else total += TreeSize(fsi.FullName);
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        return total;
    }

    public static void TryDelete(string file)
    {
        try { if (File.Exists(file)) File.Delete(file); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    public static void TryDeleteDir(string dir)
    {
        try { if (Directory.Exists(dir)) Directory.Delete(dir, recursive: true); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}

/// <summary>409 with the list of conflicting paths (conflict "fail": nothing was changed).</summary>
public sealed class ConflictException(List<string> conflicts)
    : RouteException(409, "conflict", $"{conflicts.Count} item(s) already exist")
{
    public List<string> Conflicts { get; } = conflicts;
}

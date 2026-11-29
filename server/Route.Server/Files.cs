namespace Route.Server;

/// <summary>File kinds and content types by extension (docs/api.md "Listing").</summary>
public static class FileTypes
{
    private static readonly Dictionary<string, string> Kinds = Build(
        ("video", "mp4 m4v mov mkv webm avi ts m2ts flv wmv 3gp"),
        ("audio", "m4a mp3 aac wav flac ogg opus amr 3gpp wma"),
        ("image", "jpg jpeg png gif webp bmp heic heif avif tif tiff"),
        ("text", "txt md log json csv srt ass vtt xml yml yaml ini"),
        ("pdf", "pdf"),
        ("archive", "zip 7z rar tar gz"));

    private static readonly Dictionary<string, string> Types = new(StringComparer.OrdinalIgnoreCase)
    {
        ["mp4"] = "video/mp4", ["m4v"] = "video/x-m4v", ["mov"] = "video/quicktime", ["mkv"] = "video/x-matroska",
        ["webm"] = "video/webm", ["avi"] = "video/x-msvideo", ["ts"] = "video/mp2t", ["m2ts"] = "video/mp2t",
        ["flv"] = "video/x-flv", ["wmv"] = "video/x-ms-wmv", ["3gp"] = "video/3gpp",
        ["m4a"] = "audio/mp4", ["mp3"] = "audio/mpeg", ["aac"] = "audio/aac", ["wav"] = "audio/wav", ["flac"] = "audio/flac",
        ["ogg"] = "audio/ogg", ["opus"] = "audio/ogg", ["amr"] = "audio/amr", ["3gpp"] = "audio/3gpp", ["wma"] = "audio/x-ms-wma",
        ["jpg"] = "image/jpeg", ["jpeg"] = "image/jpeg", ["png"] = "image/png", ["gif"] = "image/gif", ["webp"] = "image/webp",
        ["bmp"] = "image/bmp", ["heic"] = "image/heic", ["heif"] = "image/heif", ["avif"] = "image/avif",
        ["tif"] = "image/tiff", ["tiff"] = "image/tiff", ["svg"] = "image/svg+xml",
        ["txt"] = "text/plain; charset=utf-8", ["md"] = "text/markdown; charset=utf-8", ["log"] = "text/plain; charset=utf-8",
        ["json"] = "application/json; charset=utf-8", ["csv"] = "text/csv; charset=utf-8", ["srt"] = "text/plain; charset=utf-8",
        ["ass"] = "text/plain; charset=utf-8", ["vtt"] = "text/vtt; charset=utf-8", ["xml"] = "application/xml; charset=utf-8",
        ["yml"] = "text/yaml; charset=utf-8", ["yaml"] = "text/yaml; charset=utf-8", ["ini"] = "text/plain; charset=utf-8",
        ["pdf"] = "application/pdf",
        ["zip"] = "application/zip", ["7z"] = "application/x-7z-compressed", ["rar"] = "application/vnd.rar",
        ["tar"] = "application/x-tar", ["gz"] = "application/gzip",
        ["html"] = "text/plain; charset=utf-8", ["htm"] = "text/plain; charset=utf-8", // never render user HTML on our origin
    };

    private static Dictionary<string, string> Build(params (string Kind, string Exts)[] groups)
    {
        var d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (kind, exts) in groups)
            foreach (var e in exts.Split(' ')) d[e] = kind;
        return d;
    }

    /// <summary>Lower-case extension without the dot ("" when none; dotfiles like ".bashrc" have none).</summary>
    public static string Ext(string name)
    {
        var dot = name.LastIndexOf('.');
        return dot <= 0 || dot == name.Length - 1 ? "" : name[(dot + 1)..].ToLowerInvariant();
    }

    public static string Kind(string name) => Kinds.GetValueOrDefault(Ext(name), "other");

    public static string ContentType(string name) => Types.GetValueOrDefault(Ext(name), "application/octet-stream");
}

/// <summary>Listing, search and roots.</summary>
public sealed class Files(PathGuard guard)
{
    public static readonly EnumerationOptions Shallow = new()
    {
        IgnoreInaccessible = true, RecurseSubdirectories = false, AttributesToSkip = 0, ReturnSpecialDirectories = false,
    };

    public static bool IsHidden(string name) => name.StartsWith('.');

    public static bool IsLink(FileSystemInfo fsi)
    {
        try { return fsi.LinkTarget is not null; }
        catch (IOException) { return true; }
        catch (UnauthorizedAccessException) { return true; }
    }

    public static Entry ToEntry(FileSystemInfo fsi, string virtualPath)
    {
        var dir = fsi is DirectoryInfo;
        long size = 0;
        DateTime mtime;
        try
        {
            if (fsi is FileInfo f) size = f.Length;
            mtime = fsi.LastWriteTimeUtc;
        }
        catch (IOException) { mtime = DateTime.UnixEpoch; } // dangling link
        return new Entry(fsi.Name, virtualPath, dir, size, Iso.Format(mtime), dir ? "other" : FileTypes.Kind(fsi.Name), dir ? "" : FileTypes.Ext(fsi.Name));
    }

    /// <summary>Sorted with folders first. sort = name|date|size|type, order = asc|desc.</summary>
    public static List<Entry> Sort(IEnumerable<Entry> entries, string? sort, string? order)
    {
        var desc = order == "desc";
        Comparison<Entry> byName = (a, b) => NaturalComparer.Instance.Compare(a.Name, b.Name);
        Comparison<Entry> cmp = sort switch
        {
            "date" => (a, b) => string.CompareOrdinal(a.Mtime, b.Mtime) is var c && c != 0 ? c : byName(a, b),
            "size" => (a, b) => a.Size.CompareTo(b.Size) is var c && c != 0 ? c : byName(a, b),
            "type" => (a, b) => string.CompareOrdinal(a.Ext, b.Ext) is var c && c != 0 ? c : byName(a, b),
            _ => byName,
        };
        var list = entries.ToList();
        list.Sort((a, b) =>
        {
            if (a.Dir != b.Dir) return a.Dir ? -1 : 1;
            var c = cmp(a, b);
            return desc ? -c : c;
        });
        return list;
    }

    public Listing List(string? path, string? sort, string? order, bool hidden)
    {
        if (PathGuard.Segments(path).Length == 0)
        {
            var roots = guard.VisibleRoots.Select(r =>
            {
                var di = new DirectoryInfo(r.Path);
                return new Entry(r.Name, "/" + r.Name, true, 0, Iso.Format(di.Exists ? di.LastWriteTimeUtc : DateTime.UnixEpoch), "other", "");
            });
            return new Listing("/", roots.ToList()); // roots keep their configured order; hidden roots are never listed
        }
        var res = guard.Resolve(path);
        if (File.Exists(res.FullPath)) throw RouteException.BadRequest("not a folder", "not_a_folder");
        var dir = new DirectoryInfo(res.FullPath);
        if (!dir.Exists) throw RouteException.NotFound("folder not found");
        var entries = new List<Entry>();
        foreach (var fsi in dir.EnumerateFileSystemInfos("*", Shallow))
        {
            if (fsi.Name.Equals(PathGuard.TrashDir, StringComparison.OrdinalIgnoreCase)) continue;
            if (!hidden && IsHidden(fsi.Name)) continue;
            entries.Add(ToEntry(fsi, res.Virtual + "/" + fsi.Name));
        }
        return new Listing(res.Virtual, Sort(entries, sort, order));
    }

    /// <summary>Recursive, case-insensitive name match. Links are listed but never followed; the trash and (unless hidden) dot entries are skipped.</summary>
    public SearchResult Search(string? path, string? q, int limit, bool hidden, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(q)) throw RouteException.BadRequest("q is required");
        limit = Math.Clamp(limit <= 0 ? 200 : limit, 1, 1000);
        var starts = PathGuard.Segments(path).Length == 0
            ? guard.VisibleRoots.Select(r => guard.Resolve(r, [])).ToList() // "/" never searches hidden roots
            : [guard.Resolve(path)];
        var found = new List<Entry>();
        var truncated = false;
        foreach (var start in starts)
        {
            if (!Directory.Exists(start.FullPath)) continue;
            var queue = new Queue<(DirectoryInfo Dir, string Virtual)>();
            queue.Enqueue((new DirectoryInfo(start.FullPath), start.Virtual));
            while (queue.Count > 0 && !truncated)
            {
                ct.ThrowIfCancellationRequested();
                var (dir, v) = queue.Dequeue();
                IEnumerable<FileSystemInfo> items;
                try { items = dir.EnumerateFileSystemInfos("*", Shallow).ToList(); }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { continue; }
                foreach (var fsi in items)
                {
                    if (fsi.Name.Equals(PathGuard.TrashDir, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!hidden && IsHidden(fsi.Name)) continue;
                    var childV = v + "/" + fsi.Name;
                    if (fsi.Name.Contains(q, StringComparison.OrdinalIgnoreCase))
                    {
                        if (found.Count >= limit) { truncated = true; break; }
                        found.Add(ToEntry(fsi, childV));
                    }
                    if (fsi is DirectoryInfo sub && !IsLink(sub)) queue.Enqueue((sub, childV));
                }
            }
            if (truncated) break;
        }
        return new SearchResult(found, truncated);
    }

    /// <summary>The normal roots, or (<paramref name="hidden"/>) the hidden ones.</summary>
    public List<RootInfo> RootInfos(bool hidden = false) => (hidden ? guard.HiddenRoots : guard.VisibleRoots).Select(r =>
    {
        long free = 0, total = 0;
        try
        {
            if (Directory.Exists(r.Path))
            {
                var d = new DriveInfo(PathGuard.RootReal(r));
                free = d.AvailableFreeSpace;
                total = d.TotalSize;
            }
        }
        catch (Exception e) when (e is IOException or ArgumentException or UnauthorizedAccessException) { }
        return new RootInfo(r.Name, !r.ReadOnly, free, total);
    }).ToList();

    /// <summary>Strong ETag from size + mtime.</summary>
    public static string ETag(FileInfo f) => $"\"{f.Length:x}-{f.LastWriteTimeUtc.Ticks:x}\"";
}

/// <summary>Case-insensitive natural order ("2" before "10").</summary>
public sealed class NaturalComparer : IComparer<string>
{
    public static readonly NaturalComparer Instance = new();

    public int Compare(string? x, string? y)
    {
        if (ReferenceEquals(x, y)) return 0;
        if (x is null) return -1;
        if (y is null) return 1;
        int i = 0, j = 0;
        while (i < x.Length && j < y.Length)
        {
            if (char.IsAsciiDigit(x[i]) && char.IsAsciiDigit(y[j]))
            {
                int si = i, sj = j;
                while (i < x.Length && char.IsAsciiDigit(x[i])) i++;
                while (j < y.Length && char.IsAsciiDigit(y[j])) j++;
                var a = x.AsSpan(si, i - si).TrimStart('0');
                var b = y.AsSpan(sj, j - sj).TrimStart('0');
                if (a.Length != b.Length) return a.Length.CompareTo(b.Length);
                var c = a.SequenceCompareTo(b);
                if (c != 0) return c;
                continue;
            }
            var cx = char.ToUpperInvariant(x[i]);
            var cy = char.ToUpperInvariant(y[j]);
            if (cx != cy) return cx.CompareTo(cy);
            i++;
            j++;
        }
        var rest = (x.Length - i).CompareTo(y.Length - j);
        return rest != 0 ? rest : string.CompareOrdinal(x, y);
    }
}

namespace Route.Server;

/// <summary>An API error: the HTTP status plus the <c>{ error, message }</c> body (docs/api.md).</summary>
public class RouteException(int status, string code, string message) : Exception(message)
{
    public int Status { get; } = status;
    public string Code { get; } = code;

    public static RouteException BadRequest(string message, string code = "bad_request") => new(400, code, message);
    public static RouteException Forbidden(string message, string code = "forbidden") => new(403, code, message);
    public static RouteException NotFound(string message = "not found") => new(404, "not_found", message);
    public static RouteException Conflict(string message) => new(409, "conflict", message);
}

/// <summary>A virtual path resolved to a host path inside its root.</summary>
/// <param name="Root">The root it lives in.</param>
/// <param name="Rel">Segments below the root ('/'-joined, "" for the root itself).</param>
/// <param name="FullPath">Host path (canonical: symlinks/junctions in the existing part resolved).</param>
/// <param name="Virtual">Normalized virtual path, e.g. <c>/Videos/OBS/a.mkv</c>.</param>
public sealed record Resolved(RootDef Root, string Rel, string FullPath, string Virtual)
{
    public bool IsRoot => Rel.Length == 0;
    public string Name => IsRoot ? Root.Name : Rel[(Rel.LastIndexOf('/') + 1)..];
    public string ParentVirtual => IsRoot ? "/" : Virtual[..Virtual.LastIndexOf('/')] is { Length: > 0 } p ? p : "/";

    public void RequireWritable()
    {
        if (Root.ReadOnly) throw RouteException.Forbidden($"{Root.Name} is read-only", "read_only");
    }
}

/// <summary>
/// The only way from a client path to a host path. Security-critical: every endpoint that touches the disk goes through
/// <see cref="Resolve"/>. Rules: the path is <c>/&lt;Root&gt;/&lt;rel&gt;</c> with '/' separators; no NUL, no backslash,
/// no empty, "." or ".." segments, no drive/absolute segments, no <c>.route-trash</c> segment (any case); and the canonical
/// path (after resolving every symlink/junction in the existing prefix) must stay inside the root's canonical path.
/// </summary>
public sealed class PathGuard(IReadOnlyList<RootDef> roots)
{
    public const string TrashDir = ".route-trash";
    private static readonly StringComparison PathCmp = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

    /// <summary>Every configured root, hidden ones included (callers that list must filter: <see cref="VisibleRoots"/>).</summary>
    public IReadOnlyList<RootDef> Roots => roots;

    /// <summary>The normal (not hidden) roots, in configured order.</summary>
    public IEnumerable<RootDef> VisibleRoots => roots.Where(r => !r.Hidden);

    /// <summary>The hidden roots, in configured order.</summary>
    public IEnumerable<RootDef> HiddenRoots => roots.Where(r => r.Hidden);

    public RootDef? Root(string name) => roots.FirstOrDefault(r => r.Name.Equals(name, StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// 404 (the same answer as an unknown root) when <paramref name="virtualPath"/> is inside a hidden root and this request
    /// is not hidden-unlocked (<see cref="HiddenScope"/>). For endpoints that take a path without resolving it on disk.
    /// </summary>
    public void RequireReachable(string? virtualPath)
    {
        var segs = Segments(virtualPath);
        if (segs.Length > 0 && Root(segs[0]) is { Hidden: true } && !HiddenScope.Allowed) throw RouteException.NotFound($"no root named {segs[0]}");
    }

    /// <summary>Splits and checks a virtual path. Returns the segments (first = root name); empty for "/".</summary>
    public static string[] Segments(string? virtualPath)
    {
        if (string.IsNullOrEmpty(virtualPath)) throw RouteException.BadRequest("path is required", "bad_path");
        if (virtualPath[0] != '/') throw RouteException.BadRequest("path must start with /", "bad_path");
        if (virtualPath.Length > 4096) throw RouteException.BadRequest("path too long", "bad_path");
        foreach (var ch in virtualPath)
        {
            if (ch == '\0') throw RouteException.BadRequest("path contains NUL", "bad_path");
            if (ch == '\\') throw RouteException.BadRequest("path must use / separators", "bad_path");
        }
        var trimmed = virtualPath.Length > 1 ? virtualPath.TrimEnd('/') : virtualPath;
        if (trimmed.Length <= 1) return [];
        var segs = trimmed[1..].Split('/');
        foreach (var s in segs)
        {
            if (s.Length == 0) throw RouteException.BadRequest("path has an empty segment", "bad_path");
            if (s is "." or "..") throw RouteException.BadRequest("path must not contain . or .. segments", "bad_path");
            if (s.Equals(TrashDir, StringComparison.OrdinalIgnoreCase)) throw RouteException.Forbidden("the trash folder is not accessible", "outside_root");
            if (System.IO.Path.IsPathRooted(s) || (OperatingSystem.IsWindows() && s.Contains(':')))
                throw RouteException.BadRequest("path segment must be relative", "bad_path");
        }
        return segs;
    }

    /// <summary>Resolves a virtual path below a root ("/" itself is not a resolvable path). Throws <see cref="RouteException"/>.</summary>
    public Resolved Resolve(string? virtualPath)
    {
        var segs = Segments(virtualPath);
        if (segs.Length == 0) throw RouteException.BadRequest("the top level (/) is not a folder you can use here", "bad_path");
        var root = Root(segs[0]) ?? throw RouteException.NotFound($"no root named {segs[0]}");
        return Resolve(root, segs.AsSpan(1));
    }

    public Resolved Resolve(RootDef root, ReadOnlySpan<string> rel)
    {
        // Hidden roots answer exactly like a missing root unless the request carries a valid hidden token.
        if (root.Hidden && !HiddenScope.Allowed) throw RouteException.NotFound($"no root named {root.Name}");
        var rootReal = RootReal(root);
        var joined = rel.Length == 0 ? root.Path : System.IO.Path.Join([root.Path, .. rel.ToArray()]);
        var lexical = System.IO.Path.GetFullPath(joined);
        if (!Within(root.Path, lexical)) throw RouteException.Forbidden("path escapes its root", "outside_root");
        string real;
        try { real = Canonical(lexical); }
        catch (IOException) { throw RouteException.Forbidden("path cannot be resolved", "outside_root"); }
        if (!Within(rootReal, real)) throw RouteException.Forbidden("path escapes its root", "outside_root");
        // A link inside the root may still point into the trash.
        var below = real.Length > rootReal.Length ? real[(rootReal.Length + 1)..] : "";
        foreach (var s in below.Split(System.IO.Path.DirectorySeparatorChar, System.IO.Path.AltDirectorySeparatorChar))
            if (s.Equals(TrashDir, StringComparison.OrdinalIgnoreCase)) throw RouteException.Forbidden("the trash folder is not accessible", "outside_root");
        var relStr = string.Join('/', rel.ToArray());
        return new Resolved(root, relStr, real, "/" + root.Name + (relStr.Length > 0 ? "/" + relStr : ""));
    }

    /// <summary>Resolves the parent folder plus a new child name (validated as a file name), for creates and renames.</summary>
    public Resolved Child(Resolved dir, string name)
    {
        Names.Validate(name);
        string[] rel = dir.IsRoot ? [name] : [.. dir.Rel.Split('/'), name];
        return Resolve(dir.Root, rel);
    }

    /// <summary>Virtual path for a host path known to be under <paramref name="root"/> (canonical root prefix).</summary>
    public string ToVirtual(RootDef root, string fullPath)
    {
        var rootReal = RootReal(root);
        var basePath = Within(rootReal, fullPath) ? rootReal : root.Path;
        var rel = fullPath.Length > basePath.Length ? fullPath[(basePath.Length + 1)..].Replace(System.IO.Path.DirectorySeparatorChar, '/') : "";
        return "/" + root.Name + (rel.Length > 0 ? "/" + rel : "");
    }

    /// <summary>The root's canonical path (it may itself be a symlink, e.g. to a mount).</summary>
    public static string RootReal(RootDef root)
    {
        try { return Canonical(root.Path); }
        catch (IOException) { return root.Path; }
    }

    /// <summary>The trash folder of a root (host path).</summary>
    public static string TrashOf(RootDef root) => System.IO.Path.Combine(RootReal(root), TrashDir);

    public static bool Within(string root, string path)
    {
        root = System.IO.Path.TrimEndingDirectorySeparator(root);
        if (path.Equals(root, PathCmp)) return true;
        return path.Length > root.Length && path.StartsWith(root, PathCmp) &&
               (path[root.Length] == System.IO.Path.DirectorySeparatorChar || path[root.Length] == System.IO.Path.AltDirectorySeparatorChar);
    }

    /// <summary>
    /// Like realpath(3): resolves every symlink / junction along an absolute path (the non-existent tail is kept as is).
    /// Throws IOException on a link loop (more than 40 hops).
    /// </summary>
    public static string Canonical(string path)
    {
        var hops = 0;
        path = System.IO.Path.GetFullPath(path);
    restart:
        var prefix = System.IO.Path.GetPathRoot(path) ?? "/";
        var parts = path[prefix.Length..].Split([System.IO.Path.DirectorySeparatorChar, System.IO.Path.AltDirectorySeparatorChar], StringSplitOptions.RemoveEmptyEntries);
        var cur = prefix;
        for (var i = 0; i < parts.Length; i++)
        {
            var next = System.IO.Path.Join(cur, parts[i]);
            string? target = null;
            try { target = new FileInfo(next).LinkTarget; }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            if (target is not null)
            {
                if (++hops > 40) throw new IOException("too many levels of symbolic links");
                var baseDir = System.IO.Path.IsPathRooted(target) ? target : System.IO.Path.Join(cur, target);
                path = System.IO.Path.GetFullPath(System.IO.Path.Join([baseDir, .. parts[(i + 1)..]]));
                goto restart;
            }
            cur = next;
        }
        return cur.Length > prefix.Length ? System.IO.Path.TrimEndingDirectorySeparator(cur) : cur;
    }
}

/// <summary>
/// Whether the current request may touch hidden roots: set by the hidden-token middleware (<see cref="Hidden"/>) for the
/// request's async flow. Default false, so code paths without a request (or without a token) can never reach a hidden root.
/// </summary>
public static class HiddenScope
{
    private static readonly AsyncLocal<bool> Current = new();

    public static bool Allowed => Current.Value;

    /// <summary>Allows hidden roots until the returned scope is disposed (tests, and the middleware).</summary>
    public static IDisposable Allow()
    {
        var before = Current.Value;
        Current.Value = true;
        return new Restore(before);
    }

    private sealed class Restore(bool before) : IDisposable
    {
        public void Dispose() => Current.Value = before;
    }
}

/// <summary>Rules for a single new file/folder name (rename, mkdir, upload, trim output, root names).</summary>
public static class Names
{
    private static readonly HashSet<string> Reserved = new(StringComparer.OrdinalIgnoreCase)
    {
        "CON", "PRN", "AUX", "NUL",
        "COM0", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "COM¹", "COM²", "COM³",
        "LPT0", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9", "LPT¹", "LPT²", "LPT³",
    };

    /// <summary>Why the name is not allowed, or null when it is fine.</summary>
    public static string? Check(string? name)
    {
        if (string.IsNullOrEmpty(name)) return "name is required";
        if (name is "." or "..") return "name cannot be . or ..";
        if (System.Text.Encoding.UTF8.GetByteCount(name) > 255) return "name is longer than 255 bytes";
        foreach (var ch in name)
        {
            if (ch is '/' or '\\') return "name cannot contain / or \\";
            if (ch == '\0') return "name cannot contain NUL";
            if (ch < 0x20 || ch == 0x7f) return "name cannot contain control characters";
            if (ch is '<' or '>' or ':' or '"' or '|' or '?' or '*') return "name cannot contain < > : \" | ? *";
        }
        if (name[^1] is '.' or ' ') return "name cannot end with a dot or a space";
        if (name.Trim().Length == 0) return "name cannot be blank";
        var stem = name.Split('.')[0].TrimEnd(' ');
        if (Reserved.Contains(stem)) return $"{stem} is a reserved name";
        if (name.Equals(PathGuard.TrashDir, StringComparison.OrdinalIgnoreCase)) return "that name is reserved";
        return null;
    }

    public static void Validate(string? name)
    {
        if (Check(name) is { } why) throw RouteException.BadRequest(why, "bad_name");
    }

    /// <summary>"name (n).ext" for n = 1, 2, ... (folders and dotfiles keep the whole name as the stem).</summary>
    public static string Numbered(string name, int n, bool isDir)
    {
        var (stem, ext) = Split(name, isDir);
        return $"{stem} ({n}){ext}";
    }

    /// <summary>Stem and extension (with the dot). Folders and names like ".bashrc" have no extension.</summary>
    public static (string Stem, string Ext) Split(string name, bool isDir = false)
    {
        var dot = name.LastIndexOf('.');
        if (isDir || dot <= 0) return (name, "");
        return (name[..dot], name[dot..]);
    }

    /// <summary>First free "name (n).ext" in <paramref name="dir"/> (host path), starting with the name itself when <paramref name="tryPlain"/>.</summary>
    public static string FreeName(string dir, string name, bool isDir, bool tryPlain = true)
    {
        if (tryPlain && !Exists(System.IO.Path.Combine(dir, name))) return name;
        for (var n = 1; n < 10000; n++)
        {
            var candidate = Numbered(name, n, isDir);
            if (System.Text.Encoding.UTF8.GetByteCount(candidate) > 255) break;
            if (!Exists(System.IO.Path.Combine(dir, candidate))) return candidate;
        }
        throw RouteException.Conflict($"no free name for {name}");
    }

    /// <summary>True for an existing file, folder or (even dangling) link.</summary>
    public static bool Exists(string path)
    {
        if (File.Exists(path) || Directory.Exists(path)) return true;
        try { return new FileInfo(path).LinkTarget is not null; }
        catch (IOException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
    }
}

namespace Route.Server;

/// <summary>
/// One configured root: the virtual name the client sees, the host (container) path, whether writes are refused, and whether
/// it is a hidden source (only reachable with a hidden token, see <see cref="Hidden"/>).
/// </summary>
public sealed record RootDef(string Name, string Path, bool ReadOnly, bool Hidden = false);

public sealed record RouteSettings(int Port, string DataDir, string WebDir, IReadOnlyList<RootDef> Roots)
{
    public const string Version = "0.1.0";

    /// <summary>ffmpeg / ffprobe executables (ROUTE_FFMPEG / ROUTE_FFPROBE, default on PATH).</summary>
    public string Ffmpeg { get; init; } = "ffmpeg";
    public string Ffprobe { get; init; } = "ffprobe";
    /// <summary>Extra CORS origins (ROUTE_CORS_ORIGINS, semicolon-separated) on top of file://, null and loopback.</summary>
    public IReadOnlyList<string> CorsOrigins { get; init; } = [];

    public string ThumbsDir => System.IO.Path.Combine(DataDir, "thumbs");
    public string SpritesDir => System.IO.Path.Combine(DataDir, "sprites");
    public string UploadsDir => System.IO.Path.Combine(DataDir, "uploads");

    public static RouteSettings From(IConfiguration c)
    {
        var inDocker = Environment.GetEnvironmentVariable("DOTNET_RUNNING_IN_CONTAINER") == "true";
        var port = int.TryParse(c["ROUTE_PORT"], out var p) && p is > 0 and < 65536 ? p : 7338;

        var data = c["ROUTE_DATA"];
        if (string.IsNullOrWhiteSpace(data)) data = inDocker ? "/data" : "./data";

        var web = c["ROUTE_WEB_ROOT"];
        if (string.IsNullOrWhiteSpace(web)) web = System.IO.Path.Combine(AppContext.BaseDirectory, "wwwroot");

        return new RouteSettings(port, System.IO.Path.GetFullPath(data), System.IO.Path.GetFullPath(web), ParseRoots(c["ROUTE_ROOTS"]))
        {
            Ffmpeg = Opt(c, "ROUTE_FFMPEG") ?? "ffmpeg",
            Ffprobe = Opt(c, "ROUTE_FFPROBE") ?? "ffprobe",
            CorsOrigins = (c["ROUTE_CORS_ORIGINS"] ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
        };
    }

    /// <summary>
    /// Parses <c>ROUTE_ROOTS</c>: <c>Name=/container/path[:flag...]</c>, semicolon-separated, flags <c>ro</c>, <c>rw</c> and
    /// <c>hidden</c> in any order (<c>Archive=/roots/Archive:ro:hidden</c>). Whitespace around entries, names, paths and flags is
    /// trimmed (a YAML folded block puts spaces / newlines after each ';'), empty entries are ignored, inner spaces are kept
    /// (<c>NAS Videos=/roots/NAS Videos</c>). Names must be valid file names (see <see cref="Names.Check"/>; no <c>/ \ : ; =</c>
    /// or control characters) and unique ignoring case; paths must be absolute. A Windows drive path (<c>C:\x</c> or
    /// <c>C:/x</c>) is accepted for local dev: only trailing <c>:flag</c> parts are flags.
    /// Throws <see cref="InvalidOperationException"/> with a readable message on bad input.
    /// </summary>
    public static IReadOnlyList<RootDef> ParseRoots(string? raw)
    {
        var list = new List<RootDef>();
        if (string.IsNullOrWhiteSpace(raw)) return list;
        foreach (var part in raw.Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var eq = part.IndexOf('=');
            if (eq <= 0) throw new InvalidOperationException($"ROUTE_ROOTS entry '{part}' must be Name=/path[:ro][:hidden]");
            var name = part[..eq].Trim();
            var path = part[(eq + 1)..].Trim();
            bool ro = false, hidden = false;
            while (path.LastIndexOf(':') is var colon and >= 0)
            {
                var flag = path[(colon + 1)..].Trim().ToLowerInvariant();
                if (flag == "ro") ro = true;
                else if (flag == "hidden") hidden = true;
                else if (flag != "rw") break;
                path = path[..colon].TrimEnd();
            }
            if (name.IndexOfAny([';', '=']) >= 0) throw new InvalidOperationException($"ROUTE_ROOTS name '{name}': name cannot contain ; or =");
            if (Names.Check(name) is { } why) throw new InvalidOperationException($"ROUTE_ROOTS name '{name}': {why}");
            if (name.Equals(PathGuard.TrashDir, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException($"ROUTE_ROOTS name '{name}' is reserved");
            if (path.Length == 0 || !System.IO.Path.IsPathFullyQualified(path))
                throw new InvalidOperationException($"ROUTE_ROOTS path for '{name}' must be absolute, got '{path}'");
            if (list.Any(r => r.Name.Equals(name, StringComparison.OrdinalIgnoreCase)))
                throw new InvalidOperationException($"ROUTE_ROOTS name '{name}' is used twice");
            var full = System.IO.Path.GetFullPath(path);
            if (full.Length > 1) full = System.IO.Path.TrimEndingDirectorySeparator(full);
            list.Add(new RootDef(name, full, ro, hidden));
        }
        return list;
    }

    private static string? Opt(IConfiguration c, string key) => c[key]?.Trim() is { Length: > 0 } v ? v : null;
}

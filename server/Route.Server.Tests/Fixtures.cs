using System.Diagnostics;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Route.Server.Tests;

/// <summary>
/// Route on a TestServer: three roots in a temp dir (Videos and Docs writable, Ro read-only) plus a hidden root with a space in its
/// name ("Secret Stuff", only reachable with a hidden token), its own data and web dirs.
/// </summary>
public sealed class RouteApp : WebApplicationFactory<Program>
{
    public string Base { get; } = Directory.CreateTempSubdirectory("route-test-").FullName;
    public string DataDir => Path.Combine(Base, "data");
    public string WebDir => Path.Combine(Base, "web");
    public string Videos => Path.Combine(Base, "roots", "Videos");
    public string Docs => Path.Combine(Base, "roots", "Docs");
    public string Ro => Path.Combine(Base, "roots", "Ro");
    public string Secret => Path.Combine(Base, "roots", "Secret Stuff");
    private readonly Dictionary<string, string?> _settings;

    public RouteApp(Dictionary<string, string?>? settings = null, Action<RouteApp>? seed = null)
    {
        _settings = settings ?? [];
        foreach (var d in new[] { DataDir, WebDir, Videos, Docs, Ro, Secret }) Directory.CreateDirectory(d);
        File.WriteAllText(Path.Combine(WebDir, "index.html"), "<html>route-index</html>");
        seed?.Invoke(this);
    }

    public string Host(string rel) => Path.Combine(Base, "roots", rel.Replace('/', Path.DirectorySeparatorChar));

    public string Write(string rel, string text)
    {
        var p = Host(rel);
        Directory.CreateDirectory(Path.GetDirectoryName(p)!);
        File.WriteAllText(p, text);
        return p;
    }

    public T Service<T>() where T : notnull => Services.GetRequiredService<T>();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ROUTE_DATA", DataDir);
        builder.UseSetting("ROUTE_WEB_ROOT", WebDir);
        // The form a compose file writes (YAML folded block): spaces after each ';', a trailing ';'.
        builder.UseSetting("ROUTE_ROOTS", $"Videos={Videos}; Docs={Docs}; Ro={Ro}:ro; Secret Stuff={Secret}:hidden;");
        foreach (var (k, v) in _settings) builder.UseSetting(k, v);
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { Directory.Delete(Base, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
}

public static class Http
{
    public static async Task<JsonElement> Json(this HttpResponseMessage r)
    {
        var text = await r.Content.ReadAsStringAsync();
        try { return JsonDocument.Parse(text).RootElement.Clone(); }
        catch (JsonException) { throw new Xunit.Sdk.XunitException($"not JSON ({(int)r.StatusCode}): {text}"); }
    }

    public static Task<HttpResponseMessage> Post(this HttpClient http, string url, object body) =>
        http.PostAsync(url, JsonContent.Create(body));

    public static string Q(string path) => Uri.EscapeDataString(path);

    public static string[] Strings(this JsonElement e, string prop) => e.GetProperty(prop).EnumerateArray().Select(x => x.GetString()!).ToArray();
}

/// <summary>Skipped when ffmpeg/ffprobe are not on PATH.</summary>
public sealed class FfmpegFactAttribute : FactAttribute
{
    public FfmpegFactAttribute()
    {
        if (!Tools.HasFfmpeg) Skip = "ffmpeg/ffprobe not on PATH";
    }
}

/// <summary>Skipped when this OS/user cannot create symbolic links (Windows without developer mode).</summary>
public sealed class SymlinkFactAttribute : FactAttribute
{
    public SymlinkFactAttribute()
    {
        if (!Tools.CanSymlink) Skip = "symbolic links are not allowed for this user";
    }
}

public static class Tools
{
    public static readonly bool HasFfmpeg = Check("ffmpeg") && Check("ffprobe");
    public static readonly bool CanSymlink = TrySymlink();

    private static bool Check(string exe)
    {
        try
        {
            using var p = Process.Start(new ProcessStartInfo(exe, "-version") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false })!;
            p.StandardOutput.ReadToEnd();
            p.WaitForExit(10000);
            return p.ExitCode == 0;
        }
        catch (Exception) { return false; }
    }

    private static bool TrySymlink()
    {
        var d = Directory.CreateTempSubdirectory("route-link-").FullName;
        try
        {
            Directory.CreateDirectory(Path.Combine(d, "target"));
            Directory.CreateSymbolicLink(Path.Combine(d, "link"), Path.Combine(d, "target"));
            return true;
        }
        catch (Exception) { return false; }
        finally { try { Directory.Delete(d, true); } catch (IOException) { } }
    }

    /// <summary>Runs ffmpeg with the given arguments (throws on failure).</summary>
    public static void Ffmpeg(params string[] args)
    {
        var psi = new ProcessStartInfo("ffmpeg") { RedirectStandardError = true, RedirectStandardOutput = true, UseShellExecute = false };
        foreach (var a in new[] { "-hide_banner", "-loglevel", "error", "-nostdin", "-y" }.Concat(args)) psi.ArgumentList.Add(a);
        using var p = Process.Start(psi)!;
        var err = p.StandardError.ReadToEnd();
        p.WaitForExit();
        if (p.ExitCode != 0) throw new InvalidOperationException("ffmpeg failed: " + err);
    }

    public static string Ffprobe(params string[] args)
    {
        var psi = new ProcessStartInfo("ffprobe") { RedirectStandardError = true, RedirectStandardOutput = true, UseShellExecute = false };
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var p = Process.Start(psi)!;
        var output = p.StandardOutput.ReadToEnd();
        p.WaitForExit();
        return output;
    }

    /// <summary>h264 + aac MP4 (testsrc), keyframe every second.</summary>
    public static void Mp4(string path, int seconds = 6, string size = "320x180", params string[] extra)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        Ffmpeg([.. extra, "-f", "lavfi", "-i", $"testsrc2=size={size}:rate=25", "-f", "lavfi", "-i", "sine=frequency=440",
            "-t", seconds.ToString(), "-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-pix_fmt", "yuv420p", "-c:a", "aac", path]);
    }

    public static string Fixture(string name) => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fixtures", "probe", name));
}

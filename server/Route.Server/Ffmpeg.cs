using System.Diagnostics;
using System.Text;

namespace Route.Server;

/// <summary>Runs ffmpeg / ffprobe as child processes (arguments as a list: never a shell).</summary>
public sealed class Ffmpeg(RouteSettings opts)
{
    public string FfmpegPath => opts.Ffmpeg;
    public string FfprobePath => opts.Ffprobe;
    private bool? _available;

    public sealed record Result(int ExitCode, string Stdout, string Stderr)
    {
        public bool Ok => ExitCode == 0;
        /// <summary>The last stderr line(s), for error messages.</summary>
        public string Tail => Stderr.Trim() is { Length: > 0 } s ? (s.Length > 400 ? s[^400..] : s) : $"exit code {ExitCode}";
    }

    /// <summary>True when both ffmpeg and ffprobe start (checked once).</summary>
    public bool Available
    {
        get
        {
            if (_available is { } a) return a;
            try
            {
                var ok = RunAsync(opts.Ffmpeg, ["-hide_banner", "-version"], TimeSpan.FromSeconds(10), CancellationToken.None).GetAwaiter().GetResult().Ok &&
                         RunAsync(opts.Ffprobe, ["-hide_banner", "-version"], TimeSpan.FromSeconds(10), CancellationToken.None).GetAwaiter().GetResult().Ok;
                _available = ok;
            }
            catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or IOException)
            {
                _available = false;
            }
            return _available.Value;
        }
    }

    public void RequireAvailable()
    {
        if (!Available) throw new RouteException(501, "no_ffmpeg", "ffmpeg/ffprobe are not installed on the server");
    }

    public static ProcessStartInfo StartInfo(string exe, IEnumerable<string> args)
    {
        var psi = new ProcessStartInfo(exe)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = false,
            UseShellExecute = false,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        return psi;
    }

    public Task<Result> Probe(IEnumerable<string> args, CancellationToken ct, TimeSpan? timeout = null) =>
        RunAsync(opts.Ffprobe, args, timeout ?? TimeSpan.FromSeconds(30), ct);

    public Task<Result> Run(IEnumerable<string> args, CancellationToken ct, TimeSpan? timeout = null) =>
        RunAsync(opts.Ffmpeg, args, timeout ?? TimeSpan.FromMinutes(10), ct);

    /// <summary>Runs to completion, collecting stdout/stderr as text. Kills the process tree on timeout or cancellation.</summary>
    public static async Task<Result> RunAsync(string exe, IEnumerable<string> args, TimeSpan timeout, CancellationToken ct)
    {
        using var p = new Process { StartInfo = StartInfo(exe, args) };
        p.Start();
        var stdout = p.StandardOutput.ReadToEndAsync(CancellationToken.None);
        var stderr = p.StandardError.ReadToEndAsync(CancellationToken.None);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(timeout);
        try { await p.WaitForExitAsync(cts.Token); }
        catch (OperationCanceledException)
        {
            Kill(p);
            if (ct.IsCancellationRequested) throw;
            return new Result(-1, "", "timed out");
        }
        return new Result(p.ExitCode, await stdout, await stderr);
    }

    public static void Kill(Process p)
    {
        try { if (!p.HasExited) p.Kill(entireProcessTree: true); }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException) { }
    }

    public static string Num(double v) => v.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture);
}

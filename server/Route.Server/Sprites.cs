using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Route.Server;

/// <summary>
/// Seek-preview sprite sheets: one JPEG per video (10 columns of 160 px tiles, a tile every max(2, duration/100) s), made once
/// in the background into <c>/data/sprites</c> (single-flight, one at a time). <see cref="Get"/> returns null while pending.
/// </summary>
public sealed class Sprites(RouteSettings opts, Media media)
{
    public const int Cols = 10;
    public const int TileWidth = 160;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly ConcurrentDictionary<string, Task> _inflight = new();
    private readonly ConcurrentDictionary<string, string> _failed = new();

    private static string KeyOf(FileInfo f) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(Media.Key(f))))[..32];

    public string ImagePath(string fullPath) => Path.Combine(opts.SpritesDir, KeyOf(new FileInfo(fullPath)) + ".jpg");

    /// <summary>The layout for a duration and display size (pure; tested).</summary>
    public static SpriteInfo Layout(string url, double duration, int displayWidth, int displayHeight)
    {
        var interval = Math.Max(2, duration / 100);
        var count = Math.Clamp((int)Math.Ceiling(duration / interval), 1, 100);
        var rows = (count + Cols - 1) / Cols;
        var h = displayWidth > 0 && displayHeight > 0 ? (int)Math.Round(TileWidth * (double)displayHeight / displayWidth / 2) * 2 : 90;
        return new SpriteInfo(url, Math.Round(interval, 3), Cols, rows, TileWidth, Math.Max(2, h), count);
    }

    /// <summary>The sprite info when ready; null while it is being generated (the first call starts it).</summary>
    public async Task<SpriteInfo?> Get(Resolved r, CancellationToken ct)
    {
        var f = new FileInfo(r.FullPath);
        if (!f.Exists) throw RouteException.NotFound("file not found");
        if (FileTypes.Kind(f.Name) != "video") throw RouteException.BadRequest("sprites are for videos only");
        var key = KeyOf(f);
        var json = Path.Combine(opts.SpritesDir, key + ".json");
        var url = "/api/sprite.jpg?path=" + Uri.EscapeDataString(r.Virtual);
        if (File.Exists(json))
        {
            var info = JsonSerializer.Deserialize(await File.ReadAllTextAsync(json, ct), RouteJson.Default.SpriteInfo)!;
            return info with { Url = url };
        }
        if (_failed.TryGetValue(key, out var why)) throw new RouteException(422, "sprite_failed", why);
        media.Ff.RequireAvailable();
        _ = _inflight.GetOrAdd(key, k => Task.Run(async () =>
        {
            try { await Make(f.FullName, k, url); }
            catch (Exception e) { _failed[k] = e is RouteException re ? re.Message : "sprite generation failed"; Console.WriteLine($"sprite failed for {f.FullName}: {e.Message}"); }
            finally { _inflight.TryRemove(k, out _); }
        }, CancellationToken.None));
        return null;
    }

    /// <summary>Waits for a pending sprite (tests and E2E only need this; the API polls).</summary>
    public Task WhenIdle() => Task.WhenAll(_inflight.Values);

    private async Task Make(string src, string key, string url)
    {
        await _gate.WaitAsync();
        try
        {
            var probe = await media.Probe(src, CancellationToken.None);
            if (probe.Video is null || probe.Duration <= 0) throw new RouteException(422, "sprite_failed", "no video stream with a duration");
            var (w, h) = probe.Video.Rotation is 90 or 270 ? (probe.Video.Height, probe.Video.Width) : (probe.Video.Width, probe.Video.Height);
            var info = Layout(url, probe.Duration, w, h);
            Directory.CreateDirectory(opts.SpritesDir);
            var jpg = Path.Combine(opts.SpritesDir, key + ".jpg");
            var temp = jpg + ".tmp.jpg";
            var filter = $"fps=1/{Ffmpeg.Num(info.Interval)},scale={info.Width}:{info.Height},tile={Cols}x{info.Rows}";
            var r = await media.Ff.Run(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-skip_frame", "nokey", "-i", src,
                "-map", "0:V:0", "-an", "-sn", "-vf", filter, "-frames:v", "1", "-q:v", "5", "-f", "image2", "-c:v", "mjpeg", temp],
                CancellationToken.None, TimeSpan.FromMinutes(30));
            if (!r.Ok || !File.Exists(temp))
            {
                Ops.TryDelete(temp);
                throw new RouteException(422, "sprite_failed", "ffmpeg could not make the sprite: " + r.Tail);
            }
            File.Move(temp, jpg, overwrite: true);
            await File.WriteAllTextAsync(Path.Combine(opts.SpritesDir, key + ".json"), JsonSerializer.Serialize(info, RouteJson.Default.SpriteInfo));
        }
        finally { _gate.Release(); }
    }
}

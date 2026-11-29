using System.Net;
using static Route.Server.Tests.Http;

namespace Route.Server.Tests;

/// <summary>Real ffmpeg/ffprobe against generated media (skipped when ffmpeg is not on PATH).</summary>
public sealed class MediaTests : IDisposable
{
    private readonly RouteApp _app = new();
    private readonly HttpClient _http;

    public MediaTests()
    {
        _http = _app.CreateClient();
        if (!Tools.HasFfmpeg) return;
        Tools.Mp4(_app.Host("Videos/a.mp4"));
        Tools.Ffmpeg("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25", "-f", "lavfi", "-i", "sine=frequency=300", "-t", "4",
            "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "libopus", _app.Host("Videos/b.mkv"));
        Tools.Ffmpeg("-f", "lavfi", "-i", "testsrc2=size=64x48", "-frames:v", "1", _app.Host("Videos/p.png"));
        Tools.Ffmpeg("-f", "lavfi", "-i", "testsrc2=size=64x48", "-frames:v", "1", _app.Host("Videos/p.jpg"));
    }

    public void Dispose() => _app.Dispose();

    [FfmpegFact]
    public async Task Probe_reports_codecs_and_direct_play()
    {
        var p = await (await _http.GetAsync("/api/probe?path=" + Q("/Videos/b.mkv"))).Json();
        Assert.Equal("mkv", p.GetProperty("container").GetString());
        Assert.Equal("h264", p.GetProperty("video").GetProperty("codec").GetString());
        Assert.Equal("opus", p.GetProperty("audio")[0].GetProperty("codec").GetString());
        Assert.False(p.GetProperty("directPlay").GetProperty("web").GetBoolean());
        Assert.InRange(p.GetProperty("duration").GetDouble(), 3.9, 4.2);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/probe?path=" + Q("/Videos/missing.mkv"))).StatusCode);
        _app.Write("Videos/junk.mkv", "not a video");
        Assert.Equal(422, (int)(await _http.GetAsync("/api/probe?path=" + Q("/Videos/junk.mkv"))).StatusCode);
    }

    [FfmpegFact]
    public async Task Stream_is_fragmented_mp4_with_copied_video()
    {
        var r = await _http.GetAsync("/api/stream?path=" + Q("/Videos/b.mkv") + "&client=tizen&start=1");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("video/mp4", r.Content.Headers.ContentType!.MediaType);
        var bytes = await r.Content.ReadAsByteArrayAsync();
        var file = Path.Combine(_app.Base, "s.mp4");
        File.WriteAllBytes(file, bytes);
        var info = Tools.Ffprobe("-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", file);
        Assert.Contains("h264", info);
        Assert.Contains("aac", info); // opus is not a Tizen codec: transcoded
        Assert.True(IndexOf(bytes, "moof"u8.ToArray()) > 0, "fragmented");
    }

    private static int IndexOf(byte[] hay, byte[] needle)
    {
        for (var i = 0; i + needle.Length <= hay.Length; i++)
            if (hay.AsSpan(i, needle.Length).SequenceEqual(needle)) return i;
        return -1;
    }

    [FfmpegFact]
    public async Task Thumbs_for_video_and_images_are_cached_jpegs()
    {
        foreach (var f in new[] { "/Videos/a.mp4", "/Videos/p.png" })
        {
            var r = await _http.GetAsync("/api/thumb?path=" + Q(f) + "&size=256");
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            Assert.Equal("image/jpeg", r.Content.Headers.ContentType!.MediaType);
            Assert.Contains("max-age=86400", r.Headers.CacheControl!.ToString());
            var b = await r.Content.ReadAsByteArrayAsync();
            Assert.Equal([0xFF, 0xD8], b.Take(2));
        }
        Assert.Equal(2, Directory.GetFiles(Path.Combine(_app.DataDir, "thumbs"), "*.jpg").Length);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/thumb?path=" + Q("/Videos/a.mp4").Replace("a.mp4", "x.txt"))).StatusCode);
    }

    [FfmpegFact]
    public async Task Sprite_is_202_then_ready()
    {
        var url = "/api/sprite?path=" + Q("/Videos/a.mp4");
        var first = await _http.GetAsync(url);
        Assert.Equal(HttpStatusCode.Accepted, first.StatusCode);
        Assert.True((await first.Json()).GetProperty("pending").GetBoolean());
        await _app.Service<Sprites>().WhenIdle();
        var info = await (await _http.GetAsync(url)).Json();
        Assert.Equal(10, info.GetProperty("cols").GetInt32());
        Assert.Equal(3, info.GetProperty("count").GetInt32());
        Assert.Equal(90, info.GetProperty("height").GetInt32());
        var img = await _http.GetAsync(info.GetProperty("url").GetString());
        Assert.Equal("image/jpeg", img.Content.Headers.ContentType!.MediaType);
    }

    [FfmpegFact]
    public async Task Trim_writes_a_numbered_clip_next_to_the_source()
    {
        var a = await (await _http.Post("/api/trim", new { path = "/Videos/a.mp4", start = 1, end = 3 })).Json();
        Assert.Equal("/Videos/a (clip).mp4", a.GetProperty("path").GetString());
        var b = await (await _http.Post("/api/trim", new { path = "/Videos/a.mp4", start = 1, end = 3 })).Json();
        Assert.Equal("/Videos/a (clip) (1).mp4", b.GetProperty("path").GetString());
        var named = await (await _http.Post("/api/trim", new { path = "/Videos/a.mp4", start = 0, end = 2, name = "best.mp4" })).Json();
        Assert.Equal("/Videos/best (clip).mp4", named.GetProperty("path").GetString());
        var p = await (await _http.GetAsync("/api/probe?path=" + Q("/Videos/a (clip).mp4"))).Json();
        Assert.InRange(p.GetProperty("duration").GetDouble(), 1.5, 2.6);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.Post("/api/trim", new { path = "/Videos/a.mp4", start = 3, end = 1 })).StatusCode);
        Assert.Empty(Directory.GetFiles(_app.Videos, ".route-tmp-*"));
    }

    [FfmpegFact]
    public async Task Rotate_video_png_and_jpeg_send_the_original_to_trash()
    {
        Assert.Equal(HttpStatusCode.NoContent, (await _http.Post("/api/rotate", new { path = "/Videos/a.mp4", degrees = 90 })).StatusCode);
        var p = await (await _http.GetAsync("/api/probe?path=" + Q("/Videos/a.mp4"))).Json();
        Assert.Equal(90, p.GetProperty("video").GetProperty("rotation").GetInt32());
        await _http.Post("/api/rotate", new { path = "/Videos/a.mp4", degrees = 180 });
        p = await (await _http.GetAsync("/api/probe?path=" + Q("/Videos/a.mp4"))).Json();
        Assert.Equal(270, p.GetProperty("video").GetProperty("rotation").GetInt32());

        Assert.Equal(HttpStatusCode.NoContent, (await _http.Post("/api/rotate", new { path = "/Videos/b.mkv", degrees = 90 })).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await _http.Post("/api/rotate", new { path = "/Videos/p.png", degrees = 90 })).StatusCode);
        var dims = Tools.Ffprobe("-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", _app.Host("Videos/p.png")).Trim();
        Assert.Equal("48,64", dims);

        Assert.Equal(HttpStatusCode.NoContent, (await _http.Post("/api/rotate", new { path = "/Videos/p.jpg", degrees = 270 })).StatusCode);
        Assert.Equal(8, Jpeg.Orientation(File.ReadAllBytes(_app.Host("Videos/p.jpg"))));

        Assert.Equal(5, (await (await _http.GetAsync("/api/trash")).Json()).GetArrayLength());
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.Post("/api/rotate", new { path = "/Videos/a.mp4", degrees = 45 })).StatusCode);
    }
}

using System.Net;
using System.Text.Json;
using static Route.Server.Tests.Http;

namespace Route.Server.Tests;

/// <summary>Smart Hub Preview: /tv/preview.json (Continue watching tiles) and /tv/preview/img.</summary>
public sealed class PreviewTests : IDisposable
{
    private readonly RouteApp _app = new(seed: a =>
    {
        if (Tools.HasFfmpeg) Tools.Mp4(a.Host("Videos/Shows/ep1.mp4"));
        else a.Write("Videos/Shows/ep1.mp4", "x");
        a.Write("Videos/Shows/ep2.mkv", "x");
        a.Write("Videos/old.mp4", "x");
        a.Write("Videos/song.mp3", "x");
        a.Write("Secret Stuff/private.mp4", "x");
    });
    private readonly HttpClient _http;

    public PreviewTests() => _http = _app.CreateClient();
    public void Dispose() => _app.Dispose();

    private async Task<JsonElement[]> Tiles()
    {
        var r = await _http.GetAsync("/tv/preview.json");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("no-store", r.Headers.CacheControl?.ToString());
        var j = await r.Json();
        Assert.True(j.GetProperty("expires").GetInt64() > DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        var sections = j.GetProperty("sections").EnumerateArray().ToArray();
        return sections.Length == 0 ? [] : sections.Single().GetProperty("tiles").EnumerateArray().ToArray();
    }

    [Fact]
    public async Task Empty_without_resume_points_is_200_with_no_sections()
    {
        var j = await (await _http.GetAsync("/tv/preview.json")).Json();
        Assert.Empty(j.GetProperty("sections").EnumerateArray());
    }

    [Fact]
    public async Task Tiles_are_newest_first_across_users_and_skip_missing_hidden_and_non_video()
    {
        var s = _app.Service<Store>();
        s.PutResume("kai", "/Videos/old.mp4", 60, 600);
        await Task.Delay(1100);
        s.PutResume("alex", "/Videos/Shows/ep1.mp4", 100, 1500);
        await Task.Delay(1100);
        s.PutResume("local", "/Videos/gone.mp4", 10, 100);          // file does not exist
        s.PutResume("local", "/Videos/song.mp3", 10, 100);          // not a video
        s.PutResume("local", "/Secret Stuff/private.mp4", 10, 100); // hidden root
        s.PutResume("local", "/Nowhere/x.mp4", 10, 100);            // no such root
        await Task.Delay(1100);
        s.PutResume("kai", "/Videos/Shows/ep1.mp4", 900, 1500);     // same file again: one tile, newest wins
        await Task.Delay(1100);
        s.PutResume("kai", "/Videos/Shows/ep2.mkv", 0, 0);          // duration unknown: folder only

        var raw = await (await _http.GetAsync("/tv/preview.json")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("Secret", raw);
        Assert.DoesNotContain("private", raw);

        var t = await Tiles();
        Assert.Equal(["ep2", "ep1", "old"], t.Select(x => x.GetProperty("title").GetString()).ToArray());
        Assert.Equal(["Shows", "Shows · 10 min left", "Videos · 9 min left"], t.Select(x => x.GetProperty("subtitle").GetString()).ToArray());
        var one = t[1];
        Assert.Equal("16by9", one.GetProperty("image_ratio").GetString());
        Assert.True(one.GetProperty("is_playable").GetBoolean());
        var action = JsonDocument.Parse(one.GetProperty("action_data").GetString()!).RootElement;
        Assert.Equal("play", action.GetProperty("a").GetString());
        Assert.Equal("/Videos/Shows/ep1.mp4", action.GetProperty("id").GetString());
        Assert.StartsWith("http://localhost/tv/preview/img?path=" + Q("/Videos/Shows/ep1.mp4"), one.GetProperty("image_url").GetString());
    }

    [Fact]
    public async Task At_most_20_tiles()
    {
        var s = _app.Service<Store>();
        for (var i = 0; i < 25; i++)
        {
            _app.Write($"Videos/bulk/v{i:00}.mp4", "x");
            s.PutResume("kai", $"/Videos/bulk/v{i:00}.mp4", 5, 100);
        }
        Assert.Equal(20, (await Tiles()).Length);
    }

    [Fact]
    public async Task Image_404_for_hidden_non_video_and_missing()
    {
        foreach (var p in new[] { "/Secret Stuff/private.mp4", "/Videos/song.mp3", "/Videos/nope.mp4", "/Videos" })
            Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/tv/preview/img?path=" + Q(p))).StatusCode);
    }

    [FfmpegFact]
    public async Task Image_is_a_444x250_jpeg_and_cached()
    {
        var r = await _http.GetAsync("/tv/preview/img?path=" + Q("/Videos/Shows/ep1.mp4"));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("image/jpeg", r.Content.Headers.ContentType?.MediaType);
        var b = await r.Content.ReadAsByteArrayAsync();
        Assert.True(b.Length is > 0 and < 360 * 1024);
        Assert.Equal((444, 250), JpegSize(b));
        var cached = Directory.GetFiles(Path.Combine(_app.DataDir, "thumbs"), "*.jpg").Length;
        await _http.GetAsync("/tv/preview/img?path=" + Q("/Videos/Shows/ep1.mp4"));
        Assert.Equal(cached, Directory.GetFiles(Path.Combine(_app.DataDir, "thumbs"), "*.jpg").Length);
    }

    private static (int W, int H) JpegSize(byte[] b)
    {
        for (var i = 2; i + 9 < b.Length;)
        {
            if (b[i] != 0xFF) { i++; continue; }
            var m = b[i + 1];
            if (m is 0xC0 or 0xC1 or 0xC2) return ((b[i + 7] << 8) | b[i + 8], (b[i + 5] << 8) | b[i + 6]);
            i += 2 + ((b[i + 2] << 8) | b[i + 3]);
        }
        throw new InvalidOperationException("no SOF");
    }
}

/// <summary>With the PIN gate on the preview needs the device key as ?k=, which the image URLs carry.</summary>
public sealed class PreviewAuthTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("route-prev-").FullName;
    private readonly RouteApp _app;
    private readonly HttpClient _http;

    public PreviewAuthTests()
    {
        var users = Path.Combine(_dir, "users.json");
        var o = new Transit.TransitAuthOptions { UsersPath = users, Secret = "s3cret-s3cret" };
        Assert.True(Transit.TransitAuth.RunCli(["--transit-set-pin", "kai"], new StringReader("4321\n"), TextWriter.Null, TextWriter.Null, o));
        _app = new RouteApp(new() { ["TRANSIT_SECRET"] = "s3cret-s3cret", ["TRANSIT_DEVICE_KEY"] = "devkey", ["TRANSIT_USERS"] = users },
            seed: a => a.Write("Videos/a.mp4", "x"));
        _app.Service<Store>().PutResume("kai", "/Videos/a.mp4", 10, 100);
        _http = _app.CreateClient(new() { HandleCookies = false });
    }

    public void Dispose()
    {
        _app.Dispose();
        try { Directory.Delete(_dir, true); } catch (IOException) { }
    }

    [Fact]
    public async Task Key_is_required_and_carried_into_image_urls()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.GetAsync("/tv/preview.json")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.GetAsync("/tv/preview/img?path=" + Q("/Videos/a.mp4"))).StatusCode);
        var j = await (await _http.GetAsync("/tv/preview.json?k=devkey")).Json();
        var url = j.GetProperty("sections")[0].GetProperty("tiles")[0].GetProperty("image_url").GetString()!;
        Assert.EndsWith("&k=devkey", url);
        Assert.NotEqual(HttpStatusCode.Unauthorized, (await _http.GetAsync(new Uri(url).PathAndQuery)).StatusCode);
    }
}

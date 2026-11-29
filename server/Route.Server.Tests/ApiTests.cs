using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using static Route.Server.Tests.Http;

namespace Route.Server.Tests;

public sealed class ApiTests : IDisposable
{
    private readonly RouteApp _app = new(seed: a =>
    {
        a.Write("Videos/OBS/2026-11-28 20-01-33.mkv", "mkv-bytes");
        a.Write("Videos/OBS/clip.mp4", "0123456789abcdef");
        a.Write("Videos/notes.txt", "hello notes");
        a.Write("Videos/.hidden", "h");
        a.Write("Videos/Sub/deep/Obs Match.TXT", "deep");
        a.Write("Ro/readme.md", "# ro");
        Directory.CreateDirectory(Path.Combine(a.Videos, PathGuard.TrashDir, "zzz"));
    });
    private readonly HttpClient _http;

    public ApiTests() => _http = _app.CreateClient();

    public void Dispose() => _app.Dispose();

    [Fact]
    public async Task Healthz_and_roots()
    {
        var h = await (await _http.GetAsync("/healthz")).Json();
        Assert.True(h.GetProperty("ok").GetBoolean());
        var roots = await (await _http.GetAsync("/api/roots")).Json();
        Assert.Equal(["Videos", "Docs", "Ro"], roots.EnumerateArray().Select(r => r.GetProperty("name").GetString()));
        Assert.False(roots[2].GetProperty("writable").GetBoolean());
        Assert.True(roots[0].GetProperty("total").GetInt64() > 0);
    }

    [Fact]
    public async Task Ls_lists_dirs_first_and_hides_trash_and_dotfiles()
    {
        var top = await (await _http.GetAsync("/api/ls?path=/")).Json();
        Assert.Equal("/", top.GetProperty("path").GetString());
        Assert.All(top.GetProperty("entries").EnumerateArray(), e => Assert.True(e.GetProperty("dir").GetBoolean()));

        var v = await (await _http.GetAsync("/api/ls?path=/Videos")).Json();
        var names = v.GetProperty("entries").EnumerateArray().Select(e => e.GetProperty("name").GetString()!).ToArray();
        Assert.Equal(["OBS", "Sub", "notes.txt"], names);
        var withHidden = await (await _http.GetAsync("/api/ls?path=/Videos&hidden=1")).Json();
        Assert.Contains(withHidden.GetProperty("entries").EnumerateArray(), e => e.GetProperty("name").GetString() == ".hidden");
        Assert.DoesNotContain(withHidden.GetProperty("entries").EnumerateArray(), e => e.GetProperty("name").GetString() == PathGuard.TrashDir);

        var obs = await (await _http.GetAsync("/api/ls?path=" + Q("/Videos/OBS") + "&sort=size&order=desc")).Json();
        var first = obs.GetProperty("entries")[0];
        Assert.Equal("clip.mp4", first.GetProperty("name").GetString());
        Assert.Equal("/Videos/OBS/clip.mp4", first.GetProperty("path").GetString());
        Assert.Equal("video", first.GetProperty("kind").GetString());
        Assert.Equal("mp4", first.GetProperty("ext").GetString());
        Assert.Equal(16, first.GetProperty("size").GetInt64());
        Assert.EndsWith("Z", first.GetProperty("mtime").GetString());
    }

    [Theory]
    [InlineData("/Videos/../Ro", 400)]
    [InlineData("/Videos/.route-trash", 403)]
    [InlineData("/Nope", 404)]
    [InlineData("/Videos/notes.txt", 400)]
    [InlineData("/Videos/missing", 404)]
    public async Task Ls_errors_are_json(string path, int status)
    {
        var r = await _http.GetAsync("/api/ls?path=" + Q(path));
        Assert.Equal(status, (int)r.StatusCode);
        var body = await r.Json();
        Assert.False(string.IsNullOrEmpty(body.GetProperty("error").GetString()));
        Assert.False(string.IsNullOrEmpty(body.GetProperty("message").GetString()));
    }

    [Fact]
    public async Task Search_is_recursive_and_case_insensitive()
    {
        var r = await (await _http.GetAsync("/api/search?path=/Videos&q=obs")).Json();
        var paths = r.GetProperty("entries").EnumerateArray().Select(e => e.GetProperty("path").GetString()).ToHashSet();
        Assert.Contains("/Videos/OBS", paths);
        Assert.Contains("/Videos/Sub/deep/Obs Match.TXT", paths);
        Assert.False(r.GetProperty("truncated").GetBoolean());
        var lim = await (await _http.GetAsync("/api/search?path=/&q=o&limit=1")).Json();
        Assert.Single(lim.GetProperty("entries").EnumerateArray());
        Assert.True(lim.GetProperty("truncated").GetBoolean());
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.GetAsync("/api/search?path=/Videos")).StatusCode);
    }

    [Fact]
    public async Task File_supports_range_etag_and_download()
    {
        var url = "/api/file?path=" + Q("/Videos/OBS/clip.mp4");
        var full = await _http.GetAsync(url);
        Assert.Equal("video/mp4", full.Content.Headers.ContentType!.MediaType);
        Assert.Equal("bytes", full.Headers.AcceptRanges.ToString());
        var etag = full.Headers.ETag!;
        Assert.NotNull(full.Content.Headers.LastModified);

        var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.Range = new RangeHeaderValue(4, 7);
        var part = await _http.SendAsync(req);
        Assert.Equal(HttpStatusCode.PartialContent, part.StatusCode);
        Assert.Equal("4567", await part.Content.ReadAsStringAsync());
        Assert.Equal(16, part.Content.Headers.ContentRange!.Length);

        var cond = new HttpRequestMessage(HttpMethod.Get, url);
        cond.Headers.IfNoneMatch.Add(etag);
        Assert.Equal(HttpStatusCode.NotModified, (await _http.SendAsync(cond)).StatusCode);

        var dl = await _http.GetAsync(url + "&download=1");
        Assert.Equal("attachment", dl.Content.Headers.ContentDisposition!.DispositionType);
        Assert.Equal("clip.mp4", dl.Content.Headers.ContentDisposition.FileNameStar ?? dl.Content.Headers.ContentDisposition.FileName);

        var mkv = await _http.GetAsync("/api/file?path=" + Q("/Videos/OBS/2026-11-28 20-01-33.mkv"));
        Assert.Equal("video/x-matroska", mkv.Content.Headers.ContentType!.MediaType);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.GetAsync("/api/file?path=/Videos/OBS")).StatusCode);
    }

    [Fact]
    public async Task Zip_streams_files_and_folders()
    {
        var r = await _http.GetAsync("/api/zip?path=" + Q("/Videos/OBS") + "&path=" + Q("/Videos/notes.txt"));
        Assert.Equal("application/zip", r.Content.Headers.ContentType!.MediaType);
        using var zip = new System.IO.Compression.ZipArchive(new MemoryStream(await r.Content.ReadAsByteArrayAsync()));
        Assert.Equal(["OBS/", "OBS/2026-11-28 20-01-33.mkv", "OBS/clip.mp4", "notes.txt"], zip.Entries.Select(e => e.FullName));
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/zip?path=/Videos/none")).StatusCode);
    }

    [Fact]
    public async Task Ops_round_trip_with_trash()
    {
        Assert.Equal("/Docs/New", (await (await _http.Post("/api/ops", new { op = "mkdir", path = "/Docs/New" })).Json()).GetProperty("path").GetString());
        var copy = await (await _http.Post("/api/ops", new { op = "copy", paths = new[] { "/Videos/notes.txt" }, to = "/Docs/New", conflict = "fail" })).Json();
        Assert.Equal(["/Docs/New/notes.txt"], copy.Strings("done"));

        var conflict = await _http.Post("/api/ops", new { op = "copy", paths = new[] { "/Videos/notes.txt" }, to = "/Docs/New", conflict = "fail" });
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        Assert.Equal(["/Docs/New/notes.txt"], (await conflict.Json()).Strings("conflicts"));

        var renamed = await (await _http.Post("/api/ops", new { op = "copy", paths = new[] { "/Videos/notes.txt" }, to = "/Docs/New", conflict = "rename" })).Json();
        Assert.Equal(["/Docs/New/notes (1).txt"], renamed.Strings("done"));

        Assert.Equal("/Docs/New/n.txt", (await (await _http.Post("/api/ops", new { op = "rename", path = "/Docs/New/notes.txt", name = "n.txt" })).Json()).GetProperty("path").GetString());
        var moved = await (await _http.Post("/api/ops", new { op = "move", paths = new[] { "/Docs/New/n.txt" }, to = "/Videos", conflict = "fail" })).Json();
        Assert.Equal(["/Videos/n.txt"], moved.Strings("done"));
        Assert.False(File.Exists(_app.Host("Docs/New/n.txt")));

        await _http.Post("/api/ops", new { op = "write", path = "/Videos/n.txt", text = "edited" });
        Assert.Equal("edited", File.ReadAllText(_app.Host("Videos/n.txt")));

        var del = await _http.Post("/api/ops", new { op = "delete", paths = new[] { "/Videos/n.txt" } });
        Assert.Equal(HttpStatusCode.OK, del.StatusCode);
        var trash = await (await _http.GetAsync("/api/trash")).Json();
        var item = trash.EnumerateArray().Single();
        Assert.Equal("/Videos/n.txt", item.GetProperty("originalPath").GetString());
        Assert.Equal(6, item.GetProperty("size").GetInt64());

        var restored = await (await _http.Post("/api/trash/restore", new { ids = new[] { item.GetProperty("id").GetString() }, conflict = "rename" })).Json();
        Assert.Equal(["/Videos/n.txt"], restored.Strings("done"));

        await _http.Post("/api/ops", new { op = "delete", paths = new[] { "/Videos/n.txt" } });
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PostAsync("/api/trash/purge", null)).StatusCode);
        Assert.Empty((await (await _http.GetAsync("/api/trash")).Json()).EnumerateArray());
    }

    [Fact]
    public async Task Ops_refuse_read_only_roots_bad_names_and_unknown_ops()
    {
        Assert.Equal(HttpStatusCode.Forbidden, (await _http.Post("/api/ops", new { op = "mkdir", path = "/Ro/x" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await _http.Post("/api/ops", new { op = "delete", paths = new[] { "/Ro/readme.md" } })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.Post("/api/ops", new { op = "rename", path = "/Videos/notes.txt", name = "../x" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.Post("/api/ops", new { op = "explode" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.Post("/api/ops", new { op = "copy", paths = new[] { "/Videos/notes.txt" }, to = "/Docs", conflict = "merge" })).StatusCode);
    }

    [Fact]
    public async Task Upload_in_three_chunks_with_resume()
    {
        var data = Enumerable.Range(0, 3000).Select(i => (byte)(i * 7)).ToArray();
        var init = await (await _http.Post("/api/upload/init", new { dir = "/Docs", name = "up.bin", size = data.Length, conflict = "rename" })).Json();
        var id = init.GetProperty("id").GetString()!;
        Assert.Equal(0, init.GetProperty("offset").GetInt64());

        async Task<HttpResponseMessage> Put(long offset, int from, int len) =>
            await _http.PutAsync($"/api/upload/{id}?offset={offset}", new ByteArrayContent(data, from, len));

        Assert.Equal(1000, (await (await Put(0, 0, 1000)).Json()).GetProperty("offset").GetInt64());
        // Wrong offset: 409 with the server's offset.
        var wrong = await Put(0, 0, 1000);
        Assert.Equal(HttpStatusCode.Conflict, wrong.StatusCode);
        Assert.Equal(1000, (await wrong.Json()).GetProperty("offset").GetInt64());

        // Resume: init again with the same dir+name+size returns the same id and offset.
        var again = await (await _http.Post("/api/upload/init", new { dir = "/Docs", name = "up.bin", size = data.Length })).Json();
        Assert.Equal(id, again.GetProperty("id").GetString());
        Assert.Equal(1000, again.GetProperty("offset").GetInt64());

        Assert.Equal(2000, (await (await Put(1000, 1000, 1000)).Json()).GetProperty("offset").GetInt64());
        Assert.Equal(HttpStatusCode.Conflict, (await _http.PostAsync($"/api/upload/{id}/finish", null)).StatusCode); // incomplete
        Assert.Equal(3000, (await (await Put(2000, 2000, 1000)).Json()).GetProperty("offset").GetInt64());
        var done = await (await _http.PostAsync($"/api/upload/{id}/finish", null)).Json();
        Assert.Equal("/Docs/up.bin", done.GetProperty("path").GetString());
        Assert.Equal(data, File.ReadAllBytes(_app.Host("Docs/up.bin")));
        Assert.Empty(Directory.GetFiles(Path.Combine(_app.DataDir, "uploads")));

        // Same name again with rename -> "up (1).bin"; with fail -> 409 at init.
        var second = await (await _http.Post("/api/upload/init", new { dir = "/Docs", name = "up.bin", size = 1, conflict = "rename" })).Json();
        var sid = second.GetProperty("id").GetString();
        await _http.PutAsync($"/api/upload/{sid}?offset=0", new ByteArrayContent([42]));
        Assert.Equal("/Docs/up (1).bin", (await (await _http.PostAsync($"/api/upload/{sid}/finish", null)).Json()).GetProperty("path").GetString());
        Assert.Equal(HttpStatusCode.Conflict, (await _http.Post("/api/upload/init", new { dir = "/Docs", name = "up.bin", size = 1, conflict = "fail" })).StatusCode);
    }

    [Fact]
    public async Task Upload_overwrite_trashes_the_old_file_and_cancel_removes_the_partial()
    {
        File.WriteAllText(_app.Host("Docs/x.txt"), "old");
        var id = (await (await _http.Post("/api/upload/init", new { dir = "/Docs", name = "x.txt", size = 3, conflict = "overwrite" })).Json()).GetProperty("id").GetString();
        await _http.PutAsync($"/api/upload/{id}?offset=0", new ByteArrayContent("new"u8.ToArray()));
        Assert.Equal("/Docs/x.txt", (await (await _http.PostAsync($"/api/upload/{id}/finish", null)).Json()).GetProperty("path").GetString());
        Assert.Equal("new", File.ReadAllText(_app.Host("Docs/x.txt")));
        Assert.Single((await (await _http.GetAsync("/api/trash")).Json()).EnumerateArray());

        var c = (await (await _http.Post("/api/upload/init", new { dir = "/Docs", name = "c.txt", size = 10 })).Json()).GetProperty("id").GetString();
        await _http.PutAsync($"/api/upload/{c}?offset=0", new ByteArrayContent(new byte[4]));
        Assert.Equal(HttpStatusCode.NoContent, (await _http.DeleteAsync($"/api/upload/{c}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.PutAsync($"/api/upload/{c}?offset=4", new ByteArrayContent(new byte[1]))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await _http.Post("/api/upload/init", new { dir = "/Ro", name = "a", size = 1 })).StatusCode);
        // Too many bytes for the declared size.
        var s = (await (await _http.Post("/api/upload/init", new { dir = "/Docs", name = "s.txt", size = 2 })).Json()).GetProperty("id").GetString();
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsync($"/api/upload/{s}?offset=0", new ByteArrayContent(new byte[3]))).StatusCode);
        Assert.Equal(0, (await (await _http.Post("/api/upload/init", new { dir = "/Docs", name = "s.txt", size = 2 })).Json()).GetProperty("offset").GetInt64());
    }

    [Fact]
    public void Stale_uploads_are_cleaned_after_24_hours()
    {
        var uploads = _app.Service<Uploads>();
        var started = uploads.Init("local", new UploadInit("/Docs", "old.bin", 10, null));
        var part = Path.Combine(_app.DataDir, "uploads", started.Id + ".part");
        File.SetLastWriteTimeUtc(part, DateTime.UtcNow.AddHours(-25));
        File.WriteAllText(Path.Combine(_app.DataDir, "uploads", "stray.part"), "x");
        File.SetLastWriteTimeUtc(Path.Combine(_app.DataDir, "uploads", "stray.part"), DateTime.UtcNow.AddHours(-25));
        Assert.Equal(2, uploads.Cleanup(DateTime.UtcNow));
        Assert.False(File.Exists(part));
    }

    [Fact]
    public async Task Resume_is_per_user_and_cleared_at_95_percent()
    {
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/resume?path=" + Q("/Videos/OBS/clip.mp4"))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PutAsync("/api/resume", JsonBody(new { path = "/Videos/OBS/clip.mp4", position = 30.5, duration = 100 }))).StatusCode);
        var r = await (await _http.GetAsync("/api/resume?path=" + Q("/Videos/OBS/clip.mp4"))).Json();
        Assert.Equal(30.5, r.GetProperty("position").GetDouble());
        Assert.Equal(100, r.GetProperty("duration").GetDouble());
        Assert.EndsWith("Z", r.GetProperty("updated").GetString());

        var store = _app.Service<Store>();
        Assert.NotNull(store.GetResume("local", "/Videos/OBS/clip.mp4"));
        Assert.Null(store.GetResume("kaiman", "/Videos/OBS/clip.mp4"));

        await _http.PutAsync("/api/resume", JsonBody(new { path = "/Videos/OBS/clip.mp4", position = 96, duration = 100 }));
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/resume?path=" + Q("/Videos/OBS/clip.mp4"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsync("/api/resume", JsonBody(new { path = "/Videos", position = 1, duration = 2 }))).StatusCode);
    }

    [Fact]
    public async Task State_blobs_use_an_allowlist()
    {
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/state/settings")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PutAsync("/api/state/settings", new StringContent("{\"sort\":\"date\"}", Encoding.UTF8, "application/json"))).StatusCode);
        Assert.Equal("{\"sort\":\"date\"}", await (await _http.GetAsync("/api/state/settings")).Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsync("/api/state/other", new StringContent("{}"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsync("/api/state/view", new StringContent("not json"))).StatusCode);
    }

    [Fact]
    public async Task Gate_off_without_a_secret_lets_everything_in()
    {
        var s = await (await _http.GetAsync("/api/auth/state")).Json();
        Assert.False(s.GetProperty("required").GetBoolean());
        Assert.False(s.GetProperty("signedIn").GetBoolean());
        Assert.False(s.GetProperty("device").GetBoolean());
        Assert.Equal(0, (await (await _http.GetAsync("/api/auth/users")).Json()).GetArrayLength());
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("/api/roots")).StatusCode);
    }

    [Fact]
    public async Task Cors_answers_the_tizen_origin_with_credentials_and_exposes_range_headers()
    {
        var pre = new HttpRequestMessage(HttpMethod.Options, "/api/ls?path=/");
        pre.Headers.Add("Origin", "null");
        pre.Headers.Add("Access-Control-Request-Method", "GET");
        pre.Headers.Add("Access-Control-Request-Headers", "x-transit-device,range");
        var res = await _http.SendAsync(pre);
        Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        Assert.Equal("null", res.Headers.GetValues("Access-Control-Allow-Origin").Single());
        Assert.Equal("true", res.Headers.GetValues("Access-Control-Allow-Credentials").Single());
        Assert.Contains("x-transit-device", res.Headers.GetValues("Access-Control-Allow-Headers").Single(), StringComparison.OrdinalIgnoreCase);

        var get = new HttpRequestMessage(HttpMethod.Get, "/api/file?path=" + Q("/Videos/notes.txt"));
        get.Headers.Add("Origin", "file://");
        var g = await _http.SendAsync(get);
        Assert.Contains("Content-Range", g.Headers.GetValues("Access-Control-Expose-Headers").Single());

        var evil = new HttpRequestMessage(HttpMethod.Get, "/api/roots");
        evil.Headers.Add("Origin", "https://evil.example");
        Assert.False((await _http.SendAsync(evil)).Headers.Contains("Access-Control-Allow-Origin"));
    }

    [Fact]
    public async Task Spa_fallback_skips_api_and_tv()
    {
        Assert.Contains("route-index", await (await _http.GetAsync("/browse/Videos")).Content.ReadAsStringAsync());
        var api = await _http.GetAsync("/api/nope");
        Assert.Equal(HttpStatusCode.NotFound, api.StatusCode);
        Assert.Equal("not_found", (await api.Json()).GetProperty("error").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/tv/nothing.js")).StatusCode);
    }

    private static StringContent JsonBody(object o) => new(JsonSerializer.Serialize(o), Encoding.UTF8, "application/json");
}

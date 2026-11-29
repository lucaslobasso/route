using System.Net;
using System.Net.Http.Json;
using Transit;
using static Route.Server.Tests.Http;

namespace Route.Server.Tests;

public class HiddenRootParsingTests
{
    private static string Abs(string p) => OperatingSystem.IsWindows() ? "C:" + p : p;

    [Fact]
    public void Flags_combine_in_any_order_and_names_keep_inner_spaces()
    {
        var raw = $"Videos={Abs("/roots/Videos")};Internal={Abs("/roots/Internal")}:hidden;Archive={Abs("/roots/Archive")}:ro:hidden;" +
                  $"Old={Abs("/roots/Old")}:hidden:ro;NAS Videos={Abs("/roots/NAS Videos")}:rw";
        var roots = RouteSettings.ParseRoots(raw);
        Assert.Equal(["Videos", "Internal", "Archive", "Old", "NAS Videos"], roots.Select(r => r.Name));
        Assert.Equal([false, true, true, true, false], roots.Select(r => r.Hidden));
        Assert.Equal([false, false, true, true, false], roots.Select(r => r.ReadOnly));
        Assert.EndsWith("NAS Videos", roots[4].Path);
    }

    [Fact]
    public void Yaml_folded_block_form_is_trimmed_and_empty_entries_ignored()
    {
        // What a YAML folded block (>) in personal-arr's compose.override.yaml delivers: a space (or newline) after each ';' and a trailing ';'.
        var raw = $"Videos={Abs("/roots/Videos")}; Pictures={Abs("/roots/Pictures")};\n NAS Videos = {Abs("/roots/NAS Videos")} ;  ; " +
                  $"Internal={Abs("/roots/Internal")} : hidden ;\n";
        var roots = RouteSettings.ParseRoots(raw);
        Assert.Equal(["Videos", "Pictures", "NAS Videos", "Internal"], roots.Select(r => r.Name));
        Assert.EndsWith("NAS Videos", roots[2].Path);
        Assert.False(roots[2].Path.EndsWith(' '));
        Assert.True(roots[3].Hidden);
        Assert.EndsWith("Internal", roots[3].Path);
    }

    [Theory]
    [InlineData("A:B=/x")]
    [InlineData("A\\B=/x")]
    [InlineData("A\tB=/x")]
    [InlineData("Secret=/x:hidden;secret=/y")]
    public void Bad_root_names_are_refused(string raw)
    {
        if (OperatingSystem.IsWindows()) raw = raw.Replace("=/", "=C:/");
        Assert.Throws<InvalidOperationException>(() => RouteSettings.ParseRoots(raw));
    }

    [Fact]
    public void Windows_drive_paths_still_parse_with_flags()
    {
        if (!OperatingSystem.IsWindows()) return;
        var roots = RouteSettings.ParseRoots(@"S=D:\secret:ro:hidden");
        Assert.Equal(@"D:\secret", roots[0].Path);
        Assert.True(roots[0].Hidden && roots[0].ReadOnly);
    }
}

/// <summary>Hidden sources with the PIN gate off (user "local").</summary>
public sealed class HiddenApiTests : IDisposable
{
    private readonly RouteApp _app = new(seed: a =>
    {
        a.Write("Secret Stuff/photo.jpg", "not really a jpeg");
        a.Write("Secret Stuff/notes.txt", "secret notes");
        a.Write("Secret Stuff/clip.mp4", "fake");
        a.Write("Secret Stuff/sub/deep.txt", "deep secret");
        a.Write("Videos/public.txt", "public");
    });
    private readonly HttpClient _http;
    private readonly Hidden _hidden;

    public HiddenApiTests()
    {
        _http = _app.CreateClient();
        _hidden = _app.Service<Hidden>();
        _hidden.Iterations = 1000;
    }

    public void Dispose() => _app.Dispose();

    private async Task<string> SetAndUnlock(string pin = "2468")
    {
        var put = await _http.PutAsJsonAsync("/api/hidden/pin", new { pin });
        Assert.Equal(HttpStatusCode.NoContent, put.StatusCode);
        return await Unlock(pin);
    }

    private async Task<string> Unlock(string pin)
    {
        var res = await _http.Post("/api/hidden/unlock", new { pin });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var j = await res.Json();
        Assert.Equal(300, j.GetProperty("idleSeconds").GetInt32());
        return j.GetProperty("token").GetString()!;
    }

    private static HttpRequestMessage Req(HttpMethod m, string url, string? token = null, object? body = null)
    {
        var r = new HttpRequestMessage(m, url);
        if (token is not null) r.Headers.Add(Hidden.Header, token);
        if (body is not null) r.Content = JsonContent.Create(body);
        return r;
    }

    private Task<HttpResponseMessage> Send(HttpMethod m, string url, string? token = null, object? body = null) => _http.SendAsync(Req(m, url, token, body));

    [Fact]
    public async Task State_reports_available_pin_and_unlock()
    {
        var s = await (await _http.GetAsync("/api/hidden/state")).Json();
        Assert.True(s.GetProperty("available").GetBoolean());
        Assert.False(s.GetProperty("pinSet").GetBoolean());
        Assert.False(s.GetProperty("unlocked").GetBoolean());
        var token = await SetAndUnlock();
        var s2 = await (await Send(HttpMethod.Get, "/api/hidden/state", token)).Json();
        Assert.True(s2.GetProperty("pinSet").GetBoolean());
        Assert.True(s2.GetProperty("unlocked").GetBoolean());
    }

    [Fact]
    public async Task Hidden_root_is_absent_from_roots_ls_search_and_trash()
    {
        var token = await SetAndUnlock();
        var roots = await (await _http.GetAsync("/api/roots")).Json();
        Assert.DoesNotContain("Secret Stuff", roots.EnumerateArray().Select(r => r.GetProperty("name").GetString()));
        var ls = await (await _http.GetAsync("/api/ls?path=/")).Json();
        Assert.DoesNotContain("Secret Stuff", ls.GetProperty("entries").EnumerateArray().Select(e => e.GetProperty("name").GetString()));
        // Even with a token, "/" never lists or searches hidden roots.
        var lsT = await (await Send(HttpMethod.Get, "/api/ls?path=/", token)).Json();
        Assert.Equal(["Videos", "Docs", "Ro"], lsT.GetProperty("entries").EnumerateArray().Select(e => e.GetProperty("name").GetString()));
        var search = await (await Send(HttpMethod.Get, "/api/search?path=/&q=secret", token)).Json();
        Assert.Empty(search.GetProperty("entries").EnumerateArray());
        var notes = await (await Send(HttpMethod.Get, "/api/search?path=/&q=notes", token)).Json();
        Assert.Empty(notes.GetProperty("entries").EnumerateArray());

        // Trash a hidden file: it is in /api/hidden/trash only.
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "/api/ops", token, new { op = "delete", paths = new[] { "/Secret Stuff/notes.txt" } })).StatusCode);
        Assert.Empty((await (await _http.GetAsync("/api/trash")).Json()).EnumerateArray());
        Assert.Empty((await (await Send(HttpMethod.Get, "/api/trash", token)).Json()).EnumerateArray());
        var ht = await (await Send(HttpMethod.Get, "/api/hidden/trash", token)).Json();
        var id = ht.EnumerateArray().Single().GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.NotFound, (await _http.GetAsync("/api/hidden/trash")).StatusCode);
        // The normal restore / purge treat a hidden id as unknown.
        var r = await (await _http.Post("/api/trash/restore", new { ids = new[] { id } })).Json();
        Assert.Equal([id], r.Strings("skipped"));
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PostAsync("/api/trash/purge", null)).StatusCode);
        Assert.Single((await (await Send(HttpMethod.Get, "/api/hidden/trash", token)).Json()).EnumerateArray());
        Assert.Equal(HttpStatusCode.NotFound, (await _http.Post("/api/hidden/trash/restore", new { ids = new[] { id } })).StatusCode);
        var restored = await (await Send(HttpMethod.Post, "/api/hidden/trash/restore", token, new { ids = new[] { id } })).Json();
        Assert.Equal(["/Secret Stuff/notes.txt"], restored.Strings("done"));
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, "/api/ops", token, new { op = "delete", paths = new[] { "/Secret Stuff/notes.txt" } })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.PostAsync("/api/hidden/trash/purge", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send(HttpMethod.Post, "/api/hidden/trash/purge", token)).StatusCode);
        Assert.Empty((await (await Send(HttpMethod.Get, "/api/hidden/trash", token)).Json()).EnumerateArray());
    }

    public static TheoryData<string, string, string?> Endpoints() => new()
    {
        { "GET", "/api/ls?path=/Secret%20Stuff", null },
        { "GET", "/api/ls?path=/Secret%20Stuff/sub", null },
        { "GET", "/api/search?path=/Secret%20Stuff&q=deep", null },
        { "GET", "/api/file?path=/Secret%20Stuff/notes.txt", null },
        { "HEAD", "/api/file?path=/Secret%20Stuff/notes.txt", null },
        { "GET", "/api/thumb?path=/Secret%20Stuff/photo.jpg", null },
        { "GET", "/api/sprite?path=/Secret%20Stuff/clip.mp4", null },
        { "GET", "/api/sprite.jpg?path=/Secret%20Stuff/clip.mp4", null },
        { "GET", "/api/probe?path=/Secret%20Stuff/clip.mp4", null },
        { "GET", "/api/stream?path=/Secret%20Stuff/clip.mp4", null },
        { "GET", "/api/zip?path=/Secret%20Stuff/notes.txt", null },
        { "GET", "/api/zip?path=/Videos/public.txt&path=/Secret%20Stuff/notes.txt", null },
        { "GET", "/api/resume?path=/Secret%20Stuff/clip.mp4", null },
        { "PUT", "/api/resume", """{"path":"/Secret Stuff/clip.mp4","position":3,"duration":10}""" },
        { "POST", "/api/ops", """{"op":"mkdir","path":"/Secret Stuff/new"}""" },
        { "POST", "/api/ops", """{"op":"rename","path":"/Secret Stuff/notes.txt","name":"x.txt"}""" },
        { "POST", "/api/ops", """{"op":"write","path":"/Secret Stuff/notes.txt","text":"x"}""" },
        { "POST", "/api/ops", """{"op":"delete","paths":["/Secret Stuff/notes.txt"]}""" },
        { "POST", "/api/ops", """{"op":"move","paths":["/Secret Stuff/notes.txt"],"to":"/Videos","conflict":"rename"}""" },
        { "POST", "/api/ops", """{"op":"copy","paths":["/Secret Stuff/notes.txt"],"to":"/Videos","conflict":"rename"}""" },
        { "POST", "/api/ops", """{"op":"copy","paths":["/Videos/public.txt"],"to":"/Secret Stuff","conflict":"rename"}""" },
        { "POST", "/api/ops", """{"op":"move","paths":["/Videos/public.txt"],"to":"/Secret Stuff/sub","conflict":"rename"}""" },
        { "POST", "/api/trim", """{"path":"/Secret Stuff/clip.mp4","start":0,"end":1}""" },
        { "POST", "/api/rotate", """{"path":"/Secret Stuff/photo.jpg","degrees":90}""" },
        { "POST", "/api/upload/init", """{"dir":"/Secret Stuff","name":"up.txt","size":3}""" },
        { "GET", "/api/hidden/roots", null },
        { "GET", "/api/hidden/trash", null },
        { "POST", "/api/hidden/trash/restore", """{"ids":["abc"]}""" },
        { "POST", "/api/hidden/trash/purge", null },
    };

    [Theory]
    [MemberData(nameof(Endpoints))]
    public async Task Every_endpoint_answers_404_without_a_token(string method, string url, string? body)
    {
        var bogus = new[] { (string?)null, "not-a-token" };
        foreach (var token in bogus)
        {
            var req = new HttpRequestMessage(new HttpMethod(method), url);
            if (token is not null) req.Headers.Add(Hidden.Header, token);
            if (body is not null) req.Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json");
            var res = await _http.SendAsync(req);
            Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        }
        Assert.True(File.Exists(_app.Host("Secret Stuff/notes.txt")));
        Assert.True(File.Exists(_app.Host("Videos/public.txt")));
        Assert.False(Directory.Exists(_app.Host("Secret Stuff/new")));
    }

    [Fact]
    public async Task Uploads_into_a_hidden_root_need_the_token_on_every_step()
    {
        var token = await SetAndUnlock();
        var init = await (await Send(HttpMethod.Post, "/api/upload/init", token, new { dir = "/Secret Stuff", name = "up.txt", size = 3 })).Json();
        var id = init.GetProperty("id").GetString()!;
        var put = new HttpRequestMessage(HttpMethod.Put, $"/api/upload/{id}?offset=0") { Content = new ByteArrayContent("abc"u8.ToArray()) };
        Assert.Equal(HttpStatusCode.NotFound, (await _http.SendAsync(put)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.PostAsync($"/api/upload/{id}/finish", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _http.DeleteAsync($"/api/upload/{id}")).StatusCode);
        var put2 = new HttpRequestMessage(HttpMethod.Put, $"/api/upload/{id}?offset=0") { Content = new ByteArrayContent("abc"u8.ToArray()) };
        put2.Headers.Add(Hidden.Header, token);
        Assert.Equal(HttpStatusCode.OK, (await _http.SendAsync(put2)).StatusCode);
        var done = await (await Send(HttpMethod.Post, $"/api/upload/{id}/finish", token)).Json();
        Assert.Equal("/Secret Stuff/up.txt", done.GetProperty("path").GetString());
        Assert.Equal("abc", File.ReadAllText(_app.Host("Secret Stuff/up.txt")));
    }

    [Fact]
    public async Task Token_works_as_header_and_as_ht_query_and_responses_are_no_store()
    {
        var token = await SetAndUnlock();
        var ls = await (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", token)).Json();
        Assert.Contains("/Secret Stuff/notes.txt", ls.GetProperty("entries").EnumerateArray().Select(e => e.GetProperty("path").GetString()));
        var file = await _http.GetAsync($"/api/file?path={Q("/Secret Stuff/notes.txt")}&ht={Uri.EscapeDataString(token)}");
        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        Assert.Equal("secret notes", await file.Content.ReadAsStringAsync());
        Assert.Contains("no-store", file.Headers.CacheControl!.ToString());
        var roots = await (await Send(HttpMethod.Get, "/api/hidden/roots", token)).Json();
        Assert.Equal(["Secret Stuff"], roots.EnumerateArray().Select(r => r.GetProperty("name").GetString()));
        var zip = await _http.GetAsync($"/api/zip?path={Q("/Secret Stuff/sub")}&ht={Uri.EscapeDataString(token)}");
        Assert.Equal(HttpStatusCode.OK, zip.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send(HttpMethod.Put, "/api/resume", token, new { path = "/Secret Stuff/clip.mp4", position = 3, duration = 10 })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, $"/api/resume?path={Q("/Secret Stuff/clip.mp4")}", token)).StatusCode);
    }

    [Fact]
    public async Task Move_between_hidden_and_normal_roots_needs_the_token()
    {
        var token = await SetAndUnlock();
        var body = new { op = "move", paths = new[] { "/Secret Stuff/notes.txt" }, to = "/Videos", conflict = "rename" };
        Assert.Equal(HttpStatusCode.NotFound, (await _http.Post("/api/ops", body)).StatusCode);
        var moved = await (await Send(HttpMethod.Post, "/api/ops", token, body)).Json();
        Assert.Equal(["/Videos/notes.txt"], moved.Strings("done"));
        var back = await (await Send(HttpMethod.Post, "/api/ops", token, new { op = "move", paths = new[] { "/Videos/notes.txt" }, to = "/Secret Stuff/sub", conflict = "rename" })).Json();
        Assert.Equal(["/Secret Stuff/sub/notes.txt"], back.Strings("done"));
    }

    [Fact]
    public async Task Lock_invalidates_the_token()
    {
        var token = await SetAndUnlock();
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", token)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send(HttpMethod.Post, "/api/hidden/lock", token)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", token)).StatusCode);
    }

    [Fact]
    public async Task Token_expires_after_15_idle_minutes_and_use_keeps_it_alive()
    {
        var now = DateTimeOffset.UtcNow;
        _hidden.Clock = () => now;
        var token = await SetAndUnlock();
        for (var i = 0; i < 3; i++)
        {
            now += TimeSpan.FromMinutes(14); // 42 minutes in total, but never 15 idle
            Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", token)).StatusCode);
        }
        now += TimeSpan.FromMinutes(15);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", token)).StatusCode);
    }

    [Fact]
    public async Task Five_wrong_pins_lock_out_for_a_minute()
    {
        var now = DateTimeOffset.UtcNow;
        _hidden.Clock = () => now;
        await SetAndUnlock("2468");
        for (var i = 0; i < 4; i++)
            Assert.Equal(HttpStatusCode.Unauthorized, (await _http.Post("/api/hidden/unlock", new { pin = "0000" })).StatusCode);
        var locked = await _http.Post("/api/hidden/unlock", new { pin = "0000" });
        Assert.Equal((HttpStatusCode)423, locked.StatusCode);
        Assert.Equal(60, (await locked.Json()).GetProperty("retryAfter").GetInt32());
        Assert.Equal((HttpStatusCode)423, (await _http.Post("/api/hidden/unlock", new { pin = "2468" })).StatusCode); // even the right PIN
        now += TimeSpan.FromSeconds(61);
        await Unlock("2468");
    }

    [Fact]
    public async Task Pin_set_and_change_rules()
    {
        Assert.Equal(HttpStatusCode.Conflict, (await _http.Post("/api/hidden/unlock", new { pin = "2468" })).StatusCode);
        Assert.Equal("pin_not_set", (await (await _http.Post("/api/hidden/unlock", new { pin = "2468" })).Json()).GetProperty("error").GetString());
        foreach (var bad in new[] { "123", "123456789", "12a4", "" })
            Assert.Equal(HttpStatusCode.BadRequest, (await _http.PutAsJsonAsync("/api/hidden/pin", new { pin = bad })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PutAsJsonAsync("/api/hidden/pin", new { pin = "2468" })).StatusCode);
        // Changing needs the current PIN.
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.PutAsJsonAsync("/api/hidden/pin", new { pin = "13579" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.PutAsJsonAsync("/api/hidden/pin", new { current = "1111", pin = "13579" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PutAsJsonAsync("/api/hidden/pin", new { current = "2468", pin = "13579" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.Post("/api/hidden/unlock", new { pin = "2468" })).StatusCode);
        await Unlock("13579");
    }
}

/// <summary>Hidden sources with the PIN gate on: per-user PINs, token binding, device sessions.</summary>
public sealed class HiddenAuthTests : IDisposable
{
    private const string Secret = "test-secret-for-route", DeviceKey = "test-device-key";
    private readonly string _users = Path.Combine(Directory.CreateTempSubdirectory("route-users-").FullName, "users.json");
    private readonly RouteApp _app;
    private readonly HttpClient _http;

    public HiddenAuthTests()
    {
        AddUser("kai", "4321");
        AddUser("mia", "8765");
        _app = new RouteApp(new()
        {
            ["TRANSIT_SECRET"] = Secret,
            ["TRANSIT_DEVICE_KEY"] = DeviceKey,
            ["TRANSIT_USERS"] = _users,
        }, seed: a => a.Write("Secret Stuff/notes.txt", "secret"));
        _http = _app.CreateClient(new() { HandleCookies = false });
        _app.Service<Hidden>().Iterations = 1000;
    }

    private void AddUser(string name, string pin)
    {
        var o = new TransitAuthOptions { UsersPath = _users, Secret = Secret };
        Assert.True(TransitAuth.RunCli(["--transit-set-pin", name], new StringReader(pin + "\n"), TextWriter.Null, TextWriter.Null, o));
    }

    public void Dispose()
    {
        _app.Dispose();
        try { Directory.Delete(Path.GetDirectoryName(_users)!, true); } catch (IOException) { }
    }

    private async Task<string> Login(string name, string pin)
    {
        var res = await _http.Post("/api/auth/login", new { name, pin });
        Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        return res.Headers.GetValues("Set-Cookie").Single().Split(';')[0];
    }

    private Task<HttpResponseMessage> Send(HttpMethod m, string url, string? cookie = null, bool device = false, string? token = null, object? body = null)
    {
        var r = new HttpRequestMessage(m, url);
        if (cookie is not null) r.Headers.Add("Cookie", cookie);
        if (device) r.Headers.Add("X-Transit-Device", DeviceKey);
        if (token is not null) r.Headers.Add(Hidden.Header, token);
        if (body is not null) r.Content = JsonContent.Create(body);
        return _http.SendAsync(r);
    }

    private static async Task<string> TokenOf(HttpResponseMessage res)
    {
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return (await res.Json()).GetProperty("token").GetString()!;
    }

    [Fact]
    public async Task Hidden_endpoints_need_the_transit_sign_in()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.GetAsync("/api/hidden/state")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.Post("/api/hidden/unlock", new { pin = "2468" })).StatusCode);
    }

    [Fact]
    public async Task Pins_are_per_user_and_a_token_is_bound_to_its_user()
    {
        var kai = await Login("kai", "4321");
        var mia = await Login("mia", "8765");
        Assert.Equal(HttpStatusCode.NoContent, (await Send(HttpMethod.Put, "/api/hidden/pin", kai, body: new { pin = "2468" })).StatusCode);
        // mia has no hidden PIN yet; kai's PIN does not unlock for her.
        Assert.False((await (await Send(HttpMethod.Get, "/api/hidden/state", mia)).Json()).GetProperty("pinSet").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await Send(HttpMethod.Post, "/api/hidden/unlock", mia, body: new { pin = "2468" })).StatusCode);
        // name is ignored on a cookie session.
        Assert.Equal(HttpStatusCode.Conflict, (await Send(HttpMethod.Post, "/api/hidden/unlock", mia, body: new { pin = "2468", name = "kai" })).StatusCode);

        var token = await TokenOf(await Send(HttpMethod.Post, "/api/hidden/unlock", kai, body: new { pin = "2468" }));
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", kai, token: token)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", mia, token: token)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", device: true, token: token)).StatusCode);
    }

    [Fact]
    public async Task Device_sessions_name_the_user()
    {
        var kai = await Login("kai", "4321");
        Assert.Equal(HttpStatusCode.NoContent, (await Send(HttpMethod.Put, "/api/hidden/pin", kai, body: new { pin = "2468" })).StatusCode);

        var state = await (await Send(HttpMethod.Get, "/api/hidden/state", device: true)).Json();
        Assert.True(state.GetProperty("device").GetBoolean());
        Assert.False(state.GetProperty("pinSet").GetBoolean());
        Assert.True((await (await Send(HttpMethod.Get, "/api/hidden/state?name=kai", device: true)).Json()).GetProperty("pinSet").GetBoolean());

        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "/api/hidden/unlock", device: true, body: new { pin = "2468" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Send(HttpMethod.Post, "/api/hidden/unlock", device: true, body: new { pin = "2468", name = "nobody" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(HttpMethod.Post, "/api/hidden/unlock", device: true, body: new { pin = "1111", name = "kai" })).StatusCode);
        var token = await TokenOf(await Send(HttpMethod.Post, "/api/hidden/unlock", device: true, body: new { pin = "2468", name = "KAI" }));
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", device: true, token: token)).StatusCode);
        // Bound to the device session: kai's cookie cannot use it.
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, "/api/ls?path=/Secret%20Stuff", kai, token: token)).StatusCode);

        // The TV's media URLs: tt (transit media token) + ht.
        var tt = (await (await Send(HttpMethod.Get, "/api/auth/token", device: true)).Json()).GetProperty("token").GetString()!;
        var media = await _http.GetAsync($"/api/file?path={Q("/Secret Stuff/notes.txt")}&tt={Uri.EscapeDataString(tt)}&ht={Uri.EscapeDataString(token)}");
        Assert.Equal(HttpStatusCode.OK, media.StatusCode);

        // A device can set a user's PIN too (set when unset; change needs current).
        Assert.Equal(HttpStatusCode.NoContent, (await Send(HttpMethod.Put, "/api/hidden/pin", device: true, body: new { pin = "1357", name = "mia" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(HttpMethod.Put, "/api/hidden/pin", device: true, body: new { pin = "9999", name = "mia" })).StatusCode);
    }
}

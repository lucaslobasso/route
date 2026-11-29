using System.Net;
using System.Net.Http.Json;
using Transit;
using static Route.Server.Tests.Http;

namespace Route.Server.Tests;

/// <summary>The transit PIN gate switched on: secret + a temp users.json + a device key.</summary>
public sealed class AuthTests : IDisposable
{
    private const string Secret = "test-secret-for-route", DeviceKey = "test-device-key", Pin = "4321";
    private readonly string _users = Path.Combine(Directory.CreateTempSubdirectory("route-users-").FullName, "users.json");
    private readonly RouteApp _app;
    private readonly HttpClient _http;

    public AuthTests()
    {
        Assert.Contains("created kai", RunCli("--transit-set-pin", "kai"));
        _app = new RouteApp(new()
        {
            ["TRANSIT_SECRET"] = Secret,
            ["TRANSIT_DEVICE_KEY"] = DeviceKey,
            ["TRANSIT_USERS"] = _users,
        }, seed: a => a.Write("Videos/notes.txt", "hello"));
        _http = _app.CreateClient(new() { HandleCookies = false });
    }

    private string RunCli(params string[] args)
    {
        var o = new TransitAuthOptions { UsersPath = _users, Secret = Secret };
        var stdout = new StringWriter();
        Assert.True(TransitAuth.RunCli(args, new StringReader(Pin + "\n"), stdout, TextWriter.Null, o));
        return stdout.ToString();
    }

    public void Dispose()
    {
        _app.Dispose();
        try { Directory.Delete(Path.GetDirectoryName(_users)!, true); } catch (IOException) { }
    }

    private async Task<string> Login()
    {
        var res = await _http.Post("/api/auth/login", new { name = "kai", pin = Pin });
        Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        return res.Headers.GetValues("Set-Cookie").Single().Split(';')[0];
    }

    private static HttpRequestMessage Req(HttpMethod m, string url, string? cookie = null, bool device = false, object? body = null)
    {
        var r = new HttpRequestMessage(m, url);
        if (cookie is not null) r.Headers.Add("Cookie", cookie);
        if (device) r.Headers.Add("X-Transit-Device", DeviceKey);
        if (body is not null) r.Content = JsonContent.Create(body);
        return r;
    }

    [Fact]
    public async Task Open_paths_stay_open_and_state_says_required()
    {
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("/healthz")).StatusCode);
        var s = await (await _http.GetAsync("/api/auth/state")).Json();
        Assert.True(s.GetProperty("required").GetBoolean());
        Assert.False(s.GetProperty("signedIn").GetBoolean());
        Assert.Equal(["kai"], (await (await _http.GetAsync("/api/auth/users")).Json()).EnumerateArray().Select(u => u.GetProperty("name").GetString()));
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("/")).StatusCode); // the SPA shell draws the gate
    }

    [Fact]
    public async Task Api_needs_a_sign_in()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.GetAsync("/api/roots")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.GetAsync("/api/file?path=/Videos/notes.txt")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.Post("/api/auth/login", new { name = "kai", pin = "0000" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.SendAsync(Req(HttpMethod.Get, "/api/roots", cookie: "transit_session=bogus"))).StatusCode);
    }

    [Fact]
    public async Task Cookie_after_login_works_and_sign_out_ends_it()
    {
        var cookie = await Login();
        Assert.Equal(HttpStatusCode.OK, (await _http.SendAsync(Req(HttpMethod.Get, "/api/roots", cookie))).StatusCode);
        var st = await (await _http.SendAsync(Req(HttpMethod.Get, "/api/auth/state", cookie))).Json();
        Assert.True(st.GetProperty("signedIn").GetBoolean());
        Assert.Equal("kai", st.GetProperty("name").GetString());
        // resume is keyed by the transit user
        Assert.Equal(HttpStatusCode.NoContent, (await _http.SendAsync(Req(HttpMethod.Put, "/api/resume", cookie, body: new { path = "/Videos/a.mp4", position = 5.0, duration = 100.0 }))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await _http.SendAsync(Req(HttpMethod.Get, "/api/resume?path=" + Q("/Videos/a.mp4"), cookie))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _http.SendAsync(Req(HttpMethod.Post, "/api/auth/logout", cookie))).StatusCode);
    }

    [Fact]
    public async Task Device_header_works_but_cannot_manage_users()
    {
        Assert.Equal(HttpStatusCode.OK, (await _http.SendAsync(Req(HttpMethod.Get, "/api/roots", device: true))).StatusCode);
        var wrong = Req(HttpMethod.Get, "/api/roots");
        wrong.Headers.Add("X-Transit-Device", "nope");
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.SendAsync(wrong)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await _http.SendAsync(Req(HttpMethod.Get, "/api/auth/admin/users", device: true))).StatusCode);
        var cookie = await Login();
        Assert.Equal(HttpStatusCode.OK, (await _http.SendAsync(Req(HttpMethod.Get, "/api/auth/admin/users", cookie))).StatusCode);
    }

    [Fact]
    public async Task Media_token_reads_files_but_never_writes()
    {
        var cookie = await Login();
        var tok = Uri.EscapeDataString((await (await _http.SendAsync(Req(HttpMethod.Get, "/api/auth/token", cookie))).Json()).GetProperty("token").GetString()!);
        var file = await _http.GetAsync("/api/file?path=" + Q("/Videos/notes.txt") + "&tt=" + tok);
        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        Assert.Equal("hello", await file.Content.ReadAsStringAsync());
        var post = await _http.Post("/api/ops?tt=" + tok, new { op = "mkdir", path = "/Videos/x" });
        Assert.Equal(HttpStatusCode.Unauthorized, post.StatusCode);
        Assert.False(Directory.Exists(Path.Combine(_app.Videos, "x")));
        // never under /api/auth
        Assert.Equal(HttpStatusCode.Unauthorized, (await _http.GetAsync("/api/auth/token?tt=" + tok)).StatusCode);
        // a device gets a token too
        var dt = await (await _http.SendAsync(Req(HttpMethod.Get, "/api/auth/token", device: true))).Json();
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("/api/roots?tt=" + Uri.EscapeDataString(dt.GetProperty("token").GetString()!))).StatusCode);
    }

    [Fact]
    public async Task Preflight_passes_without_auth_and_allows_the_device_header()
    {
        var pre = Req(HttpMethod.Options, "/api/ops");
        pre.Headers.Add("Origin", "null");
        pre.Headers.Add("Access-Control-Request-Method", "POST");
        pre.Headers.Add("Access-Control-Request-Headers", "x-transit-device,content-type");
        var res = await _http.SendAsync(pre);
        Assert.Equal(HttpStatusCode.NoContent, res.StatusCode);
        Assert.Contains("x-transit-device", res.Headers.GetValues("Access-Control-Allow-Headers").Single(), StringComparison.OrdinalIgnoreCase);
        // a 401 still carries the CORS headers
        var get = Req(HttpMethod.Get, "/api/roots");
        get.Headers.Add("Origin", "null");
        var denied = await _http.SendAsync(get);
        Assert.Equal(HttpStatusCode.Unauthorized, denied.StatusCode);
        Assert.Equal("null", denied.Headers.GetValues("Access-Control-Allow-Origin").Single());
    }
}

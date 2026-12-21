using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.FileProviders;
using Microsoft.Net.Http.Headers;
using Route.Server;
using Transit;

if (TransitAuth.RunCli(args)) return;

var builder = WebApplication.CreateSlimBuilder(args);
var opts = RouteSettings.From(builder.Configuration);

// Loopback unless running in a container (or ROUTE_BIND / ASPNETCORE_URLS say otherwise): no LAN exposure on dev machines.
if (string.IsNullOrWhiteSpace(builder.Configuration["ASPNETCORE_URLS"]))
{
    var bind = builder.Configuration["ROUTE_BIND"];
    if (string.IsNullOrWhiteSpace(bind))
        bind = Environment.GetEnvironmentVariable("DOTNET_RUNNING_IN_CONTAINER") == "true" ? "0.0.0.0" : "127.0.0.1";
    builder.WebHost.UseUrls($"http://{bind}:{opts.Port}");
}
// JSON bodies stay small (text edits <= 2 MB); PUT /api/upload/{id} raises its own limit to one 16 MB chunk.
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 8 * 1024 * 1024);
builder.Logging.SetMinimumLevel(LogLevel.Warning);
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.TypeInfoResolverChain.Insert(0, RouteJson.Default));
builder.Services.AddCors();
// The shared transit PIN gate (Transit/TransitAuth.cs, synced from transit-ui). Env TRANSIT_SECRET / TRANSIT_DEVICE_KEY /
// TRANSIT_USERS; configuration (env, appsettings, test settings) overrides the options' own environment read.
builder.Services.AddTransitAuth(o =>
{
    o.AppName = "Route";
    if (builder.Configuration["TRANSIT_SECRET"] is { Length: > 0 } secret) o.Secret = secret;
    if (builder.Configuration["TRANSIT_DEVICE_KEY"] is { Length: > 0 } dk) o.DeviceKey = dk;
    if (builder.Configuration["TRANSIT_USERS"] is { Length: > 0 } users) o.UsersPath = users;
});
builder.Services.AddSingleton(opts);
builder.Services.AddSingleton(new PathGuard(opts.Roots));
builder.Services.AddSingleton(new Store(opts.DataDir));
builder.Services.AddSingleton<Files>();
builder.Services.AddSingleton<Ops>();
builder.Services.AddSingleton<Uploads>();
builder.Services.AddSingleton<Ffmpeg>();
builder.Services.AddSingleton<Media>();
builder.Services.AddSingleton<Thumbs>();
builder.Services.AddSingleton<Sprites>();
builder.Services.AddSingleton(_ => new RemoteLog());
builder.Services.AddSingleton<Housekeeping>();
builder.Services.AddSingleton<Hidden>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<Housekeeping>());

var app = builder.Build();
var webFound = Directory.Exists(opts.WebDir);
foreach (var d in new[] { opts.ThumbsDir, opts.SpritesDir, opts.UploadsDir }) Directory.CreateDirectory(d);
Console.WriteLine($"Route server {RouteSettings.Version}: port {opts.Port}, data {opts.DataDir}, web {(webFound ? opts.WebDir : "not found")}, " +
                  $"roots {(opts.Roots.Count == 0 ? "none (set ROUTE_ROOTS)" : string.Join("; ", opts.Roots.Select(r => $"{r.Name}={r.Path}{(r.ReadOnly ? ":ro" : "")}{(r.Hidden ? ":hidden" : "")}{(Directory.Exists(r.Path) ? "" : " (missing)")}")))}");

var guard = app.Services.GetRequiredService<PathGuard>();
var store = app.Services.GetRequiredService<Store>();
var files = app.Services.GetRequiredService<Files>();
var ops = app.Services.GetRequiredService<Ops>();
var uploads = app.Services.GetRequiredService<Uploads>();
var media = app.Services.GetRequiredService<Media>();
var thumbs = app.Services.GetRequiredService<Thumbs>();
var sprites = app.Services.GetRequiredService<Sprites>();
var hidden = app.Services.GetRequiredService<Hidden>();

// Errors: RouteException -> { error, message } with its status (docs/api.md); file-system surprises map to 403/404/500.
app.Use(async (ctx, next) =>
{
    try { await next(ctx); }
    catch (Exception e) when (!ctx.Response.HasStarted && !ctx.RequestAborted.IsCancellationRequested)
    {
        var (status, body) = e switch
        {
            ConflictException c => (409, (object)new ConflictError(c.Code, c.Message, c.Conflicts)),
            OffsetException o => (409, new OffsetError(o.Code, o.Message, o.Offset)),
            RouteException r => (r.Status, new ApiError(r.Code, r.Message)),
            BadHttpRequestException b => (b.StatusCode, new ApiError("bad_request", b.Message)),
            FileNotFoundException or DirectoryNotFoundException => (404, new ApiError("not_found", "not found")),
            UnauthorizedAccessException => (403, new ApiError("forbidden", "the server has no permission for that")),
            IOException io => (500, new ApiError("io_error", io.Message)),
            _ => (500, new ApiError("internal", "internal error")),
        };
        if (status >= 500) Console.WriteLine($"{ctx.Request.Method} {ctx.Request.Path}: {e}");
        ctx.Response.Clear();
        ctx.Response.StatusCode = status;
        switch (body)
        {
            case ConflictError c: await ctx.Response.WriteAsJsonAsync(c, RouteJson.Default.ConflictError); break;
            case OffsetError o: await ctx.Response.WriteAsJsonAsync(o, RouteJson.Default.OffsetError); break;
            default: await ctx.Response.WriteAsJsonAsync((ApiError)body, RouteJson.Default.ApiError); break;
        }
    }
});

// CORS for /api: the Tizen app runs from file:// (Origin "null" or file://), the Vite dev server from loopback.
// Credentials are allowed (the client always sends them), so origins are an allowlist, never "*".
app.UseWhen(ctx => ctx.Request.Path.StartsWithSegments("/api"), b => b.UseCors(p => p
    .SetIsOriginAllowed(origin => CorsRules.Allowed(origin, opts.CorsOrigins))
    .AllowCredentials()
    .AllowAnyMethod()
    .WithTransitHeaders("If-None-Match", "If-Modified-Since", "If-Range", Hidden.Header)
    .WithExposedHeaders("Content-Range", "Accept-Ranges", "Content-Length", "Content-Disposition", "ETag", "Last-Modified")
    .SetPreflightMaxAge(TimeSpan.FromHours(1))));

// The PIN gate: after CORS (preflights and 401s keep their CORS headers), before static files and the endpoints.
app.UseTransitAuth();
// Hidden sources: a valid X-Route-Hidden / ?ht= token opens the hidden roots for this request (Hidden.cs, PathGuard HiddenScope).
app.UseWhen(ctx => ctx.Request.Path.StartsWithSegments("/api"), b => b.Use(hidden.Middleware));

if (webFound)
{
    var web = new PhysicalFileProvider(opts.WebDir);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = web });
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = web,
        OnPrepareResponse = ctx =>
        {
            var h = ctx.Context.Response.Headers;
            if (ctx.Context.Request.Path.StartsWithSegments("/assets"))
                h.CacheControl = "public, max-age=31536000, immutable";
            // /tv/: the TV app's update bundle (manifest.json, app.js, app.css). Not hashed
            // names, so revalidate every time; the TV fetches it from file:// (CORS *).
            else if (ctx.File.Name == "index.html" || ctx.Context.Request.Path.StartsWithSegments("/tv"))
                h.CacheControl = "no-cache";
            if (ctx.Context.Request.Path.StartsWithSegments("/tv"))
                h.AccessControlAllowOrigin = "*";
        },
    });
}

static IResult Json<T>(T value, System.Text.Json.Serialization.Metadata.JsonTypeInfo<T> type, int status = 200) => Results.Json(value, type, statusCode: status);

app.MapTransitAuth();

app.MapGet("/healthz", () => Json(new Health(true, RouteSettings.Version, media.Ff.Available), RouteJson.Default.Health));

// Smart Hub Preview (Preview.cs): the tiles JSON + their images. Both are gated like /api (device key as ?k=).
app.MapTransitPreview(ctx => RoutePreview.Build(ctx, store, guard));
app.MapGet(RoutePreview.ImagePath, async (HttpContext http, string? path) =>
{
    // Hidden roots answer 404 here: the preview request never carries a hidden token.
    var r = guard.Resolve(path);
    if (!File.Exists(r.FullPath) || FileTypes.Kind(r.Name) != "video") throw RouteException.NotFound("no preview image");
    var img = await thumbs.Get(r.FullPath, 0, http.RequestAborted, preview: true) ?? throw RouteException.NotFound("no preview image");
    http.Response.Headers.CacheControl = "private, max-age=3600";
    return Results.File(img, "image/jpeg", lastModified: File.GetLastWriteTimeUtc(img));
});

var api = app.MapGroup("/api");
// TV diagnostics (RemoteLog.cs): open, like /tv.
api.MapRemoteLog();

// ---- browse ----
api.MapGet("/roots", () => Json(files.RootInfos(), RouteJson.Default.ListRootInfo));

api.MapGet("/ls", (string? path, string? sort, string? order, string? hidden) =>
    Json(files.List(path ?? "/", sort, order, hidden is "1" or "true"), RouteJson.Default.Listing));

api.MapGet("/search", (HttpContext http, string? path, string? q, int? limit, string? hidden) =>
    Json(files.Search(path ?? "/", q, limit ?? 200, hidden is "1" or "true", http.RequestAborted), RouteJson.Default.SearchResult));

// ---- hidden sources (Hidden.cs; every hidden path answers 404 without a token) ----
api.MapGet("/hidden/state", (HttpContext http, string? name) => hidden.State(http, name));
api.MapPut("/hidden/pin", (HttpContext http, HiddenPinBody? body) => hidden.PutPin(http, body));
api.MapPost("/hidden/unlock", (HttpContext http, HiddenUnlockBody? body) => hidden.Unlock(http, body));
api.MapPost("/hidden/lock", (HttpContext http) => hidden.LockEndpoint(http));
api.MapGet("/hidden/roots", (HttpContext http) =>
{
    Hidden.RequireUnlocked(http);
    return Json(files.RootInfos(hidden: true), RouteJson.Default.ListRootInfo);
});
api.MapGet("/hidden/trash", (HttpContext http) =>
{
    Hidden.RequireUnlocked(http);
    return Json(ops.ListTrash(hidden: true), RouteJson.Default.ListTrashItem);
});
api.MapPost("/hidden/trash/restore", (HttpContext http, RestoreBody? body) =>
{
    Hidden.RequireUnlocked(http);
    return Json(ops.Restore(body?.Ids, Ops.ParseConflict(body?.Conflict, ConflictMode.Rename), hidden: true), RouteJson.Default.OpResult);
});
api.MapPost("/hidden/trash/purge", Task<IResult> (HttpContext http, CancellationToken ct) =>
{
    Hidden.RequireUnlocked(http);
    return PurgeAsync(http, hiddenScope: true);
});

// ---- files ----
api.MapMethods("/file", ["GET", "HEAD"], (string? path, string? download) =>
{
    var r = guard.Resolve(path);
    var f = new FileInfo(r.FullPath);
    if (!f.Exists) throw Directory.Exists(r.FullPath) ? RouteException.BadRequest("that is a folder", "not_a_file") : RouteException.NotFound("file not found");
    return Results.File(f.FullName, FileTypes.ContentType(f.Name), download is "1" or "true" ? f.Name : null,
        lastModified: f.LastWriteTimeUtc, entityTag: new EntityTagHeaderValue(Files.ETag(f)), enableRangeProcessing: true);
});

api.MapGet("/thumb", async (HttpContext http, string? path, int? size) =>
{
    var r = guard.Resolve(path);
    if (!File.Exists(r.FullPath)) throw RouteException.NotFound("file not found");
    var box = size is > 256 ? 512 : 256;
    var thumb = await thumbs.Get(r.FullPath, box, http.RequestAborted) ?? throw RouteException.NotFound("no thumbnail for this file");
    http.Response.Headers.CacheControl = "private, max-age=86400";
    return Results.File(thumb, "image/jpeg", lastModified: File.GetLastWriteTimeUtc(thumb));
});

api.MapGet("/zip", async (HttpContext http) =>
{
    var paths = http.Request.Query["path"].Where(p => !string.IsNullOrEmpty(p)).ToList();
    if (paths.Count == 0) throw RouteException.BadRequest("at least one path is required");
    var items = paths.Select(p => guard.Resolve(p)).ToList();
    foreach (var r in items)
        if (!Names.Exists(r.FullPath)) throw RouteException.NotFound($"{r.Virtual} not found");
    var name = items.Count == 1 ? items[0].Name + ".zip" : "route.zip";
    http.Response.ContentType = "application/zip";
    http.Response.Headers.ContentDisposition = new ContentDispositionHeaderValue("attachment") { FileNameStar = name, FileName = "download.zip" }.ToString();
    http.Response.Headers.CacheControl = "no-store";
    http.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
    var zip = new ZipStream(http.Response.Body);
    try
    {
        await zip.AddAll(items, http.RequestAborted);
        await zip.Finish(http.RequestAborted);
    }
    catch (OperationCanceledException) when (http.RequestAborted.IsCancellationRequested) { }
});

// ---- media ----
api.MapGet("/probe", async (HttpContext http, string? path) =>
{
    var r = guard.Resolve(path);
    if (!File.Exists(r.FullPath)) throw RouteException.NotFound("file not found");
    return Json(await media.Probe(r.FullPath, http.RequestAborted), RouteJson.Default.ProbeResult);
});

api.MapGet("/stream", async (HttpContext http, string? path, string? client, int? audio, double? start) =>
{
    var r = guard.Resolve(path);
    if (!File.Exists(r.FullPath)) throw RouteException.NotFound("file not found");
    if (client is not (null or "web" or "tizen")) throw RouteException.BadRequest("client must be web or tizen");
    var s = start is { } v && double.IsFinite(v) && v > 0 ? v : 0;
    await media.Stream(http, r.FullPath, client ?? "web", audio, s);
});

api.MapGet("/sprite", async (HttpContext http, string? path) =>
{
    var info = await sprites.Get(guard.Resolve(path), http.RequestAborted);
    return info is null ? Json(new PendingResponse(true), RouteJson.Default.PendingResponse, 202) : Json(info, RouteJson.Default.SpriteInfo);
});

api.MapGet("/sprite.jpg", (HttpContext http, string? path) =>
{
    var r = guard.Resolve(path);
    if (!File.Exists(r.FullPath)) throw RouteException.NotFound("file not found");
    var jpg = sprites.ImagePath(r.FullPath);
    if (!File.Exists(jpg)) throw RouteException.NotFound("sprite not generated yet (GET /api/sprite first)");
    http.Response.Headers.CacheControl = "private, max-age=86400";
    return Results.File(jpg, "image/jpeg", lastModified: File.GetLastWriteTimeUtc(jpg));
});

api.MapPost("/trim", async (HttpContext http, TrimBody? body) =>
    Json(new PathResult(await media.Trim(body, http.RequestAborted)), RouteJson.Default.PathResult));

api.MapPost("/rotate", async (HttpContext http, RotateBody? body) =>
{
    await media.Rotate(body, http.RequestAborted);
    return Results.NoContent();
});

// ---- operations ----
api.MapPost("/ops", (OpBody? body) =>
{
    if (body is null) throw RouteException.BadRequest("body is required");
    switch (body.Op)
    {
        case "mkdir": return Json(new PathResult(ops.Mkdir(body.Path)), RouteJson.Default.PathResult);
        case "rename": return Json(new PathResult(ops.Rename(body.Path, body.Name)), RouteJson.Default.PathResult);
        case "write": return Json(new PathResult(ops.WriteText(body.Path, body.Text)), RouteJson.Default.PathResult);
        case "delete": return Json(ops.Delete(body.Paths), RouteJson.Default.OpResult);
        case "move":
        case "copy":
            return Json(ops.Transfer(body.Op == "move", body.Paths, body.To, Ops.ParseConflict(body.Conflict)), RouteJson.Default.OpResult);
        default: throw RouteException.BadRequest("op must be mkdir, rename, move, copy, delete or write");
    }
});

api.MapGet("/trash", () => Json(ops.ListTrash(), RouteJson.Default.ListTrashItem));
api.MapPost("/trash/restore", (RestoreBody? body) =>
    Json(ops.Restore(body?.Ids, Ops.ParseConflict(body?.Conflict, ConflictMode.Rename)), RouteJson.Default.OpResult));
api.MapPost("/trash/purge", (HttpContext http, CancellationToken ct) => PurgeAsync(http));

async Task<IResult> PurgeAsync(HttpContext http, bool hiddenScope = false)
{
    // The body is optional ({} or nothing = empty the whole trash).
    PurgeBody? body = null;
    if (http.Request.ContentLength is > 0 || http.Request.Headers.TransferEncoding.Count > 0)
    {
        try { body = await JsonSerializer.DeserializeAsync(http.Request.Body, RouteJson.Default.PurgeBody, http.RequestAborted); }
        catch (JsonException) { throw RouteException.BadRequest("body must be { ids?: [...] }"); }
    }
    ops.Purge(body?.Ids, hiddenScope);
    return Results.NoContent();
}

// ---- upload ----
api.MapPost("/upload/init", (HttpContext http, UploadInit? body) =>
    Json(uploads.Init(Auth.CurrentUser(http), body), RouteJson.Default.UploadStarted));

api.MapPut("/upload/{id}", async (HttpContext http, string id, long? offset) =>
{
    if (http.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit) limit.MaxRequestBodySize = Uploads.MaxChunk;
    if (offset is null or < 0) throw RouteException.BadRequest("offset is required");
    var now = await uploads.Put(id, offset.Value, http.Request.Body, http.Request.ContentLength, http.RequestAborted);
    return Json(new UploadOffset(now), RouteJson.Default.UploadOffset);
});

api.MapPost("/upload/{id}/finish", async (HttpContext http, string id) =>
    Json(new PathResult(await uploads.Finish(id, http.RequestAborted)), RouteJson.Default.PathResult));

api.MapDelete("/upload/{id}", (string id) => uploads.Cancel(id) ? Results.NoContent() : throw RouteException.NotFound("upload not found"));

// ---- resume (per transit user) ----
api.MapGet("/resume", (HttpContext http, string? path) =>
{
    var key = ResumeKey(path);
    return store.GetResume(Auth.CurrentUser(http), key) is { } r ? Json(r, RouteJson.Default.ResumeInfo) : throw RouteException.NotFound("no resume point");
});

api.MapPut("/resume", (HttpContext http, ResumeBody? body) =>
{
    if (body is null) throw RouteException.BadRequest("body is required");
    var key = ResumeKey(body.Path);
    if (!double.IsFinite(body.Position) || !double.IsFinite(body.Duration) || body.Position < 0 || body.Duration < 0)
        throw RouteException.BadRequest("position and duration must be >= 0");
    var user = Auth.CurrentUser(http);
    if (body.Duration > 0 && body.Position >= body.Duration * 0.95) store.ClearResume(user, key);
    else store.PutResume(user, key, body.Position, body.Duration);
    return Results.NoContent();
});

string ResumeKey(string? path)
{
    var segs = PathGuard.Segments(path);
    if (segs.Length < 2) throw RouteException.BadRequest("path must be a file path", "bad_path");
    guard.RequireReachable(path); // resume points of hidden files need the hidden token too
    return "/" + string.Join('/', segs);
}

// ---- per-user state blobs (allowlist) ----
string[] stateKeys = ["settings", "view"];
api.MapGet("/state/{key}", (HttpContext http, string key) =>
{
    if (Array.IndexOf(stateKeys, key) < 0) throw RouteException.BadRequest("unknown state key");
    return store.GetState(Auth.CurrentUser(http), key) is { } json ? Results.Content(json, "application/json") : throw RouteException.NotFound("not set");
});
api.MapPut("/state/{key}", async (HttpContext http, string key) =>
{
    const int max = 256 * 1024;
    if (Array.IndexOf(stateKeys, key) < 0) throw RouteException.BadRequest("unknown state key");
    if (http.Request.ContentLength > max) throw new RouteException(413, "too_large", "body too large (256 KB max)");
    using var ms = new MemoryStream();
    var buf = new byte[8192];
    int n;
    while ((n = await http.Request.Body.ReadAsync(buf, http.RequestAborted)) > 0)
    {
        ms.Write(buf, 0, n);
        if (ms.Length > max) throw new RouteException(413, "too_large", "body too large (256 KB max)");
    }
    string text;
    try
    {
        using var doc = JsonDocument.Parse(ms.ToArray());
        text = doc.RootElement.GetRawText();
    }
    catch (JsonException) { throw RouteException.BadRequest("body must be valid JSON"); }
    store.PutState(Auth.CurrentUser(http), key, text);
    return Results.NoContent();
});

// Unknown API paths are JSON 404s; anything else is a client route and gets the SPA shell.
app.MapFallback(IResult (HttpContext http) =>
{
    var path = http.Request.Path;
    var index = Path.Combine(opts.WebDir, "index.html");
    if (path.StartsWithSegments("/api") || path.StartsWithSegments("/tv") || path.StartsWithSegments("/healthz") ||
        !HttpMethods.IsGet(http.Request.Method) || !File.Exists(index))
        throw RouteException.NotFound();
    http.Response.Headers.CacheControl = "no-cache";
    return Results.File(index, "text/html; charset=utf-8");
});

app.Run();

/// <summary>Which browser origins may call /api with credentials.</summary>
public static class CorsRules
{
    public static bool Allowed(string origin, IReadOnlyList<string> extra)
    {
        if (origin is "null" || origin.StartsWith("file://", StringComparison.OrdinalIgnoreCase)) return true; // Tizen app (file://)
        if (extra.Any(e => e.Equals(origin, StringComparison.OrdinalIgnoreCase))) return true;
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https")) return false;
        return u.IsLoopback; // dev servers (Vite) on localhost / 127.0.0.1 / [::1]
    }
}

public partial class Program;

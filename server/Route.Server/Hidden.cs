using System.Collections.Concurrent;
using System.Security.Cryptography;
using Transit;

namespace Route.Server;

/// <summary>
/// Hidden sources (docs/api.md "Hidden sources"): roots flagged <c>hidden</c> in ROUTE_ROOTS are only reachable with a hidden
/// token, which a per-user hidden PIN (separate from the transit PIN) unlocks. Tokens are random 32 bytes kept in memory
/// (<c>{ user, session, lastSeen }</c>): valid while <c>now - lastSeen &lt; 15 min</c>, every use touches lastSeen, a restart
/// locks everything. The client enforces the short (5 min) idle relock itself. A token is bound to the session that unlocked
/// it (the transit cookie user, "device" for the TV / Windows hosts, "local" with the gate off).
/// </summary>
public sealed class Hidden(Store store, TransitAuth auth, PathGuard guard)
{
    public const string Header = "X-Route-Hidden";
    public const string Query = "ht";
    public const string UserItem = "route.hiddenUser";
    public const int IdleSeconds = 300;
    public const int MaxFailures = 5;
    public static readonly TimeSpan TokenLifetime = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan LockoutTime = TimeSpan.FromSeconds(60);

    private sealed class Session(string user, string owner, DateTimeOffset seen)
    {
        public string User { get; } = user;
        public string Owner { get; } = owner;
        public DateTimeOffset LastSeen = seen;
    }

    private sealed class Attempts
    {
        public int Failures;
        public DateTimeOffset Until;
    }

    private readonly ConcurrentDictionary<string, Session> _tokens = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, Attempts> _attempts = new(StringComparer.Ordinal);

    /// <summary>The clock (tests move it to check idle expiry and lockouts).</summary>
    public Func<DateTimeOffset> Clock { get; set; } = () => DateTimeOffset.UtcNow;

    /// <summary>PBKDF2 iterations for new PINs (210k; stored per PIN, so lowering it in tests is harmless).</summary>
    public int Iterations { get; set; } = TransitAuth.DefaultIterations;

    public bool Available => guard.HiddenRoots.Any();

    // ---- tokens ----

    /// <summary>The hidden user for a token used by <paramref name="owner"/> (touches lastSeen), or null when invalid / expired / not theirs.</summary>
    public string? Use(string? token, string owner)
    {
        if (string.IsNullOrEmpty(token) || !_tokens.TryGetValue(token, out var s)) return null;
        var now = Clock();
        lock (s)
        {
            if (now - s.LastSeen >= TokenLifetime)
            {
                _tokens.TryRemove(token, out _);
                return null;
            }
            if (!string.Equals(s.Owner, owner, StringComparison.Ordinal)) return null;
            if (now > s.LastSeen) s.LastSeen = now;
            return s.User;
        }
    }

    public string Issue(string user, string owner)
    {
        var now = Clock();
        foreach (var (k, v) in _tokens)
            if (now - v.LastSeen >= TokenLifetime) _tokens.TryRemove(k, out _);
        var token = Base64Url(RandomNumberGenerator.GetBytes(32));
        _tokens[token] = new Session(user, owner, now);
        return token;
    }

    public void Lock(string? token)
    {
        if (!string.IsNullOrEmpty(token)) _tokens.TryRemove(token, out _);
    }

    /// <summary>The token of a request: the X-Route-Hidden header, else <c>?ht=</c> (media URLs).</summary>
    public static string? TokenOf(HttpRequest req)
    {
        var h = req.Headers[Header].ToString();
        if (h.Length > 0) return h;
        var q = req.Query[Query].ToString();
        return q.Length > 0 ? q : null;
    }

    /// <summary>
    /// Middleware (after the transit gate): a valid token opens hidden roots for this request (<see cref="HiddenScope"/>) and
    /// makes the response <c>no-store</c> (hidden thumbnails and files never land in the browser's HTTP cache).
    /// </summary>
    public async Task Middleware(HttpContext ctx, RequestDelegate next)
    {
        if (TokenOf(ctx.Request) is { } token && Use(token, Auth.CurrentUser(ctx)) is { } user)
        {
            ctx.Items[UserItem] = user;
            ctx.Response.OnStarting(() =>
            {
                ctx.Response.Headers.CacheControl = "no-store";
                return Task.CompletedTask;
            });
            using (HiddenScope.Allow()) await next(ctx);
            return;
        }
        await next(ctx);
    }

    public static bool Unlocked(HttpContext ctx) => ctx.Items.ContainsKey(UserItem);

    /// <summary>404 unless the request is hidden-unlocked (hidden endpoints never reveal whether hidden roots exist).</summary>
    public static void RequireUnlocked(HttpContext ctx)
    {
        if (!Unlocked(ctx)) throw RouteException.NotFound();
    }

    // ---- who ----

    /// <summary>A request with the device key and no cookie user (TV / Windows): it has no transit user of its own.</summary>
    public bool IsDeviceSession(HttpContext ctx) =>
        auth.Enabled && TransitAuth.CurrentUser(ctx) == TransitAuth.DeviceUser && auth.IsDevice(ctx.Request);

    /// <summary>
    /// The transit user whose hidden PIN applies: a cookie session's own user ("local" with the gate off; <paramref name="name"/>
    /// is ignored); a device session names an existing transit user (400 <c>name_required</c> / <c>unknown_user</c>).
    /// </summary>
    public string HiddenUser(HttpContext ctx, string? name)
    {
        if (!IsDeviceSession(ctx)) return Auth.CurrentUser(ctx);
        var clean = TransitAuth.CleanName(name) ?? throw RouteException.BadRequest("name is required on a device session", "name_required");
        return auth.Users.Find(clean)?.Name ?? throw RouteException.BadRequest("no such user", "unknown_user");
    }

    // ---- PINs ----

    public bool PinSet(string user) => store.GetHiddenPin(user) is not null;

    public void SetPin(string user, string pin)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = TransitAuth.HashPin(pin, salt, Iterations);
        store.PutHiddenPin(user, new HiddenPinRow(Convert.ToBase64String(hash), Convert.ToBase64String(salt), Iterations));
    }

    public enum Check { Ok, Wrong, Locked, NotSet }

    /// <summary>Checks a hidden PIN with the per (user, remote IP) lockout: 5 wrong → 60 s.</summary>
    public (Check Result, int RetryAfter) Verify(string user, string? pin, string remote)
    {
        var key = user.ToLowerInvariant() + "\n" + remote;
        var now = Clock();
        var slot = _attempts.GetOrAdd(key, _ => new Attempts());
        lock (slot)
            if (slot.Until > now) return (Check.Locked, RetryAfter(slot.Until, now));
        if (store.GetHiddenPin(user) is not { } row) return (Check.NotSet, 0);
        var ok = pin is not null && TransitAuth.IsValidPin(pin) && Matches(row, pin);
        lock (slot)
        {
            if (ok)
            {
                _attempts.TryRemove(key, out _);
                return (Check.Ok, 0);
            }
            if (++slot.Failures >= MaxFailures)
            {
                slot.Failures = 0;
                slot.Until = now + LockoutTime;
                return (Check.Locked, RetryAfter(slot.Until, now));
            }
            return (Check.Wrong, 0);
        }
    }

    private static bool Matches(HiddenPinRow row, string pin)
    {
        try
        {
            var want = Convert.FromBase64String(row.Hash);
            var got = TransitAuth.HashPin(pin, Convert.FromBase64String(row.Salt), row.Iterations > 0 ? row.Iterations : TransitAuth.DefaultIterations);
            return CryptographicOperations.FixedTimeEquals(got, want);
        }
        catch (FormatException) { return false; }
    }

    private static int RetryAfter(DateTimeOffset until, DateTimeOffset now) => Math.Max(1, (int)Math.Ceiling((until - now).TotalSeconds));

    private static string Base64Url(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    // ---- endpoints ----

    private static string Remote(HttpContext ctx) => ctx.Connection.RemoteIpAddress?.ToString() ?? "?";

    private static IResult Locked(HttpContext ctx, int retryAfter)
    {
        ctx.Response.Headers.RetryAfter = retryAfter.ToString(System.Globalization.CultureInfo.InvariantCulture);
        return Results.Json(new LockedError("locked", "too many wrong PINs", retryAfter), RouteJson.Default.LockedError, statusCode: 423);
    }

    private static IResult Wrong() => Results.Json(new ApiError("wrong_pin", "wrong PIN"), RouteJson.Default.ApiError, statusCode: 401);

    /// <summary>GET /api/hidden/state[?name=] (name: device sessions only).</summary>
    public IResult State(HttpContext ctx, string? name)
    {
        ctx.Response.Headers.CacheControl = "no-store";
        var device = IsDeviceSession(ctx);
        var pinSet = false;
        if (Available)
        {
            if (!device) pinSet = PinSet(Auth.CurrentUser(ctx));
            else if (TransitAuth.CleanName(name) is { } n && auth.Users.Find(n) is { } u) pinSet = PinSet(u.Name);
        }
        return Results.Json(new HiddenState(Available, pinSet, Unlocked(ctx), device), RouteJson.Default.HiddenState);
    }

    /// <summary>PUT /api/hidden/pin { current?, pin, name? }: set (when unset) or change (needs current).</summary>
    public IResult PutPin(HttpContext ctx, HiddenPinBody? body)
    {
        if (!Available) throw RouteException.NotFound();
        var user = HiddenUser(ctx, body?.Name);
        if (!TransitAuth.IsValidPin(body?.Pin)) throw RouteException.BadRequest("the PIN must be 4 to 8 digits", "bad_pin");
        if (PinSet(user))
        {
            var (r, retry) = Verify(user, body!.Current, Remote(ctx));
            if (r == Check.Locked) return Locked(ctx, retry);
            if (r != Check.Ok) return Wrong();
        }
        SetPin(user, body!.Pin!);
        return Results.NoContent();
    }

    /// <summary>POST /api/hidden/unlock { pin, name? } → { token, idleSeconds }.</summary>
    public IResult Unlock(HttpContext ctx, HiddenUnlockBody? body)
    {
        if (!Available) throw RouteException.NotFound();
        var user = HiddenUser(ctx, body?.Name);
        var (r, retry) = Verify(user, body?.Pin, Remote(ctx));
        switch (r)
        {
            case Check.NotSet: throw new RouteException(409, "pin_not_set", "no hidden PIN is set for this user");
            case Check.Locked: return Locked(ctx, retry);
            case Check.Wrong: return Wrong();
        }
        ctx.Response.Headers.CacheControl = "no-store";
        return Results.Json(new HiddenUnlocked(Issue(user, Auth.CurrentUser(ctx)), IdleSeconds), RouteJson.Default.HiddenUnlocked);
    }

    /// <summary>POST /api/hidden/lock (token in the header): always 204.</summary>
    public IResult LockEndpoint(HttpContext ctx)
    {
        Lock(TokenOf(ctx.Request));
        return Results.NoContent();
    }
}

public sealed record LockedError(string Error, string Message, int RetryAfter);
public sealed record HiddenState(bool Available, bool PinSet, bool Unlocked, bool Device);
public sealed record HiddenPinBody(string? Current, string? Pin, string? Name);
public sealed record HiddenUnlockBody(string? Pin, string? Name);
public sealed record HiddenUnlocked(string Token, int IdleSeconds);

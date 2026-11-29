namespace Route.Server;

// ============================================================================================================
// TEMPORARY auth hook: replace when TransitAuth (transit-ui server/TransitAuth.cs) is synced into
// server/Route.Server/Transit/TransitAuth.cs. TransitAuth then provides the middleware (session cookie or
// X-Transit-Device header, sets HttpContext.Items["transit.user"]) and every /api/auth/* endpoint.
// Until then: no gate at all (dev only), and the two read-only auth endpoints the client calls on start-up
// answer "no sign-in required". To swap: delete UsePassThroughAuth + MapAuthStub here and call
// TransitAuth's registration in Program.cs instead; keep CurrentUser (it reads the same Items key).
// ============================================================================================================

public static class Auth
{
    public const string UserItem = "transit.user";

    /// <summary>The signed-in transit user (device clients share "device"); "local" while auth is the pass-through.</summary>
    public static string CurrentUser(HttpContext http) => http.Items[UserItem] as string ?? "local";

    /// <summary>Pass-through gate: lets every request in. REPLACE with TransitAuth's middleware.</summary>
    public static IApplicationBuilder UsePassThroughAuth(this IApplicationBuilder app) => app;

    /// <summary>Stub open endpoints. REPLACE with TransitAuth's /api/auth/* (login, logout, admin users).</summary>
    public static void MapAuthStub(this RouteGroupBuilder api)
    {
        api.MapGet("/auth/state", () => Results.Json(new AuthState(false, false, null, false), RouteJson.Default.AuthState));
        api.MapGet("/auth/users", () => Results.Json(new List<AuthUser>(), RouteJson.Default.ListAuthUser));
    }
}

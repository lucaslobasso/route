using Transit;

namespace Route.Server;

public static class Auth
{
    /// <summary>The signed-in transit user ("device" for the TV / Windows hosts); "local" when the gate is off.</summary>
    public static string CurrentUser(HttpContext http) => TransitAuth.CurrentUser(http) ?? "local";
}

namespace Route.Server;

/// <summary>Hourly: purge trash older than 30 days, drop upload partials idle for 24 h.</summary>
public sealed class Housekeeping(Ops ops, Uploads uploads) : BackgroundService
{
    public static readonly TimeSpan Every = TimeSpan.FromHours(1);

    public (int Trash, int Uploads) RunOnce(DateTime nowUtc) => (ops.PurgeOld(nowUtc), uploads.Cleanup(nowUtc));

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Every);
        do
        {
            try
            {
                var (t, u) = RunOnce(DateTime.UtcNow);
                if (t + u > 0) Console.WriteLine($"housekeeping: purged {t} trash item(s), {u} stale upload(s)");
            }
            catch (Exception e) { Console.WriteLine($"housekeeping failed: {e.Message}"); }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}

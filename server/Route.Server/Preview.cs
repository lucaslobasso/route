using Transit;

namespace Route.Server;

/// <summary>
/// Samsung Smart Hub Preview (transit-ui 0.6.0, Transit/TransitPreview.cs): "Continue watching" tiles = videos with a stored resume
/// point, from every user's points (the TV request is the device, not a person), newest first, one tile per file. Files that are
/// gone, not videos, or under a hidden root never appear: hidden roots are checked by name here, not through the hidden token.
/// </summary>
public static class RoutePreview
{
    public const int MaxTiles = 20;
    public const string ImagePath = "/tv/preview/img";

    public record Tile(string Path, string Folder, string Name, double Left);

    /// <summary>The tiles to show, newest first. Pure of HTTP; <paramref name="exists"/> is for tests.</summary>
    public static List<Tile> Items(Store store, PathGuard guard, int max = MaxTiles)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var list = new List<Tile>();
        foreach (var (path, pos, dur, _) in store.AllResume())
        {
            if (list.Count >= max) break;
            var segs = PathGuard.Segments(path);
            if (segs.Length < 2 || !seen.Add(path)) continue;
            var root = guard.Root(segs[0]);
            if (root is null || root.Hidden) continue;
            if (FileTypes.Kind(segs[^1]) != "video") continue;
            string full;
            try
            {
                full = guard.Resolve(path).FullPath;
            }
            catch (RouteException) { continue; }
            if (!File.Exists(full)) continue;
            var folder = segs.Length > 2 ? segs[^2] : root.Name;
            list.Add(new Tile(path, folder, segs[^1], dur > 0 ? Math.Max(0, dur - pos) : 0));
        }
        return list;
    }

    public static string Subtitle(Tile t)
    {
        if (t.Left <= 0) return t.Folder;
        var min = (int)Math.Ceiling(t.Left / 60);
        return min >= 60 ? $"{t.Folder} · {min / 60} h {min % 60:00} min left" : $"{t.Folder} · {Math.Max(1, min)} min left";
    }

    public static string Title(string fileName)
    {
        var dot = fileName.LastIndexOf('.');
        return dot > 0 ? fileName[..dot] : fileName;
    }

    public static async Task<TransitPreview> Build(HttpContext ctx, Store store, PathGuard guard)
    {
        var now = DateTimeOffset.UtcNow;
        try
        {
            var b = new TransitPreviewBuilder().Section("Continue watching");
            foreach (var t in Items(store, guard))
                b.Tile(Title(t.Name),
                    TransitPreview.Url(ctx, ImagePath + "?path=" + Uri.EscapeDataString(t.Path)),
                    TransitPreviewBuilder.Action("play", t.Path),
                    subtitle: Subtitle(t), ratio: TransitPreviewRatio.Wide, playable: true);
            return b.Build(now, TimeSpan.FromHours(6));
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            return TransitPreview.Empty(now);
        }
    }
}

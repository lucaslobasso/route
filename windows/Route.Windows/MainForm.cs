using System.Net;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Route.Windows;

/// <summary>
/// The window: a WebView2 showing the Route web client served by a Route server elsewhere
/// (Docker, the NAS). It never starts a server. When the server does not answer, a small page
/// explains it and offers Retry.
/// </summary>
public sealed class MainForm : Form
{
    public const string WindowTitle = "Route";

    // transit-ui tokens: --bg, --text, --muted, Route's --accent / --on-accent.
    static readonly Color Bg = Color.FromArgb(0x24, 0x1d, 0x22);

    readonly Settings settings;
    readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Bg };
    readonly WindowChrome chrome;
    static readonly HttpClient Probe = new() { Timeout = TimeSpan.FromSeconds(5) };

    readonly EventHandler displayChanged;
    readonly RegisteredWaitHandle? showWait;

    /// <param name="showSignal">Set by a second launch: bring this window back (see Program.cs).</param>
    public MainForm(Settings settings, EventWaitHandle? showSignal = null)
    {
        this.settings = settings;
        displayChanged = (_, _) => { if (IsHandleCreated) BeginInvoke(EnsureOnScreen); };
        Microsoft.Win32.SystemEvents.DisplaySettingsChanged += displayChanged;
        if (showSignal is not null)
            showWait = ThreadPool.RegisterWaitForSingleObject(showSignal, (_, _) => { if (IsHandleCreated) BeginInvoke(ShowWindow); }, null, -1, false);
        chrome = new WindowChrome(this, () => web.CoreWebView2);
        Text = WindowTitle;
        BackColor = Bg;
        MinimumSize = new Size(640, 480);
        using (var s = typeof(MainForm).Assembly.GetManifestResourceStream("route.ico"))
            if (s is not null) Icon = new Icon(s);
        RestorePlacement();
        Controls.Add(web);
        Load += async (_, _) => await Start();
    }

    async Task Start()
    {
        var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "WebView2"));
        await web.EnsureCoreWebView2Async(env);
        chrome.BringOverlayToTop();
        var core = web.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsZoomControlEnabled = true;
        // Dropping files from Explorer onto the page (drop-to-upload) is handled by WebView2 itself: HTML5
        // drag events reach the page as long as the host allows external drops. Media keys also reach the page
        // (Media Session API) with no host code.
        web.AllowExternalDrop = true;
        AddDeviceKey(core);
        core.WebMessageReceived += OnMessage;
        // The web Fullscreen API (element.requestFullscreen) goes through the same window toggle.
        core.ContainsFullScreenElementChanged += (_, _) => SetFullscreen(core.ContainsFullScreenElement);
        core.NewWindowRequested += (_, e) => e.Handled = true;
        // A new page reports its own caption rects; the old ones are stale.
        core.NavigationStarting += (_, _) => chrome.Reset();
        core.DocumentTitleChanged += (_, _) =>
        {
            var t = core.DocumentTitle;
            Text = string.IsNullOrWhiteSpace(t) || t.StartsWith("data:", StringComparison.Ordinal) ? WindowTitle : t;
        };
        await Connect();
    }

    /// <summary>
    /// Shared transit PIN gate: a Windows host is trusted like the TV and sends the device key as
    /// X-Transit-Device on every request to the server origin (fetch, XHR and media alike), and only there.
    /// </summary>
    void AddDeviceKey(CoreWebView2 core)
    {
        var key = settings.DeviceKey?.Trim();
        if (string.IsNullOrEmpty(key)) return;
        var origin = new Uri(settings.ServerUrl).GetLeftPart(UriPartial.Authority);
        core.AddWebResourceRequestedFilter(origin + "/*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, e) =>
        {
            if (Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var u)
                && string.Equals(u.GetLeftPart(UriPartial.Authority), origin, StringComparison.OrdinalIgnoreCase))
                e.Request.Headers.SetHeader("X-Transit-Device", key);
        };
    }

    async Task Connect()
    {
        var url = settings.ServerUrl;
        web.CoreWebView2.NavigateToString(Page("Connecting to " + url + " ...", null));
        string? error = null;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, url + "/healthz");
            using var res = await Probe.SendAsync(req);
            if (!res.IsSuccessStatusCode) error = $"The server answered {(int)res.StatusCode}.";
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or InvalidOperationException)
        {
            error = e.Message;
        }
        if (error is null) web.CoreWebView2.Navigate(url + "/");
        else web.CoreWebView2.NavigateToString(Page("Route could not reach its server",
            $"{error}\n\nServer: {url}\nChange it in {settings.Path} (\"server\"), or start the Route server (Docker) and retry."));
    }

    void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string json;
        try { json = e.WebMessageAsJson; } catch { return; }
        if (chrome.OnWebMessage(json)) return; // window:min|max|close|hello, {type:'chrome'}
        if (json == "\"retry\"") _ = Connect();
        else if (json == "\"fullscreen:1\"") SetFullscreen(true);
        else if (json == "\"fullscreen:0\"") SetFullscreen(false);
        else if (json == "\"fullscreen:toggle\"") SetFullscreen(!fullscreen); // F11 pressed inside the page
    }

    bool fullscreen;
    FormBorderStyle prevBorder;
    FormWindowState prevState;
    Rectangle prevBounds;

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.F11)
        {
            SetFullscreen(!fullscreen);
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    /// <summary>Borderless over the whole current screen (taskbar included); leaving restores border, state and bounds.</summary>
    void SetFullscreen(bool on)
    {
        if (on != fullscreen)
        {
            if (on)
            {
                prevBorder = FormBorderStyle;
                prevState = WindowState;
                prevBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                SavePlacement();
                var screen = Screen.FromControl(this).Bounds;
                // Maximized with a border would stop at the work area; drop to Normal, remove the border, then cover the screen.
                WindowState = FormWindowState.Normal;
                FormBorderStyle = FormBorderStyle.None;
                Bounds = screen;
            }
            else
            {
                FormBorderStyle = prevBorder;
                WindowState = FormWindowState.Normal;
                Bounds = prevBounds;
                if (prevState == FormWindowState.Maximized) WindowState = FormWindowState.Maximized;
            }
            fullscreen = on;
            chrome.Fullscreen = on;
        }
        try { web.CoreWebView2?.PostWebMessageAsString("fullscreen-changed:" + (fullscreen ? "1" : "0")); } catch { }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        chrome.HandleCreated(); // frameless: see WindowChrome.cs
    }

    protected override void WndProc(ref Message m)
    {
        if (chrome.WndProc(ref m, base.WndProc)) return;
        base.WndProc(ref m);
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        SavePlacement();
        base.OnFormClosing(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            Microsoft.Win32.SystemEvents.DisplaySettingsChanged -= displayChanged;
            showWait?.Unregister(null);
        }
        base.Dispose(disposing);
    }

    /// <summary>Second launch: restore, make sure the window is on a screen that is on, and bring it forward.</summary>
    void ShowWindow()
    {
        EnsureOnScreen(); // before Show(): hidden / minimized windows are not moved when a display goes away
        Show();
        if (WindowState == FormWindowState.Minimized)
        {
            WindowState = FormWindowState.Normal;
            EnsureOnScreen(); // RestoreBounds are only reliable before the restore
        }
        Activate();
    }

    /// <summary>True when the top strip (title bar area) of the rectangle is clearly on some screen.</summary>
    static bool OnScreen(Rectangle r)
    {
        var strip = new Rectangle(r.X, r.Y, r.Width, 48);
        return Screen.AllScreens.Any(s =>
        {
            var i = Rectangle.Intersect(strip, s.WorkingArea);
            return i.Width >= 120 && i.Height >= 24;
        });
    }

    /// <summary>The window is on a screen that is gone (second monitor off): move it to the screen under the cursor.</summary>
    void EnsureOnScreen()
    {
        var maximized = WindowState == FormWindowState.Maximized;
        var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        if (OnScreen(b)) return;
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        var w = Math.Max(MinimumSize.Width, Math.Min(b.Width, area.Width * 9 / 10));
        var h = Math.Max(MinimumSize.Height, Math.Min(b.Height, area.Height * 9 / 10));
        var target = new Rectangle(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h);
        if (maximized) WindowState = FormWindowState.Normal;
        Bounds = target;
        if (maximized) WindowState = FormWindowState.Maximized;
    }

    void RestorePlacement()
    {
        var p = Placement.Load();
        var rect = p is null ? Rectangle.Empty : new Rectangle(p.X, p.Y, p.Width, p.Height);
        StartPosition = FormStartPosition.Manual;
        if (p is null || rect.Width < 640 || rect.Height < 480 || !OnScreen(rect))
        {
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            var w = Math.Min(1280, area.Width * 9 / 10);
            var h = Math.Min(800, area.Height * 9 / 10);
            Bounds = new Rectangle(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h);
            return;
        }
        Bounds = rect;
        if (p.Maximized) WindowState = FormWindowState.Maximized;
    }

    void SavePlacement()
    {
        if (fullscreen)
        {
            // Closing while fullscreen: keep the windowed placement from before.
            new Placement { X = prevBounds.X, Y = prevBounds.Y, Width = prevBounds.Width, Height = prevBounds.Height, Maximized = prevState == FormWindowState.Maximized }.Save();
            return;
        }
        var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        new Placement { X = b.X, Y = b.Y, Width = b.Width, Height = b.Height, Maximized = WindowState == FormWindowState.Maximized }.Save();
    }

    /// <summary>A small page for "connecting" and errors, with a Retry button when something failed.</summary>
    static string Page(string title, string? detail)
    {
        var body = detail is null
            ? ""
            : $"<pre>{WebUtility.HtmlEncode(detail)}</pre><button onclick=\"chrome.webview.postMessage('retry')\">Retry</button>";
        return "<!doctype html><html><head><meta charset=utf-8><title>Route</title><style>"
            + "body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#241d22;color:#f1e9ee;font:15px 'Segoe UI',sans-serif}"
            + "div{max-width:640px;padding:24px}h1{font-size:22px;margin:0 0 12px}pre{white-space:pre-wrap;color:#a5989f;font:13px Consolas,monospace;max-height:50vh;overflow:auto}"
            + "button{margin-top:12px;padding:8px 20px;border:0;border-radius:18px;background:#c98bc0;color:#1f0f1c;font:600 14px 'Segoe UI';cursor:pointer}"
            + "</style></head><body>" + WindowChrome.PageCaption(WindowTitle, "#f1e9ee", "#a5989f", "#d9534f") + $"<div><h1>{WebUtility.HtmlEncode(title)}</h1>{body}</div></body></html>";
    }
}

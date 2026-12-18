using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace Decksmith;

internal readonly record struct LaunchMode(bool Smoke, bool Primary, bool Background, string? Scenario = null)
{
    public static LaunchMode Parse(string[] args)
    {
        bool smoke = args.Contains("--smoke");
        bool primary = !smoke && args.Contains("--primary");
        string? scenario = args.FirstOrDefault(a => a.StartsWith("--scenario=", StringComparison.OrdinalIgnoreCase))?["--scenario=".Length..];
        return new(smoke, primary, primary && args.Contains("--background"), string.IsNullOrWhiteSpace(scenario) ? null : scenario);
    }
}

// One attempt per process. A WebView reload, disconnect or second invocation
// must never silently undo a user's decision to disarm.
internal sealed class PrimarySession
{
    readonly Action<string>? append;
    bool pending;
    bool initialized;
    bool? online, armed;
    int images;

    public PrimarySession(Action<string>? append)
    {
        this.append = append;
        pending = append != null;
        Log("Primary startup requested.");
    }

    public static PrimarySession Open(string directory)
    {
        string path = Path.Combine(directory, "primary.log");
        return new(line =>
        {
            if (File.Exists(path) && new FileInfo(path).Length > 128 * 1024)
                File.WriteAllText(path, line);
            else File.AppendAllText(path, line);
        });
    }

    public void Initialize()
    {
        if (initialized) Cancel();
        initialized = true;
    }

    public void Cancel() => pending = false;

    public bool Start(Action connect, Action setBrightness, Action arm)
    {
        if (!pending || !initialized) return false;
        pending = false;
        Log("Editor ready. Connecting MK.2.");
        try { connect(); }
        catch (Exception e)
        {
            Log(e switch
            {
                InvalidOperationException => "Connection refused. Another deck editor is running.",
                FileNotFoundException => "Connection failed. MK.2 not found.",
                _ => "Connection failed. MK.2 unavailable or busy."
            });
            throw;
        }
        Log("MK.2 connected.");
        online = true;
        try
        {
            setBrightness();
            Log("Brightness set to 70%.");
        }
        catch (NotSupportedException) { Log("Brightness control unavailable."); }
        arm();
        return true;
    }

    public void State(bool connected, bool live)
    {
        if (append == null) return;
        if (online != connected) Log(connected ? "MK.2 connected." : "MK.2 disconnected.");
        if (armed != live) Log(live ? "Live actions armed." : "Live actions disarmed.");
        online = connected;
        armed = live;
    }

    public void ImageWritten(int index)
    {
        if (append == null || images == 0x7fff || index is < 0 or >= 15) return;
        int bit = 1 << index;
        if ((images & bit) != 0) return;
        images |= bit;
        Log($"Key images written: {System.Numerics.BitOperations.PopCount((uint)images)}/15.");
    }

    // Only static descriptions and exception types. Exception messages, input
    // values, device paths and profile contents can contain personal data.
    public void Error(string operation, Exception? error = null)
    {
        if (append == null) return;
        Log(error == null ? $"{operation} failed." : $"{operation} failed ({error.GetType().Name}).");
    }

    void Log(string text)
    {
        if (append == null) return;
        try { append($"{DateTimeOffset.Now:O} {text}{Environment.NewLine}"); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}

internal sealed class LowBatteryAlertTracker
{
    public const int LowThreshold = 15;
    public const int ResetThreshold = 20;

    string? trackedDevice;
    bool alerted;

    public bool ShouldNotify(string? deviceId, int? batteryPercent, bool charging)
    {
        if (string.IsNullOrWhiteSpace(deviceId))
        {
            Reset();
            return false;
        }
        if (batteryPercent is not int percent) return false;

        if (!string.Equals(trackedDevice, deviceId, StringComparison.Ordinal))
        {
            trackedDevice = deviceId;
            alerted = false;
        }

        if (charging || percent >= ResetThreshold)
        {
            alerted = false;
            return false;
        }

        if (!charging && percent <= LowThreshold && !alerted)
        {
            alerted = true;
            return true;
        }

        return false;
    }

    public void Reset()
    {
        trackedDevice = null;
        alerted = false;
    }
}

internal sealed class MouseAutoReconnectPolicy
{
    public bool AutoConnectEnabled { get; private set; } = true;
    public bool Sleeping { get; private set; }

    public void OnUserConnect()
    {
        AutoConnectEnabled = true;
        Sleeping = false;
    }

    public void OnUserDisconnect()
    {
        AutoConnectEnabled = false;
        Sleeping = false;
    }

    public void OnMouseSleep()
    {
        Sleeping = true;
    }

    public void OnMouseConnected()
    {
        Sleeping = false;
    }

    public string? PickReconnectTarget(bool currentlyConnected, string? activeCandidateId, DetectedMouse[] detected)
    {
        if (!AutoConnectEnabled || detected is not { Length: > 0 }) return null;
        if (!currentlyConnected) return detected[0].Id;

        if (activeCandidateId != null)
        {
            if (!detected.Any(m => string.Equals(m.Id, activeCandidateId, StringComparison.OrdinalIgnoreCase)))
                return detected[0].Id;

            if (IsLogitechWired(detected[0]) && !IsLogitechWiredId(activeCandidateId))
                return detected[0].Id;
        }

        return null;
    }

    static bool IsLogitechWired(DetectedMouse m) =>
        string.Equals(m.Vendor, "Logitech", StringComparison.OrdinalIgnoreCase) &&
        string.Equals(m.Transport, "USB", StringComparison.OrdinalIgnoreCase);

    static bool IsLogitechWiredId(string id) =>
        id.StartsWith("logi:C0", StringComparison.OrdinalIgnoreCase);
}

internal sealed record TrayPageItem(string Id, string Name);

internal sealed record TrayDeskProfileItem(
    string Id,
    string Name,
    string? PageId,
    int? MouseProfile,
    int? MouseDpi,
    bool? LightOn,
    int? LightBrightness,
    int? LightKelvin);

internal sealed record TrayConfigSummary(
    TrayPageItem[] Pages,
    string? ActivePageId,
    TrayDeskProfileItem[] DeskProfiles,
    string? ActiveDeskProfileId)
{
    public static readonly TrayDeskProfileItem[] DefaultDeskProfiles =
    [
        new("work", "Daily / Work", "everyday", 1, 1600, true, 55, 4500),
        new("gaming", "Gaming", "work", 2, 800, false, null, null),
        new("call", "Video Call", "media", 1, null, true, 70, 4200)
    ];

    public static TrayConfigSummary Parse(string? pagesJson)
    {
        if (string.IsNullOrWhiteSpace(pagesJson))
            return new([], null, DefaultDeskProfiles, null);

        try
        {
            using var doc = JsonDocument.Parse(pagesJson);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return new([], null, DefaultDeskProfiles, null);

            List<TrayPageItem> pages = [];
            HashSet<string> seenPages = new(StringComparer.Ordinal);
            if (root.TryGetProperty("pages", out var pagesEl) && pagesEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var pageEl in pagesEl.EnumerateArray())
                {
                    if (pageEl.ValueKind != JsonValueKind.Object) continue;
                    string? id = ReadNonEmptyString(pageEl, "id");
                    if (id == null || !seenPages.Add(id)) continue;
                    string name = ReadNonEmptyString(pageEl, "name") ?? id;
                    pages.Add(new(id, name));
                }
            }

            string? activePageId = ReadNonEmptyString(root, "active");

            List<TrayDeskProfileItem> deskProfiles = [];
            HashSet<string> seenProfiles = new(StringComparer.Ordinal);
            if (root.TryGetProperty("deskProfiles", out var profilesEl) && profilesEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var profileEl in profilesEl.EnumerateArray())
                {
                    var item = ParseDeskProfileElement(profileEl);
                    if (item == null || !seenProfiles.Add(item.Id)) continue;
                    deskProfiles.Add(item);
                }
            }

            string? activeDeskProfileId = ReadNonEmptyString(root, "activeDeskProfile");

            return new(
                pages.ToArray(),
                activePageId,
                deskProfiles.Count > 0 ? deskProfiles.ToArray() : DefaultDeskProfiles,
                activeDeskProfileId);
        }
        catch (JsonException)
        {
            return new([], null, DefaultDeskProfiles, null);
        }
    }

    internal static TrayDeskProfileItem? ParseDeskProfileElement(JsonElement el, TrayDeskProfileItem? fallback = null)
    {
        if (el.ValueKind != JsonValueKind.Object) return null;
        string? id = ReadNonEmptyString(el, "id") ?? fallback?.Id;
        if (id == null) return null;

        string name = ReadNonEmptyString(el, "name") ?? fallback?.Name ?? id;

        string? pageId = fallback?.PageId;
        if (el.TryGetProperty("pageId", out var pageIdEl))
            pageId = pageIdEl.ValueKind == JsonValueKind.String ? TrimOrNull(pageIdEl.GetString()) : null;
        else if (el.TryGetProperty("page", out var pageEl))
            pageId = pageEl.ValueKind == JsonValueKind.String ? TrimOrNull(pageEl.GetString()) : null;

        int? mouseProfile = fallback?.MouseProfile;
        if (el.TryGetProperty("mouseProfile", out var mpEl))
            mouseProfile = ReadNullableInt(mpEl);

        int? mouseDpi = fallback?.MouseDpi;
        if (el.TryGetProperty("mouseDpi", out var dpiEl))
            mouseDpi = ReadNullableInt(dpiEl);

        bool? lightOn = fallback?.LightOn;
        int? lightBrightness = fallback?.LightBrightness;
        int? lightKelvin = fallback?.LightKelvin;

        if (el.TryGetProperty("light", out var lightEl))
        {
            if (lightEl.ValueKind == JsonValueKind.Object)
            {
                lightOn = lightEl.TryGetProperty("on", out var onEl) ? ReadNullableBool(onEl) : null;
                lightBrightness = lightEl.TryGetProperty("brightness", out var brEl) ? ReadNullableInt(brEl) : null;
                lightKelvin = lightEl.TryGetProperty("kelvin", out var kEl)
                    ? ReadNullableInt(kEl)
                    : lightEl.TryGetProperty("temperature", out var tEl) ? ReadNullableInt(tEl) : null;
            }
            else if (lightEl.ValueKind == JsonValueKind.Null)
            {
                lightOn = null;
                lightBrightness = null;
                lightKelvin = null;
            }
        }
        else
        {
            if (el.TryGetProperty("lightOn", out var loEl))
                lightOn = ReadNullableBool(loEl);
            if (el.TryGetProperty("lightBrightness", out var lbEl))
                lightBrightness = ReadNullableInt(lbEl);
            if (el.TryGetProperty("lightKelvin", out var lkEl))
                lightKelvin = ReadNullableInt(lkEl);
        }

        return new(id, name, pageId, mouseProfile, mouseDpi, lightOn, lightBrightness, lightKelvin);
    }

    static string? ReadNonEmptyString(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var el) && el.ValueKind == JsonValueKind.String
            ? TrimOrNull(el.GetString())
            : null;

    static string? TrimOrNull(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    static int? ReadNullableInt(JsonElement el) =>
        el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out int value) ? value : null;

    static bool? ReadNullableBool(JsonElement el) => el.ValueKind switch
    {
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => null
    };
}

internal static class TrayFormatter
{
    public const int MaxTooltipLength = 63;
    public static readonly int[] QuickDpiSteps = [800, 1200, 1600, 2400];

    public static string FormatDeckActionLabel(bool deckConnected, bool armed) =>
        !deckConnected
            ? "Stream Deck: Connect MK.2"
            : armed
                ? "Stream Deck: Live (Pause)"
                : "Stream Deck: Preview (Go Live)";

    public static string FormatMouseProfileLabel(MouseProfileInfo profile) =>
        profile.ReportRateHz is int hz
            ? $"P{profile.Index} · {hz}Hz"
            : $"P{profile.Index}";

    internal static string ShortMouseName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return "Mouse";
        string trimmed = name.Trim();
        if (trimmed.EndsWith(" (Wireless)", StringComparison.OrdinalIgnoreCase))
            trimmed = trimmed[..^" (Wireless)".Length].TrimEnd();
        else if (trimmed.EndsWith(" (Wired)", StringComparison.OrdinalIgnoreCase))
            trimmed = trimmed[..^" (Wired)".Length].TrimEnd();
        return trimmed.Length > 0 ? trimmed : "Mouse";
    }

    public static string FormatMouseLabel(LogitechReading? mouse, bool sleeping = false)
    {
        if (mouse == null) return sleeping ? "Mouse: Sleeping (move to wake)" : "Mouse: Disconnected";

        List<string> parts = [ShortMouseName(mouse.Name)];
        if (mouse.Battery is int battery)
            parts.Add(mouse.Charging == true ? $"{battery}% · Charging" : $"{battery}%");
        if (mouse.Dpi is int dpi)
            parts.Add($"{dpi} DPI");
        return string.Join(" · ", parts);
    }

    public static string FormatLightActionLabel(LightState? light)
    {
        if (light == null) return "Key Light: Offline";
        return light.On ? $"Key Light: Turn Off ({light.Brightness}%)" : "Key Light: Turn On";
    }

    public static string FormatTooltip(bool deckConnected, bool armed, LogitechReading? mouse, LightState? light)
    {
        List<string> parts = ["Decksmith"];
        if (mouse != null)
        {
            if (mouse.Battery is int battery)
                parts.Add(mouse.Charging == true ? $"Mouse {battery}% (Charging)" : $"Mouse {battery}%");
            else if (mouse.Dpi is int dpi)
                parts.Add($"Mouse {dpi} DPI");
            else if (!string.IsNullOrWhiteSpace(mouse.Name))
                parts.Add(ShortMouseName(mouse.Name));
        }
        if (light != null)
            parts.Add(light.On ? $"Light {light.Brightness}%" : "Light Off");
        parts.Add(armed ? "Live" : deckConnected ? "Preview" : "Ready");

        string text = string.Join(" · ", parts);
        return text.Length <= MaxTooltipLength ? text : string.Concat(text.AsSpan(0, MaxTooltipLength - 1), "…");
    }
}

sealed partial class Editor
{
    readonly PrimarySession primary;
    readonly LowBatteryAlertTracker lowBatteryAlert = new();
    readonly Dictionary<int, ToolStripMenuItem> trayDpiItems = new();
    readonly Dictionary<string, ToolStripMenuItem> trayDeskProfileItems = new(StringComparer.Ordinal);
    readonly Dictionary<string, ToolStripMenuItem> trayPageItems = new(StringComparer.Ordinal);
    readonly Dictionary<int, ToolStripMenuItem> trayMouseProfileItems = new();
    TrayConfigSummary trayConfig = TrayConfigSummary.Parse(null);
    string? activePageId;
    string? activeDeskProfileId;
    string? lastMouseProfilesKey;
    NotifyIcon? tray;
    TrayPopoverForm? trayPopover;
    DateTime lastPopoverDeactivateUtc;
    ToolStripMenuItem? trayDeskProfilesMenu;
    ToolStripMenuItem? trayDeckLiveItem;
    ToolStripMenuItem? trayPagesMenu;
    ToolStripMenuItem? trayMouseStatusItem;
    ToolStripMenuItem? trayMouseProfilesMenu;
    ToolStripMenuItem? trayDpiMenu;
    ToolStripMenuItem? trayLightToggleItem;
    RegisteredWaitHandle? restoreRequest;
    bool startingHidden, allowClose;

    // Grant foreground activation only to an existing copy of this executable
    // in this Windows session. The event carries no commands or device state.
    [DllImport("user32.dll")]
    static extern bool AllowSetForegroundWindow(int processId);

    internal static void RequestRestore(EventWaitHandle signal)
    {
        using var me = Process.GetCurrentProcess();
        foreach (var process in Process.GetProcessesByName(me.ProcessName))
        {
            using (process)
            {
                try
                {
                    if (process.Id != me.Id && process.SessionId == me.SessionId &&
                        string.Equals(process.MainModule?.FileName, Environment.ProcessPath, StringComparison.OrdinalIgnoreCase))
                        AllowSetForegroundWindow(process.Id);
                }
                catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception) { }
            }
        }
        signal.Set();
    }

    internal void ListenForRestore(EventWaitHandle signal)
    {
        Shown += (_, _) => restoreRequest = ThreadPool.RegisterWaitForSingleObject(signal, (_, _) =>
        {
            try { BeginInvoke(RestoreEditor); }
            catch (InvalidOperationException) { } // Exiting.
        }, null, Timeout.Infinite, false);
    }

    void StartInTray(bool startHidden)
    {
        if (startHidden)
        {
            startingHidden = true;
            WindowState = FormWindowState.Minimized;
        }

        var menu = new ContextMenuStrip();

        trayDeskProfilesMenu = new ToolStripMenuItem("Desk Profiles");
        menu.Items.Add(trayDeskProfilesMenu);

        trayDeckLiveItem = new ToolStripMenuItem(
            TrayFormatter.FormatDeckActionLabel(devices.DeckConnected, live.Armed),
            null,
            (_, _) => OnTrayDeckLiveClicked());
        menu.Items.Add(trayDeckLiveItem);

        trayPagesMenu = new ToolStripMenuItem("Stream Deck Pages");
        menu.Items.Add(trayPagesMenu);

        menu.Items.Add(new ToolStripSeparator());

        trayMouseStatusItem = new ToolStripMenuItem(TrayFormatter.FormatMouseLabel(reading, mouseAutoReconnect.Sleeping))
        {
            Enabled = false
        };
        menu.Items.Add(trayMouseStatusItem);

        trayMouseProfilesMenu = new ToolStripMenuItem("Mouse Profile")
        {
            Enabled = false
        };
        menu.Items.Add(trayMouseProfilesMenu);

        trayDpiMenu = new ToolStripMenuItem("Quick DPI");
        trayDpiItems.Clear();
        foreach (int dpi in TrayFormatter.QuickDpiSteps)
        {
            int stepDpi = dpi;
            var item = new ToolStripMenuItem($"{stepDpi} DPI", null, (_, _) => OnTrayDpiSelected(stepDpi));
            trayDpiItems[stepDpi] = item;
            trayDpiMenu.DropDownItems.Add(item);
        }
        menu.Items.Add(trayDpiMenu);

        trayLightToggleItem = new ToolStripMenuItem(
            TrayFormatter.FormatLightActionLabel(lights.State),
            null,
            (_, _) =>
            {
                if (lights.State != null) _ = AccessoryCommand("light", "apply", "toggle");
            });
        menu.Items.Add(trayLightToggleItem);

        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Open Decksmith", null, (_, _) => RestoreEditor());
        menu.Items.Add("Quit Decksmith", null, (_, _) => { allowClose = true; Close(); });

        tray = new NotifyIcon
        {
            Icon = Icon ?? SystemIcons.Application,
            Text = "Decksmith · Starting",
            ContextMenuStrip = menu,
            Visible = true
        };
        tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) ShowOrToggleTrayPopover(); };
        tray.DoubleClick += (_, _) => { trayPopover?.Hide(); RestoreEditor(); };
        UpdateTrayConfig(store.Read());
        UpdateTrayAccessories();
    }

    static void ClearDropDownItems(ToolStripMenuItem menu)
    {
        while (menu.DropDownItems.Count > 0)
        {
            var item = menu.DropDownItems[0];
            menu.DropDownItems.RemoveAt(0);
            item.Dispose();
        }
    }

    void UpdateTrayConfig(string? pagesJson)
    {
        trayConfig = TrayConfigSummary.Parse(pagesJson);
        if (trayConfig.ActivePageId != null)
            activePageId = trayConfig.ActivePageId;
        if (trayConfig.ActiveDeskProfileId != null)
            activeDeskProfileId = trayConfig.ActiveDeskProfileId;
        else if (activeDeskProfileId != null &&
            !trayConfig.DeskProfiles.Any(p => string.Equals(p.Id, activeDeskProfileId, StringComparison.Ordinal)))
            activeDeskProfileId = null;

        if (IsDisposed || tray == null) return;

        if (trayDeskProfilesMenu != null)
        {
            ClearDropDownItems(trayDeskProfilesMenu);
            trayDeskProfileItems.Clear();
            foreach (var profile in trayConfig.DeskProfiles)
            {
                var target = profile;
                var item = new ToolStripMenuItem(target.Name, null, (_, _) => _ = ApplyDeskProfileAsync(target, notifyWebView: true));
                trayDeskProfileItems[target.Id] = item;
                trayDeskProfilesMenu.DropDownItems.Add(item);
            }
            trayDeskProfilesMenu.Enabled = trayConfig.DeskProfiles.Length > 0;
        }

        if (trayPagesMenu != null)
        {
            ClearDropDownItems(trayPagesMenu);
            trayPageItems.Clear();
            foreach (var page in trayConfig.Pages)
            {
                string pageId = page.Id;
                var item = new ToolStripMenuItem(page.Name, null, (_, _) => OnTrayPageSelected(pageId));
                trayPageItems[pageId] = item;
                trayPagesMenu.DropDownItems.Add(item);
            }
            trayPagesMenu.Enabled = trayConfig.Pages.Length > 0;
        }

        RefreshTrayCheckmarks();
    }

    void RefreshTrayCheckmarks()
    {
        foreach (var (id, item) in trayDeskProfileItems)
            item.Checked = string.Equals(activeDeskProfileId, id, StringComparison.Ordinal);

        foreach (var (id, item) in trayPageItems)
            item.Checked = string.Equals(activePageId, id, StringComparison.Ordinal);

        RefreshTrayPopover();
    }

    TrayPopoverState BuildPopoverState() => new(
        devices.DeckConnected,
        live.Armed,
        trayConfig.Pages,
        activePageId,
        trayConfig.DeskProfiles,
        activeDeskProfileId,
        reading,
        mouse.Connected,
        mouseAutoReconnect.Sleeping,
        lights.State);

    void RefreshTrayPopover()
    {
        if (trayPopover is { IsDisposed: false, Visible: true })
            trayPopover.UpdateState(BuildPopoverState());
    }

    void ShowOrToggleTrayPopover()
    {
        if (IsDisposed || tray == null) return;
        if (trayPopover is { IsDisposed: false, Visible: true })
        {
            trayPopover.Hide();
            return;
        }
        if ((DateTime.UtcNow - lastPopoverDeactivateUtc).TotalMilliseconds < 200) return;

        trayPopover ??= new TrayPopoverForm(
            onOpenStudio: () => { trayPopover?.Hide(); RestoreEditor(); },
            onApplyDeskProfile: profile => _ = ApplyDeskProfileAsync(profile, notifyWebView: true),
            onSetMouseDpi: dpi => OnTrayDpiSelected(dpi),
            onSelectMouseProfile: profileIndex =>
            {
                if (mouse.Connected)
                    _ = AccessoryCommand("mouse", "profile", profileIndex.ToString(CultureInfo.InvariantCulture));
            },
            onToggleLight: () =>
            {
                if (lights.State != null) _ = AccessoryCommand("light", "apply", "toggle");
            },
            onSetLightBrightness: pct =>
            {
                if (lights.State != null)
                {
                    int clamped = Math.Clamp(pct, 5, 100);
                    _ = AccessoryCommand("light", "apply", $"brightness:{clamped.ToString(CultureInfo.InvariantCulture)}");
                }
            },
            onToggleDeckLive: () => OnTrayDeckLiveClicked(),
            onSelectPage: pageId => OnTrayPageSelected(pageId),
            onQuit: () => { trayPopover?.Hide(); allowClose = true; Close(); },
            onDeactivated: () => lastPopoverDeactivateUtc = DateTime.UtcNow);

        _ = trayPopover.Handle;
        trayPopover.UpdateState(BuildPopoverState());

        Point cursor = Cursor.Position;
        Rectangle workArea = Screen.FromPoint(cursor).WorkingArea;
        trayPopover.Location = TrayPopoverLayout.AnchorAboveTray(cursor, workArea, trayPopover.Size);
        trayPopover.Show();
        trayPopover.Activate();
    }

    void OnTrayDeckLiveClicked()
    {
        if (IsDisposed) return;
        primary.Cancel();
        if (!devices.DeckConnected)
        {
            try
            {
                devices.ConnectDeck();
                try { devices.SetPrimaryBrightness(); }
                catch (NotSupportedException) { }
                live.Set(true);
                Status();
            }
            catch (Exception ex)
            {
                primary.Error("MK.2 connection", ex);
                Status(ex.Message);
            }
            return;
        }

        live.Set(!live.Armed && Environment.TickCount64 >= learnUntil);
        Status();
    }

    void OnTrayPageSelected(string pageId)
    {
        if (IsDisposed) return;
        activePageId = pageId;
        Send(new { type = "page", id = pageId });
        RefreshTrayCheckmarks();
    }

    async Task HandleWebDeskProfileAsync(JsonElement msg)
    {
        string? id = msg.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.String
            ? idEl.GetString()
            : null;
        var fallback = string.IsNullOrWhiteSpace(id)
            ? null
            : trayConfig.DeskProfiles.FirstOrDefault(p => string.Equals(p.Id, id.Trim(), StringComparison.Ordinal));
        var profile = TrayConfigSummary.ParseDeskProfileElement(msg, fallback);
        if (profile == null) return;
        await ApplyDeskProfileAsync(profile, notifyWebView: false);
    }

    async Task ApplyDeskProfileAsync(TrayDeskProfileItem profile, bool notifyWebView = true)
    {
        if (IsDisposed) return;

        activeDeskProfileId = profile.Id;
        bool hasPage = !string.IsNullOrWhiteSpace(profile.PageId) &&
            trayConfig.Pages.Any(p => string.Equals(p.Id, profile.PageId, StringComparison.Ordinal));
        if (hasPage)
            activePageId = profile.PageId;

        RefreshTrayCheckmarks();

        if (notifyWebView)
        {
            if (hasPage)
                Send(new { type = "page", id = profile.PageId });
            Send(new { type = "deskProfile", id = profile.Id });
        }

        if (mouse.Connected)
        {
            bool hasProfile = profile.MouseProfile is int mp &&
                reading?.Details?.Profiles is { Length: > 0 } profiles &&
                profiles.Any(p => p.Enabled && p.Index == mp);
            if (hasProfile && profile.MouseProfile is int targetProfile)
            {
                await AccessoryCommand("mouse", "profile", targetProfile.ToString(CultureInfo.InvariantCulture));
            }
            else if (profile.MouseDpi is int dpi && reading?.CanSetDpi == true)
            {
                int clampedDpi = Math.Clamp(dpi, 100, 35000);
                await AccessoryCommand("mouse", "apply", clampedDpi.ToString(CultureInfo.InvariantCulture));
            }
        }

        if (!IsDisposed && lights.State != null && profile.LightOn is bool lightOn)
        {
            await AccessoryCommand("light", "apply", lightOn ? "on" : "off");
            if (!IsDisposed && lightOn && lights.State != null)
            {
                if (profile.LightBrightness is int brightness)
                {
                    int clampedBrightness = Math.Clamp(brightness, 1, 100);
                    await AccessoryCommand("light", "apply", $"brightness:{clampedBrightness.ToString(CultureInfo.InvariantCulture)}");
                }
                if (!IsDisposed && lights.State != null && profile.LightKelvin is int kelvin)
                {
                    int clampedKelvin = Math.Clamp(kelvin, 2900, 7000);
                    await AccessoryCommand("light", "apply", $"temperature:{clampedKelvin.ToString(CultureInfo.InvariantCulture)}");
                }
            }
        }

        RefreshTrayCheckmarks();
        UpdateTrayAccessories();
    }

    void OnTrayDpiSelected(int dpi)
    {
        if (mouse.Connected && reading?.CanSetDpi == true)
            _ = AccessoryCommand("mouse", "apply", dpi.ToString(CultureInfo.InvariantCulture));
    }

    void UpdateTrayAccessories()
    {
        if (IsDisposed) return;

        string? deviceKey = mouse.DeviceKey ?? reading?.Name;
        if (lowBatteryAlert.ShouldNotify(mouse.Connected ? deviceKey : null, reading?.Battery, reading?.Charging == true) && tray != null)
        {
            string mouseName = string.IsNullOrWhiteSpace(reading?.Name) ? "Mouse" : reading.Name;
            tray.ShowBalloonTip(
                6000,
                "Decksmith · Low Mouse Battery",
                $"{mouseName} is at {reading?.Battery}%. Plug in soon.",
                ToolTipIcon.Warning);
        }

        if (tray == null) return;

        if (trayDeckLiveItem != null)
            trayDeckLiveItem.Text = TrayFormatter.FormatDeckActionLabel(devices.DeckConnected, live.Armed);

        if (trayMouseStatusItem != null)
            trayMouseStatusItem.Text = TrayFormatter.FormatMouseLabel(reading, mouseAutoReconnect.Sleeping);

        if (trayMouseProfilesMenu != null)
        {
            MouseProfileInfo[] enabledProfiles = mouse.Connected && reading?.Details?.Profiles is { Length: > 0 } allProfiles
                ? allProfiles.Where(p => p.Enabled).ToArray()
                : [];
            string profilesKey = string.Join("|", enabledProfiles.Select(p => $"{p.Index}:{p.ReportRateHz}"));
            if (!string.Equals(lastMouseProfilesKey, profilesKey, StringComparison.Ordinal))
            {
                lastMouseProfilesKey = profilesKey;
                ClearDropDownItems(trayMouseProfilesMenu);
                trayMouseProfileItems.Clear();
                foreach (var profile in enabledProfiles)
                {
                    int profileIndex = profile.Index;
                    var item = new ToolStripMenuItem(
                        TrayFormatter.FormatMouseProfileLabel(profile),
                        null,
                        (_, _) =>
                        {
                            if (mouse.Connected)
                                _ = AccessoryCommand("mouse", "profile", profileIndex.ToString(CultureInfo.InvariantCulture));
                        });
                    trayMouseProfileItems[profileIndex] = item;
                    trayMouseProfilesMenu.DropDownItems.Add(item);
                }
            }

            foreach (var profile in enabledProfiles)
            {
                if (trayMouseProfileItems.TryGetValue(profile.Index, out var item))
                    item.Checked = profile.Active;
            }
            trayMouseProfilesMenu.Enabled = enabledProfiles.Length > 0;
        }

        if (trayDpiMenu != null)
            trayDpiMenu.Enabled = mouse.Connected && reading?.CanSetDpi == true;

        foreach (var (dpi, item) in trayDpiItems)
            item.Checked = reading?.Dpi == dpi;

        if (trayLightToggleItem != null)
        {
            trayLightToggleItem.Text = TrayFormatter.FormatLightActionLabel(lights.State);
            trayLightToggleItem.Enabled = lights.State != null;
        }

        tray.Text = TrayFormatter.FormatTooltip(devices.DeckConnected, live.Armed, reading, lights.State);
        RefreshTrayPopover();
    }

    void RestoreEditor()
    {
        if (IsDisposed || Disposing || allowClose) return;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Show();
        Activate();
        view.Focus();
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (tray != null && !startingHidden && WindowState == FormWindowState.Minimized) Hide();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (tray != null && !allowClose && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Hide();
        }
        base.OnFormClosing(e);
    }

    void CloseTray()
    {
        restoreRequest?.Unregister(null);
        trayDpiItems.Clear();
        trayDeskProfileItems.Clear();
        trayPageItems.Clear();
        trayMouseProfileItems.Clear();
        lastMouseProfilesKey = null;
        trayDeskProfilesMenu = null;
        trayDeckLiveItem = null;
        trayPagesMenu = null;
        trayMouseStatusItem = null;
        trayMouseProfilesMenu = null;
        trayDpiMenu = null;
        trayLightToggleItem = null;
        if (trayPopover != null)
        {
            trayPopover.Hide();
            trayPopover.Dispose();
            trayPopover = null;
        }
        if (tray == null) return;
        tray.Visible = false;
        tray.ContextMenuStrip?.Dispose();
        tray.Dispose();
        tray = null;
    }
}

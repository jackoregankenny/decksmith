using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;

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

internal static class TrayFormatter
{
    public const int MaxTooltipLength = 63;
    public static readonly int[] QuickDpiSteps = [800, 1200, 1600, 2400];

    static string ShortMouseName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return "Mouse";
        string trimmed = name.Trim();
        if (trimmed.EndsWith(" (Wireless)", StringComparison.OrdinalIgnoreCase))
            trimmed = trimmed[..^" (Wireless)".Length].TrimEnd();
        else if (trimmed.EndsWith(" (Wired)", StringComparison.OrdinalIgnoreCase))
            trimmed = trimmed[..^" (Wired)".Length].TrimEnd();
        return trimmed.Length > 0 ? trimmed : "Mouse";
    }

    public static string FormatMouseLabel(LogitechReading? mouse)
    {
        if (mouse == null) return "Mouse: Disconnected";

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
    NotifyIcon? tray;
    ToolStripMenuItem? trayMouseStatusItem;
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

    void StartInTray()
    {
        startingHidden = true;
        WindowState = FormWindowState.Minimized;
        var menu = new ContextMenuStrip();

        trayMouseStatusItem = new ToolStripMenuItem(TrayFormatter.FormatMouseLabel(reading))
        {
            Enabled = false
        };
        menu.Items.Add(trayMouseStatusItem);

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
        menu.Items.Add("Show Decksmith", null, (_, _) => RestoreEditor());
        menu.Items.Add("Exit", null, (_, _) => { allowClose = true; Close(); });
        tray = new NotifyIcon
        {
            Icon = Icon ?? SystemIcons.Application,
            Text = "Decksmith · Starting",
            ContextMenuStrip = menu,
            Visible = true
        };
        tray.DoubleClick += (_, _) => RestoreEditor();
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

        if (trayMouseStatusItem != null)
            trayMouseStatusItem.Text = TrayFormatter.FormatMouseLabel(reading);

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
        trayMouseStatusItem = null;
        trayDpiMenu = null;
        trayLightToggleItem = null;
        if (tray == null) return;
        tray.Visible = false;
        tray.ContextMenuStrip?.Dispose();
        tray.Dispose();
        tray = null;
    }
}

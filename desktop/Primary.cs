using System.Diagnostics;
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

sealed partial class Editor
{
    readonly PrimarySession primary;
    NotifyIcon? tray;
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
        if (tray == null) return;
        tray.Visible = false;
        tray.ContextMenuStrip?.Dispose();
        tray.Dispose();
        tray = null;
    }
}

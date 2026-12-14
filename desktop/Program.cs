using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Text.Json;

namespace Decksmith;

static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        var mode = LaunchMode.Parse(args);
        using var restore = mode.Smoke ? null : new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\Decksmith-Restore");
        using var mutex = new Mutex(true, "Local\\Decksmith-Editor" + (mode.Smoke ? "-Smoke" : ""), out var owner);
        if (!owner)
        {
            if (mode.Smoke) return 1;
            if (!mode.Background) Editor.RequestRestore(restore!);
            return 0;
        }
        using var app = new Editor(mode);
        if (restore != null) app.ListenForRestore(restore);
        Application.Run(app);
        return app.Result;
    }
}

public class ProfileStore(string directory)
{
    readonly string path = Path.Combine(directory, "pages.json");
    public string? Read() => File.Exists(path) ? File.ReadAllText(path) : null;
    public void Save(string data)
    {
        if (data.Length > 2_000_000) throw new InvalidDataException("Profile too large.");
        File.WriteAllText(path + ".tmp", data);
        if (File.Exists(path)) File.Replace(path + ".tmp", path, path + ".bak");
        else File.Move(path + ".tmp", path);
    }
}

sealed partial class Editor : Form
{
    const string Origin = "https://decksmith.local/";
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    readonly WebView2 view = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(245, 244, 242) };
    readonly LiveSession live = new();
    readonly System.Windows.Forms.Timer midiWatch = new() { Interval = 2000 };
    readonly Devices devices;
    readonly ProfileStore store;
    readonly string directory;
    readonly bool smoke;
    LightState? simulatedLight;
    LogitechReading? simulatedMouse;
    BatteryHistorySnapshot? simulatedBatteryHistory;
    public int Result { get; private set; }

    public Editor(LaunchMode mode)
    {
        smoke = mode.Smoke;
        directory = smoke ? Directory.CreateTempSubdirectory("Decksmith-smoke-").FullName :
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Decksmith");
        Directory.CreateDirectory(directory);
        primary = mode.Primary ? PrimarySession.Open(directory) : new(null);
        store = new(directory);
        targets = new(directory);
        controllers = new(this, Edge, reason =>
        {
            live.Set(false);
            learnUntil = 0;
            mapped.Clear();
            Status(reason);
        });
        monitor.Tick += (_, _) => Sample();
        accessoryWatch.Tick += async (_, _) => await RefreshAccessories();
        devices = new(this, signal => Send(new { type = "input", signal, ticket = live.Issue() }), reason =>
        {
            live.Set(false);
            primary.Error("MK.2 connection");
            try { devices!.DisconnectDeck(); }
            catch (Exception ex) { reason += " " + ex.Message; }
            Status(reason);
        });
        midiWatch.Tick += (_, _) =>
        {
            string reason = "MIDI input disconnected. Reconnect manually.";
            try
            {
                if (Devices.Ports().Contains(devices.MidiName)) return;
            }
            catch (Exception ex) { reason = ex.Message; }
            midiWatch.Stop();
            live.Set(false);
            try { devices.DisconnectMidi(); }
            catch (Exception ex) { reason += " " + ex.Message; }
            Status(reason);
        };
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Text = "Decksmith";
        ClientSize = new Size(1280, 820);
        MinimumSize = new Size(940, 650);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = view.DefaultBackgroundColor;
        Controls.Add(view);
        if (mode.Background) StartInTray();
        if (smoke)
        {
            Result = 1;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-15000, -15000);
        }
    }
    protected override bool ShowWithoutActivation => smoke || startingHidden;
    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        if (startingHidden || smoke)
        {
            Hide();
            startingHidden = false;
        }
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, smoke ? Path.GetFullPath(".scratch/WebView") : Path.Combine(directory, "WebView"));
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            var web = view.CoreWebView2;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.Settings.IsZoomControlEnabled = false;
            web.Settings.AreHostObjectsAllowed = false;
            web.SetVirtualHostNameToFolderMapping("decksmith.local", Path.Combine(AppContext.BaseDirectory, "wwwroot"), CoreWebView2HostResourceAccessKind.Deny);
            web.NavigationStarting += (_, ev) => ev.Cancel = ev.Uri != Origin + "index.html";
            web.NewWindowRequested += (_, ev) => ev.Handled = true;
            web.PermissionRequested += (_, ev) => ev.State = CoreWebView2PermissionState.Deny;
            web.WebMessageReceived += Message;
            web.ProcessFailed += (_, _) =>
            {
                live.Set(false);
                ResetAccessories();
                primary.Cancel();
                primary.Error("Editor process");
                primary.State(devices.DeckConnected, false);
                if (tray != null) tray.Text = "Decksmith · Editor unavailable";
                monitor.Stop();
                learnUntil = 0;
                mapped.Clear();
            };
            web.Navigate(Origin + "index.html");
            if (smoke)
            {
                await Task.Delay(90000);
                if (!IsDisposed) Fail("WebView smoke check timed out.");
            }
        }
        catch (Exception ex) { if (!IsDisposed) Fail(ex.ToString()); }
    }
    void Fail(string reason)
    {
        Result = 1;
        allowClose = true;
        primary.Error("Editor startup");
        if (smoke) Console.Error.WriteLine(reason);
        else MessageBox.Show(reason, "Decksmith could not start");
        Close();
    }
    void Send(object value)
    {
        if (!IsDisposed) view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(value, Json));
    }
    void Status(string? error = null)
    {
        primary.State(devices.DeckConnected, live.Armed);
        if (tray != null)
        {
            tray.Text = "Decksmith · " + (live.Armed ? "Live" : devices.DeckConnected ? "Preview" : "MK.2 offline");
            if (error != null && !Visible)
                tray.ShowBalloonTip(5000, "Decksmith", "Open Decksmith to check the connection.", ToolTipIcon.Warning);
        }
        Send(new { type = "status", deck = devices.DeckConnected, midi = devices.MidiName, controller = ActiveController, armed = live.Armed, error });
    }

    async void Message(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (e.Source != Origin + "index.html") return;
        string? command = null;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var msg = doc.RootElement;
            command = msg.GetProperty("type").GetString();
            string TextOf(string key) => msg.GetProperty(key).GetString()!;
            switch (command)
            {
                case "lookup":
                    var known = msg.GetProperty("ids").EnumerateArray()
                        .Select(id => id.GetString()!).Distinct().Take(2700)
                        .Select(targets.Find).OfType<LocalTarget>().ToArray();
                    Send(new { type = "targets", items = known, errors = Array.Empty<string>() });
                    return;
                case "shelf":
                    await RefreshShelf();
                    return;
                case "fixture" when smoke:
                    await PrepareTestDrop();
                    return;
                case "drop":
                case "fromShelf":
                case "browse" when !smoke:
                    await AcceptItems(command, msg, e);
                    return;
                case "init":
                    primary.Initialize();
                    live.Set(false);
                    ResetAccessories();
                    Send(new { type = "load", data = store.Read(), smoke });
                    Status();
                    return;
                case "ready":
                    // Only after the editor has validated and mounted the saved layout.
                    if (smoke || devices.DeckConnected || devices.MidiName != null || controllers.Connected != null)
                    {
                        primary.Cancel();
                        return;
                    }
                    if (primary.Start(devices.ConnectDeck, devices.SetPrimaryBrightness, () => live.Set(true))) Status();
                    return;
                case "save":
                    store.Save(msg.GetProperty("config").GetRawText());
                    Send(new { type = "saved" }); return;
                case "done" when smoke:
                    var error = TextOf("error");
                    if (error.Length > 0) { Fail(error); return; }
                    using (var saved = JsonDocument.Parse(store.Read()!))
                    {
                        var key = saved.RootElement.GetProperty("pages")[0].GetProperty("keys")[14];
                        if (key.GetProperty("label").GetString() != "Writing" || key.GetProperty("icon").GetString() != "Star" || key.GetProperty("color").GetString() != "#36373b")
                            throw new InvalidDataException("Drag or storage mismatch.");
                        var binding = saved.RootElement.GetProperty("bindings").EnumerateArray().Single(b=>b.GetProperty("device").GetString()=="fixture");
                        var illustrated = saved.RootElement.GetProperty("illustratedControllers");
                        if (illustrated.GetArrayLength() != 1 || illustrated[0].GetString() != "virtual")
                            throw new InvalidDataException("Controller view preferences were not persisted.");
                        if (saved.RootElement.GetProperty("pads")[0].GetProperty("inputs")[5].GetProperty("name").GetString()!="F18")
                            throw new InvalidDataException("Dial setup was not persisted.");
                        if (binding.GetProperty("control").GetString() != "sc-0064" || binding.GetProperty("index").GetInt32() != 5)
                            throw new InvalidDataException("Controller mapping was not persisted.");
                    }
                    Result = 0;
                    Close(); return;
                case "scan" when smoke:
                    Send(new { type = "ports", ports = Array.Empty<string>() }); return;
                case "accessory" when smoke:
                    if (TextOf("operation") != "connect") throw new InvalidOperationException("Unexpected accessory write in preview.");
                    if (TextOf("device") == "light" && TextOf("value") == "192.168.1.42")
                        simulatedLight = new("192.168.1.42", true, 65, 4500);
                    else if (TextOf("device") == "mouse")
                    {
                        simulatedMouse = new(82, 1200, true, "G502 X PLUS", false,
                            new("Lightspeed Receiver", "MPM27.00_B0016", "Good", 100, 25600, 50, null, 1000, [125, 250, 500, 1000],
                                "Onboard memory", 5, 11, 1, true,
                                [
                                    new(1, true, true, 1000, [800, 1200, 1600, 2400, 3200], 1, 0, ["B1: Left click", "B2: Right click", "B3: Middle click", "B4: Back", "B5: DPI Shift"], []),
                                    new(2, true, false, 500, [800, 1200, 1600, 2400, 3200], 2, 0, [], [])
                                ],
                                ["Battery", "Adjustable DPI", "Onboard Profiles", "Polling Rate", "Hi-Res Scroll", "RGB Lighting"]));
                        long now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                        simulatedBatteryHistory = new(
                            [
                                new(now - 6 * 3600, 96, false),
                                new(now - 5 * 3600, 94, false),
                                new(now - 4 * 3600, 91, false),
                                new(now - 3 * 3600, 88, false),
                                new(now - 2 * 3600, 86, false),
                                new(now - 1 * 3600, 84, false),
                                new(now, 82, false)
                            ],
                            -2.3,
                            2140);
                    }
                    else throw new InvalidOperationException("Unknown simulated accessory.");
                    Send(new { type = "accessories", device = TextOf("device"), light = simulatedLight,
                        mouse = simulatedMouse, batteryHistory = simulatedBatteryHistory, completed = true }); return;
                case "compact" when smoke:
                    ClientSize = new Size(940, 620);
                    return;
                case "capture" when smoke:
                    // The first capture is requested only after all 15 frames
                    // were produced while hidden, just like sign-in startup.
                    if (!Visible) Show();
                    var name = TextOf("name") switch
                    {
                        "apps" or "editor" or "compact" or "controls" or "system" or "pedals" or "macropad" or "padsetup" or "simple" or "accessories" or "mouse" or "lights" => TextOf("name"),
                        _ => "activity"
                    };
                    var folder = Directory.CreateDirectory(".scratch");
                    using (var stream = File.Create(Path.Combine(folder.FullName, name + ".png")))
                        await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
                    Send(new { type = "captured" }); return;
            }
            if (smoke && SmokeController(command, msg)) return;
            if (smoke) throw new InvalidOperationException("Hardware and OS actions are disabled in smoke tests.");
            if (command is "deck" or "controller" or "midi" or "arm") primary.Cancel();
            switch (command)
            {
                case "accessory":
                    var operation = TextOf("operation");
                    if (operation is not ("connect" or "disconnect" or "apply" or "profile" or "saveProfile" or "polling" or "smartShift" or "scrollInvert" or "thumbInvert" or "host"))
                        throw new ArgumentException("Unknown device request.");
                    await AccessoryCommand(TextOf("device"), operation, TextOf("value")); return;
                case "discover": Send(new { type = "controllers", items = controllers.Scan() }); return;
                case "controller": ChangeController(TextOf("id")); break;
                case "listen": WatchControls(msg); return;
                case "monitor": MonitorSettings(msg); return;
                case "scan": Send(new { type = "ports", ports = Devices.Ports() }); return;
                case "deck":
                    live.Set(false);
                    if (devices.DeckConnected) devices.DisconnectDeck(); else devices.ConnectDeck();
                    break;
                case "midi":
                    live.Set(false);
                    midiWatch.Stop();
                    if (devices.MidiName != null) devices.DisconnectMidi();
                    else devices.ConnectMidi(msg.GetProperty("index").GetInt32(), TextOf("name"));
                    midiWatch.Enabled = devices.MidiName != null;
                    break;
                case "arm":
                    live.Set(msg.GetProperty("enabled").GetBoolean() && Environment.TickCount64 >= learnUntil
                        && (devices.DeckConnected || devices.MidiName != null || controllers.Connected != null));
                    break;
                case "image":
                    int index = msg.GetProperty("index").GetInt32();
                    if (devices.Image(index, TextOf("pixels"))) primary.ImageWritten(index);
                    return;
                case "execute":
                    await live.Run(msg.GetProperty("ticket").GetGuid(), msg.GetProperty("steps").Deserialize<Step[]>(Json)!, step =>
                    {
                        if (step.Kind == "page") Send(new { type = "page", id = step.Value });
                        else if (step.Kind == "local") targets.Open(step.Value);
                        else WindowsActions.Perform(step);
                    }, targets, ApplyAccessory, AccessoryReady); return;
                default: return;
            }
            Status();
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            if (smoke) { Fail(ex.ToString()); return; }
            primary.Cancel();
            primary.Error(command switch
            {
                "ready" => "Primary startup",
                "image" => "MK.2 image write",
                "init" or "save" => "Profile storage",
                _ => "Editor operation"
            }, ex);
            if (command is "init" or "save") Send(new { type = "storageError", error = ex.Message });
            else
            {
                live.Set(false);
                if (command is "image" or "ready")
                {
                    try { devices.DisconnectDeck(); }
                    catch (Exception release) { Status(release.Message); return; }
                }
                Status(ex.Message);
            }
        }
    }
    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        CloseTray();
        live.Dispose();
        ResetAccessories();
        accessoryWatch.Dispose();
        lights.Dispose();
        mouse.Dispose();
        midiWatch.Dispose();
        monitor.Dispose();
        controllers.Dispose();
        try { devices.Dispose(); }
        catch (Exception ex) { System.Diagnostics.Debug.WriteLine(ex); }
        primary.State(false, false);
        if (smoke)
        {
            foreach (var name in new[] { "pages.json", "pages.json.bak", "pages.json.tmp", "targets.json", "targets.json.bak", "targets.json.tmp", "Ideas.txt" })
                File.Delete(Path.Combine(directory, name));
            if (Directory.Exists(Path.Combine(directory, "Projects"))) Directory.Delete(Path.Combine(directory, "Projects"));
            Directory.Delete(directory);
        }
        base.OnFormClosed(e);
    }
}

using System.Text.Json;

namespace Decksmith;

sealed partial class Editor
{
    readonly Controllers controllers;
    readonly System.Windows.Forms.Timer monitor = new() { Interval = 1000 };
    bool readForeground, readAudio;
    string[] channels = [];
    readonly HashSet<string> mapped = [];
    long learnUntil;
    ControllerInfo? simulated;
    ControllerInfo? ActiveController => smoke ? simulated : controllers.Connected;
    static readonly ControllerInfo Fixture = new("fixture", "USB foot switch", "keyboard", "Simulated device");
    static readonly ControllerInfo PadFixture = new("fixture-pad", "ZMK Demo", "keyboard", "Keyboard + media · Simulated device");
    static readonly ControllerInfo MouseFixture = new("fixture-mouse", "Demo mouse", "mouse", "Simulated mouse");

    // Exercise the real message filter and editor with deterministic, non-OS events.
    bool SmokeController(string? command, JsonElement msg)
    {
        switch (command)
        {
            case "discover":
                Send(new { type = "controllers", items = new[] { Fixture, PadFixture, MouseFixture } });
                return true;
            case "controller":
                simulated = msg.GetProperty("id").GetString() switch
                {
                    "fixture" => Fixture, "fixture-pad" => PadFixture, "fixture-mouse" => MouseFixture, _ => null
                };
                mapped.Clear();
                learnUntil = 0;
                Status();
                return true;
            case "listen": WatchControls(msg); return true;
            case "testEdge":
                if (simulated == MouseFixture)
                {
                    new MouseReports().Update(new MouseReport { Buttons = 0x400, Delta = 120 }, new ControllerEdges(Edge));
                    return true;
                }
                int n = msg.TryGetProperty("slot", out var slot) ? slot.GetInt32() : 0;
                Edge($"sc-{100 + n:x4}", $"F{13 + n}", msg.GetProperty("down").GetBoolean());
                return true;
            case "monitor":
                if (msg.GetProperty("enabled").GetBoolean())
                {
                    var data = new SystemSnapshot(32, 58, 72, false, true,
                        msg.GetProperty("foreground").GetBoolean() ? "code.exe" : null);
                    if (msg.GetProperty("channels").EnumerateArray().Any(c => c.GetString() == "subway"))
                    {
                        var folder = Directory.CreateDirectory(Path.Combine(directory, "status"));
                        var sample = Path.Combine(folder.FullName, "subway.json");
                        File.WriteAllText(sample, """{"text":"5 min","gauge":80,"ttlSeconds":90}""");
                        data = data with { Statuses = StatusFiles.Read(directory, ["subway"]) };
                        File.Delete(sample);
                        folder.Delete();
                    }
                    Send(new { type = "snapshot", data });
                }
                return true;
            default: return false;
        }
    }

    protected override void WndProc(ref Message m)
    {
        controllers?.HandleMessage(ref m);
        // WM_DEVICECHANGE / DBT_DEVNODES_CHANGED. The editor only refreshes
        // while the controller picker is open after an explicit scan.
        if (m.Msg == 0x219 && m.WParam == 7 && !smoke && view?.CoreWebView2 != null && !Disposing)
            Send(new { type = "devicesChanged" });
        base.WndProc(ref m);
    }

    void WatchControls(JsonElement request)
    {
        if (ActiveController?.Id != request.GetProperty("device").GetString()) return;
        mapped.Clear();
        foreach (var entry in request.GetProperty("controls").EnumerateArray().Take(512))
            if (entry.GetString() is { Length: > 0 and <= 64 } id) mapped.Add(id);
        learnUntil = 0;
        if (request.GetProperty("learn").GetBoolean())
        {
            live.Set(false);
            learnUntil = Environment.TickCount64 + 10000;
            Status();
        }
    }

    void Edge(string control, string name, bool down)
    {
        if (ActiveController is not { } device) return;
        // Only one explicit learn press or configured controls may cross into the editor.
        bool learn = Environment.TickCount64 < learnUntil;
        if (learn)
        {
            if (!down) return;
            learnUntil = 0;
        }
        else if (!mapped.Contains(control)) return;
        Send(new
        {
            type = "edge",
            device = device.Id,
            control,
            name,
            down,
            learn,
            ticket = learn ? null : live.Issue()
        });
    }

    void ChangeController(string id)
    {
        live.Set(false);
        learnUntil = 0;
        mapped.Clear();
        if (id.Length == 0) controllers.Disconnect();
        else controllers.Connect(id);
    }

    void MonitorSettings(JsonElement request)
    {
        readForeground = request.GetProperty("foreground").GetBoolean();
        readAudio = request.GetProperty("audio").GetBoolean();
        channels = request.GetProperty("channels").EnumerateArray().Take(15).Select(x => x.GetString()!).Distinct().ToArray();
        monitor.Enabled = request.GetProperty("enabled").GetBoolean();
        if (monitor.Enabled) Sample();
    }

    void Sample() => Send(new { type = "snapshot", data = SystemSnapshot.Read(readForeground, readAudio) with { Statuses = StatusFiles.Read(directory, channels) } });
}

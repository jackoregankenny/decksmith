using System.Globalization;
using System.Text.Json;

namespace Decksmith;

public sealed record MouseHostBinding(
    int Cid,
    string Name,
    string Mode,       // "holdDpi" or "steps"
    int? HoldDpi,      // arbitrary variable DPI (100..35000) when Mode == "holdDpi"
    Step[]? Steps);    // unified Decksmith Step[] when Mode == "steps"

internal static class MouseBindingsParser
{
    public static MouseHostBinding[] Parse(string? pagesJson)
    {
        if (string.IsNullOrWhiteSpace(pagesJson)) return [];

        try
        {
            using var doc = JsonDocument.Parse(pagesJson);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return [];
            if (!root.TryGetProperty("mouseBindings", out var bindingsEl) || bindingsEl.ValueKind != JsonValueKind.Array)
                return [];

            List<MouseHostBinding> result = [];
            HashSet<int> seenCids = [];

            foreach (var entry in bindingsEl.EnumerateArray())
            {
                if (entry.ValueKind != JsonValueKind.Object) continue;
                if (!entry.TryGetProperty("cid", out var cidEl) ||
                    cidEl.ValueKind != JsonValueKind.Number ||
                    !cidEl.TryGetInt32(out int cid))
                    continue;
                if (cid is < 1 or > 65535 || cid is 0x0050 or 0x0051) continue;

                string? mode = entry.TryGetProperty("mode", out var modeEl) && modeEl.ValueKind == JsonValueKind.String
                    ? modeEl.GetString()
                    : null;
                string name = entry.TryGetProperty("name", out var nameEl) && nameEl.ValueKind == JsonValueKind.String
                    ? (nameEl.GetString()?.Trim() ?? "")
                    : "";

                if (mode == "holdDpi")
                {
                    if (!entry.TryGetProperty("holdDpi", out var dpiEl) ||
                        dpiEl.ValueKind != JsonValueKind.Number ||
                        !dpiEl.TryGetInt32(out int holdDpi) ||
                        holdDpi is < 100 or > 35000)
                        continue;

                    if (!seenCids.Add(cid)) continue;
                    result.Add(new MouseHostBinding(cid, name, "holdDpi", holdDpi, null));
                }
                else if (mode == "steps")
                {
                    if (!entry.TryGetProperty("steps", out var stepsEl) || stepsEl.ValueKind != JsonValueKind.Array)
                        continue;
                    int stepCount = stepsEl.GetArrayLength();
                    if (stepCount is < 1 or > 8) continue;

                    List<Step> parsedSteps = new(stepCount);
                    bool valid = true;
                    foreach (var stepEl in stepsEl.EnumerateArray())
                    {
                        if (stepEl.ValueKind != JsonValueKind.Object ||
                            !stepEl.TryGetProperty("kind", out var kindEl) || kindEl.ValueKind != JsonValueKind.String ||
                            !stepEl.TryGetProperty("value", out var valueEl) || valueEl.ValueKind != JsonValueKind.String)
                        {
                            valid = false;
                            break;
                        }
                        string? kind = kindEl.GetString();
                        string? val = valueEl.GetString();
                        if (string.IsNullOrWhiteSpace(kind) || string.IsNullOrEmpty(val))
                        {
                            valid = false;
                            break;
                        }
                        parsedSteps.Add(new Step(kind, val));
                    }

                    if (!valid || parsedSteps.Count is < 1 or > 8) continue;
                    if (!seenCids.Add(cid)) continue;
                    result.Add(new MouseHostBinding(cid, name, "steps", null, parsedSteps.ToArray()));
                }
            }

            return result.ToArray();
        }
        catch (JsonException)
        {
            return [];
        }
    }
}

sealed partial class Editor
{
    readonly KeyLights lights = new();
    readonly MouseManager mouse = new();
    readonly MouseAutoReconnectPolicy mouseAutoReconnect = new();
    readonly System.Windows.Forms.Timer accessoryWatch = new() { Interval = 15000 };
    BatteryHistory? batteryHistory;
    BatteryHistorySnapshot? mouseBatteryHistory;
    LogitechReading? reading;
    BluetoothBatteryInfo[] bluetooth = [];
    MouseHostBinding[] mouseBindings = [];
    int? dpiBeforeShift;
    ushort? activeShiftCid;
    int lightVersion, mouseVersion;
    bool refreshingAccessories;
    string? autoConnectTarget;

    bool AccessoryReady(Step step) => step.Kind switch
    {
        "light" => lights.State != null,
        "dpi" or "dpiShift" => mouse.Connected && reading?.CanSetDpi == true,
        _ => false
    };

    void UpdateMouseBindings(string? pagesJson)
    {
        mouseBindings = MouseBindingsParser.Parse(pagesJson);
        SyncHostMouseButtons();
    }

    void SyncHostMouseButtons()
    {
        if (smoke || IsDisposed || !mouse.Connected || mouseBindings.Length == 0)
        {
            mouse.StopHostButtons();
            return;
        }

        ushort[] cids = mouseBindings.Select(b => (ushort)b.Cid).Distinct().ToArray();
        mouse.SyncHostButtons(cids, OnHostMouseButtonEdge);
    }

    void OnHostMouseButtonEdge(ushort cid, bool down)
    {
        if (IsDisposed) return;
        try { BeginInvoke(() => _ = HandleHostMouseButtonEdgeAsync(cid, down)); }
        catch (InvalidOperationException) { }
    }

    async Task HandleHostMouseButtonEdgeAsync(ushort cid, bool down)
    {
        if (IsDisposed || smoke) return;
        Send(new { type = "mouseButtonEdge", cid = (int)cid, down });

        MouseHostBinding? binding = mouseBindings.FirstOrDefault(b => b.Cid == cid);
        if (binding == null) return;

        if (binding.Mode == "holdDpi" && binding.HoldDpi is int targetDpi)
        {
            if (down)
            {
                if (activeShiftCid == null && reading?.Dpi is int curDpi)
                    dpiBeforeShift = curDpi;
                activeShiftCid = cid;
                try
                {
                    await AccessoryCommand("mouse", "apply", targetDpi.ToString(CultureInfo.InvariantCulture));
                }
                catch (Exception) { }
            }
            else if (activeShiftCid == cid)
            {
                activeShiftCid = null;
                if (dpiBeforeShift is int restoreDpi)
                {
                    dpiBeforeShift = null;
                    try
                    {
                        await AccessoryCommand("mouse", "apply", restoreDpi.ToString(CultureInfo.InvariantCulture));
                    }
                    catch (Exception) { }
                }
            }
            return;
        }

        if (binding.Mode == "steps" && binding.Steps is { Length: > 0 } steps)
        {
            if (!down) return;
            if (steps.Length > 8 || !steps.All(step => WindowsActions.Valid(step, targets))) return;

            try
            {
                foreach (var step in steps)
                {
                    if (IsDisposed) return;
                    try
                    {
                        switch (step.Kind)
                        {
                            case "wait":
                                await Task.Delay(int.Parse(step.Value, CultureInfo.InvariantCulture));
                                break;
                            case "light":
                                if (lights.State != null)
                                    await AccessoryCommand("light", "apply", step.Value);
                                break;
                            case "dpi":
                            case "dpiShift":
                                if (mouse.Connected)
                                    await AccessoryCommand("mouse", "apply", step.Value);
                                break;
                            case "page":
                                activePageId = step.Value;
                                RefreshTrayCheckmarks();
                                Send(new { type = "page", id = step.Value });
                                break;
                            case "local":
                                targets.Open(step.Value);
                                break;
                            default:
                                WindowsActions.Perform(step);
                                break;
                        }
                    }
                    catch (Exception) { }
                }
            }
            catch (Exception) { }
        }
    }

    void DisconnectAccessory(string device)
    {
        if (device == "light")
        {
            lightVersion++;
            lights.Disconnect();
        }
        else
        {
            mouseVersion++;
            mouse.StopHostButtons();
            dpiBeforeShift = null;
            activeShiftCid = null;
            mouse.Disconnect();
            reading = null;
            mouseBatteryHistory = null;
            lowBatteryAlert.Reset();
        }
    }

    void ResetAccessories()
    {
        accessoryWatch.Stop();
        DisconnectAccessory("light");
        DisconnectAccessory("mouse");
        UpdateTrayAccessories();
    }

    async Task RefreshAccessories()
    {
        if (refreshingAccessories) return;
        refreshingAccessories = true;
        try
        {
            if (lights.State != null) await AccessoryCommand("light", "refresh", "");
            if (mouse.Connected) await AccessoryCommand("mouse", "refresh", "");
            else if (!smoke && mouseAutoReconnect.AutoConnectEnabled)
            {
                var mice = await Task.Run(mouse.ScanMice);
                if (!IsDisposed && !mouse.Connected && mouseAutoReconnect.AutoConnectEnabled && mice.Length > 0)
                    await TryAutoConnectMouseAsync(mice[0].Id);
            }
        }
        finally { refreshingAccessories = false; }
    }

    async Task TryAutoConnectMouseAsync(string candidateId)
    {
        if (IsDisposed || smoke || !mouseAutoReconnect.AutoConnectEnabled) return;
        if (string.Equals(autoConnectTarget, candidateId, StringComparison.OrdinalIgnoreCase)) return;
        autoConnectTarget = candidateId;
        try
        {
            await AccessoryCommand("mouse", "autoConnect", candidateId);
        }
        finally
        {
            if (string.Equals(autoConnectTarget, candidateId, StringComparison.OrdinalIgnoreCase))
                autoConnectTarget = null;
        }
    }

    Task ApplyAccessory(Step step, CancellationToken token) =>
        AccessoryCommand(step.Kind == "light" ? "light" : "mouse", "live", step.Value, token);

    // A connection belongs only to this editor session. No address, receiver
    // identity, automatic reconnection or control permission lives in a layout.
    async Task AccessoryCommand(string device, string operation, string value, CancellationToken token = default)
    {
        if (device is not ("light" or "mouse")) throw new ArgumentException("Unknown accessory.");
        if (device == "mouse")
        {
            if (operation == "connect") mouseAutoReconnect.OnUserConnect();
            else if (operation == "disconnect") mouseAutoReconnect.OnUserDisconnect();
        }
        if (operation is "connect" or "autoConnect" or "disconnect")
        {
            DisconnectAccessory(device);
        }

        int Version() => device == "light" ? lightVersion : mouseVersion;
        int version = Version();
        void Accept(LogitechReading sample)
        {
            if (version != Version()) return;
            reading = sample;
            mouseAutoReconnect.OnMouseConnected();
            if (!smoke && sample.Battery is int pct && mouse.DeviceKey is string key)
            {
                batteryHistory ??= new(directory);
                mouseBatteryHistory = batteryHistory.Record(key, pct, sample.Charging == true);
            }
        }
        string? error = null;
        try
        {
            if (device == "mouse" && operation is "connect" or "refresh")
                bluetooth = await Task.Run(BluetoothBattery.Scan, token);

            switch (operation)
            {
                case "disconnect": break;
                case "connect" when device == "light": await lights.ConnectAsync(value, token); break;
                case "refresh" when device == "light": await lights.RefreshAsync(token); break;
                case "connect":
                case "autoConnect" when device == "mouse":
                    Accept(await mouse.ConnectAsync(string.IsNullOrWhiteSpace(value) ? null : value, token));
                    if (operation == "autoConnect" && version == Version())
                        bluetooth = await Task.Run(BluetoothBattery.Scan, token);
                    break;
                case "refresh": Accept(await mouse.ReadAsync(token)); break;
                case "profile" when device == "mouse":
                    if (!int.TryParse(value, out int profileIndex))
                        throw new ArgumentException("Invalid profile number.");
                    Accept(await mouse.SwitchProfileAsync(profileIndex, token));
                    break;
                case "polling" when device == "mouse":
                    if (!int.TryParse(value, out int hz))
                        throw new ArgumentException("Invalid polling rate.");
                    Accept(await mouse.SetPollingRateAsync(hz, token));
                    break;
                case "smartShift" when device == "mouse":
                    var ss = JsonSerializer.Deserialize<SmartShiftUpdate>(value, Json)
                        ?? throw new ArgumentException("Invalid SmartShift update.");
                    Accept(await mouse.SetSmartShiftAsync(ss, token));
                    break;
                case "scrollInvert" when device == "mouse":
                    Accept(await mouse.SetScrollInvertAsync(value == "true", token));
                    break;
                case "thumbInvert" when device == "mouse":
                    Accept(await mouse.SetThumbInvertAsync(value == "true", token));
                    break;
                case "host" when device == "mouse":
                    if (!int.TryParse(value, out int hostIdx))
                        throw new ArgumentException("Invalid host slot.");
                    await mouse.SwitchHostAsync(hostIdx, token);
                    reading = null;
                    mouseBatteryHistory = null;
                    break;
                case "saveProfile" when device == "mouse":
                    var update = JsonSerializer.Deserialize<OnboardProfileUpdate>(value, Json)
                        ?? throw new ArgumentException("Invalid profile update.");
                    Accept(await mouse.SaveOnboardProfileAsync(update, directory, token));
                    break;
                case "onboardMode" when device == "mouse":
                    Accept(await mouse.SetOnboardModeAsync(value == "true", token));
                    break;
                case "rgb" when device == "mouse":
                    var rgb = JsonSerializer.Deserialize<MouseRgbUpdate>(value, Json)
                        ?? throw new ArgumentException("Invalid RGB update.");
                    Accept(await mouse.SetRgbAsync(rgb, token));
                    break;
                case "profileEnable" when device == "mouse":
                    using (var doc = JsonDocument.Parse(value))
                    {
                        int p = doc.RootElement.GetProperty("profile").GetInt32();
                        bool en = doc.RootElement.GetProperty("enabled").GetBoolean();
                        Accept(await mouse.SetProfileEnabledAsync(p, en, directory, token));
                    }
                    break;
                case "apply" or "live":
                    var step = new Step(device == "light" ? "light" : "dpi", value);
                    if (!WindowsActions.Valid(step) || !AccessoryReady(step))
                        throw new InvalidOperationException("Check the connection and selected setting.");
                    if (device == "light") await lights.ApplyAsync(value, token);
                    else Accept(await mouse.SetDpiAsync(int.Parse(value), token));
                    break;
                default: throw new ArgumentException("Unknown accessory command.");
            }
        }
        catch (Exception) when (version != Version() || token.IsCancellationRequested) { return; }
        catch (Exception ex) when (device == "mouse" && operation is "refresh" or "autoConnect" && ex is TimeoutException or IOException)
        {
            mouseAutoReconnect.OnMouseSleep();
            DisconnectAccessory("mouse");
            version = Version();
            error = null;
        }
        catch (Exception ex)
        {
            error = ex.Message;
            if (operation is "connect" or "autoConnect" or "refresh" or "live")
            {
                DisconnectAccessory(device);
                version = Version();
            }
            if (operation == "live") throw;
            if (operation == "refresh")
            {
                Status(error);
            }
        }
        finally
        {
            if (!IsDisposed && version == Version())
            {
                accessoryWatch.Enabled = !smoke && (lights.State != null || mouse.Connected || mouseAutoReconnect.AutoConnectEnabled);
                Send(new { type = "accessories", device, light = lights.State, mouse = reading,
                    activeMouseId = mouse.ActiveCandidateId, batteryHistory = mouseBatteryHistory, bluetooth,
                    completed = operation is "connect" or "apply" or "disconnect" or "profile" or "saveProfile" or "polling" or "smartShift" or "scrollInvert" or "thumbInvert" or "host" or "onboardMode" or "rgb" or "profileEnable"
                        || (operation == "autoConnect" && mouse.Connected), error });
                UpdateTrayAccessories();
                if (device == "mouse" && mouse.Connected && operation is "connect" or "autoConnect")
                    SyncHostMouseButtons();
            }
        }
    }
}

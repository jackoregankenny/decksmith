using System.Text.Json;

namespace Decksmith;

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
    int lightVersion, mouseVersion;
    bool refreshingAccessories;
    string? autoConnectTarget;

    bool AccessoryReady(Step step) => step.Kind switch
    {
        "light" => lights.State != null,
        "dpi" => mouse.Connected && reading?.CanSetDpi == true,
        _ => false
    };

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
            }
        }
    }
}

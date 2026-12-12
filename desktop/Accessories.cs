namespace Decksmith;

sealed partial class Editor
{
    readonly KeyLights lights = new();
    readonly LogitechMouse mouse = new();
    readonly System.Windows.Forms.Timer accessoryWatch = new() { Interval = 15000 };
    LogitechReading? reading;
    int lightVersion, mouseVersion;
    bool refreshingAccessories;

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
        }
    }

    void ResetAccessories()
    {
        accessoryWatch.Stop();
        DisconnectAccessory("light");
        DisconnectAccessory("mouse");
    }

    async Task RefreshAccessories()
    {
        if (refreshingAccessories) return;
        refreshingAccessories = true;
        try
        {
            if (lights.State != null) await AccessoryCommand("light", "refresh", "");
            if (mouse.Connected) await AccessoryCommand("mouse", "refresh", "");
        }
        finally { refreshingAccessories = false; }
    }

    Task ApplyAccessory(Step step, CancellationToken token) =>
        AccessoryCommand(step.Kind == "light" ? "light" : "mouse", "live", step.Value, token);

    // A connection belongs only to this editor session. No address, receiver
    // identity, automatic reconnection or control permission lives in a layout.
    async Task AccessoryCommand(string device, string operation, string value, CancellationToken token = default)
    {
        if (device is not ("light" or "mouse")) throw new ArgumentException("Unknown accessory.");
        if (operation is "connect" or "disconnect")
        {
            primary.Cancel();
            live.Set(false);
            Status();
            DisconnectAccessory(device);
        }

        int Version() => device == "light" ? lightVersion : mouseVersion;
        int version = Version();
        void Accept(LogitechReading sample)
        {
            if (version == Version()) reading = sample;
        }
        string? error = null;
        try
        {
            switch (operation)
            {
                case "disconnect": break;
                case "connect" when device == "light": await lights.ConnectAsync(value, token); break;
                case "refresh" when device == "light": await lights.RefreshAsync(token); break;
                case "connect": Accept(await mouse.ConnectAsync(token)); break;
                case "refresh": Accept(await mouse.ReadAsync(token)); break;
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
        catch (Exception ex)
        {
            error = ex.Message;
            DisconnectAccessory(device);
            version = Version();
            if (operation == "live") throw;
            if (operation == "refresh" || live.Armed)
            {
                live.Set(false);
                Status(error);
            }
        }
        finally
        {
            if (!IsDisposed && version == Version())
            {
                accessoryWatch.Enabled = lights.State != null || mouse.Connected;
                Send(new { type = "accessories", device, light = lights.State, mouse = reading,
                    completed = operation is "connect" or "apply" or "disconnect", error });
            }
        }
    }
}

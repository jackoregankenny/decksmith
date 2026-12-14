namespace Decksmith;

// Coordinates mouse hardware adapters (Logitech HID++ 2.0 for G HUB / Options+,
// and Razer 90-byte HID for Synapse) behind one clean session interface.
internal sealed class MouseManager : IDisposable
{
    private readonly LogitechMouse logitech = new();
    private readonly RazerMouse razer = new();
    private string? activeVendor;

    public bool Connected => activeVendor switch
    {
        "Logitech" => logitech.Connected,
        "Razer" => razer.Connected,
        _ => false
    };

    public string? DeviceKey => activeVendor switch
    {
        "Logitech" => logitech.DeviceKey,
        "Razer" => razer.DeviceKey,
        _ => null
    };

    public async Task<LogitechReading> ConnectAsync(CancellationToken token = default)
    {
        Disconnect();
        Exception? logiError = null;
        if (LogitechMouse.HasCandidateHardware())
        {
            try
            {
                var reading = await logitech.ConnectAsync(token).ConfigureAwait(false);
                activeVendor = "Logitech";
                return reading;
            }
            catch (Exception ex) when (ex is IOException or TimeoutException)
            {
                logiError = ex;
            }
        }

        if (RazerMouse.HasCandidateHardware())
        {
            var reading = await razer.ConnectAsync(token).ConfigureAwait(false);
            activeVendor = "Razer";
            return reading;
        }

        if (logiError != null) throw logiError;
        throw new IOException("No compatible Logitech (HID++ 2.0) or Razer mouse found. Check the USB cable or receiver.");
    }

    public Task<LogitechReading> ReadAsync(CancellationToken token = default) => activeVendor switch
    {
        "Logitech" => logitech.ReadAsync(token),
        "Razer" => razer.ReadAsync(token),
        _ => throw new InvalidOperationException("Connect your mouse first.")
    };

    public Task<LogitechReading> SetDpiAsync(int dpi, CancellationToken token = default) => activeVendor switch
    {
        "Logitech" => logitech.SetDpiAsync(dpi, token),
        "Razer" => razer.SetDpiAsync(dpi, token),
        _ => throw new InvalidOperationException("Connect your mouse first.")
    };

    public Task<LogitechReading> SetPollingRateAsync(int hz, CancellationToken token = default) => activeVendor switch
    {
        "Logitech" => logitech.SetPollingRateAsync(hz, token),
        "Razer" => razer.SetPollingRateAsync(hz, token),
        _ => throw new InvalidOperationException("Connect your mouse first.")
    };

    public Task<LogitechReading> SwitchProfileAsync(int profileIndex, CancellationToken token = default) => activeVendor switch
    {
        "Logitech" => logitech.SwitchProfileAsync(profileIndex, token),
        _ => throw new InvalidOperationException("Onboard profile switching is supported on Logitech HID++ mice.")
    };

    public Task<LogitechReading> SaveOnboardProfileAsync(OnboardProfileUpdate update, string? backupDir, CancellationToken token = default) => activeVendor switch
    {
        "Logitech" => logitech.SaveOnboardProfileAsync(update, backupDir, token),
        _ => throw new InvalidOperationException("Onboard profile saving is supported on Logitech HID++ mice.")
    };

    public Task<LogitechReading> SetSmartShiftAsync(SmartShiftUpdate update, CancellationToken token = default) => activeVendor switch
    {
        "Logitech" => logitech.SetSmartShiftAsync(update, token),
        _ => throw new InvalidOperationException("SmartShift is supported on Logitech Options+ / MX mice.")
    };

    public Task<LogitechReading> SetScrollInvertAsync(bool inverted, CancellationToken token = default) => activeVendor switch
    {
        "Logitech" => logitech.SetScrollInvertAsync(inverted, token),
        _ => throw new InvalidOperationException("Hardware scroll inversion is supported on Logitech HID++ mice.")
    };

    public Task<LogitechReading> SetThumbInvertAsync(bool inverted, CancellationToken token = default) => activeVendor switch
    {
        "Logitech" => logitech.SetThumbInvertAsync(inverted, token),
        _ => throw new InvalidOperationException("Thumb wheel inversion is supported on Logitech MX mice.")
    };

    public async Task<LogitechReading> SwitchHostAsync(int hostIndex, CancellationToken token = default)
    {
        if (activeVendor != "Logitech")
            throw new InvalidOperationException("Easy-Switch is supported on Logitech multi-host mice.");
        var result = await logitech.SwitchHostAsync(hostIndex, token).ConfigureAwait(false);
        Disconnect();
        return result;
    }

    public void Disconnect()
    {
        activeVendor = null;
        logitech.Disconnect();
        razer.Disconnect();
    }

    public void Dispose()
    {
        activeVendor = null;
        logitech.Dispose();
        razer.Dispose();
    }
}

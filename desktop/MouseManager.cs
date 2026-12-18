using StreamDeckSharp;

namespace Decksmith;

// Coordinates all registered IMouseAdapter implementations (Logitech HID++ 2.0,
// Razer 90-byte HID, and future community adapters) plus passive desk presence detection.
internal sealed class MouseManager : IDisposable
{
    private readonly LogitechMouse logitech = new();
    private readonly RazerMouse razer = new();
    private readonly MirajazzDeck mirajazz = new();
    private readonly UlanziDeck ulanzi = new();
    private readonly Ch57xPad ch57x = new();
    private readonly IMouseAdapter[] adapters;
    private IMouseAdapter? active;

    public MouseManager() => adapters = [logitech, razer];

    public bool Connected => active?.Connected == true;
    public string? DeviceKey => active?.DeviceKey;
    public string? ActiveCandidateId => active?.ActiveCandidateId;

    public DetectedMouse[] ScanMice() =>
        adapters.SelectMany(a => a.ScanCandidates()).ToArray();

    public DeckSpec[] ScanDecks()
    {
        var found = new List<DeckSpec>();
        try { found.AddRange(mirajazz.ScanCandidates()); } catch { }
        try { found.AddRange(ulanzi.ScanCandidates()); } catch { }
        try
        {
            foreach (var pad in ch57x.ScanCandidates())
            {
                found.Add(new DeckSpec(
                    pad.Id, pad.Name, pad.Vendor, "ch57x",
                    Math.Max(1, Math.Min(pad.Keys, 4)),
                    Math.Max(1, (int)Math.Ceiling(pad.Keys / 4.0)),
                    pad.Keys, 0, pad.Knobs, 0, false, false));
            }
        }
        catch { }
        return found.ToArray();
    }

    public DeskPresence ScanDeskPresence()
    {
        bool hasMk2 = false;
        try
        {
            hasMk2 = StreamDeck.EnumerateDevices(Hardware.StreamDeckMK2)
                .Any(d => d.DevicePath.Contains("vid_0fd9&pid_0080", StringComparison.OrdinalIgnoreCase));
        }
        catch { }

        var decks = ScanDecks();

        string[] keyboards = [];
        try
        {
            keyboards = RawController.Scan()
                .Where(c => c.Info.Kind == "keyboard")
                .Select(c => c.Info.Name.Split(" · ")[0])
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .Take(8)
                .ToArray();
        }
        catch { }

        return new(hasMk2 || decks.Length > 0, ScanMice(), keyboards, BluetoothBattery.Scan(), decks);
    }

    public async Task<LogitechReading> ConnectAsync(string? candidateId = null, CancellationToken token = default)
    {
        Disconnect();

        IEnumerable<IMouseAdapter> ordered = adapters;
        if (!string.IsNullOrEmpty(candidateId))
        {
            var matched = adapters.FirstOrDefault(a =>
                candidateId.StartsWith(a.Vendor.Equals("Logitech", StringComparison.OrdinalIgnoreCase) ? "logi:" : $"{a.Vendor.ToLowerInvariant()}:", StringComparison.OrdinalIgnoreCase));
            if (matched != null) ordered = [matched];
        }

        Exception? firstError = null;
        foreach (var adapter in ordered)
        {
            if (string.IsNullOrEmpty(candidateId) && adapter.ScanCandidates().Length == 0)
                continue;
            try
            {
                var reading = await adapter.ConnectAsync(candidateId, token).ConfigureAwait(false);
                active = adapter;
                return reading;
            }
            catch (Exception ex) when (ex is IOException or TimeoutException)
            {
                firstError ??= ex;
            }
        }

        if (firstError != null) throw firstError;
        throw new IOException("No compatible Logitech (HID++ 2.0) or Razer mouse found. Check the USB cable or receiver.");
    }

    public Task<LogitechReading> ReadAsync(CancellationToken token = default) =>
        active?.ReadAsync(token) ?? throw new InvalidOperationException("Connect your mouse first.");

    public Task<LogitechReading> SetDpiAsync(int dpi, CancellationToken token = default) =>
        active?.SetDpiAsync(dpi, token) ?? throw new InvalidOperationException("Connect your mouse first.");

    public Task<LogitechReading> SetPollingRateAsync(int hz, CancellationToken token = default) =>
        active?.SetPollingRateAsync(hz, token) ?? throw new InvalidOperationException("Connect your mouse first.");

    public Task<LogitechReading> SwitchProfileAsync(int profileIndex, CancellationToken token = default) =>
        active == logitech ? logitech.SwitchProfileAsync(profileIndex, token)
            : throw new InvalidOperationException("Onboard profile switching is supported on Logitech HID++ mice.");

    public Task<LogitechReading> SaveOnboardProfileAsync(OnboardProfileUpdate update, string? backupDir, CancellationToken token = default) =>
        active == logitech ? logitech.SaveOnboardProfileAsync(update, backupDir, token)
            : throw new InvalidOperationException("Onboard profile saving is supported on Logitech HID++ mice.");

    public Task<LogitechReading> SetOnboardModeAsync(bool onboard, CancellationToken token = default) =>
        active == logitech ? logitech.SetOnboardModeAsync(onboard, token)
            : throw new InvalidOperationException("Onboard memory mode switching is supported on Logitech HID++ mice.");

    public Task<LogitechReading> SetRgbAsync(MouseRgbUpdate update, CancellationToken token = default) =>
        active == logitech ? logitech.SetRgbAsync(update, token)
            : throw new InvalidOperationException("LIGHTSYNC RGB lighting is supported on Logitech HID++ mice.");

    public Task<LogitechReading> SetProfileEnabledAsync(int profileIndex, bool enabled, string? backupDir, CancellationToken token = default) =>
        active == logitech ? logitech.SetProfileEnabledAsync(profileIndex, enabled, backupDir, token)
            : throw new InvalidOperationException("Onboard profile slot management is supported on Logitech HID++ mice.");

    public Task<LogitechReading> SetSmartShiftAsync(SmartShiftUpdate update, CancellationToken token = default) =>
        active == logitech ? logitech.SetSmartShiftAsync(update, token)
            : throw new InvalidOperationException("SmartShift is supported on Logitech Options+ / MX mice.");

    public Task<LogitechReading> SetScrollInvertAsync(bool inverted, CancellationToken token = default) =>
        active == logitech ? logitech.SetScrollInvertAsync(inverted, token)
            : throw new InvalidOperationException("Hardware scroll inversion is supported on Logitech HID++ mice.");

    public Task<LogitechReading> SetThumbInvertAsync(bool inverted, CancellationToken token = default) =>
        active == logitech ? logitech.SetThumbInvertAsync(inverted, token)
            : throw new InvalidOperationException("Thumb wheel inversion is supported on Logitech MX mice.");

    public async Task<LogitechReading> SwitchHostAsync(int hostIndex, CancellationToken token = default)
    {
        if (active != logitech)
            throw new InvalidOperationException("Easy-Switch is supported on Logitech multi-host mice.");
        var result = await logitech.SwitchHostAsync(hostIndex, token).ConfigureAwait(false);
        Disconnect();
        return result;
    }

    public void SyncHostButtons(ushort[] cids, Action<ushort, bool> onEdge)
    {
        if (active == logitech)
            logitech.SyncHostButtons(cids, onEdge);
        else
            logitech.StopHostButtons();
    }

    public void StopHostButtons() => logitech.StopHostButtons();

    public void Disconnect()
    {
        active = null;
        foreach (var adapter in adapters) adapter.Disconnect();
    }

    public void Dispose()
    {
        active = null;
        foreach (var adapter in adapters) adapter.Dispose();
        mirajazz.Dispose();
        ulanzi.Dispose();
    }
}

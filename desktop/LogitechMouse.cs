using System.Buffers.Binary;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using HidSharp;

namespace Decksmith;

internal sealed record MouseProfileInfo(
    int Index,
    bool Enabled,
    bool Active,
    int? ReportRateHz,
    int[] DpiStages,
    int DefaultDpiIndex,
    int ShiftDpiIndex,
    string[] Buttons,
    string[] ShiftButtons);

internal sealed record WheelSettingsInfo(
    bool HasSmartShift,
    string? SmartShiftMode,     // "Ratchet" or "Free-spin"
    int? SmartShiftThreshold,   // 1..254, or 255 = off
    bool SupportsTorque,
    int? Torque,
    bool HasInvertScroll,
    bool? ScrollInverted,
    bool HasThumbInvert,
    bool? ThumbInverted);

internal sealed record EasySwitchInfo(
    int HostCount,
    int CurrentHost); // 1-based

internal sealed record MouseRgbInfo(
    bool Supported,
    int ZoneCount,
    string Effect,      // "Off", "Fixed", "Breathing", "Cycle"
    string Color,       // "#RRGGBB"
    int Brightness,     // 0..100
    int SpeedMs);       // 500..20000

internal sealed record MouseRgbUpdate(
    string Effect,      // "Off", "Fixed", "Breathing", "Cycle"
    string Color,       // "#RRGGBB"
    int Brightness,     // 0..100
    int SpeedMs = 4000);

internal sealed record MouseControlInfo(
    int Cid,
    string Name,
    bool Divertable,
    bool IsPrimaryClick);

internal sealed record MouseDetails(
    string Transport,
    string? Firmware,
    string? BatteryLevel,
    int? DpiMin,
    int? DpiMax,
    int? DpiStep,
    int[]? DpiList,
    int? ReportRateHz,
    int[] SupportedReportRates,
    string? Mode,
    int? ProfileCount,
    int? ButtonCount,
    int? ActiveProfile,
    bool CanEditOnboard,
    MouseProfileInfo[] Profiles,
    string[] Features,
    string Vendor = "Logitech",
    bool CanSetPollingRate = false,
    WheelSettingsInfo? Wheel = null,
    EasySwitchInfo? EasySwitch = null,
    string[]? ExtraControls = null,
    MouseRgbInfo? Rgb = null,
    MouseControlInfo[]? Controls = null);

internal sealed record LogitechReading(
    int? Battery,
    int? Dpi,
    bool CanSetDpi,
    string? Name = null,
    bool? Charging = null,
    MouseDetails? Details = null);

internal sealed record OnboardButtonPatch(
    int Index,      // 1-based button slot (1..16)
    string Layer,   // "normal" or "shift"
    string Action); // canonical action name

internal sealed record OnboardProfileUpdate(
    int Profile,
    int[] DpiStages,
    int DefaultIndex,
    int ShiftIndex,
    int ReportRateHz,
    OnboardButtonPatch[]? Buttons = null);

internal sealed record SmartShiftUpdate(
    string Mode, // "Ratchet" or "Free-spin"
    int Threshold, // 1..255 (255 = off)
    int? Torque = null);

// No discovery on construction. Each operation borrows a shared HID handle briefly.
internal sealed class LogitechMouse : IMouseAdapter
{
    private sealed class Connection
    {
        public CancellationTokenSource Stop { get; } = new();
        public HidDevice? Device { get; set; }
        public string? CandidateId { get; set; }
        public byte Slot { get; set; }
        public uint Unit { get; set; }
        public string Transport { get; set; } = "USB";
        public MouseDetails? CachedDetails { get; set; }
        public MouseRgbInfo? LastRgb { get; set; }
    }

    private readonly object sync = new();
    private readonly SemaphoreSlim serial = new(1, 1);
    private readonly LogitechHostListener hostListener = new();
    private Connection? current;
    private bool disposed;

    public string Vendor => "Logitech";
    public bool Connected { get { lock (sync) return current?.Device != null; } }
    public string? DeviceKey { get { lock (sync) return current?.Unit is uint u and > 0 ? $"logi-{u:X8}" : null; } }
    public string? ActiveCandidateId { get { lock (sync) return current?.CandidateId; } }

    public DetectedMouse[] ScanCandidates()
    {
        try
        {
            return FindCandidates(CancellationToken.None)
                .Select(d =>
                {
                    string transport = DescribeTransport(d.ProductID, d.DevicePath);
                    string name = FriendlyCandidateName(d, transport);
                    return new DetectedMouse(CandidateIdOf(d), name, Vendor, transport);
                })
                .ToArray();
        }
        catch { return []; }
    }

    public static bool HasCandidateHardware()
    {
        try { return FindCandidates(CancellationToken.None).Count > 0; }
        catch { return false; }
    }

    public Task<LogitechReading> ConnectAsync(CancellationToken token = default) =>
        ConnectAsync(candidateId: null, token);

    public Task<LogitechReading> ConnectAsync(string? candidateId, CancellationToken token = default)
    {
        lock (sync)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            Disconnect();
            current = new() { CandidateId = candidateId };
            return ExecuteAsync(current, fullInspect: true, dpi: null, pollingRate: null, switchProfile: null,
                update: null, backupDir: null, smartShift: null, scrollInvert: null, thumbInvert: null, hostIndex: null,
                onboardMode: null, rgbUpdate: null, profileEnabled: null, token);
        }
    }

    public Task<LogitechReading> ReadAsync(CancellationToken token = default) =>
        Run(fullInspect: false, token: token);

    public Task<LogitechReading> SetDpiAsync(int dpi, CancellationToken token = default) =>
        Run(fullInspect: false, dpi: dpi, token: token);

    public Task<LogitechReading> SetPollingRateAsync(int hz, CancellationToken token = default) =>
        Run(fullInspect: true, pollingRate: hz, token: token);

    public Task<LogitechReading> SwitchProfileAsync(int profileIndex, CancellationToken token = default) =>
        Run(fullInspect: true, switchProfile: profileIndex, token: token);

    public Task<LogitechReading> SaveOnboardProfileAsync(OnboardProfileUpdate update, string? backupDir, CancellationToken token = default) =>
        Run(fullInspect: true, update: update, backupDir: backupDir, token: token);

    public Task<LogitechReading> SetSmartShiftAsync(SmartShiftUpdate update, CancellationToken token = default) =>
        Run(fullInspect: true, smartShift: update, token: token);

    public Task<LogitechReading> SetScrollInvertAsync(bool inverted, CancellationToken token = default) =>
        Run(fullInspect: true, scrollInvert: inverted, token: token);

    public Task<LogitechReading> SetThumbInvertAsync(bool inverted, CancellationToken token = default) =>
        Run(fullInspect: true, thumbInvert: inverted, token: token);

    public Task<LogitechReading> SwitchHostAsync(int hostIndex, CancellationToken token = default) =>
        Run(fullInspect: true, hostIndex: hostIndex, token: token);

    public Task<LogitechReading> SetOnboardModeAsync(bool onboard, CancellationToken token = default) =>
        Run(fullInspect: true, onboardMode: onboard, token: token);

    public Task<LogitechReading> SetRgbAsync(MouseRgbUpdate update, CancellationToken token = default) =>
        Run(fullInspect: true, rgbUpdate: update, token: token);

    public Task<LogitechReading> SetProfileEnabledAsync(int profileIndex, bool enabled, string? backupDir, CancellationToken token = default) =>
        Run(fullInspect: true, backupDir: backupDir, profileEnabled: (profileIndex, enabled), token: token);

    private Task<LogitechReading> Run(bool fullInspect = false, int? dpi = null, int? pollingRate = null,
        int? switchProfile = null, OnboardProfileUpdate? update = null, string? backupDir = null,
        SmartShiftUpdate? smartShift = null, bool? scrollInvert = null, bool? thumbInvert = null,
        int? hostIndex = null, bool? onboardMode = null, MouseRgbUpdate? rgbUpdate = null,
        (int ProfileIndex, bool Enabled)? profileEnabled = null, CancellationToken token = default)
    {
        lock (sync)
        {
            if (current?.Device == null)
                throw new InvalidOperationException("Connect your mouse first.");
            return ExecuteAsync(current, fullInspect, dpi, pollingRate, switchProfile, update, backupDir,
                smartShift, scrollInvert, thumbInvert, hostIndex, onboardMode, rgbUpdate, profileEnabled, token);
        }
    }

    private async Task<LogitechReading> ExecuteAsync(Connection connection, bool fullInspect, int? dpi,
        int? pollingRate, int? switchProfile, OnboardProfileUpdate? update, string? backupDir,
        SmartShiftUpdate? smartShift, bool? scrollInvert, bool? thumbInvert, int? hostIndex,
        bool? onboardMode, MouseRgbUpdate? rgbUpdate, (int ProfileIndex, bool Enabled)? profileEnabled, CancellationToken caller)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(connection.Stop.Token, caller);
        var token = linked.Token;
        await serial.WaitAsync(token).ConfigureAwait(false);
        try
        {
            return await Task.Run(() =>
            {
                if (connection.Device != null)
                    return OperateOnDevice(connection, connection.Device, connection.Slot, connection.Transport,
                        fullInspect, dpi, pollingRate, switchProfile, update, backupDir,
                        smartShift, scrollInvert, thumbInvert, hostIndex, onboardMode, rgbUpdate, profileEnabled, token);

                var candidates = FindCandidates(token);
                if (!string.IsNullOrEmpty(connection.CandidateId))
                    candidates = candidates.Where(d => CandidateIdOf(d) == connection.CandidateId).ToList();
                if (candidates.Count == 0)
                    throw new IOException("No compatible Logitech mouse found. Check the USB cable or receiver.");

                bool anyOpened = false;
                Exception? lastError = null;
                foreach (var candidate in candidates)
                {
                    token.ThrowIfCancellationRequested();
                    if (!candidate.TryOpen(out HidStream stream)) continue;
                    anyOpened = true;
                    string transport = DescribeTransport(candidate.ProductID, candidate.DevicePath);
                    using (stream)
                    {
                        stream.WriteTimeout = 500;
                        foreach (var slot in CandidateSlots(candidate.ProductID))
                        {
                            token.ThrowIfCancellationRequested();
                            var protocol = CreateProtocol(slot, stream);
                            int pingTimeout = slot is 1 or 0xff ? 450 : 200;
                            int attempts = slot is 1 or 0xff ? 2 : 1;
                            bool awake = false;
                            for (int a = 0; a < attempts && !awake; a++)
                                awake = protocol.Ping(pingTimeout, token);
                            if (!awake) continue;

                            try
                            {
                                var reading = protocol.Inspect(0, transport, token);
                                lock (sync)
                                {
                                    token.ThrowIfCancellationRequested();
                                    connection.Device = candidate;
                                    connection.CandidateId = CandidateIdOf(candidate);
                                    connection.Slot = slot;
                                    connection.Unit = protocol.Unit;
                                    connection.Transport = transport;
                                    connection.CachedDetails = reading.Details;
                                }
                                return reading;
                            }
                            catch (IOException ex) { lastError = ex; }
                            catch (TimeoutException ex) { lastError = ex; }
                        }
                    }
                }

                if (!anyOpened)
                    throw new IOException("Logitech mouse is busy or unavailable. Close other mouse utilities and reconnect.");
                if (lastError != null) throw lastError;
                throw new TimeoutException("Logitech mouse did not respond. Move or click the mouse to wake it and reconnect.");
            }, token).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is IOException or TimeoutException or UnauthorizedAccessException)
        {
            lock (sync)
            {
                if (connection == current) Disconnect();
            }
            throw;
        }
        finally { serial.Release(); }
    }

    private LogitechReading OperateOnDevice(Connection connection, HidDevice device, byte slot, string transport,
        bool fullInspect, int? dpi, int? pollingRate, int? switchProfile, OnboardProfileUpdate? update,
        string? backupDir, SmartShiftUpdate? smartShift, bool? scrollInvert, bool? thumbInvert,
        int? hostIndex, bool? onboardMode, MouseRgbUpdate? rgbUpdate, (int ProfileIndex, bool Enabled)? profileEnabled,
        CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if (!device.TryOpen(out HidStream stream))
            throw new IOException("Logitech mouse is busy or unavailable. Close other mouse utilities and reconnect.");
        using (stream)
        {
            stream.WriteTimeout = 500;
            var protocol = CreateProtocol(slot, stream);
            LogitechReading reading;
            if (switchProfile is int profileTarget)
            {
                reading = protocol.SwitchOnboardProfile(connection.Unit, profileTarget, transport, token);
            }
            else if (onboardMode is bool modeTarget)
            {
                reading = protocol.SetOnboardMode(connection.Unit, modeTarget, transport, token);
            }
            else if (rgbUpdate != null)
            {
                reading = protocol.SetRgb(connection.Unit, rgbUpdate, transport, token);
            }
            else if (profileEnabled is (int slotIndex, bool slotEnabled))
            {
                reading = protocol.SetProfileEnabled(connection.Unit, slotIndex, slotEnabled, transport,
                    MakeBackupCallback(connection.Unit, backupDir), token);
            }
            else if (pollingRate is int hzTarget)
            {
                reading = protocol.SetLivePollingRate(connection.Unit, hzTarget, transport, token);
            }
            else if (smartShift != null)
            {
                reading = protocol.SetSmartShift(connection.Unit, smartShift, transport, token);
            }
            else if (scrollInvert is bool invScroll)
            {
                reading = protocol.SetScrollInvert(connection.Unit, invScroll, transport, token);
            }
            else if (thumbInvert is bool invThumb)
            {
                reading = protocol.SetThumbInvert(connection.Unit, invThumb, transport, token);
            }
            else if (hostIndex is int targetHost)
            {
                reading = protocol.SwitchHost(connection.Unit, targetHost, transport, token);
            }
            else if (update != null)
            {
                reading = protocol.UpdateOnboardProfile(connection.Unit, update, transport,
                    MakeBackupCallback(connection.Unit, backupDir), token);
            }
            else if (fullInspect)
            {
                reading = protocol.Inspect(connection.Unit, transport, token, connection.LastRgb);
            }
            else
            {
                reading = protocol.Query(connection.Unit, dpi, token);
                var cached = connection.CachedDetails;
                if (cached != null)
                {
                    int? activeNow = protocol.ReadActiveProfileNumber(token);
                    int? rateNow = protocol.ReadCurrentReportRateHz(token);
                    if (activeNow != null && activeNow != cached.ActiveProfile)
                        reading = protocol.Inspect(connection.Unit, transport, token, connection.LastRgb);
                    else
                    {
                        var updated = cached with
                        {
                            ReportRateHz = rateNow ?? cached.ReportRateHz,
                            ActiveProfile = activeNow ?? cached.ActiveProfile,
                            Rgb = connection.LastRgb ?? cached.Rgb
                        };
                        reading = reading with { Details = updated };
                    }
                }
            }

            if (rgbUpdate == null && connection.LastRgb != null && reading.Details?.Rgb != null)
            {
                reading = reading with
                {
                    Details = reading.Details with
                    {
                        Rgb = connection.LastRgb with { ZoneCount = reading.Details.Rgb.ZoneCount }
                    }
                };
            }

            lock (sync)
            {
                token.ThrowIfCancellationRequested();
                connection.Unit = protocol.Unit;
                connection.Device = device;
                connection.Slot = slot;
                if (rgbUpdate != null && reading.Details?.Rgb != null) connection.LastRgb = reading.Details.Rgb;
                if (reading.Details != null) connection.CachedDetails = reading.Details;
            }
            return reading;
        }
    }

    private static Action<int, byte[]>? MakeBackupCallback(uint unit, string? backupDir) =>
        backupDir == null ? null : (sector, raw) =>
        {
            string folder = Path.Combine(backupDir, "mouse-backups");
            Directory.CreateDirectory(folder);
            string file = $"{unit:X8}-sector{sector}-{DateTimeOffset.UtcNow:yyyyMMdd-HHmmss}.bin";
            File.WriteAllBytes(Path.Combine(folder, file), raw);
        };

    private static LogitechProtocol CreateProtocol(byte slot, HidStream stream) =>
        new(slot,
            request => stream.Write(request, 0, request.Length),
            (buffer, timeout) =>
            {
                stream.ReadTimeout = timeout;
                return stream.Read(buffer, 0, buffer.Length);
            });

    private static byte[] CandidateSlots(int productId) =>
        (productId & 0xff00) == 0xc500 ? [1, 2, 3, 4, 5, 6] : [0xff];

    private static string DescribeTransport(int productId, string path)
    {
        if (path.Contains("00001812", StringComparison.OrdinalIgnoreCase) || (productId & 0xff00) == 0xb000)
            return "Bluetooth";
        return productId switch
        {
            0xc548 => "Bolt Receiver",
            0xc52b or 0xc532 => "Unifying Receiver",
            _ when (productId & 0xff00) == 0xc500 => "Lightspeed Receiver",
            _ => "USB"
        };
    }

    private static string CandidateIdOf(HidDevice d) =>
        $"logi:{d.ProductID:X4}:{ControllerReports.Id("logi", d.DevicePath)[..8]}";

    private static string FriendlyCandidateName(HidDevice d, string transport)
    {
        string? name = ControllerName.Lookup(d.DevicePath).Name;
        if (!string.IsNullOrWhiteSpace(name)) return name;
        return d.ProductID switch
        {
            0xc095 => "Logitech G502 X PLUS",
            0xc098 => "Logitech G502 X LIGHTSPEED",
            0xc099 => "Logitech G502 X",
            _ => $"Logitech ({transport})"
        };
    }

    private static int Priority(int productId) => productId switch
    {
        0xc095 or 0xc098 or 0xc099 => 0,
        0xc547 => 1,
        _ when (productId & 0xff00) == 0xc000 => 2,
        _ when (productId & 0xff00) == 0xc500 => 3,
        _ => 4
    };

    private static List<HidDevice> FindCandidates(CancellationToken token)
    {
        List<HidDevice> list = [];
        foreach (var device in DeviceList.Local.GetHidDevices(0x046d))
        {
            token.ThrowIfCancellationRequested();
            if (device.GetMaxInputReportLength() != 20 || device.GetMaxOutputReportLength() != 20) continue;
            try
            {
                var descriptor = device.GetReportDescriptor();
                if (!descriptor.InputReports.Any(r => r.ReportID == 0x11) ||
                    !descriptor.OutputReports.Any(r => r.ReportID == 0x11)) continue;
                list.Add(device);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException) { }
        }
        list.Sort((a, b) => Priority(a.ProductID).CompareTo(Priority(b.ProductID)));
        return list;
    }

    public void SyncHostButtons(ushort[] cids, Action<ushort, bool> onEdge)
    {
        HidDevice? device;
        byte slot;
        lock (sync)
        {
            if (disposed || current?.Device == null)
            {
                device = null;
                slot = 0;
            }
            else
            {
                device = current.Device;
                slot = current.Slot;
            }
        }

        if (device == null)
        {
            hostListener.Stop();
            return;
        }

        hostListener.SyncDivertedCids(device, slot, cids, onEdge);
    }

    public void StopHostButtons() => hostListener.Stop();

    public void Disconnect()
    {
        lock (sync)
        {
            var previous = current;
            current = null;
            previous?.Stop.Cancel();
            previous?.Stop.Dispose();
        }
        hostListener.Stop();
    }

    public void Dispose()
    {
        lock (sync)
        {
            disposed = true;
            var previous = current;
            current = null;
            previous?.Stop.Cancel();
            previous?.Stop.Dispose();
        }
        hostListener.Dispose();
    }
}

// HID++ 2.0 long reports. Feature indices are assigned by firmware and can change on reconnect.
internal sealed class LogitechProtocol(byte slot, Action<byte[]> send, Func<byte[], int, int> receive)
{
    public static readonly int[] Presets = [400, 800, 1200, 1600, 2400, 3200];
    private static readonly int[] KnownWirelessModels = [0x4099, 0x409f];
    private static readonly int[] KnownWiredModels = [0xc095, 0xc098, 0xc099];
    private static readonly int[] ExtendedRatesHz = [125, 250, 500, 1000, 2000, 4000, 8000];
    // Standard Logitech Li-ion voltage-to-percentage table (Solaar / libratbag).
    private static readonly (int Mv, int Pct)[] VoltageCurve =
    [
        (4186, 100), (4067, 90), (3989, 80), (3922, 70), (3859, 60),
        (3811, 50), (3778, 40), (3751, 30), (3717, 20), (3671, 10),
        (3646, 5), (3500, 0)
    ];

    private int softwareId = Random.Shared.Next(15);
    public uint Unit { get; private set; }

    public bool Ping(int timeoutMs, CancellationToken token)
    {
        try
        {
            var data = RequestWithTimeout(0, 1, token, timeoutMs, 0, 0, 0xaa);
            return data[0] >= 2 && data[2] == 0xaa;
        }
        catch (Exception ex) when (ex is TimeoutException or IOException)
        {
            return false;
        }
    }

    public LogitechReading Query(uint expectedUnit, int? requestedDpi, CancellationToken token)
    {
        if (requestedDpi is int value && value is < 100 or > 35000)
            throw new ArgumentOutOfRangeException(nameof(requestedDpi), "Choose a DPI between 100 and 35,000.");

        var (unit, name, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;

        var (battery, charging, _) = ReadBattery(token);
        var dpiIndex = Feature(0x2201, token);
        int? dpi = dpiIndex == 0 ? null : ReadDpi(dpiIndex, token);
        if (battery == null && dpi == null)
            throw new IOException("This mouse did not report a usable battery level or DPI.");

        byte[]? dpiList = dpi.HasValue ? Request(dpiIndex, 1, token, 0) : null;
        var dpiSpec = dpiList != null ? ParseDpiSpec(dpiList) : default;
        bool canSet = dpiList != null && (dpiSpec.Min.HasValue || dpiSpec.List is { Length: > 0 });

        if (requestedDpi is int target)
        {
            if (dpiList == null || !SupportsDpi(dpiList, target))
                throw new InvalidOperationException($"This mouse does not support {target} DPI.");
            VerifyIdentity(Unit, token);
            if (Feature(0x2201, token) != dpiIndex)
                throw new IOException("Mouse features changed. Reconnect the mouse.");
            Request(dpiIndex, 3, token, 0, (byte)(target >> 8), (byte)target);
            dpi = ReadDpi(dpiIndex, token);
            if (dpi != target)
                throw new IOException("The mouse did not confirm the requested DPI. Try switching to host mode or check G HUB.");
        }
        return new(battery, dpi, canSet, name, charging);
    }

    public LogitechReading Inspect(uint expectedUnit, string transport, CancellationToken token, MouseRgbInfo? lastKnownRgb = null)
    {
        var (unit, name, fwIndex, entityCount) = VerifyIdentity(expectedUnit, token);
        Unit = unit;

        string? firmware = ReadFirmwareVersion(fwIndex, entityCount, token);
        var (battery, charging, batteryLevel) = ReadBattery(token);
        var dpiIndex = Feature(0x2201, token);
        int? dpi = dpiIndex == 0 ? null : ReadDpi(dpiIndex, token);
        if (battery == null && dpi == null)
            throw new IOException("This mouse did not report a usable battery level or DPI.");

        byte[]? dpiList = dpi.HasValue ? Request(dpiIndex, 1, token, 0) : null;
        var dpiSpec = dpiList != null ? ParseDpiSpec(dpiList) : default;
        bool canSet = dpiList != null && (dpiSpec.Min.HasValue || dpiSpec.List is { Length: > 0 });

        var (reportRateHz, supportedRates, isExtendedRate) = ReadReportRate(token);
        var features = ReadFeatureLabels(token);
        var onboard = ReadOnboardMemory(token);
        var wheel = ReadWheelSettings(token);
        var easySwitch = ReadEasySwitch(token);
        string[]? extraControls = onboard.Profiles.Length == 0 ? ReadReprogControls(token) : null;
        var hostControls = ReadHostControls(token);
        var rgb = ReadRgbInfo(token, lastKnownRgb);

        // Live polling rate changes work on extended-rate mice or when not locked by onboard mode.
        bool canSetPolling = supportedRates.Length > 1 && (isExtendedRate || onboard.Mode != "Onboard memory");

        var details = new MouseDetails(
            transport,
            firmware,
            batteryLevel,
            dpiSpec.Min,
            dpiSpec.Max,
            dpiSpec.Step,
            dpiSpec.List,
            reportRateHz,
            supportedRates,
            onboard.Mode,
            onboard.ProfileCount,
            onboard.ButtonCount ?? extraControls?.Length,
            onboard.ActiveProfile,
            onboard.CanEdit,
            onboard.Profiles,
            features,
            Vendor: "Logitech",
            CanSetPollingRate: canSetPolling,
            Wheel: wheel,
            EasySwitch: easySwitch,
            ExtraControls: extraControls,
            Rgb: rgb,
            Controls: hostControls);

        return new(battery, dpi, canSet, name, charging, details);
    }

    public LogitechReading SetOnboardMode(uint expectedUnit, bool onboard, string transport, CancellationToken token)
    {
        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;

        var obIndex = Feature(0x8100, token);
        if (obIndex == 0)
            throw new InvalidOperationException("This mouse does not expose onboard memory mode switching.");

        byte target = onboard ? (byte)1 : (byte)2;
        Request(obIndex, 1, token, target);
        byte confirmed = Request(obIndex, 2, token)[0];
        if (confirmed != target)
            throw new IOException("The mouse did not confirm the memory mode change.");

        return Inspect(Unit, transport, token);
    }

    public LogitechReading SetRgb(uint expectedUnit, MouseRgbUpdate update, string transport, CancellationToken token)
    {
        _ = BuildRgbEffectPayload(0, update, false);
        var (effect, color, _, _, _, brightness, speedMs) = ParseRgbUpdate(update);

        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;

        var (rgbIndex, isLegacy) = FindRgbFeature(token);
        if (rgbIndex == 0)
            throw new InvalidOperationException("This mouse does not support LIGHTSYNC RGB lighting.");

        int zoneCount = ReadRgbZoneCount(rgbIndex, token);
        const string rejectedMessage = "This lighting effect wasn't accepted in the current mouse mode. Try switching to Host Mode or Static/Off.";

        if (isLegacy)
        {
            for (int z = 0; z < zoneCount; z++)
            {
                byte[] payload = BuildRgbEffectPayload((byte)z, update, true);
                try
                {
                    Request(rgbIndex, 3, token, payload);
                }
                catch (IOException ex) when (ex.Message.Contains("HID++ 05", StringComparison.Ordinal))
                {
                    payload[^1] = 0x00;
                    try
                    {
                        Request(rgbIndex, 3, token, payload);
                    }
                    catch (IOException retryEx) when (retryEx.Message.Contains("HID++ 05", StringComparison.Ordinal))
                    {
                        throw new InvalidOperationException(rejectedMessage, retryEx);
                    }
                }
            }
        }
        else
        {
            try { Request(rgbIndex, 5, token, 0x01); }
            catch (IOException) { }
            catch (TimeoutException) { }

            try { Request(rgbIndex, 7, token, 0x00, 0x01); }
            catch (IOException) { }
            catch (TimeoutException) { }

            for (int z = 0; z < zoneCount; z++)
            {
                byte[] payload = BuildRgbEffectPayload((byte)z, update, false);
                try
                {
                    Request(rgbIndex, 1, token, payload);
                }
                catch (IOException ex) when (ex.Message.Contains("HID++ 05", StringComparison.Ordinal))
                {
                    payload[^1] = 0x00;
                    try
                    {
                        Request(rgbIndex, 1, token, payload);
                    }
                    catch (IOException ex2) when (ex2.Message.Contains("HID++ 05", StringComparison.Ordinal))
                    {
                        byte[] legacyPayload = BuildRgbEffectPayload((byte)z, update, true);
                        try
                        {
                            Request(rgbIndex, 3, token, legacyPayload);
                        }
                        catch (IOException ex3)
                        {
                            throw new InvalidOperationException(rejectedMessage, ex3);
                        }
                    }
                }
            }
        }

        var applied = new MouseRgbInfo(true, zoneCount, effect, color, brightness, speedMs);
        return Inspect(Unit, transport, token, applied);
    }

    public LogitechReading SetProfileEnabled(uint expectedUnit, int profileIndex, bool enabled, string transport,
        Action<int, byte[]>? backupOriginal, CancellationToken token)
    {
        if (profileIndex is < 1 or > 16)
            throw new ArgumentOutOfRangeException(nameof(profileIndex), "Invalid profile number.");
        if (!enabled && profileIndex < 2)
            throw new InvalidOperationException("Profile 1 cannot be disabled.");

        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;

        var obIndex = Feature(0x8100, token);
        if (obIndex == 0)
            throw new InvalidOperationException("This mouse does not expose onboard profiles.");

        var desc = Request(obIndex, 0, token);
        int profileCount = desc[3];
        int sectorSize = Word(desc, 7);
        if (profileIndex > profileCount)
            throw new ArgumentOutOfRangeException(nameof(profileIndex), $"This mouse only has {profileCount} onboard profiles.");
        if (sectorSize is < 64 or > 512)
            throw new InvalidOperationException("Unsupported onboard directory sector size.");

        int active = Word(Request(obIndex, 4, token), 0);
        if (!enabled && active == profileIndex)
            throw new InvalidOperationException($"Cannot disable Profile {profileIndex} while it is active. Switch to another profile first.");

        var dir = ReadSector(obIndex, 0, sectorSize, token);
        if (!VerifyCrc16(dir))
            throw new IOException("Existing onboard directory checksum did not match. Refusing to write to protect mouse memory.");

        backupOriginal?.Invoke(0, dir.ToArray());

        var patched = PatchDirectorySlotEnabled(dir, profileIndex, enabled);
        WriteSector(obIndex, 0, patched, token);

        var verify = ReadSector(obIndex, 0, sectorSize, token);
        int flagOffset = (profileIndex - 1) * 4 + 2;
        if (!VerifyCrc16(verify) || verify[flagOffset] != patched[flagOffset])
            throw new IOException("Mouse onboard directory readback did not match the written state.");

        return Inspect(Unit, transport, token);
    }

    internal static byte[] PatchDirectorySlotEnabled(byte[] originalDir, int profileIndex, bool enabled)
    {
        ArgumentNullException.ThrowIfNull(originalDir);
        if (originalDir.Length < 4)
            throw new ArgumentException("Directory sector is too short.", nameof(originalDir));
        if (profileIndex < 1)
            throw new ArgumentOutOfRangeException(nameof(profileIndex), "Profile index must be at least 1.");
        if (!enabled && profileIndex < 2)
            throw new InvalidOperationException("Profile 1 cannot be disabled.");

        int flagOffset = (profileIndex - 1) * 4 + 2;
        if (flagOffset >= originalDir.Length - 2)
            throw new ArgumentOutOfRangeException(nameof(profileIndex), "Profile index exceeds directory sector size.");

        var next = originalDir.ToArray();
        next[flagOffset] = enabled ? (byte)1 : (byte)0;
        ushort crc = Crc16Ccitt(next.AsSpan(0, next.Length - 2));
        BinaryPrimitives.WriteUInt16BigEndian(next.AsSpan(next.Length - 2, 2), crc);
        return next;
    }

    internal static byte[] BuildRgbEffectPayload(byte zone, MouseRgbUpdate update, bool isLegacy8070)
    {
        var (effect, _, rRaw, gRaw, bRaw, brightness, speedMs) = ParseRgbUpdate(update);
        double scale = brightness / 100.0;
        byte r = (byte)Math.Round(rRaw * scale, MidpointRounding.AwayFromZero);
        byte g = (byte)Math.Round(gRaw * scale, MidpointRounding.AwayFromZero);
        byte b = (byte)Math.Round(bRaw * scale, MidpointRounding.AwayFromZero);
        byte speedHi = (byte)(speedMs >> 8);
        byte speedLo = (byte)(speedMs & 0xff);

        return effect switch
        {
            "Off" => [zone, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x01],
            "Fixed" => [zone, 0x01, r, g, b, 0, 0, 0, 0, 0, 0, 0, 0, 0x01],
            "Breathing" => [zone, isLegacy8070 ? (byte)0x02 : (byte)0x0a, rRaw, gRaw, bRaw, speedHi, speedLo, 0, (byte)brightness, 0, 0, 0, 0, 0x01],
            "Cycle" => [zone, 0x03, 0, 0, 0, 0, 0, speedHi, speedLo, (byte)brightness, 0, 0, 0, 0x01],
            _ => throw new ArgumentException($"Unsupported RGB effect '{update.Effect}'.")
        };
    }

    private static (string Effect, string Color, byte R, byte G, byte B, int Brightness, int SpeedMs) ParseRgbUpdate(MouseRgbUpdate update)
    {
        ArgumentNullException.ThrowIfNull(update);

        string rawColor = (update.Color ?? "").Trim();
        if (rawColor.Length != 7 || rawColor[0] != '#')
            throw new ArgumentException($"Invalid RGB color '{update.Color}'. Expected #RRGGBB.");

        ReadOnlySpan<char> hex = rawColor.AsSpan(1);
        for (int i = 0; i < 6; i++)
        {
            if (!char.IsAsciiHexDigit(hex[i]))
                throw new ArgumentException($"Invalid RGB color '{update.Color}'. Expected #RRGGBB.");
        }

        byte rRaw = byte.Parse(hex[..2], NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture);
        byte gRaw = byte.Parse(hex.Slice(2, 2), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture);
        byte bRaw = byte.Parse(hex.Slice(4, 2), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture);
        string normalizedColor = $"#{rawColor[1..].ToLowerInvariant()}";

        int brightness = Math.Clamp(update.Brightness, 0, 100);
        int speedMs = Math.Clamp(update.SpeedMs, 500, 20000);

        string effect = (update.Effect ?? "").Trim().ToLowerInvariant() switch
        {
            "off" => "Off",
            "fixed" or "static" => "Fixed",
            "breathing" => "Breathing",
            "cycle" => "Cycle",
            _ => throw new ArgumentException($"Unsupported RGB effect '{update.Effect}'.")
        };

        return (effect, normalizedColor, rRaw, gRaw, bRaw, brightness, speedMs);
    }

    private (byte Index, bool IsLegacy) FindRgbFeature(CancellationToken token)
    {
        var rgbIndex = Feature(0x8071, token);
        if (rgbIndex != 0) return (rgbIndex, false);
        var legacyIndex = Feature(0x8070, token);
        if (legacyIndex != 0) return (legacyIndex, true);
        return (0, false);
    }

    private int ReadRgbZoneCount(byte rgbIndex, CancellationToken token)
    {
        try
        {
            int raw = Request(rgbIndex, 0, token)[0];
            return Math.Clamp(raw, 1, 8);
        }
        catch (Exception ex) when (ex is IOException or TimeoutException)
        {
            return 1;
        }
    }

    private MouseRgbInfo? ReadRgbInfo(CancellationToken token, MouseRgbInfo? lastKnown = null)
    {
        var (rgbIndex, _) = FindRgbFeature(token);
        if (rgbIndex == 0) return null;
        int zoneCount = ReadRgbZoneCount(rgbIndex, token);
        return lastKnown != null
            ? lastKnown with { ZoneCount = zoneCount }
            : new MouseRgbInfo(true, zoneCount, "Cycle", "#ff5422", 80, 4000);
    }

    public LogitechReading SetLivePollingRate(uint expectedUnit, int hz, string transport, CancellationToken token)
    {
        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;

        var extIndex = Feature(0x8061, token);
        if (extIndex != 0)
        {
            int rateIdx = Array.IndexOf(ExtendedRatesHz, hz);
            if (rateIdx < 0) throw new ArgumentOutOfRangeException(nameof(hz), $"Unsupported polling rate {hz} Hz.");
            Request(extIndex, 3, token, (byte)rateIdx);
            return Inspect(Unit, transport, token);
        }

        var rrIndex = Feature(0x8060, token);
        if (rrIndex == 0) throw new InvalidOperationException("This mouse does not support polling rate changes.");
        if (hz is not (125 or 250 or 500 or 1000))
            throw new ArgumentOutOfRangeException(nameof(hz), "Choose 125, 250, 500 or 1000 Hz.");
        byte ms = (byte)(1000 / hz);
        Request(rrIndex, 2, token, ms);
        return Inspect(Unit, transport, token);
    }

    public LogitechReading SetSmartShift(uint expectedUnit, SmartShiftUpdate update, string transport, CancellationToken token)
    {
        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;
        byte modeByte = update.Mode == "Free-spin" ? (byte)1 : (byte)2;
        byte threshold = (byte)Math.Clamp(update.Threshold, 1, 255);

        var enhIndex = Feature(0x2111, token);
        if (enhIndex != 0)
        {
            byte torque = update.Torque is int t ? (byte)Math.Clamp(t, 1, 100) : (byte)0;
            Request(enhIndex, 2, token, modeByte, threshold, torque);
            return Inspect(Unit, transport, token);
        }

        var ssIndex = Feature(0x2110, token);
        if (ssIndex == 0) throw new InvalidOperationException("This mouse does not support SmartShift.");
        Request(ssIndex, 1, token, modeByte, threshold, 0);
        return Inspect(Unit, transport, token);
    }

    public LogitechReading SetScrollInvert(uint expectedUnit, bool inverted, string transport, CancellationToken token)
    {
        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;
        var whIndex = Feature(0x2121, token);
        if (whIndex == 0) throw new InvalidOperationException("This mouse does not support Hi-Res scroll inversion.");
        var cur = Request(whIndex, 1, token)[0];
        byte next = inverted ? (byte)(cur | 0x04) : (byte)(cur & ~0x04);
        Request(whIndex, 2, token, next);
        return Inspect(Unit, transport, token);
    }

    public LogitechReading SetThumbInvert(uint expectedUnit, bool inverted, string transport, CancellationToken token)
    {
        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;
        var twIndex = Feature(0x2150, token);
        if (twIndex == 0) throw new InvalidOperationException("This mouse does not have a configurable thumb wheel.");
        var cur = Request(twIndex, 1, token);
        byte mode = cur[0]; // preserve reporting mode (native vs diverted)
        byte flags = inverted ? (byte)(cur[1] | 0x01) : (byte)(cur[1] & ~0x01);
        Request(twIndex, 2, token, mode, flags);
        return Inspect(Unit, transport, token);
    }

    public LogitechReading SwitchHost(uint expectedUnit, int hostIndex1Based, string transport, CancellationToken token)
    {
        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;
        var hostFeat = Feature(0x1814, token);
        if (hostFeat == 0) throw new InvalidOperationException("This mouse does not support Easy-Switch host switching.");
        var info = Request(hostFeat, 0, token);
        int count = info[0];
        if (hostIndex1Based < 1 || hostIndex1Based > count)
            throw new ArgumentOutOfRangeException(nameof(hostIndex1Based), $"Choose a host between 1 and {count}.");
        // Switching to another host disconnects the mouse from this PC immediately; don't expect a reply.
        try { RequestWithTimeout(hostFeat, 1, token, 250, (byte)(hostIndex1Based - 1)); }
        catch (TimeoutException) { }
        return new(null, null, false, null, null, null);
    }

    public LogitechReading SwitchOnboardProfile(uint expectedUnit, int profileIndex, string transport, CancellationToken token)
    {
        if (profileIndex is < 1 or > 16)
            throw new ArgumentOutOfRangeException(nameof(profileIndex), "Invalid profile number.");
        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;

        var obIndex = Feature(0x8100, token);
        if (obIndex == 0)
            throw new InvalidOperationException("This mouse does not expose onboard profiles.");
        var desc = Request(obIndex, 0, token);
        int profileCount = desc[3];
        int sectorSize = Word(desc, 7);
        if (profileIndex > profileCount)
            throw new ArgumentOutOfRangeException(nameof(profileIndex), $"This mouse only has {profileCount} onboard profiles.");

        if (sectorSize is >= 64 and <= 512)
        {
            var dir = ReadSector(obIndex, 0, sectorSize, token);
            int off = (profileIndex - 1) * 4;
            if (off + 2 < dir.Length && dir[off + 2] == 0)
                throw new InvalidOperationException($"Profile {profileIndex} is disabled in mouse memory.");
        }

        Request(obIndex, 3, token, 0, (byte)profileIndex);
        var current = Request(obIndex, 4, token);
        int confirmed = Word(current, 0);
        if (confirmed != profileIndex)
            throw new IOException("The mouse did not confirm the profile switch.");

        return Inspect(Unit, transport, token);
    }

    public LogitechReading UpdateOnboardProfile(uint expectedUnit, OnboardProfileUpdate update, string transport,
        Action<int, byte[]>? backupOriginal, CancellationToken token)
    {
        if (update.DpiStages is not { Length: >= 1 and <= 5 })
            throw new ArgumentOutOfRangeException(nameof(update), "Provide between 1 and 5 DPI stages.");
        if (update.DefaultIndex < 0 || update.DefaultIndex >= update.DpiStages.Length ||
            update.ShiftIndex < 0 || update.ShiftIndex >= update.DpiStages.Length)
            throw new ArgumentOutOfRangeException(nameof(update), "Default and DPI-Shift indices must point to a valid stage.");
        ValidateButtonPatches(update.Buttons);

        var (unit, _, _, _) = VerifyIdentity(expectedUnit, token);
        Unit = unit;

        var dpiIndex = Feature(0x2201, token);
        var obIndex = Feature(0x8100, token);
        if (dpiIndex == 0 || obIndex == 0)
            throw new InvalidOperationException("This mouse does not support onboard DPI editing.");

        byte[] dpiList = Request(dpiIndex, 1, token, 0);
        foreach (int stage in update.DpiStages)
            if (!SupportsDpi(dpiList, stage))
                throw new InvalidOperationException($"This mouse does not support {stage} DPI.");

        var (_, supportedRates, _) = ReadReportRate(token);
        if (supportedRates.Length > 0 && !supportedRates.Contains(update.ReportRateHz))
            throw new InvalidOperationException($"This mouse does not support {update.ReportRateHz} Hz polling.");
        if (update.ReportRateHz is not (125 or 250 or 500 or 1000))
            throw new ArgumentOutOfRangeException(nameof(update), "Polling rate must be 125, 250, 500 or 1000 Hz.");

        var desc = Request(obIndex, 0, token);
        byte profileFormat = desc[1];
        int profileCount = desc[3];
        int sectorSize = Word(desc, 7);
        if (profileFormat != 5 || sectorSize != 255)
            throw new InvalidOperationException("Onboard editing is currently only enabled for verified G502 X format profiles.");
        if (update.Profile < 1 || update.Profile > profileCount)
            throw new ArgumentOutOfRangeException(nameof(update), "Profile index out of range.");

        var dir = ReadSector(obIndex, 0, sectorSize, token);
        int dirOff = (update.Profile - 1) * 4;
        if (dirOff + 2 >= dir.Length || dir[dirOff + 2] == 0)
            throw new InvalidOperationException($"Profile {update.Profile} is disabled in mouse memory.");

        var sector = ReadSector(obIndex, update.Profile, sectorSize, token);
        if (!VerifyCrc16(sector))
            throw new IOException("Existing onboard profile checksum did not match. Refusing to write to protect mouse memory.");

        backupOriginal?.Invoke(update.Profile, sector.ToArray());

        var patched = PatchFormat5Profile(sector, update);
        WriteSector(obIndex, update.Profile, patched, token);

        var verify = ReadSector(obIndex, update.Profile, sectorSize, token);
        bool buttonsMatch = update.Buttons is not { Length: > 0 } ||
            verify.AsSpan(0x20, 0x80).SequenceEqual(patched.AsSpan(0x20, 0x80));
        if (!VerifyCrc16(verify) || !verify.AsSpan(0, 13).SequenceEqual(patched.AsSpan(0, 13)) || !buttonsMatch)
            throw new IOException("Mouse onboard memory readback did not match the written profile.");

        int active = Word(Request(obIndex, 4, token), 0);
        if (active == update.Profile)
            Request(obIndex, 3, token, 0, (byte)update.Profile);

        return Inspect(Unit, transport, token);
    }

    private static void ValidateButtonPatches(OnboardButtonPatch[]? buttons)
    {
        if (buttons is not { Length: > 0 }) return;
        foreach (var patch in buttons)
        {
            if (patch is null)
                throw new ArgumentException("Button patch entry cannot be null.");
            if (patch.Index is < 1 or > 16)
                throw new ArgumentOutOfRangeException(nameof(buttons), $"Button index {patch.Index} out of range (expected 1..16).");
            if (!string.Equals(patch.Layer, "normal", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(patch.Layer, "shift", StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException($"Unsupported button layer '{patch.Layer}' (expected 'normal' or 'shift').");
            _ = EncodeButton(patch.Action);
        }
    }

    internal static byte[] PatchFormat5Profile(byte[] original, OnboardProfileUpdate update)
    {
        if (original.Length != 255) throw new ArgumentException("Expected 255-byte profile sector.");
        var next = original.ToArray();
        next[0] = (byte)(1000 / update.ReportRateHz);
        next[1] = (byte)update.DefaultIndex;
        next[2] = (byte)update.ShiftIndex;
        for (int i = 0; i < 5; i++)
        {
            ushort dpi = i < update.DpiStages.Length ? (ushort)update.DpiStages[i] : (ushort)0;
            BinaryPrimitives.WriteUInt16LittleEndian(next.AsSpan(3 + i * 2, 2), dpi);
        }
        if (update.Buttons is { Length: > 0 })
        {
            foreach (var patch in update.Buttons)
            {
                if (patch is null)
                    throw new ArgumentException("Button patch entry cannot be null.");
                if (patch.Index is < 1 or > 16)
                    throw new ArgumentOutOfRangeException(nameof(update), $"Button index {patch.Index} out of range (expected 1..16).");
                int baseOff;
                if (string.Equals(patch.Layer, "normal", StringComparison.OrdinalIgnoreCase))
                    baseOff = 0x20;
                else if (string.Equals(patch.Layer, "shift", StringComparison.OrdinalIgnoreCase))
                    baseOff = 0x60;
                else
                    throw new ArgumentException($"Unsupported button layer '{patch.Layer}' (expected 'normal' or 'shift').");

                int off = baseOff + (patch.Index - 1) * 4;
                byte[] encoded = EncodeButton(patch.Action);
                encoded.CopyTo(next.AsSpan(off, 4));
            }
        }
        ushort crc = Crc16Ccitt(next.AsSpan(0, next.Length - 2));
        BinaryPrimitives.WriteUInt16BigEndian(next.AsSpan(next.Length - 2, 2), crc);
        return next;
    }

    internal static ushort Crc16Ccitt(ReadOnlySpan<byte> data)
    {
        ushort crc = 0xffff;
        foreach (byte b in data)
        {
            crc ^= (ushort)(b << 8);
            for (int i = 0; i < 8; i++)
                crc = (crc & 0x8000) != 0 ? (ushort)((crc << 1) ^ 0x1021) : (ushort)(crc << 1);
        }
        return crc;
    }

    internal static bool VerifyCrc16(ReadOnlySpan<byte> sector) =>
        sector.Length >= 4 &&
        Crc16Ccitt(sector[..^2]) == BinaryPrimitives.ReadUInt16BigEndian(sector[^2..]);

    private WheelSettingsInfo? ReadWheelSettings(CancellationToken token)
    {
        bool hasSmartShift = false, supportsTorque = false, hasInvert = false, hasThumb = false;
        string? mode = null;
        int? threshold = null, torque = null;
        bool? scrollInverted = null, thumbInverted = null;

        var enhIndex = Feature(0x2111, token);
        if (enhIndex != 0)
        {
            var caps = Request(enhIndex, 0, token);
            var status = Request(enhIndex, 1, token);
            hasSmartShift = true;
            supportsTorque = (caps[0] & 0x01) != 0;
            mode = status[0] == 1 ? "Free-spin" : "Ratchet";
            threshold = status[1];
            if (supportsTorque) torque = status[2];
        }
        else
        {
            var ssIndex = Feature(0x2110, token);
            if (ssIndex != 0)
            {
                var status = Request(ssIndex, 0, token);
                hasSmartShift = true;
                mode = status[0] == 1 ? "Free-spin" : "Ratchet";
                threshold = status[1];
            }
        }

        var whIndex = Feature(0x2121, token);
        if (whIndex != 0)
        {
            var caps = Request(whIndex, 0, token);
            if ((caps[1] & 0x04) != 0)
            {
                hasInvert = true;
                var cur = Request(whIndex, 1, token)[0];
                scrollInverted = (cur & 0x04) != 0;
            }
        }

        var twIndex = Feature(0x2150, token);
        if (twIndex != 0)
        {
            var caps = Request(twIndex, 0, token);
            if ((caps[2] & 0x02) != 0)
            {
                hasThumb = true;
                var cur = Request(twIndex, 1, token);
                thumbInverted = (cur[1] & 0x01) != 0;
            }
        }

        return hasSmartShift || hasInvert || hasThumb
            ? new(hasSmartShift, mode, threshold, supportsTorque, torque, hasInvert, scrollInverted, hasThumb, thumbInverted)
            : null;
    }

    private EasySwitchInfo? ReadEasySwitch(CancellationToken token)
    {
        var hostFeat = Feature(0x1814, token);
        if (hostFeat == 0) return null;
        var info = Request(hostFeat, 0, token);
        int count = info[0];
        int current = info[1] + 1;
        return count is >= 2 and <= 6 && current >= 1 && current <= count
            ? new(count, current)
            : null;
    }

    private string[]? ReadReprogControls(CancellationToken token)
    {
        var rcIndex = Feature(0x1b04, token);
        if (rcIndex == 0) return null;
        int count = Math.Min(16, (int)Request(rcIndex, 0, token)[0]);
        if (count == 0) return null;
        List<string> controls = [];
        for (int i = 0; i < count; i++)
        {
            var info = Request(rcIndex, 1, token, (byte)i);
            ushort cid = (ushort)Word(info, 0);
            if (cid == 0) continue;
            string name = cid switch
            {
                0x0050 => "Left click",
                0x0051 => "Right click",
                0x0052 => "Middle click",
                0x0053 => "Back",
                0x0056 => "Forward",
                0x005b => "Tilt Left",
                0x005d => "Tilt Right",
                0x00c3 => "Gesture / Thumb",
                0x00c4 => "SmartShift Toggle",
                0x00fd => "DPI Cycle",
                _ => $"Control 0x{cid:X4}"
            };
            controls.Add($"B{i + 1}: {name}");
        }
        return controls.Count > 0 ? controls.ToArray() : null;
    }

    private MouseControlInfo[]? ReadHostControls(CancellationToken token)
    {
        var rcIndex = Feature(0x1b04, token);
        if (rcIndex == 0) return null;

        int count;
        try
        {
            count = Math.Min(24, (int)Request(rcIndex, 0, token)[0]);
        }
        catch (Exception ex) when (ex is IOException or TimeoutException)
        {
            return null;
        }
        if (count == 0) return null;

        List<MouseControlInfo> controls = [];
        HashSet<ushort> seen = [];
        for (int i = 0; i < count; i++)
        {
            byte[] info;
            try
            {
                info = Request(rcIndex, 1, token, (byte)i);
            }
            catch (Exception ex) when (ex is IOException or TimeoutException)
            {
                break;
            }

            ushort cid = (ushort)Word(info, 0);
            if (cid == 0 || !seen.Add(cid)) continue;

            bool divertable = (info[4] & 0x20) != 0;
            bool isPrimary = cid is 0x0050 or 0x0051;
            string name = cid switch
            {
                0x0050 => "Left Click",
                0x0051 => "Right Click",
                0x0052 => "Middle Click",
                0x0053 => "Back",
                0x0056 => "Forward",
                0x005b => "Wheel Tilt Left",
                0x005d => "Wheel Tilt Right",
                0x00c3 => "Thumb / Gesture",
                0x00c4 => "SmartShift Toggle",
                0x00d7 => "Easy-Switch",
                0x00fd => "DPI Cycle",
                0x00fe => "DPI Down",
                0x00ff => "DPI Up",
                0x0100 => "DPI Down",
                0x0101 => "DPI Up",
                0x0104 => "Profile Cycle",
                0x010e => "G-Shift",
                0x0112 => "DPI Shift / Sniper",
                0x0113 => "DPI Shift / Sniper",
                _ => $"Button 0x{cid:X4}"
            };

            controls.Add(new MouseControlInfo(cid, name, divertable, isPrimary));
        }

        return controls.Count > 0 ? controls.ToArray() : null;
    }

    private byte[] ReadSector(byte obIndex, int sectorId, int sectorSize, CancellationToken token)
    {
        var buffer = new byte[sectorSize];
        int offset = 0;
        while (offset < sectorSize)
        {
            int readAt = offset + 16 <= sectorSize ? offset : Math.Max(0, sectorSize - 16);
            var chunk = Request(obIndex, 5, token,
                (byte)(sectorId >> 8), (byte)sectorId, (byte)(readAt >> 8), (byte)readAt);
            int skip = offset - readAt;
            int copy = Math.Min(16 - skip, sectorSize - offset);
            Array.Copy(chunk, skip, buffer, offset, copy);
            offset += copy;
        }
        return buffer;
    }

    private void WriteSector(byte obIndex, int sectorId, byte[] data, CancellationToken token)
    {
        int len = data.Length;
        Request(obIndex, 6, token,
            (byte)(sectorId >> 8), (byte)sectorId, 0, 0, (byte)(len >> 8), (byte)len);
        for (int off = 0; off < len; off += 16)
        {
            var chunk = new byte[16];
            Array.Copy(data, off, chunk, 0, Math.Min(16, len - off));
            Request(obIndex, 7, token, chunk);
        }
        Request(obIndex, 8, token);
    }

    internal int? ReadActiveProfileNumber(CancellationToken token)
    {
        var obIndex = Feature(0x8100, token);
        if (obIndex == 0) return null;
        int prof = Word(Request(obIndex, 4, token), 0);
        return prof is >= 1 and <= 16 ? prof : null;
    }

    internal int? ReadCurrentReportRateHz(CancellationToken token) => ReadReportRate(token).CurrentHz;

    private (int? CurrentHz, int[] SupportedHz, bool IsExtended) ReadReportRate(CancellationToken token)
    {
        var extIndex = Feature(0x8061, token);
        if (extIndex != 0)
        {
            byte mask = Request(extIndex, 0, token)[0];
            List<int> rates = [];
            for (int i = 0; i < ExtendedRatesHz.Length; i++)
                if ((mask & (1 << i)) != 0) rates.Add(ExtendedRatesHz[i]);
            byte curIdx = Request(extIndex, 2, token)[0];
            int? curHz = curIdx < ExtendedRatesHz.Length ? ExtendedRatesHz[curIdx] : null;
            return (curHz, rates.ToArray(), true);
        }

        var rrIndex = Feature(0x8060, token);
        if (rrIndex == 0) return (null, [], false);
        byte rrMask = Request(rrIndex, 0, token)[0];
        List<int> stdRates = [];
        for (int ms = 8; ms >= 1; ms--)
            if ((rrMask & (1 << (ms - 1))) != 0 && 1000 % ms == 0)
                stdRates.Add(1000 / ms);
        byte curMs = Request(rrIndex, 1, token)[0];
        int? stdHz = curMs is >= 1 and <= 8 && 1000 % curMs == 0 ? 1000 / curMs : null;
        return (stdHz, stdRates.ToArray(), false);
    }

    private (string? Mode, int? ProfileCount, int? ButtonCount, int? ActiveProfile, bool CanEdit, MouseProfileInfo[] Profiles)
        ReadOnboardMemory(CancellationToken token)
    {
        var obIndex = Feature(0x8100, token);
        if (obIndex == 0) return (null, null, null, null, false, []);

        var desc = Request(obIndex, 0, token);
        byte profileFormat = desc[1];
        int profileCount = desc[3];
        int buttonCount = desc[5];
        int sectorSize = Word(desc, 7);

        byte modeByte = Request(obIndex, 2, token)[0];
        string mode = modeByte switch { 1 => "Onboard memory", 2 => "Host software", _ => "Unknown" };
        int activeSector = Word(Request(obIndex, 4, token), 0);

        List<MouseProfileInfo> profiles = [];
        bool canEdit = false;

        if (profileCount is >= 1 and <= 16 && sectorSize is >= 64 and <= 512)
        {
            var dir = ReadSector(obIndex, 0, sectorSize, token);
            for (int i = 0; i < profileCount && i * 4 + 2 < dir.Length; i++)
            {
                int sectorId = Word(dir, i * 4);
                bool enabled = dir[i * 4 + 2] != 0;
                int index = sectorId is >= 1 and <= 16 ? sectorId : i + 1;
                bool isActive = index == activeSector;
                if (!enabled || profileFormat != 5 || sectorSize != 255)
                {
                    profiles.Add(new(index, enabled, isActive, null, [], 0, 0, [], []));
                    continue;
                }

                var sector = ReadSector(obIndex, index, sectorSize, token);
                bool crcOk = VerifyCrc16(sector);
                if (isActive && crcOk) canEdit = true;
                profiles.Add(ParseFormat5Profile(index, enabled, isActive, sector));
            }
        }

        return (mode, profileCount, buttonCount, activeSector > 0 ? activeSector : null, canEdit, profiles.ToArray());
    }

    internal static MouseProfileInfo ParseFormat5Profile(int index, bool enabled, bool active, byte[] sector)
    {
        int? reportRateHz = sector[0] is >= 1 and <= 8 && 1000 % sector[0] == 0 ? 1000 / sector[0] : null;
        int defaultIdx = sector[1];
        int shiftIdx = sector[2];

        List<int> stages = [];
        for (int i = 0; i < 5; i++)
        {
            int val = BinaryPrimitives.ReadUInt16LittleEndian(sector.AsSpan(3 + i * 2, 2));
            if (val is >= 50 and < 0xe000) stages.Add(val);
        }

        List<string> buttons = [];
        List<string> shiftButtons = [];
        for (int i = 0; i < 16 && 0x20 + i * 4 + 4 <= sector.Length; i++)
        {
            string? primary = DecodeButton(sector.AsSpan(0x20 + i * 4, 4));
            if (primary != null) buttons.Add($"B{i + 1}: {primary}");
            if (0x60 + i * 4 + 4 <= sector.Length)
            {
                string? shift = DecodeButton(sector.AsSpan(0x60 + i * 4, 4));
                if (shift != null && shift != primary) shiftButtons.Add($"B{i + 1}: {shift}");
            }
        }

        return new(index, enabled, active, reportRateHz, stages.ToArray(),
            Math.Clamp(defaultIdx, 0, Math.Max(0, stages.Count - 1)),
            Math.Clamp(shiftIdx, 0, Math.Max(0, stages.Count - 1)),
            buttons.ToArray(), shiftButtons.ToArray());
    }

    internal static string? DecodeButton(ReadOnlySpan<byte> b)
    {
        if (b[0] == 0xff && b[1] == 0xff && b[2] == 0xff && b[3] == 0xff) return null;
        if (b[0] == 0x00 && b[1] == 0x00 && b[2] == 0x00 && b[3] == 0x00) return "Disabled";
        if (b[0] == 0x80)
        {
            return b[1] switch
            {
                0x01 => DecodeMouseButtons(BinaryPrimitives.ReadUInt16BigEndian(b[2..4])),
                0x02 => DecodeKeyCombo(b[2], b[3]),
                0x03 => DecodeConsumer(BinaryPrimitives.ReadUInt16BigEndian(b[2..4])),
                _ => $"HID 0x{b[1]:X2}"
            };
        }
        if (b[0] == 0x90)
        {
            return b[1] switch
            {
                0x01 => "DPI Down",
                0x02 => "DPI Up",
                0x03 => "DPI Cycle",
                0x04 => "DPI Shift",
                0x05 => "Default DPI",
                0x06 => "Profile Up",
                0x07 => "Profile Down",
                0x08 => "Profile Cycle",
                0x0a => "G-Shift",
                0x0b => "DPI Shift",
                0x10 => "Tilt Left",
                0x11 => "Tilt Right",
                0x12 => "Battery Level",
                _ => $"Special 0x{b[1]:X2}"
            };
        }
        return "Macro";
    }

    private static string DecodeMouseButtons(ushort mask) => mask switch
    {
        0x0001 => "Left click",
        0x0002 => "Right click",
        0x0004 => "Middle click",
        0x0008 => "Back",
        0x0010 => "Forward",
        _ => $"Mouse 0x{mask:X2}"
    };

    private static string DecodeConsumer(ushort code) => code switch
    {
        0x00b5 => "Next track",
        0x00b6 => "Prev track",
        0x00b7 => "Stop",
        0x00cd => "Play / Pause",
        0x00e2 => "Mute",
        0x00e9 => "Vol Up",
        0x00ea => "Vol Down",
        _ => $"Media 0x{code:X4}"
    };

    private static string DecodeKeyCombo(byte mods, byte usage)
    {
        List<string> parts = [];
        if ((mods & 0x11) != 0) parts.Add("Ctrl");
        if ((mods & 0x22) != 0) parts.Add("Shift");
        if ((mods & 0x44) != 0) parts.Add("Alt");
        if ((mods & 0x88) != 0) parts.Add("Win");
        string key = usage switch
        {
            >= 0x04 and <= 0x1d => ((char)('A' + usage - 0x04)).ToString(),
            >= 0x1e and <= 0x26 => ((char)('1' + usage - 0x1e)).ToString(),
            0x27 => "0",
            0x28 => "Enter",
            0x29 => "Esc",
            0x2a => "Backspace",
            0x2b => "Tab",
            0x2c => "Space",
            >= 0x3a and <= 0x45 => $"F{usage - 0x39}",
            >= 0x68 and <= 0x73 => $"F{usage - 0x68 + 13}",
            _ => usage == 0 ? "" : $"Key 0x{usage:X2}"
        };
        if (key.Length > 0) parts.Add(key);
        return parts.Count > 0 ? string.Join("+", parts) : "Key";
    }

    internal static byte[] EncodeButton(string action)
    {
        if (string.IsNullOrWhiteSpace(action))
            throw new ArgumentException($"Unsupported mouse button action '{action}'.");

        string trimmed = action.Trim();
        byte[]? known = trimmed.ToLowerInvariant() switch
        {
            "disabled" => [0x00, 0x00, 0x00, 0x00],
            // Mouse buttons
            "left click" => [0x80, 0x01, 0x00, 0x01],
            "right click" => [0x80, 0x01, 0x00, 0x02],
            "middle click" => [0x80, 0x01, 0x00, 0x04],
            "back" => [0x80, 0x01, 0x00, 0x08],
            "forward" => [0x80, 0x01, 0x00, 0x10],
            // Logitech Special / DPI / Profile functions
            "dpi down" => [0x90, 0x01, 0x00, 0x00],
            "dpi up" => [0x90, 0x02, 0x00, 0x00],
            "dpi cycle" => [0x90, 0x03, 0x00, 0x00],
            "dpi shift" => [0x90, 0x04, 0x00, 0x00],
            "default dpi" => [0x90, 0x05, 0x00, 0x00],
            "profile up" => [0x90, 0x06, 0x00, 0x00],
            "profile down" => [0x90, 0x07, 0x00, 0x00],
            "profile cycle" => [0x90, 0x08, 0x00, 0x00],
            "g-shift" => [0x90, 0x0a, 0x00, 0x00],
            "tilt left" => [0x90, 0x10, 0x00, 0x00],
            "tilt right" => [0x90, 0x11, 0x00, 0x00],
            "battery level" => [0x90, 0x12, 0x00, 0x00],
            // Consumer / Media
            "next track" => [0x80, 0x03, 0x00, 0xb5],
            "prev track" => [0x80, 0x03, 0x00, 0xb6],
            "stop" => [0x80, 0x03, 0x00, 0xb7],
            "play / pause" => [0x80, 0x03, 0x00, 0xcd],
            "mute" => [0x80, 0x03, 0x00, 0xe2],
            "vol up" => [0x80, 0x03, 0x00, 0xe9],
            "vol down" => [0x80, 0x03, 0x00, 0xea],
            _ => null
        };
        if (known != null) return known;

        string[] tokens = trimmed.Split('+');
        byte mods = 0;
        byte usage = 0;
        bool hasKey = false;
        foreach (string raw in tokens)
        {
            string tok = raw.Trim();
            if (tok.Length == 0)
                throw new ArgumentException($"Unsupported mouse button action '{action}'.");

            byte modBit = tok.ToLowerInvariant() switch
            {
                "ctrl" => 0x01,
                "shift" => 0x02,
                "alt" => 0x04,
                "win" => 0x08,
                _ => 0
            };
            if (modBit != 0)
            {
                if (hasKey || (mods & modBit) != 0)
                    throw new ArgumentException($"Unsupported mouse button action '{action}'.");
                mods |= modBit;
                continue;
            }

            if (hasKey || !TryParseKeyUsage(tok, out usage))
                throw new ArgumentException($"Unsupported mouse button action '{action}'.");
            hasKey = true;
        }

        if (mods == 0 && !hasKey)
            throw new ArgumentException($"Unsupported mouse button action '{action}'.");

        return [0x80, 0x02, mods, usage];
    }

    private static bool TryParseKeyUsage(string token, out byte usage)
    {
        if (token.Length == 1)
        {
            char c = char.ToUpperInvariant(token[0]);
            if (c is >= 'A' and <= 'Z') { usage = (byte)(0x04 + (c - 'A')); return true; }
            if (c is >= '1' and <= '9') { usage = (byte)(0x1e + (c - '1')); return true; }
            if (c == '0') { usage = 0x27; return true; }
        }
        if (token.Length is 2 or 3 && (token[0] is 'F' or 'f') && token[1] != '0' &&
            int.TryParse(token.AsSpan(1), NumberStyles.None, CultureInfo.InvariantCulture, out int fn))
        {
            if (fn is >= 1 and <= 12) { usage = (byte)(0x39 + fn); return true; }
            if (fn is >= 13 and <= 24) { usage = (byte)(0x68 + fn - 13); return true; }
        }
        usage = token.ToLowerInvariant() switch
        {
            "enter" => 0x28,
            "esc" => 0x29,
            "backspace" => 0x2a,
            "tab" => 0x2b,
            "space" => 0x2c,
            _ => 0
        };
        return usage != 0;
    }

    private string[] ReadFeatureLabels(CancellationToken token)
    {
        var setIndex = Feature(0x0001, token);
        if (setIndex == 0) return [];
        int count = Math.Min(48, (int)Request(setIndex, 0, token)[0]);
        List<string> labels = [];
        for (int i = 1; i <= count; i++)
        {
            var entry = Request(setIndex, 1, token, (byte)i);
            ushort fid = (ushort)Word(entry, 0);
            string? label = fid switch
            {
                0x1004 or 0x1000 or 0x1001 => "Battery",
                0x2201 or 0x2202 => "Adjustable DPI",
                0x8100 => "Onboard Profiles",
                0x8060 or 0x8061 => "Polling Rate",
                0x1b04 => "Reprogrammable Buttons",
                0x2110 or 0x2111 => "SmartShift Wheel",
                0x2120 or 0x2121 => "Hi-Res Scroll",
                0x2150 => "Thumb Wheel",
                0x8070 or 0x8071 or 0x8081 => "RGB Lighting",
                0x1814 or 0x1815 => "Easy-Switch",
                0x2250 => "Sensor Calibration",
                _ => null
            };
            if (label != null && !labels.Contains(label)) labels.Add(label);
        }
        return labels.ToArray();
    }

    private string? ReadFirmwareVersion(byte fwIndex, int entityCount, CancellationToken token)
    {
        for (int i = 0; i < Math.Min(16, entityCount); i++)
        {
            var info = Request(fwIndex, 1, token, (byte)i);
            if ((info[0] & 0x0f) != 0) continue;
            string prefix = Encoding.ASCII.GetString(info, 1, 3).Trim('\0', ' ');
            if (prefix.Length == 0 || prefix.Any(char.IsControl)) prefix = "FW";
            return $"{prefix}{info[4]:X2}.{info[5]:X2}_B{info[6]:X2}{info[7]:X2}";
        }
        return null;
    }

    private (uint Unit, string? Name, byte FwIndex, int EntityCount) VerifyIdentity(uint expected, CancellationToken token)
    {
        var fwIndex = Feature(0x0003, token);
        if (fwIndex == 0) throw new IOException("Cannot identify the mouse. Wake it and reconnect.");
        var identity = Request(fwIndex, 0, token);
        int entityCount = identity[0];
        uint unit = BinaryPrimitives.ReadUInt32BigEndian(identity.AsSpan(1));
        if (unit is 0 or uint.MaxValue || (expected != 0 && expected != unit))
            throw new IOException("Mouse identity changed. Check the receiver and reconnect.");

        var nameIndex = Feature(0x0005, token);
        if (nameIndex != 0)
        {
            byte deviceType = Request(nameIndex, 2, token)[0];
            if (deviceType is not (3 or 5))
                throw new IOException("The connected Logitech HID++ device is not a mouse.");
            return (unit, ReadDeviceName(nameIndex, token), fwIndex, entityCount);
        }

        bool matched = false;
        for (int i = 7; i <= 11; i += 2)
        {
            int model = Word(identity, i);
            matched |= KnownWirelessModels.Contains(model) || (slot == 0xff && KnownWiredModels.Contains(model));
        }
        if (!matched)
            throw new IOException("The connected device did not match a supported Logitech mouse. Check the receiver and reconnect.");
        return (unit, null, fwIndex, entityCount);
    }

    private string? ReadDeviceName(byte index, CancellationToken token)
    {
        int length = Request(index, 0, token)[0];
        if (length is <= 0 or > 64) return null;
        var bytes = new byte[length];
        for (int offset = 0; offset < length; offset += 16)
        {
            var chunk = Request(index, 1, token, (byte)offset);
            int copy = Math.Min(16, length - offset);
            Array.Copy(chunk, 0, bytes, offset, copy);
        }
        string raw = Encoding.UTF8.GetString(bytes).TrimEnd('\0').Trim();
        return raw.Length > 0 && !raw.Any(char.IsControl) ? raw : null;
    }

    internal static int VoltageToPercent(int mv)
    {
        if (mv >= VoltageCurve[0].Mv) return 100;
        if (mv <= VoltageCurve[^1].Mv) return 0;
        for (int i = 0; i < VoltageCurve.Length - 1; i++)
        {
            var (hiMv, hiPct) = VoltageCurve[i];
            var (loMv, loPct) = VoltageCurve[i + 1];
            if (mv >= loMv)
                return loPct + (int)Math.Round((double)(mv - loMv) / (hiMv - loMv) * (hiPct - loPct));
        }
        return 0;
    }

    private (int? Battery, bool? Charging, string? Level) ReadBattery(CancellationToken token)
    {
        var unified = Feature(0x1004, token);
        if (unified != 0)
        {
            var status = Request(unified, 1, token);
            int? percent = status[0] <= 100 ? status[0] : null;
            string? level = status[1] switch
            {
                1 => "Critical",
                2 => "Low",
                4 => "Good",
                8 => "Full",
                _ => null
            };
            bool? charging = status[2] switch
            {
                1 or 2 or 4 => true,
                3 => status[3] != 0,
                0 => false,
                _ => status[3] != 0 ? true : null
            };
            return (percent, charging, level);
        }

        var legacy = Feature(0x1000, token);
        if (legacy != 0)
        {
            var status = Request(legacy, 0, token);
            int? percent = status[0] <= 100 ? status[0] : null;
            bool? charging = status[2] switch
            {
                1 or 2 => true,
                0 or 3 => false,
                _ => null
            };
            return (percent, charging, null);
        }

        var voltage = Feature(0x1001, token);
        if (voltage != 0)
        {
            var status = Request(voltage, 0, token);
            int mv = Word(status, 0);
            if (mv is >= 2500 and <= 5000)
            {
                int pct = VoltageToPercent(mv);
                bool charging = (status[2] & 0x80) != 0;
                return (pct, charging, pct <= 10 ? "Critical" : pct <= 25 ? "Low" : "Good");
            }
        }

        return (null, null, null);
    }

    private int? ReadDpi(byte index, CancellationToken token)
    {
        var data = Request(index, 2, token, 0);
        if (data[0] != 0) return null;
        int dpi = Word(data, 1);
        if (dpi == 0) dpi = Word(data, 3);
        return dpi is > 0 and < 0xe000 ? dpi : null;
    }

    private static int Word(byte[] data, int offset) => BinaryPrimitives.ReadUInt16BigEndian(data.AsSpan(offset));

    internal static (int? Min, int? Max, int? Step, int[]? List) ParseDpiSpec(byte[] data)
    {
        if (data[0] != 0) return default;
        List<int> values = [];
        for (int i = 1; i < 15 && Word(data, i) != 0; i += 2)
            values.Add(Word(data, i));
        if (values is [int min, > 0xe000, int max] && min < max && max < 0xe000)
        {
            int step = values[1] - 0xe000;
            return step > 0 ? (min, max, step, null) : default;
        }
        return values.Count > 0 && values.All(v => v < 0xe000) ? (null, null, null, values.ToArray()) : default;
    }

    private static bool SupportsDpi(byte[] data, int target)
    {
        var (min, max, step, list) = ParseDpiSpec(data);
        if (min.HasValue && max.HasValue && step.HasValue)
            return target >= min.Value && target <= max.Value && (target - min.Value) % step.Value == 0;
        return list != null && list.Contains(target);
    }

    private byte Feature(ushort id, CancellationToken token)
    {
        byte index = Request(0, 0, token, (byte)(id >> 8), (byte)id)[0];
        return index == 0xff ? (byte)0 : index;
    }

    private byte[] Request(byte index, int function, CancellationToken token, params byte[] args) =>
        RequestWithTimeout(index, function, token, 700, args);

    private byte[] RequestWithTimeout(byte index, int function, CancellationToken token, int timeoutMs, params byte[] args)
    {
        var packet = new byte[20];
        packet[0] = 0x11;
        packet[1] = slot;
        packet[2] = index;
        softwareId = softwareId % 15 + 1;
        packet[3] = (byte)((function << 4) | softwareId);
        args.CopyTo(packet, 4);
        token.ThrowIfCancellationRequested();
        send(packet);
        var timer = Stopwatch.StartNew();
        var reply = new byte[20];
        while (timer.ElapsedMilliseconds < timeoutMs)
        {
            token.ThrowIfCancellationRequested();
            int count;
            try { count = receive(reply, Math.Max(1, timeoutMs - (int)timer.ElapsedMilliseconds)); }
            catch (TimeoutException) { break; }
            if (count != 20 || reply[0] != 0x11 || reply[1] != slot) continue;
            if (reply[2] == index && reply[3] == packet[3]) return reply[4..];
            if (reply[2] == 0xff && reply[3] == index && reply[4] == packet[3] && reply[5] != 8)
                throw new IOException($"Logitech mouse rejected the request (HID++ {reply[5]:X2}).");
        }
        token.ThrowIfCancellationRequested();
        throw new TimeoutException("Logitech mouse did not respond. Move or click the mouse to wake it and reconnect.");
    }
}

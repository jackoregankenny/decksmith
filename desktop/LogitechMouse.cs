using System.Buffers.Binary;
using System.Diagnostics;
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
    string[] Features);

internal sealed record LogitechReading(
    int? Battery,
    int? Dpi,
    bool CanSetDpi,
    string? Name = null,
    bool? Charging = null,
    MouseDetails? Details = null);

internal sealed record OnboardProfileUpdate(
    int Profile,
    int[] DpiStages,
    int DefaultIndex,
    int ShiftIndex,
    int ReportRateHz);

// No discovery on construction. Each operation borrows a shared HID handle briefly.
internal sealed class LogitechMouse : IDisposable
{
    private sealed class Connection
    {
        public CancellationTokenSource Stop { get; } = new();
        public HidDevice? Device { get; set; }
        public byte Slot { get; set; }
        public uint Unit { get; set; }
        public string Transport { get; set; } = "USB";
        public MouseDetails? CachedDetails { get; set; }
    }

    private readonly object sync = new();
    private readonly SemaphoreSlim serial = new(1, 1);
    private Connection? current;
    private bool disposed;

    public bool Connected { get { lock (sync) return current?.Device != null; } }
    public string? DeviceKey { get { lock (sync) return current?.Unit is uint u and > 0 ? $"logi-{u:X8}" : null; } }

    public Task<LogitechReading> ConnectAsync(CancellationToken token = default)
    {
        lock (sync)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            Disconnect();
            current = new();
            return ExecuteAsync(current, fullInspect: true, dpi: null, switchProfile: null, update: null, backupDir: null, token);
        }
    }

    public Task<LogitechReading> ReadAsync(CancellationToken token = default) =>
        Run(fullInspect: false, dpi: null, switchProfile: null, update: null, backupDir: null, token);

    public Task<LogitechReading> SetDpiAsync(int dpi, CancellationToken token = default) =>
        Run(fullInspect: false, dpi: dpi, switchProfile: null, update: null, backupDir: null, token);

    public Task<LogitechReading> SwitchProfileAsync(int profileIndex, CancellationToken token = default) =>
        Run(fullInspect: true, dpi: null, switchProfile: profileIndex, update: null, backupDir: null, token);

    public Task<LogitechReading> SaveOnboardProfileAsync(OnboardProfileUpdate update, string? backupDir, CancellationToken token = default) =>
        Run(fullInspect: true, dpi: null, switchProfile: null, update: update, backupDir: backupDir, token);

    private Task<LogitechReading> Run(bool fullInspect, int? dpi, int? switchProfile,
        OnboardProfileUpdate? update, string? backupDir, CancellationToken token)
    {
        lock (sync)
        {
            if (current?.Device == null)
                throw new InvalidOperationException("Connect your Logitech mouse in Devices first.");
            return ExecuteAsync(current, fullInspect, dpi, switchProfile, update, backupDir, token);
        }
    }

    private async Task<LogitechReading> ExecuteAsync(Connection connection, bool fullInspect, int? dpi,
        int? switchProfile, OnboardProfileUpdate? update, string? backupDir, CancellationToken caller)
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
                        fullInspect, dpi, switchProfile, update, backupDir, token);

                var candidates = FindCandidates(token);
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
        bool fullInspect, int? dpi, int? switchProfile, OnboardProfileUpdate? update, string? backupDir, CancellationToken token)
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
            else if (update != null)
            {
                Action<int, byte[]>? backup = backupDir == null ? null : (sector, raw) =>
                {
                    string folder = Path.Combine(backupDir, "mouse-backups");
                    Directory.CreateDirectory(folder);
                    string file = $"{connection.Unit:X8}-sector{sector}-{DateTimeOffset.UtcNow:yyyyMMdd-HHmmss}.bin";
                    File.WriteAllBytes(Path.Combine(folder, file), raw);
                };
                reading = protocol.UpdateOnboardProfile(connection.Unit, update, transport, backup, token);
            }
            else if (fullInspect)
            {
                reading = protocol.Inspect(connection.Unit, transport, token);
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
                        reading = protocol.Inspect(connection.Unit, transport, token);
                    else
                    {
                        var updated = cached with
                        {
                            ReportRateHz = rateNow ?? cached.ReportRateHz,
                            ActiveProfile = activeNow ?? cached.ActiveProfile
                        };
                        reading = reading with { Details = updated };
                    }
                }
            }

            lock (sync)
            {
                token.ThrowIfCancellationRequested();
                connection.Unit = protocol.Unit;
                connection.Device = device;
                connection.Slot = slot;
                if (reading.Details != null) connection.CachedDetails = reading.Details;
            }
            return reading;
        }
    }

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

    private static int Priority(int productId) => productId switch
    {
        0xc547 or 0xc095 or 0xc098 or 0xc099 => 0,
        _ when (productId & 0xff00) == 0xc000 => 1,
        _ when (productId & 0xff00) == 0xc500 => 2,
        _ => 3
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

    public void Disconnect()
    {
        lock (sync)
        {
            var previous = current;
            current = null;
            previous?.Stop.Cancel();
            previous?.Stop.Dispose();
        }
    }

    public void Dispose()
    {
        lock (sync)
        {
            disposed = true;
            Disconnect();
        }
    }
}

// HID++ 2.0 long reports. Feature indices are assigned by firmware and can change on reconnect.
internal sealed class LogitechProtocol(byte slot, Action<byte[]> send, Func<byte[], int, int> receive)
{
    public static readonly int[] Presets = [400, 800, 1200, 1600, 2400, 3200];
    private static readonly int[] KnownWirelessModels = [0x4099, 0x409f];
    private static readonly int[] KnownWiredModels = [0xc095, 0xc098, 0xc099];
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
        if (requestedDpi is int value && value is < 100 or > 25600)
            throw new ArgumentOutOfRangeException(nameof(requestedDpi), "Choose a DPI between 100 and 25,600.");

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
            // Re-verify the same physical mouse and feature index before mutating DPI.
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

    public LogitechReading Inspect(uint expectedUnit, string transport, CancellationToken token)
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

        var (reportRateHz, supportedRates) = ReadReportRate(token);
        var features = ReadFeatureLabels(token);
        var onboard = ReadOnboardMemory(token);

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
            onboard.ButtonCount,
            onboard.ActiveProfile,
            onboard.CanEdit,
            onboard.Profiles,
            features);

        return new(battery, dpi, canSet, name, charging, details);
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

        var (_, supportedRates) = ReadReportRate(token);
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
        if (!VerifyCrc16(verify) || !verify.AsSpan(0, 13).SequenceEqual(patched.AsSpan(0, 13)))
            throw new IOException("Mouse onboard memory readback did not match the written profile.");

        // If we edited the active profile, re-select it so firmware reloads the updated DPI table & polling rate.
        int active = Word(Request(obIndex, 4, token), 0);
        if (active == update.Profile)
            Request(obIndex, 3, token, 0, (byte)update.Profile);

        return Inspect(Unit, transport, token);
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

    internal int? ReadCurrentReportRateHz(CancellationToken token)
    {
        var rrIndex = Feature(0x8060, token);
        if (rrIndex == 0) return null;
        byte ms = Request(rrIndex, 1, token)[0];
        return ms is >= 1 and <= 8 ? 1000 / ms : null;
    }

    private (int? CurrentHz, int[] SupportedHz) ReadReportRate(CancellationToken token)
    {
        var rrIndex = Feature(0x8060, token);
        if (rrIndex == 0) return (null, []);
        byte mask = Request(rrIndex, 0, token)[0];
        List<int> rates = [];
        for (int ms = 8; ms >= 1; ms--)
            if ((mask & (1 << (ms - 1))) != 0 && 1000 % ms == 0)
                rates.Add(1000 / ms);
        byte curMs = Request(rrIndex, 1, token)[0];
        int? curHz = curMs is >= 1 and <= 8 && 1000 % curMs == 0 ? 1000 / curMs : null;
        return (curHz, rates.ToArray());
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
        return $"Macro";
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
            if ((info[0] & 0x0f) != 0) continue; // 0 = Application firmware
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
            if (deviceType is not (3 or 5)) // 3 = Mouse, 5 = Trackball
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

    // Sensor zero can advertise a discrete list or a minimum, encoded step and maximum.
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

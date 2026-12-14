using System.Buffers.Binary;
using System.Globalization;
using System.Text;
using System.Text.Json;
using HidSharp;

namespace Decksmith;

internal sealed record RazerDeviceSpec(
    int ProductId,
    string Name,
    byte TransactionId,
    int MaxDpi,
    bool Wireless,
    bool PollingV2,
    int[] PollingRates);

// User-mode Razer HID mouse adapter based on OpenRazer 90-byte feature report specs.
// Loads device definitions from devices/razer.json so contributors can add mice without editing C#.
internal sealed class RazerMouse : IMouseAdapter
{
    private const int RazerVendorId = 0x1532;

    private static readonly int[] StdRates = [125, 500, 1000];
    private static readonly int[] HyperRates = [125, 250, 500, 1000, 2000, 4000, 8000];
    private static readonly int[] ProRates = [125, 250, 500, 1000];

    private sealed record CatalogEntry(string Pid, string Name, string TransactionId, int MaxDpi, bool Wireless, bool PollingV2, int[] PollingRates);
    private sealed record CatalogFile(CatalogEntry[] Devices);

    private static readonly Lazy<Dictionary<int, RazerDeviceSpec>> LoadedDevices = new(LoadCatalog);
    internal static Dictionary<int, RazerDeviceSpec> KnownDevices => LoadedDevices.Value;

    private static Dictionary<int, RazerDeviceSpec> LoadCatalog()
    {
        var map = BuiltInFallback();
        foreach (var path in CatalogPaths())
        {
            if (!File.Exists(path)) continue;
            try
            {
                var doc = JsonSerializer.Deserialize<CatalogFile>(File.ReadAllText(path), new JsonSerializerOptions(JsonSerializerDefaults.Web));
                if (doc?.Devices == null) continue;
                foreach (var entry in doc.Devices)
                {
                    if (!TryParseHex(entry.Pid, out int pid) || !TryParseHex(entry.TransactionId, out int tx)) continue;
                    if (string.IsNullOrWhiteSpace(entry.Name) || entry.MaxDpi is < 400 or > 40000) continue;
                    int[] rates = entry.PollingRates is { Length: > 0 } ? entry.PollingRates : StdRates;
                    map[pid] = new(pid, entry.Name.Trim(), (byte)tx, entry.MaxDpi, entry.Wireless, entry.PollingV2, rates);
                }
                break;
            }
            catch { }
        }
        return map;
    }

    private static string[] CatalogPaths() =>
    [
        Path.Combine(AppContext.BaseDirectory, "devices", "razer.json"),
        Path.Combine(Directory.GetCurrentDirectory(), "devices", "razer.json")
    ];

    internal static bool TryParseHex(string? text, out int value)
    {
        value = 0;
        if (string.IsNullOrWhiteSpace(text)) return false;
        var span = text.AsSpan().Trim();
        if (span.StartsWith("0x", StringComparison.OrdinalIgnoreCase)) span = span[2..];
        return int.TryParse(span, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out value);
    }

    private static Dictionary<int, RazerDeviceSpec> BuiltInFallback() => new()
    {
        [0x00c0] = new(0x00c0, "Razer Viper V3 Pro (Wired)", 0x1f, 35000, true, true, HyperRates),
        [0x00c1] = new(0x00c1, "Razer Viper V3 Pro (Wireless)", 0x1f, 35000, true, true, HyperRates),
        [0x00a5] = new(0x00a5, "Razer Viper V2 Pro (Wired)", 0x1f, 30000, true, true, ProRates),
        [0x00a6] = new(0x00a6, "Razer Viper V2 Pro (Wireless)", 0x1f, 30000, true, true, ProRates),
        [0x008a] = new(0x008a, "Razer Viper Mini", 0x1f, 8500, false, false, StdRates),
        [0x00b7] = new(0x00b7, "Razer DeathAdder V3 Pro (Wireless)", 0x1f, 30000, true, true, ProRates),
    };

    private sealed class Connection
    {
        public CancellationTokenSource Stop { get; } = new();
        public HidDevice? Device { get; set; }
        public string? CandidateId { get; set; }
        public RazerDeviceSpec? Spec { get; set; }
        public string? Serial { get; set; }
    }

    private readonly object sync = new();
    private readonly SemaphoreSlim serialLock = new(1, 1);
    private Connection? current;
    private bool disposed;

    public string Vendor => "Razer";
    public bool Connected { get { lock (sync) return current?.Device != null; } }
    public string? ActiveCandidateId { get { lock (sync) return current?.CandidateId; } }
    public string? DeviceKey
    {
        get
        {
            lock (sync)
                return current?.Serial is { Length: > 0 } s ? $"razer-{s}"
                    : current?.Device != null ? $"razer-{current.Device.ProductID:X4}" : null;
        }
    }

    public DetectedMouse[] ScanCandidates()
    {
        try
        {
            return FindCandidates(CancellationToken.None)
                .Select(d =>
                {
                    var known = KnownDevices.GetValueOrDefault(d.ProductID);
                    string name = known?.Name ?? SafeName(d);
                    string transport = known?.Wireless == true ? "HyperSpeed / USB" : "USB";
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
            return ExecuteAsync(current, dpi: null, pollingHz: null, token);
        }
    }

    public Task<LogitechReading> ReadAsync(CancellationToken token = default) => Run(null, null, token);
    public Task<LogitechReading> SetDpiAsync(int dpi, CancellationToken token = default) => Run(dpi, null, token);
    public Task<LogitechReading> SetPollingRateAsync(int hz, CancellationToken token = default) => Run(null, hz, token);

    private Task<LogitechReading> Run(int? dpi, int? pollingHz, CancellationToken token)
    {
        lock (sync)
        {
            if (current?.Device == null)
                throw new InvalidOperationException("Connect your Razer mouse first.");
            return ExecuteAsync(current, dpi, pollingHz, token);
        }
    }

    private async Task<LogitechReading> ExecuteAsync(Connection connection, int? dpi, int? pollingHz, CancellationToken caller)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(connection.Stop.Token, caller);
        var token = linked.Token;
        await serialLock.WaitAsync(token).ConfigureAwait(false);
        try
        {
            return await Task.Run(() =>
            {
                if (connection.Device != null && connection.Spec != null)
                    return Operate(connection, connection.Device, connection.Spec, dpi, pollingHz, token);

                var candidates = FindCandidates(token);
                if (!string.IsNullOrEmpty(connection.CandidateId))
                    candidates = candidates.Where(d => CandidateIdOf(d) == connection.CandidateId).ToList();
                if (candidates.Count == 0)
                    throw new IOException("No compatible Razer mouse found. Check the USB cable or HyperSpeed dongle.");

                bool anyOpened = false;
                Exception? lastError = null;
                foreach (var candidate in candidates)
                {
                    token.ThrowIfCancellationRequested();
                    if (!candidate.TryOpen(out HidStream stream)) continue;
                    anyOpened = true;
                    using (stream)
                    {
                        var baseSpec = KnownDevices.TryGetValue(candidate.ProductID, out var known)
                            ? known
                            : new RazerDeviceSpec(candidate.ProductID, SafeName(candidate), 0x1f, 26000, true, false, StdRates);

                        byte[] txCandidates = KnownDevices.ContainsKey(candidate.ProductID)
                            ? [baseSpec.TransactionId]
                            : [0x1f, 0x3f];

                        foreach (byte tx in txCandidates)
                        {
                            var spec = baseSpec with { TransactionId = tx };
                            try
                            {
                                var protocol = CreateProtocol(spec, stream);
                                var reading = protocol.Query(requestedDpi: null, requestedPollingHz: null, token);
                                lock (sync)
                                {
                                    token.ThrowIfCancellationRequested();
                                    connection.Device = candidate;
                                    connection.CandidateId = CandidateIdOf(candidate);
                                    connection.Spec = spec;
                                    connection.Serial = protocol.Serial;
                                }
                                return reading;
                            }
                            catch (Exception ex) when (ex is IOException or TimeoutException)
                            {
                                lastError = ex;
                            }
                        }
                    }
                }

                if (!anyOpened)
                    throw new IOException("Razer mouse is busy or unavailable. Close Razer Synapse and reconnect.");
                if (lastError != null) throw lastError;
                throw new TimeoutException("Razer mouse did not respond. Wake the mouse and reconnect.");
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
        finally { serialLock.Release(); }
    }

    private LogitechReading Operate(Connection connection, HidDevice device, RazerDeviceSpec spec,
        int? dpi, int? pollingHz, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if (!device.TryOpen(out HidStream stream))
            throw new IOException("Razer mouse is busy or unavailable. Close Razer Synapse and reconnect.");
        using (stream)
        {
            var protocol = CreateProtocol(spec, stream);
            var reading = protocol.Query(dpi, pollingHz, token);
            lock (sync)
            {
                token.ThrowIfCancellationRequested();
                if (!string.IsNullOrEmpty(protocol.Serial)) connection.Serial = protocol.Serial;
            }
            return reading;
        }
    }

    private static RazerProtocol CreateProtocol(RazerDeviceSpec spec, HidStream stream) =>
        new(spec,
            report => stream.SetFeature(report),
            report => stream.GetFeature(report),
            delayMs => Thread.Sleep(delayMs));

    private static string CandidateIdOf(HidDevice d) =>
        $"razer:{d.ProductID:X4}:{ControllerReports.Id("razer", d.DevicePath)[..8]}";

    private static string SafeName(HidDevice device)
    {
        try
        {
            var name = device.GetProductName()?.Trim();
            if (!string.IsNullOrWhiteSpace(name) && name.Length <= 64 && !name.Any(char.IsControl))
                return name;
        }
        catch { }
        return $"Razer Mouse (0x{device.ProductID:X4})";
    }

    private static List<HidDevice> FindCandidates(CancellationToken token)
    {
        List<HidDevice> list = [];
        foreach (var device in DeviceList.Local.GetHidDevices(RazerVendorId))
        {
            token.ThrowIfCancellationRequested();
            // OpenRazer control interface exposes a 90-byte feature report (91 bytes including Report ID 0).
            int featLen = device.GetMaxFeatureReportLength();
            if (featLen is not (90 or 91)) continue;
            list.Add(device);
        }
        // Prefer known mice first.
        list.Sort((a, b) =>
            (KnownDevices.ContainsKey(a.ProductID) ? 0 : 1).CompareTo(
             KnownDevices.ContainsKey(b.ProductID) ? 0 : 1));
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

internal sealed class RazerProtocol(
    RazerDeviceSpec spec,
    Action<byte[]> setFeature,
    Action<byte[]> getFeature,
    Action<int> sleep)
{
    public const int PacketLength = 90;
    public const int FeatureReportLength = 91; // Report ID 0 + 90-byte Razer payload
    public string? Serial { get; private set; }

    public LogitechReading Query(int? requestedDpi, int? requestedPollingHz, CancellationToken token)
    {
        if (requestedDpi is int d && (d < 100 || d > spec.MaxDpi))
            throw new ArgumentOutOfRangeException(nameof(requestedDpi), $"Choose a DPI between 100 and {spec.MaxDpi:N0}.");

        string? firmware = ReadFirmware(token);
        Serial = ReadSerial(token);

        if (requestedDpi is int targetDpi)
            SetDpi(targetDpi, token);

        if (requestedPollingHz is int targetHz)
            SetPollingRate(targetHz, token);

        int? dpi = ReadDpi(token);
        var (battery, charging) = spec.Wireless ? ReadBattery(token) : (null, null);
        int? pollingHz = ReadPollingRate(token);

        if (dpi == null && battery == null && firmware == null)
            throw new IOException("Razer mouse did not answer standard HID control queries.");

        List<string> features = ["Razer HID (No Synapse)"];
        if (battery != null) features.Add("Battery");
        if (dpi != null) features.Add("Adjustable DPI");
        if (pollingHz != null) features.Add("Polling Rate");

        string? batteryLevel = battery switch
        {
            <= 10 => "Critical",
            <= 25 => "Low",
            >= 95 => "Full",
            not null => "Good",
            null => null
        };

        var details = new MouseDetails(
            Transport: spec.Wireless ? "HyperSpeed / USB" : "USB",
            Firmware: firmware,
            BatteryLevel: batteryLevel,
            DpiMin: 100,
            DpiMax: spec.MaxDpi,
            DpiStep: 50,
            DpiList: null,
            ReportRateHz: pollingHz,
            SupportedReportRates: spec.PollingRates,
            Mode: "Direct HID",
            ProfileCount: null,
            ButtonCount: null,
            ActiveProfile: null,
            CanEditOnboard: false,
            Profiles: [],
            Features: features.ToArray(),
            Vendor: "Razer",
            CanSetPollingRate: pollingHz != null && spec.PollingRates.Length > 1);

        return new(battery, dpi, dpi != null, spec.Name, charging, details);
    }

    internal static byte ComputeCrc(ReadOnlySpan<byte> msg)
    {
        byte crc = 0;
        for (int i = 2; i <= 87; i++) crc ^= msg[i];
        return crc;
    }

    internal static byte[] BuildReport(byte transactionId, byte commandClass, byte commandId, byte dataSize, ReadOnlySpan<byte> args = default)
    {
        var report = new byte[FeatureReportLength];
        report[0] = 0x00; // Report ID
        var msg = report.AsSpan(1, PacketLength);
        msg[0] = 0x00; // Status: new command
        msg[1] = transactionId;
        msg[2] = 0x00;
        msg[3] = 0x00;
        msg[4] = 0x00; // Protocol type
        msg[5] = dataSize;
        msg[6] = commandClass;
        msg[7] = commandId;
        if (!args.IsEmpty) args[..Math.Min(args.Length, 80)].CopyTo(msg[8..]);
        msg[88] = ComputeCrc(msg);
        msg[89] = 0x00;
        return report;
    }

    private byte[]? Exchange(byte commandClass, byte commandId, byte dataSize, ReadOnlySpan<byte> args, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var request = BuildReport(spec.TransactionId, commandClass, commandId, dataSize, args);
        setFeature(request);

        var response = new byte[FeatureReportLength];
        for (int attempt = 0; attempt < 5; attempt++)
        {
            token.ThrowIfCancellationRequested();
            sleep(attempt == 0 ? 15 : 25);
            Array.Clear(response);
            response[0] = 0x00;
            getFeature(response);
            var msg = response.AsSpan(1, PacketLength);
            if (msg[6] != commandClass || msg[7] != commandId) continue;
            if (msg[0] == 0x01) continue; // Busy, retry
            if (msg[0] == 0x02) // Success
            {
                if (ComputeCrc(msg) != msg[88])
                    throw new IOException("Razer mouse response checksum mismatch.");
                return msg.Slice(8, 80).ToArray();
            }
            if (msg[0] is 0x03 or 0x04 or 0x05) return null; // Fail / Timeout / Unsupported
        }
        return null;
    }

    private string? ReadFirmware(CancellationToken token)
    {
        var args = Exchange(0x00, 0x81, 0x02, default, token);
        return args != null ? $"v{args[0]}.{args[1]:D2}" : null;
    }

    private string? ReadSerial(CancellationToken token)
    {
        var args = Exchange(0x00, 0x82, 0x16, default, token);
        if (args == null) return null;
        string raw = Encoding.ASCII.GetString(args, 0, 22).TrimEnd('\0').Trim();
        return raw.Length >= 6 && raw.All(c => char.IsAsciiLetterOrDigit(c) || c == '-') ? raw : null;
    }

    private int? ReadDpi(CancellationToken token)
    {
        var args = Exchange(0x04, 0x85, 0x07, [0x01], token);
        if (args == null) return null;
        int dpiX = BinaryPrimitives.ReadUInt16BigEndian(args.AsSpan(1, 2));
        return dpiX is >= 50 and <= 40000 ? dpiX : null;
    }

    private void SetDpi(int dpi, CancellationToken token)
    {
        byte hi = (byte)(dpi >> 8);
        byte lo = (byte)(dpi & 0xff);
        var resp = Exchange(0x04, 0x05, 0x07, [0x01, hi, lo, hi, lo, 0x00, 0x00], token);
        if (resp == null)
            throw new IOException("Razer mouse rejected the DPI update.");
        int? confirmed = ReadDpi(token);
        if (confirmed != dpi)
            throw new IOException("Razer mouse did not confirm the requested DPI.");
    }

    private (int? Percent, bool? Charging) ReadBattery(CancellationToken token)
    {
        var level = Exchange(0x07, 0x80, 0x02, default, token);
        if (level == null) return (null, null);
        int pct = Math.Clamp((int)Math.Round(level[1] * 100.0 / 255.0), 0, 100);
        var charge = Exchange(0x07, 0x84, 0x02, default, token);
        bool? charging = charge != null ? charge[1] != 0 : null;
        return (pct, charging);
    }

    private int? ReadPollingRate(CancellationToken token)
    {
        if (spec.PollingV2)
        {
            var v2 = Exchange(0x00, 0xc0, 0x01, default, token);
            if (v2 != null)
            {
                return v2[1] switch
                {
                    0x01 => 8000,
                    0x02 => 4000,
                    0x04 => 2000,
                    0x08 => 1000,
                    0x10 => 500,
                    0x20 => 250,
                    0x40 => 125,
                    _ => null
                };
            }
        }
        var v1 = Exchange(0x00, 0x85, 0x01, default, token);
        if (v1 == null) return null;
        return v1[0] switch
        {
            0x01 => 1000,
            0x02 => 500,
            0x08 => 125,
            _ => null
        };
    }

    private void SetPollingRate(int hz, CancellationToken token)
    {
        if (!spec.PollingRates.Contains(hz))
            throw new ArgumentOutOfRangeException(nameof(hz), $"This Razer mouse does not support {hz} Hz.");

        if (spec.PollingV2)
        {
            byte code = hz switch
            {
                8000 => 0x01,
                4000 => 0x02,
                2000 => 0x04,
                1000 => 0x08,
                500 => 0x10,
                250 => 0x20,
                125 => 0x40,
                _ => throw new ArgumentOutOfRangeException(nameof(hz))
            };
            var resp = Exchange(0x00, 0x40, 0x02, [0x01, code], token)
                ?? Exchange(0x00, 0x40, 0x02, [0x00, code], token);
            if (resp == null) throw new IOException("Razer mouse rejected the polling rate change.");
            return;
        }

        byte stdCode = hz switch
        {
            1000 => 0x01,
            500 => 0x02,
            125 => 0x08,
            _ => throw new ArgumentOutOfRangeException(nameof(hz))
        };
        if (Exchange(0x00, 0x05, 0x01, [stdCode], token) == null)
            throw new IOException("Razer mouse rejected the polling rate change.");
    }
}

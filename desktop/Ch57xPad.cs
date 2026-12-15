using System.Buffers.Binary;
using System.Globalization;
using System.Text.Json;
using HidSharp;

namespace Decksmith;

internal sealed record MacroPadSpec(
    int VendorId,
    int ProductId,
    string Name,
    string Vendor,
    string Protocol,
    int Keys,
    int Knobs,
    int Layers,
    bool HasLeds);

internal sealed record DetectedMacroPad(
    string Id,
    string Name,
    string Vendor,
    string Protocol,
    int Keys,
    int Knobs,
    int Layers,
    bool HasLeds,
    bool Programmable);

// Passive HID scanner + safe flash programmer for CH57x mini macro pads and SayoDevice catalog.
// Loads device definitions from devices/macropads.json so contributors can add pads without editing C#.
internal sealed class Ch57xPad : IDisposable
{
    private const string Ch57xProtocolName = "ch57x";

    private sealed record CatalogEntry(
        string Vid,
        string Pid,
        string Name,
        string Vendor,
        string Protocol,
        int Keys,
        int Knobs,
        int Layers,
        bool HasLeds);

    private sealed record CatalogFile(CatalogEntry[] Devices);

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private static readonly Lazy<Dictionary<(int VendorId, int ProductId), MacroPadSpec>> LoadedDevices = new(LoadCatalog);

    internal static Dictionary<(int VendorId, int ProductId), MacroPadSpec> KnownDevices => LoadedDevices.Value;

    private readonly object sync = new();
    private readonly SemaphoreSlim serialLock = new(1, 1);
    private readonly CancellationTokenSource lifetime = new();
    private bool disposed;

    private static Dictionary<(int VendorId, int ProductId), MacroPadSpec> LoadCatalog()
    {
        var map = BuiltInFallback();
        foreach (var path in CatalogPaths())
        {
            if (!File.Exists(path)) continue;
            try
            {
                var loaded = LoadCatalogFromFile(path);
                if (loaded.Count == 0) continue;
                foreach (var (key, spec) in loaded)
                    map[key] = spec;
                break;
            }
            catch { }
        }
        return map;
    }

    internal static Dictionary<(int VendorId, int ProductId), MacroPadSpec> LoadCatalogFromFile(string path)
    {
        var map = new Dictionary<(int VendorId, int ProductId), MacroPadSpec>();
        var doc = JsonSerializer.Deserialize<CatalogFile>(File.ReadAllText(path), JsonOptions);
        if (doc?.Devices == null) return map;

        foreach (var entry in doc.Devices)
        {
            if (!TryParseHex(entry.Vid, out int vid) || vid is <= 0 or > 0xFFFF) continue;
            if (!TryParseHex(entry.Pid, out int pid) || pid is <= 0 or > 0xFFFF) continue;
            if (string.IsNullOrWhiteSpace(entry.Name) || string.IsNullOrWhiteSpace(entry.Vendor) || string.IsNullOrWhiteSpace(entry.Protocol)) continue;
            if (entry.Keys is < 1 or > 64 || entry.Knobs is < 0 or > 8 || entry.Layers is < 1 or > 16) continue;

            map[(vid, pid)] = new MacroPadSpec(
                vid,
                pid,
                entry.Name.Trim(),
                entry.Vendor.Trim(),
                entry.Protocol.Trim().ToLowerInvariant(),
                entry.Keys,
                entry.Knobs,
                entry.Layers,
                entry.HasLeds);
        }
        return map;
    }

    private static string[] CatalogPaths() =>
    [
        Path.Combine(AppContext.BaseDirectory, "devices", "macropads.json"),
        Path.Combine(Directory.GetCurrentDirectory(), "devices", "macropads.json")
    ];

    internal static bool TryParseHex(string? text, out int value)
    {
        value = 0;
        if (string.IsNullOrWhiteSpace(text)) return false;
        var span = text.AsSpan().Trim();
        if (span.StartsWith("0x", StringComparison.OrdinalIgnoreCase)) span = span[2..];
        return int.TryParse(span, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out value);
    }

    private static Dictionary<(int VendorId, int ProductId), MacroPadSpec> BuiltInFallback() => new()
    {
        [(0x1189, 0x8890)] = new(0x1189, 0x8890, "CH57x 3-Key + 1 Knob", "WCH / Generic", Ch57xProtocolName, 3, 1, 3, true),
        [(0x1189, 0x8840)] = new(0x1189, 0x8840, "CH57x 4-Key + 1 Knob", "WCH / Generic", Ch57xProtocolName, 4, 1, 3, true),
        [(0x1189, 0x8842)] = new(0x1189, 0x8842, "CH57x 6-Key + 1 Knob", "WCH / Generic", Ch57xProtocolName, 6, 1, 3, true),
        [(0x1189, 0x8850)] = new(0x1189, 0x8850, "CH57x 12-Key + 2 Knobs", "WCH / Generic", Ch57xProtocolName, 12, 2, 3, true),
        [(0x8089, 0x0009)] = new(0x8089, 0x0009, "SayoDevice O3C (3 Hall-Effect Keys + Knob + OLED)", "SayoDevice", "sayodevice", 3, 1, 4, true),
        [(0x8089, 0x000A)] = new(0x8089, 0x000A, "SayoDevice O3C++ (3 Hall-Effect Keys + Knob + OLED)", "SayoDevice", "sayodevice", 3, 1, 4, true),
    };

    // Passive enumeration only: never calls Open() or TryOpen() on any HID handle.
    public DetectedMacroPad[] ScanCandidates()
    {
        try
        {
            return FindCandidates(CancellationToken.None)
                .Select(c => new DetectedMacroPad(
                    CandidateIdOf(c.Device, c.Spec),
                    c.Spec.Name,
                    c.Spec.Vendor,
                    c.Spec.Protocol,
                    c.Spec.Keys,
                    c.Spec.Knobs,
                    c.Spec.Layers,
                    c.Spec.HasLeds,
                    IsProgrammable(c.Spec)))
                .ToArray();
        }
        catch { return []; }
    }

    public static bool HasCandidateHardware()
    {
        try { return FindCandidates(CancellationToken.None).Count > 0; }
        catch { return false; }
    }

    public Task ProgramKeyAsync(string? candidateId, int layer, int keyIndex, string hotkey, CancellationToken token = default)
    {
        var (modifiers, hidUsage) = Ch57xProtocol.ParseHotkeyToHid(hotkey);
        return ExecuteAsync(candidateId, (spec, protocol, ct) =>
        {
            EnsureKeyInRange(spec, layer, keyIndex);
            protocol.ProgramKey(layer, keyIndex, modifiers, hidUsage, ct);
        }, token);
    }

    public Task ProgramMediaKeyAsync(string? candidateId, int layer, int keyIndex, ushort consumerUsage, CancellationToken token = default)
    {
        if (consumerUsage == 0)
            throw new ArgumentOutOfRangeException(nameof(consumerUsage), "Consumer usage must be non-zero.");
        return ExecuteAsync(candidateId, (spec, protocol, ct) =>
        {
            EnsureKeyInRange(spec, layer, keyIndex);
            protocol.ProgramMediaKey(layer, keyIndex, consumerUsage, ct);
        }, token);
    }

    public Task ProgramKnobAsync(string? candidateId, int layer, int knobIndex, string direction, string hotkey, CancellationToken token = default)
    {
        var (modifiers, hidUsage) = Ch57xProtocol.ParseHotkeyToHid(hotkey);
        // Validate direction eagerly before touching hardware.
        _ = Ch57xProtocol.ResolveKnobControlId(knobIndex, direction);
        return ExecuteAsync(candidateId, (spec, protocol, ct) =>
        {
            if (layer < Ch57xProtocol.MinLayer || layer > spec.Layers)
                throw new ArgumentOutOfRangeException(nameof(layer), $"Layer must be between {Ch57xProtocol.MinLayer} and {spec.Layers}.");
            if (knobIndex < 0 || knobIndex >= spec.Knobs)
                throw new ArgumentOutOfRangeException(nameof(knobIndex), $"{spec.Name} has {spec.Knobs} knob(s).");
            protocol.ProgramKnob(layer, knobIndex, direction, modifiers, hidUsage, ct);
        }, token);
    }

    public Task SetLedModeAsync(string? candidateId, int mode, CancellationToken token = default)
    {
        if (mode is < 0 or > Ch57xProtocol.MaxLedMode)
            throw new ArgumentOutOfRangeException(nameof(mode), "LED mode must be 0 (Off), 1 (Solid), or 2 (Reactive).");
        return ExecuteAsync(candidateId, (spec, protocol, ct) =>
        {
            if (!spec.HasLeds)
                throw new NotSupportedException($"{spec.Name} does not support LED mode control.");
            protocol.SetLedMode(mode, ct);
        }, token);
    }

    private async Task ExecuteAsync(
        string? candidateId,
        Action<MacroPadSpec, Ch57xProtocol, CancellationToken> action,
        CancellationToken caller)
    {
        CancellationTokenSource lifetimeSnapshot;
        lock (sync)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            lifetimeSnapshot = lifetime;
        }

        using var linked = CancellationTokenSource.CreateLinkedTokenSource(lifetimeSnapshot.Token, caller);
        var token = linked.Token;

        await serialLock.WaitAsync(token).ConfigureAwait(false);
        try
        {
            await Task.Run(() =>
            {
                token.ThrowIfCancellationRequested();
                var candidates = FindCandidates(token);
                if (!string.IsNullOrEmpty(candidateId))
                    candidates = candidates.Where(c => CandidateIdOf(c.Device, c.Spec) == candidateId).ToList();

                if (candidates.Count == 0)
                    throw new IOException("No compatible mini macro pad found. Check the USB connection and retry.");

                int targetIndex = candidates.FindIndex(c => IsProgrammable(c.Spec));
                if (targetIndex < 0)
                {
                    var nonCh57x = candidates[0].Spec;
                    throw new NotSupportedException(
                        $"{nonCh57x.Name} uses the '{nonCh57x.Protocol}' protocol and cannot be programmed with CH57x HID packets.");
                }

                var target = candidates[targetIndex];

                byte reportId = ResolveReportId(target.Device);
                int maxOutputLen = target.Device.GetMaxOutputReportLength();

                if (!target.Device.TryOpen(out HidStream stream))
                    throw new IOException($"{target.Spec.Name} is busy or unavailable. Close other macro pad software and retry.");

                using (stream)
                {
                    var protocol = new Ch57xProtocol(
                        reportId,
                        packet => WritePacket(stream, packet, maxOutputLen),
                        delayMs => Thread.Sleep(delayMs));
                    action(target.Spec, protocol, token);
                }
            }, token).ConfigureAwait(false);
        }
        finally
        {
            serialLock.Release();
        }
    }

    private static void WritePacket(HidStream stream, byte[] packet, int maxOutputLen)
    {
        int count = maxOutputLen is > 0 and < Ch57xProtocol.ReportLength ? maxOutputLen : packet.Length;
        stream.Write(packet, 0, count);
    }

    private static void EnsureKeyInRange(MacroPadSpec spec, int layer, int keyIndex)
    {
        if (layer < Ch57xProtocol.MinLayer || layer > spec.Layers)
            throw new ArgumentOutOfRangeException(nameof(layer), $"Layer must be between {Ch57xProtocol.MinLayer} and {spec.Layers}.");
        if (keyIndex < 0 || keyIndex >= spec.Keys)
            throw new ArgumentOutOfRangeException(nameof(keyIndex), $"{spec.Name} has {spec.Keys} key(s) (0..{spec.Keys - 1}).");
    }

    private static bool IsProgrammable(MacroPadSpec spec) =>
        string.Equals(spec.Protocol, Ch57xProtocolName, StringComparison.OrdinalIgnoreCase);

    private static string CandidateIdOf(HidDevice device, MacroPadSpec spec) =>
        $"{spec.Protocol}:{device.VendorID:X4}:{device.ProductID:X4}:{ControllerReports.Id(spec.Protocol, device.DevicePath)[..8]}";

    private static List<(HidDevice Device, MacroPadSpec Spec)> FindCandidates(CancellationToken token)
    {
        List<(HidDevice Device, MacroPadSpec Spec)> results = [];
        HashSet<string> seenNonCh57x = new(StringComparer.OrdinalIgnoreCase);

        foreach (var device in DeviceList.Local.GetHidDevices())
        {
            token.ThrowIfCancellationRequested();
            if (!KnownDevices.TryGetValue((device.VendorID, device.ProductID), out var spec)) continue;

            if (IsProgrammable(spec))
            {
                int outLen = device.GetMaxOutputReportLength();
                if (outLen is not (64 or 65)) continue;
                if (!HasVendorUsagePage(device)) continue;
                results.Add((device, spec));
            }
            else
            {
                // Non-CH57x catalog pads (e.g. SayoDevice O3C) expose multiple HID collections;
                // deduplicate per hardware instance without opening any device handle.
                string dedupeKey = $"{device.VendorID:X4}:{device.ProductID:X4}:{ExtractDeviceInstance(device.DevicePath)}";
                if (seenNonCh57x.Add(dedupeKey))
                    results.Add((device, spec));
            }
        }

        // Prefer programmable CH57x pads first.
        results.Sort((a, b) =>
            (IsProgrammable(a.Spec) ? 0 : 1).CompareTo(IsProgrammable(b.Spec) ? 0 : 1));
        return results;
    }

    private static bool HasVendorUsagePage(HidDevice device)
    {
        try
        {
            var descriptor = device.GetReportDescriptor();
            return descriptor.DeviceItems.Any(item =>
                item.Usages.GetAllValues().Any(u => (u >> 16) == Ch57xProtocol.VendorUsagePage));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            return false;
        }
    }

    private static byte ResolveReportId(HidDevice device)
    {
        try
        {
            var descriptor = device.GetReportDescriptor();
            if (descriptor.OutputReports.Any(r => r.ReportID == Ch57xProtocol.DefaultReportId))
                return Ch57xProtocol.DefaultReportId;
            if (descriptor.OutputReports.Any(r => r.ReportID == Ch57xProtocol.FallbackReportId))
                return Ch57xProtocol.FallbackReportId;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException) { }
        return Ch57xProtocol.DefaultReportId;
    }

    private static string ExtractDeviceInstance(string devicePath)
    {
        int miIndex = devicePath.IndexOf("&mi_", StringComparison.OrdinalIgnoreCase);
        if (miIndex > 0) return devicePath[..miIndex];
        int colIndex = devicePath.IndexOf("&col", StringComparison.OrdinalIgnoreCase);
        return colIndex > 0 ? devicePath[..colIndex] : devicePath;
    }

    public void Dispose()
    {
        CancellationTokenSource? toDispose = null;
        lock (sync)
        {
            if (disposed) return;
            disposed = true;
            toDispose = lifetime;
        }
        toDispose.Cancel();
        toDispose.Dispose();
    }
}

// Pure, hardware-independent CH57x HID programming protocol (ch57x-keyboard-tool compatible).
// Uses 65-byte output reports (Report ID 0x03 or 0x00 + 64-byte zero-padded payload) on Usage Page 0xFF00.
internal sealed class Ch57xProtocol(byte reportId, Action<byte[]> sendReport, Action<int>? sleep = null)
{
    public const int ReportLength = 65;
    public const byte DefaultReportId = 0x03;
    public const byte FallbackReportId = 0x00;
    public const ushort VendorUsagePage = 0xFF00;

    public const byte CmdLayer = 0xA1;
    public const byte CmdKeyBinding = 0xFE;
    public const byte CmdLedMode = 0xB0;
    public const byte CmdCommit = 0xAA;

    public const byte BindingTypeKey = 0x01;
    public const byte BindingTypeMedia = 0x02;
    public const byte LedRegister = 0x18;

    public const int MinLayer = 1;
    public const int MaxLayer = 3;
    public const int MaxKeys = 12;
    public const int MaxKnobs = 4;
    public const int KnobControlIdBase = 13;
    public const int MaxLedMode = 2; // 0 = Off, 1 = Solid, 2 = Reactive

    private const int InterPacketDelayMs = 15;

    private static readonly Dictionary<string, byte> ModifierBits = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Ctrl"] = 0x01,
        ["Control"] = 0x01,
        ["LCtrl"] = 0x01,
        ["Shift"] = 0x02,
        ["LShift"] = 0x02,
        ["Alt"] = 0x04,
        ["LAlt"] = 0x04,
        ["Win"] = 0x08,
        ["Meta"] = 0x08,
        ["Super"] = 0x08,
        ["Gui"] = 0x08,
        ["LWin"] = 0x08,
        ["RCtrl"] = 0x10,
        ["RShift"] = 0x20,
        ["RAlt"] = 0x40,
        ["RWin"] = 0x80,
    };

    private static readonly Dictionary<string, byte> KeyUsages = BuildKeyUsageMap();

    private static Dictionary<string, byte> BuildKeyUsageMap()
    {
        var map = new Dictionary<string, byte>(StringComparer.OrdinalIgnoreCase)
        {
            ["Enter"] = 0x28,
            ["Return"] = 0x28,
            ["Esc"] = 0x29,
            ["Escape"] = 0x29,
            ["Backspace"] = 0x2A,
            ["Tab"] = 0x2B,
            ["Space"] = 0x2C,
            ["Minus"] = 0x2D,
            ["-"] = 0x2D,
            ["Equal"] = 0x2E,
            ["="] = 0x2E,
            ["LeftBracket"] = 0x2F,
            ["["] = 0x2F,
            ["RightBracket"] = 0x30,
            ["]"] = 0x30,
            ["Backslash"] = 0x31,
            ["\\"] = 0x31,
            ["Semicolon"] = 0x33,
            [";"] = 0x33,
            ["Quote"] = 0x34,
            ["'"] = 0x34,
            ["Grave"] = 0x35,
            ["`"] = 0x35,
            ["Comma"] = 0x36,
            [","] = 0x36,
            ["Period"] = 0x37,
            ["."] = 0x37,
            ["Slash"] = 0x38,
            ["/"] = 0x38,
            ["CapsLock"] = 0x39,
            ["PrintScreen"] = 0x46,
            ["ScrollLock"] = 0x47,
            ["Pause"] = 0x48,
            ["Insert"] = 0x49,
            ["Home"] = 0x4A,
            ["PageUp"] = 0x4B,
            ["Delete"] = 0x4C,
            ["Del"] = 0x4C,
            ["End"] = 0x4D,
            ["PageDown"] = 0x4E,
            ["Right"] = 0x4F,
            ["Left"] = 0x50,
            ["Down"] = 0x51,
            ["Up"] = 0x52,
        };

        for (int i = 0; i < 26; i++)
            map[((char)('A' + i)).ToString()] = (byte)(0x04 + i);

        for (int i = 1; i <= 9; i++)
            map[i.ToString(CultureInfo.InvariantCulture)] = (byte)(0x1E + (i - 1));
        map["0"] = 0x27;

        for (int i = 1; i <= 12; i++)
            map["F" + i] = (byte)(0x3A + (i - 1));

        for (int i = 13; i <= 24; i++)
            map["F" + i] = (byte)(0x68 + (i - 13));

        return map;
    }

    public static byte[] BuildLayerPacket(byte reportId, int layer)
    {
        ValidateReportId(reportId);
        ValidateLayer(layer);

        var report = new byte[ReportLength];
        report[0] = reportId;
        report[1] = CmdLayer;
        report[2] = (byte)layer;
        return report;
    }

    public static byte[] BuildKeyBindingPacket(byte reportId, int layer, int keyIndex, byte modifiers, byte hidKeyCode)
    {
        ValidateReportId(reportId);
        ValidateLayer(layer);
        ValidateKeyIndex(keyIndex);
        ValidateKeyPayload(modifiers, hidKeyCode);

        return BuildControlKeyPacket(reportId, layer, (byte)(keyIndex + 1), modifiers, hidKeyCode);
    }

    public static byte[] BuildMediaBindingPacket(byte reportId, int layer, int keyIndex, ushort consumerUsage)
    {
        ValidateReportId(reportId);
        ValidateLayer(layer);
        ValidateKeyIndex(keyIndex);
        if (consumerUsage == 0)
            throw new ArgumentOutOfRangeException(nameof(consumerUsage), "Consumer usage code must be non-zero.");

        var report = new byte[ReportLength];
        report[0] = reportId;
        report[1] = CmdKeyBinding;
        report[2] = (byte)(keyIndex + 1);
        report[3] = (byte)layer;
        report[4] = BindingTypeMedia;
        BinaryPrimitives.WriteUInt16LittleEndian(report.AsSpan(5, 2), consumerUsage);
        return report;
    }

    public static byte[] BuildKnobBindingPacket(byte reportId, int layer, int knobIndex, string direction, byte modifiers, byte hidKeyCode)
    {
        ValidateReportId(reportId);
        ValidateLayer(layer);
        ValidateKeyPayload(modifiers, hidKeyCode);

        byte controlId = ResolveKnobControlId(knobIndex, direction);
        return BuildControlKeyPacket(reportId, layer, controlId, modifiers, hidKeyCode);
    }

    public static byte[] BuildLedModePacket(byte reportId, int mode)
    {
        ValidateReportId(reportId);
        if (mode is < 0 or > MaxLedMode)
            throw new ArgumentOutOfRangeException(nameof(mode), "LED mode must be 0 (Off), 1 (Solid), or 2 (Reactive).");

        var report = new byte[ReportLength];
        report[0] = reportId;
        report[1] = CmdLedMode;
        report[2] = LedRegister;
        report[3] = (byte)mode;
        return report;
    }

    public static byte[] BuildCommitPacket(byte reportId)
    {
        ValidateReportId(reportId);

        var report = new byte[ReportLength];
        report[0] = reportId;
        report[1] = CmdCommit;
        report[2] = CmdCommit;
        return report;
    }

    public static (byte Modifiers, byte HidUsage) ParseHotkeyToHid(string hotkey)
    {
        if (string.IsNullOrWhiteSpace(hotkey))
            throw new ArgumentException("Hotkey cannot be empty.", nameof(hotkey));

        var parts = hotkey.Split('+');
        if (parts.Any(string.IsNullOrWhiteSpace))
            throw new ArgumentException($"Invalid hotkey syntax: \"{hotkey}\".", nameof(hotkey));

        byte modifiers = 0;
        for (int i = 0; i < parts.Length - 1; i++)
        {
            string token = parts[i].Trim();
            if (!ModifierBits.TryGetValue(token, out byte bit))
                throw new ArgumentException($"Unknown modifier \"{token}\" in hotkey \"{hotkey}\".", nameof(hotkey));
            if ((modifiers & bit) != 0)
                throw new ArgumentException($"Duplicate modifier \"{token}\" in hotkey \"{hotkey}\".", nameof(hotkey));
            modifiers |= bit;
        }

        string mainToken = parts[^1].Trim();
        if (!KeyUsages.TryGetValue(mainToken, out byte usage))
            throw new ArgumentException($"Unknown key \"{mainToken}\" in hotkey \"{hotkey}\".", nameof(hotkey));

        return (modifiers, usage);
    }

    public void ProgramKey(int layer, int keyIndex, byte modifiers, byte hidKeyCode, CancellationToken token = default)
    {
        ValidateReportId(reportId);
        SendSequence(
            token,
            BuildLayerPacket(reportId, layer),
            BuildKeyBindingPacket(reportId, layer, keyIndex, modifiers, hidKeyCode),
            BuildCommitPacket(reportId));
    }

    public void ProgramMediaKey(int layer, int keyIndex, ushort consumerUsage, CancellationToken token = default)
    {
        ValidateReportId(reportId);
        SendSequence(
            token,
            BuildLayerPacket(reportId, layer),
            BuildMediaBindingPacket(reportId, layer, keyIndex, consumerUsage),
            BuildCommitPacket(reportId));
    }

    public void ProgramKnob(int layer, int knobIndex, string direction, byte modifiers, byte hidKeyCode, CancellationToken token = default)
    {
        ValidateReportId(reportId);
        SendSequence(
            token,
            BuildLayerPacket(reportId, layer),
            BuildKnobBindingPacket(reportId, layer, knobIndex, direction, modifiers, hidKeyCode),
            BuildCommitPacket(reportId));
    }

    public void SetLedMode(int mode, CancellationToken token = default)
    {
        ValidateReportId(reportId);
        SendSequence(
            token,
            BuildLayerPacket(reportId, MinLayer),
            BuildLedModePacket(reportId, mode),
            BuildCommitPacket(reportId));
    }

    private void SendSequence(CancellationToken token, params byte[][] packets)
    {
        for (int i = 0; i < packets.Length; i++)
        {
            token.ThrowIfCancellationRequested();
            sendReport(packets[i]);
            if (i < packets.Length - 1)
                sleep?.Invoke(InterPacketDelayMs);
        }
    }

    internal static byte ResolveKnobControlId(int knobIndex, string direction)
    {
        if (knobIndex is < 0 or >= MaxKnobs)
            throw new ArgumentOutOfRangeException(nameof(knobIndex), $"Knob index must be between 0 and {MaxKnobs - 1}.");
        if (string.IsNullOrWhiteSpace(direction))
            throw new ArgumentException("Knob direction must be \"left\", \"right\", or \"press\".", nameof(direction));

        int offset = direction.Trim().ToLowerInvariant() switch
        {
            "left" => 0,
            "press" => 1,
            "right" => 2,
            _ => throw new ArgumentException($"Unsupported knob direction \"{direction}\". Expected \"left\", \"right\", or \"press\".", nameof(direction))
        };

        return (byte)(KnobControlIdBase + knobIndex * 3 + offset);
    }

    private static byte[] BuildControlKeyPacket(byte reportId, int layer, byte controlId, byte modifiers, byte hidKeyCode)
    {
        var report = new byte[ReportLength];
        report[0] = reportId;
        report[1] = CmdKeyBinding;
        report[2] = controlId;
        report[3] = (byte)layer;
        report[4] = BindingTypeKey;
        report[5] = 0x01; // Single chord sequence length
        report[6] = 0x00; // Step index 0
        report[7] = modifiers;
        report[8] = hidKeyCode;
        return report;
    }

    private static void ValidateReportId(byte reportId)
    {
        if (reportId is not (DefaultReportId or FallbackReportId))
            throw new ArgumentOutOfRangeException(nameof(reportId), $"CH57x report ID must be 0x{DefaultReportId:X2} or 0x{FallbackReportId:X2}.");
    }

    private static void ValidateLayer(int layer)
    {
        if (layer is < MinLayer or > MaxLayer)
            throw new ArgumentOutOfRangeException(nameof(layer), $"Layer must be between {MinLayer} and {MaxLayer}.");
    }

    private static void ValidateKeyIndex(int keyIndex)
    {
        if (keyIndex is < 0 or >= MaxKeys)
            throw new ArgumentOutOfRangeException(nameof(keyIndex), $"Key index must be between 0 and {MaxKeys - 1}.");
    }

    private static void ValidateKeyPayload(byte modifiers, byte hidKeyCode)
    {
        if (modifiers == 0 && hidKeyCode == 0)
            throw new ArgumentException("Key binding must specify a modifier or HID key code.", nameof(hidKeyCode));
    }
}

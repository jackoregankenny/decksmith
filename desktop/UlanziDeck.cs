using System.Buffers.Binary;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using HidSharp;

namespace Decksmith;

internal sealed record UlanziDeckSpec(
    string Id,
    string Name,
    int VendorId,
    int ProductId,
    int PacketSize,
    int Columns,
    int Rows,
    int KeyCount,
    int KeyPixels,
    int DialCount = 0,
    int SideButtonCount = 0,
    bool HasInfoStrip = true)
{
    public DeckSpec ToDeckSpec(string? candidateId = null) => new(
        Id: candidateId ?? Id,
        Name: Name,
        Vendor: "Ulanzi",
        Family: "ulanzi",
        Columns: Columns,
        Rows: Rows,
        KeyCount: KeyCount,
        KeyPixels: KeyPixels,
        DialCount: DialCount,
        SideButtonCount: SideButtonCount,
        HasInfoStrip: HasInfoStrip);
}

// Open-source USB HID adapter for Ulanzi D200, D200H, and D200X Creative Deck (VID 0x2207 / PID 0x0019).
// Loads device definitions from devices/ulanzi.json so new revisions can be added declaratively.
internal sealed class UlanziDeck : IDeckAdapter
{
    internal const int DefaultVendorId = 0x2207;
    internal const int DefaultProductId = 0x0019;
    private const int KeepAliveIntervalMs = 5000;
    private const int ReadTimeoutMs = 500;

    private sealed record CatalogEntry(
        string? Id,
        string? Name,
        string? Vid,
        string? Pid,
        int PacketSize,
        int Columns,
        int Rows,
        int KeyCount,
        int KeyPixels,
        int DialCount,
        int SideButtonCount,
        bool HasInfoStrip);

    private sealed record CatalogFile(CatalogEntry[]? Devices);

    private static readonly Lazy<IReadOnlyList<UlanziDeckSpec>> LoadedDevices = new(LoadCatalog);
    internal static IReadOnlyList<UlanziDeckSpec> KnownDevices => LoadedDevices.Value;

    internal static UlanziDeckSpec? FindById(string id) =>
        KnownDevices.FirstOrDefault(d => string.Equals(d.Id, id, StringComparison.OrdinalIgnoreCase));

    internal static UlanziDeckSpec? MatchSpec(int vendorId, int productId, string? hint = null)
    {
        var matches = KnownDevices.Where(d => d.VendorId == vendorId && d.ProductId == productId).ToList();
        if (matches.Count == 0) return null;

        if (!string.IsNullOrWhiteSpace(hint))
        {
            if (hint.Contains("D200X", StringComparison.OrdinalIgnoreCase))
            {
                var d200x = matches.FirstOrDefault(d =>
                    d.Id.Contains("d200x", StringComparison.OrdinalIgnoreCase) ||
                    d.Name.Contains("D200X", StringComparison.OrdinalIgnoreCase));
                if (d200x != null) return d200x;
            }
            if (hint.Contains("D200H", StringComparison.OrdinalIgnoreCase))
            {
                var d200h = matches.FirstOrDefault(d =>
                    d.Id.Contains("d200h", StringComparison.OrdinalIgnoreCase) ||
                    d.Name.Contains("D200H", StringComparison.OrdinalIgnoreCase));
                if (d200h != null) return d200h;
            }
        }

        return matches[0];
    }

    private static IReadOnlyList<UlanziDeckSpec> LoadCatalog()
    {
        foreach (var path in CatalogPaths())
        {
            if (!File.Exists(path)) continue;
            try
            {
                var parsed = LoadCatalogFromJson(File.ReadAllText(path));
                if (parsed.Count > 0) return parsed;
            }
            catch { }
        }
        return BuiltInFallback();
    }

    internal static IReadOnlyList<UlanziDeckSpec> LoadCatalogFromJson(string json)
    {
        var doc = JsonSerializer.Deserialize<CatalogFile>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        if (doc?.Devices is not { Length: > 0 }) return [];

        List<UlanziDeckSpec> specs = [];
        HashSet<string> seenIds = new(StringComparer.OrdinalIgnoreCase);
        foreach (var entry in doc.Devices)
        {
            if (string.IsNullOrWhiteSpace(entry.Id) || string.IsNullOrWhiteSpace(entry.Name)) continue;
            if (!TryParseHex(entry.Vid, out int vid) || vid is <= 0 or > 0xFFFF) continue;
            if (!TryParseHex(entry.Pid, out int pid) || pid is <= 0 or > 0xFFFF) continue;
            if (entry.PacketSize is < 64 or > 8192) continue;
            if (entry.Columns <= 0 || entry.Rows <= 0 || entry.KeyCount <= 0 || entry.KeyPixels <= 0) continue;
            if (entry.DialCount < 0 || entry.SideButtonCount < 0) continue;

            string id = entry.Id.Trim();
            if (!seenIds.Add(id)) continue;

            specs.Add(new UlanziDeckSpec(
                Id: id,
                Name: entry.Name.Trim(),
                VendorId: vid,
                ProductId: pid,
                PacketSize: entry.PacketSize,
                Columns: entry.Columns,
                Rows: entry.Rows,
                KeyCount: entry.KeyCount,
                KeyPixels: entry.KeyPixels,
                DialCount: entry.DialCount,
                SideButtonCount: entry.SideButtonCount,
                HasInfoStrip: entry.HasInfoStrip));
        }
        return specs;
    }

    private static IEnumerable<string> CatalogPaths()
    {
        yield return Path.Combine(AppContext.BaseDirectory, "devices", "ulanzi.json");
        yield return Path.Combine(Directory.GetCurrentDirectory(), "devices", "ulanzi.json");

        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        for (int depth = 0; depth < 6 && dir.Parent != null; depth++)
        {
            dir = dir.Parent;
            yield return Path.Combine(dir.FullName, "devices", "ulanzi.json");
        }
    }

    internal static bool TryParseHex(string? text, out int value)
    {
        value = 0;
        if (string.IsNullOrWhiteSpace(text)) return false;
        var span = text.AsSpan().Trim();
        if (span.StartsWith("0x", StringComparison.OrdinalIgnoreCase)) span = span[2..];
        return int.TryParse(span, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out value);
    }

    private static IReadOnlyList<UlanziDeckSpec> BuiltInFallback() =>
    [
        new("ulanzi-d200", "Ulanzi D200", DefaultVendorId, DefaultProductId, 1024, 5, 3, 14, 196, 0, 0, true),
        new("ulanzi-d200h", "Ulanzi D200H", DefaultVendorId, DefaultProductId, 1024, 5, 3, 14, 196, 0, 0, true),
        new("ulanzi-d200x", "Ulanzi D200X Creative Deck", DefaultVendorId, DefaultProductId, 1024, 5, 3, 14, 196, 3, 2, true),
    ];

    private sealed class Connection(
        HidStream stream,
        UlanziDeckSpec spec,
        DeckSpec deckSpec,
        UlanziProtocol protocol)
    {
        public HidStream Stream { get; } = stream;
        public UlanziDeckSpec Spec { get; } = spec;
        public DeckSpec DeckSpec { get; } = deckSpec;
        public UlanziProtocol Protocol { get; } = protocol;
        public CancellationTokenSource Stop { get; } = new();
        public Thread? ReaderThread { get; set; }
    }

    private readonly object sync = new();
    private Connection? current;
    private bool disposed;

    public string Family => "ulanzi";

    public DeckSpec? ConnectedSpec
    {
        get
        {
            lock (sync) return current?.DeckSpec;
        }
    }

    // Strictly passive scan: uses HID enumeration metadata and SetupAPI/CfgMgr32 only (never opens HID handles).
    public DeckSpec[] ScanCandidates()
    {
        try
        {
            return FindCandidates()
                .Select(c => c.Spec.ToDeckSpec(c.CandidateId))
                .ToArray();
        }
        catch
        {
            return [];
        }
    }

    public void Connect(string? candidateId, Action<DeckEvent> onEvent, Action<string> onLost)
    {
        ArgumentNullException.ThrowIfNull(onEvent);
        ArgumentNullException.ThrowIfNull(onLost);

        lock (sync)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            DisconnectCore();
        }

        var candidates = FindCandidates();
        if (!string.IsNullOrWhiteSpace(candidateId))
        {
            var filtered = candidates
                .Where(c => string.Equals(c.CandidateId, candidateId, StringComparison.OrdinalIgnoreCase))
                .ToList();
            if (filtered.Count > 0)
            {
                candidates = filtered;
            }
            else if (FindById(candidateId) is { } explicitSpec)
            {
                // Allow connecting with a catalog model ID (e.g. "ulanzi-d200x") when VID/PID match.
                candidates = candidates
                    .Where(c => c.Device.VendorID == explicitSpec.VendorId && c.Device.ProductID == explicitSpec.ProductId)
                    .Select(c => (c.Device, explicitSpec, c.CandidateId))
                    .ToList();
            }
            else
            {
                candidates = [];
            }
        }

        if (candidates.Count == 0)
            throw new FileNotFoundException("No compatible Ulanzi D200/D200H/D200X deck found. Check the USB connection and retry.");

        HidStream? openedStream = null;
        UlanziDeckSpec? chosenSpec = null;
        string? chosenId = null;

        foreach (var (device, spec, id) in candidates)
        {
            if (device.TryOpen(out HidStream stream))
            {
                openedStream = stream;
                chosenSpec = spec;
                chosenId = id;
                break;
            }
        }

        if (openedStream == null || chosenSpec == null || chosenId == null)
            throw new IOException("Ulanzi deck is busy or unavailable. Close Ulanzi Studio and reconnect.");

        openedStream.ReadTimeout = ReadTimeoutMs;
        openedStream.WriteTimeout = 2000;

        var writeLock = new object();
        var protocol = new UlanziProtocol(chosenSpec, packet =>
        {
            lock (writeLock)
                openedStream.Write(packet, 0, packet.Length);
        });

        var connection = new Connection(openedStream, chosenSpec, chosenSpec.ToDeckSpec(chosenId), protocol);
        var reader = new Thread(() => ReaderLoop(connection, onEvent, onLost))
        {
            IsBackground = true,
            Name = $"UlanziDeck-{chosenSpec.Id}"
        };
        connection.ReaderThread = reader;

        lock (sync)
        {
            if (disposed)
            {
                openedStream.Dispose();
                connection.Stop.Dispose();
                throw new ObjectDisposedException(nameof(UlanziDeck));
            }
            current = connection;
        }

        try
        {
            protocol.SendKeepAlive();
        }
        catch
        {
            Disconnect();
            throw new IOException("Ulanzi deck failed to initialize. Reconnect the USB cable and try again.");
        }

        reader.Start();
    }

    public void SetBrightness(int percent)
    {
        Connection? conn;
        lock (sync) conn = current;
        if (conn == null)
            throw new InvalidOperationException("Connect your Ulanzi deck first.");

        conn.Protocol.SetBrightness(percent);
    }

    public bool SetKeyRgba(int index, byte[] rgba, int width, int height)
    {
        Connection? conn;
        lock (sync) conn = current;
        if (conn == null) return false;
        if (index < 0 || index >= conn.Spec.KeyCount) return false;

        byte[] png = EncodeRgbaToPng(rgba, width, height, conn.Spec.KeyPixels);
        conn.Protocol.SendKeyPng(index, png);
        return true;
    }

    public void Disconnect()
    {
        lock (sync) DisconnectCore();
    }

    private void DisconnectCore()
    {
        var previous = current;
        current = null;
        if (previous == null) return;

        try { previous.Stop.Cancel(); } catch { }
        try { previous.Stream.Dispose(); } catch { }
        try { previous.Stop.Dispose(); } catch { }
    }

    public void Dispose()
    {
        lock (sync)
        {
            disposed = true;
            DisconnectCore();
        }
    }

    private void ReaderLoop(Connection conn, Action<DeckEvent> onEvent, Action<string> onLost)
    {
        int inputLen = Math.Max(conn.Protocol.HidReportLength, SafeMaxInputReportLength(conn.Stream.Device));
        var buffer = new byte[inputLen];
        long nextKeepAlive = Environment.TickCount64 + KeepAliveIntervalMs;
        var token = conn.Stop.Token;

        while (!token.IsCancellationRequested)
        {
            try
            {
                int read = conn.Stream.Read(buffer, 0, buffer.Length);
                if (read > 0 && conn.Protocol.ParseInputReport(buffer.AsSpan(0, read)) is { } ev)
                {
                    try { onEvent(ev); } catch { }
                }
            }
            catch (TimeoutException)
            {
                // Normal poll wakeup; send periodic keepalive so firmware does not sleep or revert.
                long now = Environment.TickCount64;
                if (now >= nextKeepAlive)
                {
                    nextKeepAlive = now + KeepAliveIntervalMs;
                    try
                    {
                        conn.Protocol.SendKeepAlive();
                    }
                    catch when (token.IsCancellationRequested)
                    {
                        break;
                    }
                    catch
                    {
                        NotifyLost(conn, onLost);
                        break;
                    }
                }
            }
            catch when (token.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex) when (ex is IOException or ObjectDisposedException)
            {
                NotifyLost(conn, onLost);
                break;
            }
        }
    }

    private void NotifyLost(Connection conn, Action<string> onLost)
    {
        bool wasCurrent;
        lock (sync)
        {
            wasCurrent = ReferenceEquals(current, conn);
            if (wasCurrent) DisconnectCore();
        }

        if (wasCurrent)
        {
            try { onLost($"{conn.Spec.Name} disconnected. Reconnect manually."); } catch { }
        }
    }

    private static List<(HidDevice Device, UlanziDeckSpec Spec, string CandidateId)> FindCandidates()
    {
        var knownPairs = KnownDevices
            .Select(d => (d.VendorId, d.ProductId))
            .Distinct()
            .ToHashSet();

        List<(HidDevice Device, UlanziDeckSpec Spec, string CandidateId)> results = [];
        foreach (var (vid, pid) in knownPairs)
        {
            foreach (var device in DeviceList.Local.GetHidDevices(vid, pid))
            {
                if (!IsVendorHidInterface(device)) continue;
                string? hint = SafePassiveName(device);
                var spec = MatchSpec(device.VendorID, device.ProductID, hint);
                if (spec == null) continue;
                results.Add((device, spec, CandidateIdOf(device)));
            }
        }
        return results;
    }

    private static bool IsVendorHidInterface(HidDevice device)
    {
        try
        {
            int outLen = device.GetMaxOutputReportLength();
            int inLen = device.GetMaxInputReportLength();
            return (outLen is 1024 or 1025) || (inLen is 1024 or 1025);
        }
        catch
        {
            return false;
        }
    }

    private static int SafeMaxInputReportLength(HidDevice device)
    {
        try { return device.GetMaxInputReportLength(); }
        catch { return UlanziProtocol.DefaultPacketSize + 1; }
    }

    private static string? SafePassiveName(HidDevice device)
    {
        try
        {
            string? name = ControllerName.Lookup(device.DevicePath).Name;
            if (!string.IsNullOrWhiteSpace(name)) return name;
        }
        catch { }
        return device.DevicePath;
    }

    private static string CandidateIdOf(HidDevice device) =>
        $"ulanzi:{device.VendorID:X4}:{device.ProductID:X4}:{ControllerReports.Id("ulanzi", device.DevicePath)[..8]}";

    internal static byte[] EncodeRgbaToPng(byte[] rgba, int width, int height, int targetPixels)
    {
        ArgumentNullException.ThrowIfNull(rgba);
        if (width <= 0 || height <= 0)
            throw new ArgumentOutOfRangeException(nameof(width), "Image dimensions must be positive.");
        if (rgba.Length != width * height * 4)
            throw new ArgumentException($"Expected {width * height * 4} RGBA bytes for {width}x{height} image, got {rgba.Length}.", nameof(rgba));
        if (targetPixels <= 0)
            throw new ArgumentOutOfRangeException(nameof(targetPixels), "Target key pixel size must be positive.");

        using var source = new Bitmap(width, height, PixelFormat.Format32bppArgb);
        var rect = new Rectangle(0, 0, width, height);
        var data = source.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try
        {
            int stride = data.Stride;
            var bgra = new byte[stride * height];
            for (int y = 0; y < height; y++)
            {
                int srcRow = y * width * 4;
                int dstRow = y * stride;
                for (int x = 0; x < width; x++)
                {
                    int s = srcRow + x * 4;
                    int d = dstRow + x * 4;
                    bgra[d] = rgba[s + 2];     // B
                    bgra[d + 1] = rgba[s + 1]; // G
                    bgra[d + 2] = rgba[s];     // R
                    bgra[d + 3] = rgba[s + 3]; // A
                }
            }
            Marshal.Copy(bgra, 0, data.Scan0, bgra.Length);
        }
        finally
        {
            source.UnlockBits(data);
        }

        using var ms = new MemoryStream();
        if (width == targetPixels && height == targetPixels)
        {
            source.Save(ms, ImageFormat.Png);
        }
        else
        {
            using var scaled = new Bitmap(targetPixels, targetPixels, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(scaled))
            {
                g.CompositingMode = CompositingMode.SourceCopy;
                g.CompositingQuality = CompositingQuality.HighQuality;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(source, new Rectangle(0, 0, targetPixels, targetPixels));
            }
            scaled.Save(ms, ImageFormat.Png);
        }
        return ms.ToArray();
    }
}

// Pure, hardware-free wire protocol implementation for Ulanzi D200 / D200H / D200X.
// Frame format: [0x00 (HidSharp report ID), 0x7C, 0x7C, cmdHi, cmdLo, lenLE(4 bytes), payload...]
// split across fixed 1024-byte HID payloads (1025 bytes including leading 0x00 report ID).
internal sealed class UlanziProtocol
{
    public const byte Magic0 = 0x7C;
    public const byte Magic1 = 0x7C;
    public const int HeaderLength = 8;
    public const int DefaultPacketSize = 1024;

    public const ushort CmdSetButtons = 0x0001;
    public const ushort CmdKeepAlive = 0x0006;
    public const ushort CmdSetBrightness = 0x000A;
    public const ushort CmdSetLabelStyle = 0x000B;
    public const ushort CmdPartialUpdate = 0x000D;
    public const ushort CmdInputEvent = 0x0101;
    public const ushort CmdInputEventAlt = 0x0102;

    // Hardware input indices reported by Ulanzi D200 / D200H / D200X firmware:
    // 0..13 = LCD keys, 15..16 = D200X side buttons, 17..19 = D200X rotary dials.
    public const int SideButtonBaseIndex = 15;
    public const int DialBaseIndex = 17;

    private readonly UlanziDeckSpec spec;
    private readonly Action<byte[]> writePacket;

    public UlanziProtocol(UlanziDeckSpec spec, Action<byte[]> writePacket)
    {
        this.spec = spec ?? throw new ArgumentNullException(nameof(spec));
        this.writePacket = writePacket ?? throw new ArgumentNullException(nameof(writePacket));
    }

    public UlanziDeckSpec Spec => spec;
    public int PacketSize => spec.PacketSize > HeaderLength ? spec.PacketSize : DefaultPacketSize;
    public int HidReportLength => PacketSize + 1; // Leading 0x00 report ID byte for HidSharp

    public byte[][] FrameCommand(ushort command, ReadOnlySpan<byte> payload)
    {
        int packetSize = PacketSize;
        int reportSize = HidReportLength;
        int firstChunkCapacity = packetSize - HeaderLength;

        List<byte[]> packets = [];

        var first = new byte[reportSize];
        first[0] = 0x00; // Report ID
        var hdr = first.AsSpan(1, packetSize);
        hdr[0] = Magic0;
        hdr[1] = Magic1;
        BinaryPrimitives.WriteUInt16BigEndian(hdr.Slice(2, 2), command);
        BinaryPrimitives.WriteUInt32LittleEndian(hdr.Slice(4, 4), (uint)payload.Length);

        int firstLen = Math.Min(payload.Length, firstChunkCapacity);
        if (firstLen > 0)
            payload[..firstLen].CopyTo(hdr[HeaderLength..]);
        packets.Add(first);

        int offset = firstLen;
        while (offset < payload.Length)
        {
            int chunkLen = Math.Min(payload.Length - offset, packetSize);
            var chunk = new byte[reportSize];
            chunk[0] = 0x00; // Report ID
            payload.Slice(offset, chunkLen).CopyTo(chunk.AsSpan(1, chunkLen));
            packets.Add(chunk);
            offset += chunkLen;
        }

        return [.. packets];
    }

    public byte[] BuildButtonZip(int keyIndex, byte[] pngBytes)
    {
        if (keyIndex < 0 || keyIndex >= spec.KeyCount)
            throw new ArgumentOutOfRangeException(nameof(keyIndex), $"Key index must be between 0 and {spec.KeyCount - 1}.");
        if (pngBytes == null || pngBytes.Length == 0)
            throw new ArgumentException("PNG payload cannot be empty.", nameof(pngBytes));

        int cols = Math.Max(1, spec.Columns);
        int col = keyIndex % cols;
        int row = keyIndex / cols;
        string coordKey = $"{col}_{row}";
        string iconName = $"{keyIndex}.png";

        var manifest = new Dictionary<string, object>
        {
            [coordKey] = new
            {
                State = 0,
                ViewParam = new[]
                {
                    new
                    {
                        Icon = iconName,
                        Text = ""
                    }
                }
            }
        };
        byte[] manifestBytes = JsonSerializer.SerializeToUtf8Bytes(manifest);

        using var ms = new MemoryStream();
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Create, leaveOpen: true))
        {
            var manifestEntry = archive.CreateEntry("manifest.json", CompressionLevel.Optimal);
            using (var s = manifestEntry.Open())
                s.Write(manifestBytes, 0, manifestBytes.Length);

            var iconEntry = archive.CreateEntry(iconName, CompressionLevel.NoCompression);
            using (var s = iconEntry.Open())
                s.Write(pngBytes, 0, pngBytes.Length);
        }
        return ms.ToArray();
    }

    public byte[] BuildBrightnessPacket(int percent)
    {
        int clamped = Math.Clamp(percent, 0, 100);
        byte[] payload = Encoding.ASCII.GetBytes(clamped.ToString(CultureInfo.InvariantCulture));
        return FrameCommand(CmdSetBrightness, payload)[0];
    }

    public void SetBrightness(int percent) => writePacket(BuildBrightnessPacket(percent));

    public byte[] KeepAlive(DateTime? timestamp = null)
    {
        var time = timestamp ?? DateTime.Now;
        byte[] payload = Encoding.ASCII.GetBytes($"1|0|0|{time:HH:mm:ss}|0");
        return FrameCommand(CmdKeepAlive, payload)[0];
    }

    public void SendKeepAlive(DateTime? timestamp = null) => writePacket(KeepAlive(timestamp));

    public void SendKeyPng(int keyIndex, byte[] pngBytes)
    {
        byte[] zip = BuildButtonZip(keyIndex, pngBytes);
        foreach (var packet in FrameCommand(CmdSetButtons, zip))
            writePacket(packet);
    }

    public DeckEvent? ParseInputReport(ReadOnlySpan<byte> report)
    {
        ReadOnlySpan<byte> frame;
        if (report.Length >= HeaderLength + 3 && report[0] == 0x00 && report[1] == Magic0 && report[2] == Magic1)
            frame = report[1..];
        else if (report.Length >= HeaderLength + 2 && report[0] == Magic0 && report[1] == Magic1)
            frame = report;
        else
            return null;

        ushort cmd = BinaryPrimitives.ReadUInt16BigEndian(frame.Slice(2, 2));
        if (cmd is not (CmdInputEvent or CmdInputEventAlt)) return null;

        uint payloadLen = BinaryPrimitives.ReadUInt32LittleEndian(frame.Slice(4, 4));
        if (payloadLen < 2 || payloadLen > (uint)(frame.Length - HeaderLength)) return null;

        var payload = frame.Slice(HeaderLength, (int)payloadLen);
        byte rawIndex = payload[0];
        byte state = payload[1];

        if (rawIndex < spec.KeyCount)
        {
            return state switch
            {
                0 => new DeckEvent("key", rawIndex, Down: false),
                1 => new DeckEvent("key", rawIndex, Down: true),
                _ => null
            };
        }

        if (spec.SideButtonCount > 0 &&
            rawIndex >= SideButtonBaseIndex &&
            rawIndex < SideButtonBaseIndex + spec.SideButtonCount)
        {
            int buttonIndex = rawIndex - SideButtonBaseIndex;
            return state switch
            {
                0 => new DeckEvent("button", buttonIndex, Down: false),
                1 => new DeckEvent("button", buttonIndex, Down: true),
                _ => null
            };
        }

        if (spec.DialCount > 0 &&
            rawIndex >= DialBaseIndex &&
            rawIndex < DialBaseIndex + spec.DialCount)
        {
            int dialIndex = rawIndex - DialBaseIndex;
            return state switch
            {
                0 => new DeckEvent("dialPress", dialIndex, Down: false),
                1 => new DeckEvent("dialPress", dialIndex, Down: true),
                2 => new DeckEvent("dial", dialIndex, Down: true, Delta: -1),
                3 => new DeckEvent("dial", dialIndex, Down: true, Delta: 1),
                _ => null
            };
        }

        return null;
    }
}

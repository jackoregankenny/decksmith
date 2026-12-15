using System.Buffers.Binary;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using HidSharp;

namespace Decksmith;

internal sealed record MirajazzDeckSpec(
    int VendorId,
    int ProductId,
    string Name,
    string Vendor,
    int ProtocolVersion,
    int PacketSize,
    int Columns,
    int Rows,
    int KeyCount,
    int KeyPixels,
    int DialCount = 0,
    int SideButtonCount = 0,
    bool HasInfoStrip = false,
    int Rotation = 0)
{
    public DeckSpec ToDeckSpec(string id) => new(
        Id: id,
        Name: Name,
        Vendor: Vendor,
        Family: MirajazzDeck.FamilyName,
        Columns: Columns,
        Rows: Rows,
        KeyCount: KeyCount,
        KeyPixels: KeyPixels,
        DialCount: DialCount,
        SideButtonCount: SideButtonCount,
        HasInfoStrip: HasInfoStrip,
        Simulated: false);
}

// Open-source USB HID adapter for Mirabox / Ajazz (mirajazz CRT protocol family) LCD decks.
// Loads device definitions from devices/mirajazz.json so contributors can add decks without editing C#.
internal sealed class MirajazzDeck : IDeckAdapter
{
    internal const string FamilyName = "mirajazz";

    private sealed record CatalogEntry(
        string? Vid,
        string? Pid,
        string? Name,
        string? Vendor,
        int ProtocolVersion,
        int PacketSize,
        int Columns,
        int Rows,
        int KeyCount,
        int KeyPixels,
        int DialCount,
        int SideButtonCount,
        bool HasInfoStrip,
        int Rotation);

    private sealed record CatalogFile(CatalogEntry[]? Devices);

    private static readonly Lazy<Dictionary<(int Vid, int Pid), MirajazzDeckSpec>> LoadedDevices = new(LoadCatalog);
    internal static Dictionary<(int Vid, int Pid), MirajazzDeckSpec> KnownDevices => LoadedDevices.Value;

    private static Dictionary<(int Vid, int Pid), MirajazzDeckSpec> LoadCatalog()
    {
        var map = BuiltInFallback();
        foreach (var path in CatalogPaths())
        {
            if (!File.Exists(path)) continue;
            try
            {
                var parsed = ParseCatalogJson(File.ReadAllText(path));
                if (parsed.Count == 0) continue;
                foreach (var kv in parsed) map[kv.Key] = kv.Value;
                break;
            }
            catch { }
        }
        return map;
    }

    internal static Dictionary<(int Vid, int Pid), MirajazzDeckSpec> ParseCatalogJson(string json)
    {
        var map = new Dictionary<(int Vid, int Pid), MirajazzDeckSpec>();
        var doc = JsonSerializer.Deserialize<CatalogFile>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        if (doc?.Devices == null) return map;

        foreach (var entry in doc.Devices)
        {
            if (!TryParseHex(entry.Vid, out int vid) || !TryParseHex(entry.Pid, out int pid)) continue;
            if (string.IsNullOrWhiteSpace(entry.Name) || string.IsNullOrWhiteSpace(entry.Vendor)) continue;
            if (entry.ProtocolVersion is < 1 or > 3) continue;
            if (entry.PacketSize is not (MirajazzProtocol.DefaultPacketSize or MirajazzProtocol.LargePacketSize)) continue;
            if (entry.Columns <= 0 || entry.Rows <= 0 || entry.KeyCount <= 0 || entry.KeyPixels <= 0) continue;

            map[(vid, pid)] = new MirajazzDeckSpec(
                VendorId: vid,
                ProductId: pid,
                Name: entry.Name.Trim(),
                Vendor: entry.Vendor.Trim(),
                ProtocolVersion: entry.ProtocolVersion,
                PacketSize: entry.PacketSize,
                Columns: entry.Columns,
                Rows: entry.Rows,
                KeyCount: entry.KeyCount,
                KeyPixels: entry.KeyPixels,
                DialCount: Math.Max(0, entry.DialCount),
                SideButtonCount: Math.Max(0, entry.SideButtonCount),
                HasInfoStrip: entry.HasInfoStrip,
                Rotation: entry.Rotation);
        }
        return map;
    }

    private static IEnumerable<string> CatalogPaths()
    {
        yield return Path.Combine(AppContext.BaseDirectory, "devices", "mirajazz.json");
        yield return Path.Combine(Directory.GetCurrentDirectory(), "devices", "mirajazz.json");

        foreach (var root in new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() })
        {
            var dir = new DirectoryInfo(root);
            for (int depth = 0; depth < 5 && dir.Parent != null; depth++)
            {
                dir = dir.Parent;
                yield return Path.Combine(dir.FullName, "devices", "mirajazz.json");
            }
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

    private static Dictionary<(int Vid, int Pid), MirajazzDeckSpec> BuiltInFallback() => new()
    {
        [(0x0300, 0x1010)] = new(0x0300, 0x1010, "Ajazz AKP153E", "Ajazz", 1, 512, 5, 3, 15, 85, 0, 0, true, 90),
        [(0x0300, 0x1001)] = new(0x0300, 0x1001, "Ajazz AKP03", "Ajazz", 2, 512, 3, 2, 6, 60, 3, 3, false, 90),
        [(0x0300, 0x3004)] = new(0x0300, 0x3004, "Ajazz AKP05", "Ajazz", 3, 1024, 5, 2, 10, 112, 4, 0, true, 180),
        [(0x5548, 0x6670)] = new(0x5548, 0x6670, "Mirabox HSV293S", "Mirabox", 1, 512, 5, 3, 15, 100, 0, 0, false, 180),
        [(0x6603, 0x1002)] = new(0x6603, 0x1002, "Mirabox Stream Dock N3", "Mirabox", 3, 1024, 3, 2, 6, 60, 3, 3, false, 90),
        [(0x6603, 0x1007)] = new(0x6603, 0x1007, "Mirabox Stream Dock N4", "Mirabox", 3, 1024, 5, 2, 10, 112, 4, 0, true, 180),
    };

    private sealed class Connection(
        MirajazzDeckSpec spec,
        DeckSpec deckSpec,
        HidStream stream,
        int outputReportLength,
        int inputReportLength)
    {
        public MirajazzDeckSpec Spec { get; } = spec;
        public DeckSpec DeckSpec { get; } = deckSpec;
        public HidStream Stream { get; } = stream;
        public int OutputReportLength { get; } = outputReportLength;
        public int InputReportLength { get; } = inputReportLength;
        public object WriteLock { get; } = new();
        public CancellationTokenSource Stop { get; } = new();
        public MirajazzProtocol Protocol { get; set; } = null!;
    }

    private readonly object sync = new();
    private Connection? current;
    private bool disposed;

    public string Family => FamilyName;

    public DeckSpec? ConnectedSpec
    {
        get
        {
            lock (sync) return current?.DeckSpec;
        }
    }

    // Strictly passive scan: inspects HidDevice metadata only and never opens HID streams.
    public DeckSpec[] ScanCandidates()
    {
        try
        {
            return FindCandidates()
                .Select(c => c.Spec.ToDeckSpec(CandidateIdOf(c.Device)))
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

        Connection? previous;
        lock (sync)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            previous = current;
            current = null;
        }
        if (previous != null) DisposeConnection(previous);

        var candidates = FindCandidates();
        if (!string.IsNullOrWhiteSpace(candidateId))
            candidates = candidates.Where(c => CandidateIdOf(c.Device) == candidateId).ToList();

        if (candidates.Count == 0)
            throw new IOException("No compatible Mirabox/Ajazz deck found. Check USB and retry.");

        bool anyOpened = false;
        Exception? lastError = null;

        foreach (var (device, spec) in candidates)
        {
            if (!device.TryOpen(out HidStream stream)) continue;
            anyOpened = true;

            int maxOut = SafeReportLength(() => device.GetMaxOutputReportLength(), spec.PacketSize + 1);
            int maxIn = SafeReportLength(() => device.GetMaxInputReportLength(), spec.PacketSize + 1);
            var deckSpec = spec.ToDeckSpec(CandidateIdOf(device));
            var connection = new Connection(spec, deckSpec, stream, maxOut, maxIn);
            connection.Protocol = new MirajazzProtocol(spec, packet => WritePacket(connection, packet));

            try
            {
                stream.ReadTimeout = 250;
                stream.WriteTimeout = 2000;
                connection.Protocol.Wake();
                connection.Protocol.SetBrightness(70);

                Connection? displaced;
                lock (sync)
                {
                    if (disposed)
                    {
                        DisposeConnection(connection);
                        throw new ObjectDisposedException(nameof(MirajazzDeck));
                    }
                    displaced = current;
                    current = connection;
                }
                if (displaced != null) DisposeConnection(displaced);

                StartReadLoop(connection, onEvent, onLost);
                return;
            }
            catch (Exception ex) when (ex is IOException or TimeoutException or UnauthorizedAccessException)
            {
                lastError = ex;
                DisposeConnection(connection);
            }
        }

        if (!anyOpened)
            throw new IOException("Mirabox/Ajazz deck is busy or unavailable. Close vendor stream software and retry.");

        throw lastError ?? new IOException("Failed to initialize Mirabox/Ajazz deck.");
    }

    public void SetBrightness(int percent)
    {
        Connection? conn;
        lock (sync) conn = current;
        if (conn == null) return;

        try
        {
            conn.Protocol.SetBrightness(percent);
        }
        catch (Exception ex) when (ex is IOException or ObjectDisposedException or TimeoutException) { }
    }

    public bool SetKeyRgba(int index, byte[] rgba, int width, int height)
    {
        Connection? conn;
        lock (sync) conn = current;
        if (conn == null || index < 0 || index >= conn.Spec.KeyCount) return false;
        if (rgba == null || width <= 0 || height <= 0 || (long)width * height * 4 > rgba.Length) return false;

        try
        {
            byte[] jpeg = EncodeRgbaToJpeg(rgba, width, height, conn.Spec.KeyPixels, conn.Spec.Rotation);
            lock (conn.WriteLock)
            {
                if (conn.Stop.IsCancellationRequested) return false;
                conn.Protocol.UploadKeyImage(index, jpeg);
            }
            return true;
        }
        catch (Exception ex) when (ex is IOException or ObjectDisposedException or TimeoutException)
        {
            return false;
        }
    }

    public void Disconnect()
    {
        Connection? previous;
        lock (sync)
        {
            previous = current;
            current = null;
        }
        if (previous != null) DisposeConnection(previous);
    }

    public void Dispose()
    {
        lock (sync) disposed = true;
        Disconnect();
    }

    private void StartReadLoop(Connection conn, Action<DeckEvent> onEvent, Action<string> onLost)
    {
        Task.Factory.StartNew(() =>
        {
            int bufferSize = Math.Clamp(conn.InputReportLength, 64, Math.Max(64, conn.Spec.PacketSize + 1));
            var buffer = new byte[bufferSize];
            bool lost = false;

            while (!conn.Stop.IsCancellationRequested)
            {
                int read;
                try
                {
                    read = conn.Stream.Read(buffer, 0, buffer.Length);
                }
                catch (TimeoutException)
                {
                    continue;
                }
                catch (Exception ex) when (ex is IOException or ObjectDisposedException)
                {
                    lost = !conn.Stop.IsCancellationRequested;
                    break;
                }

                if (read <= 0)
                {
                    lost = !conn.Stop.IsCancellationRequested;
                    break;
                }

                var deckEvent = conn.Protocol.ParseInputReport(buffer.AsSpan(0, read));
                if (deckEvent != null && !conn.Stop.IsCancellationRequested)
                    onEvent(deckEvent);
            }

            if (lost && DisconnectIfCurrent(conn))
                onLost($"{conn.Spec.Name} disconnected. Reconnect manually.");
        }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
    }

    private bool DisconnectIfCurrent(Connection conn)
    {
        bool wasCurrent;
        lock (sync)
        {
            wasCurrent = ReferenceEquals(current, conn);
            if (wasCurrent) current = null;
        }
        if (wasCurrent) DisposeConnection(conn);
        return wasCurrent;
    }

    private static void DisposeConnection(Connection conn)
    {
        try { conn.Stop.Cancel(); } catch { }
        try { conn.Stream.Dispose(); } catch { }
        try { conn.Stop.Dispose(); } catch { }
    }

    private static void WritePacket(Connection conn, byte[] packet)
    {
        lock (conn.WriteLock)
        {
            if (conn.Stop.IsCancellationRequested)
                throw new ObjectDisposedException(nameof(MirajazzDeck));

            byte[] report = packet;
            if (conn.OutputReportLength > packet.Length)
            {
                report = new byte[conn.OutputReportLength];
                Buffer.BlockCopy(packet, 0, report, 0, packet.Length);
            }
            conn.Stream.Write(report);
        }
    }

    private static List<(HidDevice Device, MirajazzDeckSpec Spec)> FindCandidates()
    {
        List<(HidDevice Device, MirajazzDeckSpec Spec)> matches = [];
        foreach (var device in DeviceList.Local.GetHidDevices())
        {
            if (!KnownDevices.TryGetValue((device.VendorID, device.ProductID), out var spec))
                continue;

            int maxOut = SafeReportLength(() => device.GetMaxOutputReportLength(), 0);
            if (maxOut < spec.PacketSize) continue;
            matches.Add((device, spec));
        }
        return matches;
    }

    private static int SafeReportLength(Func<int> getter, int fallback)
    {
        try
        {
            int length = getter();
            return length > 0 ? length : fallback;
        }
        catch
        {
            return fallback;
        }
    }

    private static string CandidateIdOf(HidDevice d) =>
        $"mirajazz:{d.VendorID:X4}:{d.ProductID:X4}:{ControllerReports.Id(FamilyName, d.DevicePath)[..8]}";

    internal static byte[] EncodeRgbaToJpeg(byte[] rgba, int width, int height, int targetPixels, int rotationDegrees)
    {
        ArgumentNullException.ThrowIfNull(rgba);
        if (width <= 0) throw new ArgumentOutOfRangeException(nameof(width));
        if (height <= 0) throw new ArgumentOutOfRangeException(nameof(height));
        if (targetPixels <= 0) throw new ArgumentOutOfRangeException(nameof(targetPixels));
        int required = checked(width * height * 4);
        if (rgba.Length < required)
            throw new ArgumentException($"Expected at least {required} RGBA bytes, got {rgba.Length}.", nameof(rgba));

        using var source = new Bitmap(width, height, PixelFormat.Format32bppArgb);
        var rect = new Rectangle(0, 0, width, height);
        var data = source.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try
        {
            int stride = data.Stride;
            byte[] bgraRow = new byte[width * 4];
            for (int y = 0; y < height; y++)
            {
                int srcRow = y * width * 4;
                for (int x = 0; x < width; x++)
                {
                    int i = x * 4;
                    int s = srcRow + i;
                    bgraRow[i] = rgba[s + 2];     // B
                    bgraRow[i + 1] = rgba[s + 1]; // G
                    bgraRow[i + 2] = rgba[s];     // R
                    bgraRow[i + 3] = rgba[s + 3]; // A
                }
                Marshal.Copy(bgraRow, 0, IntPtr.Add(data.Scan0, y * stride), bgraRow.Length);
            }
        }
        finally
        {
            source.UnlockBits(data);
        }

        using var target = new Bitmap(targetPixels, targetPixels, PixelFormat.Format24bppRgb);
        using (var graphics = Graphics.FromImage(target))
        {
            graphics.Clear(Color.Black);
            graphics.CompositingQuality = CompositingQuality.HighQuality;
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            graphics.SmoothingMode = SmoothingMode.HighQuality;
            graphics.DrawImage(source, 0, 0, targetPixels, targetPixels);
        }

        int normalizedRotation = ((rotationDegrees % 360) + 360) % 360;
        RotateFlipType flip = normalizedRotation switch
        {
            90 => RotateFlipType.Rotate90FlipNone,
            180 => RotateFlipType.Rotate180FlipNone,
            270 => RotateFlipType.Rotate270FlipNone,
            _ => RotateFlipType.RotateNoneFlipNone
        };
        if (flip != RotateFlipType.RotateNoneFlipNone)
            target.RotateFlip(flip);

        var jpegCodec = ImageCodecInfo.GetImageEncoders()
            .FirstOrDefault(c => c.FormatID == ImageFormat.Jpeg.Guid);

        using var ms = new MemoryStream();
        if (jpegCodec != null)
        {
            using var encoderParams = new EncoderParameters(1);
            using var qualityParam = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 85L);
            encoderParams.Param[0] = qualityParam;
            target.Save(ms, jpegCodec, encoderParams);
        }
        else
        {
            target.Save(ms, ImageFormat.Jpeg);
        }
        return ms.ToArray();
    }
}

internal sealed class MirajazzProtocol
{
    public const int DefaultPacketSize = 512;
    public const int LargePacketSize = 1024;

    internal static ReadOnlySpan<byte> CrtPrefix => "CRT\0\0"u8;
    internal static ReadOnlySpan<byte> AckHeader => "ACK\0\0OK\0\0"u8;

    private readonly MirajazzDeckSpec spec;
    private readonly Action<byte[]> writePacket;

    public MirajazzProtocol(MirajazzDeckSpec spec, Action<byte[]> writePacket)
    {
        this.spec = spec ?? throw new ArgumentNullException(nameof(spec));
        this.writePacket = writePacket ?? throw new ArgumentNullException(nameof(writePacket));
    }

    public static byte[] BuildPacket(int packetSize, ReadOnlySpan<byte> payload)
    {
        if (packetSize <= 0)
            throw new ArgumentOutOfRangeException(nameof(packetSize), "Packet size must be positive.");

        var packet = new byte[packetSize + 1];
        packet[0] = 0x00; // HID Report ID 0
        if (!payload.IsEmpty)
            payload[..Math.Min(payload.Length, packetSize)].CopyTo(packet.AsSpan(1));
        return packet;
    }

    public static byte[] BuildCrtCommand(string command, ReadOnlySpan<byte> args = default)
    {
        if (string.IsNullOrWhiteSpace(command))
            throw new ArgumentException("CRT command must not be empty.", nameof(command));

        int cmdLen = Encoding.ASCII.GetByteCount(command);
        var payload = new byte[CrtPrefix.Length + cmdLen + args.Length];
        CrtPrefix.CopyTo(payload);
        Encoding.ASCII.GetBytes(command, payload.AsSpan(CrtPrefix.Length, cmdLen));
        if (!args.IsEmpty)
            args.CopyTo(payload.AsSpan(CrtPrefix.Length + cmdLen));
        return payload;
    }

    public void Wake() => SendCrt("DIS");

    public void KeepAlive() => SendCrt("HAN");

    public void SetBrightness(int percent)
    {
        byte clamped = (byte)Math.Clamp(percent, 0, 100);
        SendCrt("LIG", [0x00, 0x00, clamped]);
    }

    public void ClearAll() => SendCrt("CLE", [0x00, 0x00, 0x00, 0xFF]);

    public void ClearKey(int keyIndex)
    {
        if (keyIndex < 0 || keyIndex >= spec.KeyCount)
            throw new ArgumentOutOfRangeException(nameof(keyIndex));
        SendCrt("CLE", [0x00, 0x00, 0x00, (byte)(keyIndex + 1)]);
    }

    public void Refresh() => SendCrt("STP");

    public void UploadKeyImage(int keyIndex, byte[] jpegBytes)
    {
        if (keyIndex < 0 || keyIndex >= spec.KeyCount)
            throw new ArgumentOutOfRangeException(nameof(keyIndex), $"Key index must be between 0 and {spec.KeyCount - 1}.");
        ArgumentNullException.ThrowIfNull(jpegBytes);
        if (jpegBytes.Length == 0)
            throw new ArgumentException("JPEG image payload must not be empty.", nameof(jpegBytes));

        Span<byte> batArgs = stackalloc byte[5];
        BinaryPrimitives.WriteUInt32BigEndian(batArgs[..4], (uint)jpegBytes.Length);
        batArgs[4] = (byte)(keyIndex + 1); // 1-based hardware key index

        SendCrt("BAT", batArgs);

        int offset = 0;
        while (offset < jpegBytes.Length)
        {
            int count = Math.Min(spec.PacketSize, jpegBytes.Length - offset);
            writePacket(BuildPacket(spec.PacketSize, jpegBytes.AsSpan(offset, count)));
            offset += count;
        }

        Refresh();
    }

    public DeckEvent? ParseInputReport(ReadOnlySpan<byte> report)
    {
        if (report.Length < AckHeader.Length + 1)
            return null;

        ReadOnlySpan<byte> payload = report;
        if (payload[0] == 0x00 && payload.Length >= AckHeader.Length + 2 && payload.Slice(1, AckHeader.Length).SequenceEqual(AckHeader))
        {
            payload = payload[1..];
        }
        else if (!payload[..AckHeader.Length].SequenceEqual(AckHeader))
        {
            return null;
        }

        byte code = payload[9];
        if (code == 0x00)
            return null;

        bool down = spec.ProtocolVersion >= 3
            ? (payload.Length > 10 && payload[10] != 0x00)
            : true;

        // LCD key presses (1-based key codes 0x01..KeyCount).
        if (code >= 1 && code <= spec.KeyCount)
            return new DeckEvent("key", code - 1, Down: down);

        // Rotary encoder twists and clicks (AKP03/N3 3-dial and AKP05/N4 4-dial families).
        if (spec.DialCount > 0 && TryDecodeDialEvent(code, down, out var dialEvent))
            return dialEvent;

        // Physical side/bottom buttons (e.g. AKP03/N3 0x25/0x30/0x31, or M18/N1 sequential buttons).
        if (spec.SideButtonCount > 0 && TryDecodeSideButton(code, down, out var buttonEvent))
            return buttonEvent;

        return null;
    }

    private bool TryDecodeDialEvent(byte code, bool down, out DeckEvent? result)
    {
        result = null;

        if (spec.DialCount >= 4)
        {
            // AKP05 / Mirabox N4 / VSDinside N4 / Soomfon CN003 / SS-552 / MSD-Pro (4 encoders)
            (int dialIndex, int delta)? twist = code switch
            {
                0xA0 => (0, -1),
                0xA1 => (0, 1),
                0x50 => (1, -1),
                0x51 => (1, 1),
                0x90 => (2, -1),
                0x91 => (2, 1),
                0x70 => (3, -1),
                0x71 => (3, 1),
                _ => null
            };
            if (twist is { } t && t.dialIndex < spec.DialCount)
            {
                result = new DeckEvent("dial", t.dialIndex, Down: true, Delta: t.delta);
                return true;
            }

            int pressIndex = code switch
            {
                0x37 => 0,
                0x35 => 1,
                0x33 => 2,
                0x36 => 3,
                _ => -1
            };
            if (pressIndex >= 0 && pressIndex < spec.DialCount)
            {
                result = new DeckEvent("dialPress", pressIndex, Down: down);
                return true;
            }
            return false;
        }

        if (spec.DialCount == 3)
        {
            // AKP03 / Mirabox N3 / Soomfon SE / Redragon SS-551 / Mars Gaming MSD-TWO / TreasLin N3 (3 encoders)
            (int dialIndex, int delta)? twist = code switch
            {
                0x90 => (0, -1),
                0x91 => (0, 1),
                0x50 => (1, -1),
                0x51 => (1, 1),
                0x60 => (2, -1),
                0x61 => (2, 1),
                _ => null
            };
            if (twist is { } t)
            {
                result = new DeckEvent("dial", t.dialIndex, Down: true, Delta: t.delta);
                return true;
            }

            int pressIndex = code switch
            {
                0x33 => 0,
                0x34 => 1,
                0x35 => 2,
                _ => -1
            };
            if (pressIndex >= 0)
            {
                result = new DeckEvent("dialPress", pressIndex, Down: down);
                return true;
            }
            return false;
        }

        // Generic 1-2 dial decks.
        (int dialIndex, int delta)? genericTwist = code switch
        {
            0x50 => (0, -1),
            0x51 => (0, 1),
            0x60 => (1, -1),
            0x61 => (1, 1),
            _ => null
        };
        if (genericTwist is { } gt && gt.dialIndex < spec.DialCount)
        {
            result = new DeckEvent("dial", gt.dialIndex, Down: true, Delta: gt.delta);
            return true;
        }

        int genericPress = code switch
        {
            0x33 => 0,
            0x34 => 1,
            _ => -1
        };
        if (genericPress >= 0 && genericPress < spec.DialCount)
        {
            result = new DeckEvent("dialPress", genericPress, Down: down);
            return true;
        }

        return false;
    }

    private bool TryDecodeSideButton(byte code, bool down, out DeckEvent? result)
    {
        result = null;
        int buttonIndex = code switch
        {
            0x25 => 0,
            0x30 => 1,
            0x31 => 2,
            _ => code > spec.KeyCount && code <= spec.KeyCount + spec.SideButtonCount
                ? code - spec.KeyCount - 1
                : -1
        };
        if (buttonIndex >= 0 && buttonIndex < spec.SideButtonCount)
        {
            result = new DeckEvent("button", buttonIndex, Down: down);
            return true;
        }
        return false;
    }

    private void SendCrt(string command, ReadOnlySpan<byte> args = default)
    {
        var payload = BuildCrtCommand(command, args);
        writePacket(BuildPacket(spec.PacketSize, payload));
    }
}

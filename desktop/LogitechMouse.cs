using System.Buffers.Binary;
using System.Diagnostics;
using HidSharp;

namespace Decksmith;

internal sealed record LogitechReading(int? Battery, int? Dpi, bool CanSetDpi);

// No discovery on construction. Each operation borrows a shared HID handle briefly.
internal sealed class LogitechMouse : IDisposable
{
    private sealed class Connection
    {
        public CancellationTokenSource Stop { get; } = new();
        public HidDevice? Device { get; set; }
        public uint Unit { get; set; }
    }

    private readonly object sync = new();
    private readonly SemaphoreSlim serial = new(1, 1);
    private Connection? current;
    private bool disposed;

    public bool Connected { get { lock (sync) return current?.Device != null; } }

    public Task<LogitechReading> ConnectAsync(CancellationToken token = default)
    {
        lock (sync)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            Disconnect();
            current = new();
            return ExecuteAsync(current, null, token);
        }
    }

    public Task<LogitechReading> ReadAsync(CancellationToken token = default) => Run(null, token);

    public Task<LogitechReading> SetDpiAsync(int dpi, CancellationToken token = default) => Run(dpi, token);

    private Task<LogitechReading> Run(int? dpi, CancellationToken token)
    {
        lock (sync)
        {
            if (current?.Device == null)
                throw new InvalidOperationException("Connect your G502 X LIGHTSPEED in Devices first.");
            return ExecuteAsync(current, dpi, token);
        }
    }

    private async Task<LogitechReading> ExecuteAsync(Connection connection, int? dpi, CancellationToken caller)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(connection.Stop.Token, caller);
        var token = linked.Token;
        await serial.WaitAsync(token).ConfigureAwait(false);
        try
        {
            return await Task.Run(() =>
            {
                var device = connection.Device ?? FindDevice(token);
                token.ThrowIfCancellationRequested();
                if (!device.TryOpen(out HidStream stream))
                    throw new IOException("G502 X LIGHTSPEED is busy or unavailable. Close other mouse utilities and reconnect.");
                using (stream)
                {
                    stream.WriteTimeout = 400;
                    var protocol = new LogitechProtocol(device.ProductID == 0xc547 ? (byte)1 : (byte)0xff,
                        request => stream.Write(request, 0, request.Length),
                        (buffer, timeout) =>
                        {
                            stream.ReadTimeout = timeout;
                            return stream.Read(buffer, 0, buffer.Length);
                        });
                    var reading = protocol.Query(connection.Unit, dpi, token);
                    lock (sync)
                    {
                        token.ThrowIfCancellationRequested();
                        connection.Unit = protocol.Unit;
                        connection.Device = device;
                    }
                    return reading;
                }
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

    private static HidDevice FindDevice(CancellationToken token)
    {
        HidDevice? found = null;
        foreach (var device in DeviceList.Local.GetHidDevices(0x046d))
        {
            token.ThrowIfCancellationRequested();
            if (device.ProductID is not (0xc547 or 0xc098)) continue;
            if (device.GetMaxInputReportLength() != 20 || device.GetMaxOutputReportLength() != 20) continue;
            var descriptor = device.GetReportDescriptor();
            if (!descriptor.InputReports.Any(r => r.ReportID == 0x11) ||
                !descriptor.OutputReports.Any(r => r.ReportID == 0x11)) continue;
            if (found != null)
                throw new IOException("More than one compatible Logitech interface was found. Connect just one receiver or cable.");
            found = device;
        }
        return found ?? throw new IOException("G502 X LIGHTSPEED not found. Check the USB cable or original receiver.");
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
    private static readonly int[] Presets = [800, 1200, 1600, 2400];
    private int softwareId = Random.Shared.Next(15);
    public uint Unit { get; private set; }

    public LogitechReading Query(uint expectedUnit, int? requestedDpi, CancellationToken token)
    {
        if (requestedDpi is int value && !Presets.Contains(value))
            throw new ArgumentOutOfRangeException(nameof(requestedDpi), "Choose 800, 1200, 1600 or 2400 DPI.");

        Unit = VerifyIdentity(expectedUnit, token);
        var batteryIndex = Feature(0x1004, token);
        var dpiIndex = Feature(0x2201, token);
        int? battery = null;
        if (batteryIndex != 0)
        {
            var percent = Request(batteryIndex, 1, token)[0];
            if (percent <= 100) battery = percent;
        }

        int? dpi = dpiIndex == 0 ? null : ReadDpi(dpiIndex, token);
        if (battery == null && dpi == null)
            throw new IOException("This mouse did not report a usable battery level or DPI.");
        var modeIndex = dpi.HasValue ? Feature(0x8100, token) : (byte)0;
        bool canSet = modeIndex != 0 && Request(modeIndex, 2, token)[0] == 2 &&
            SupportsPresets(Request(dpiIndex, 1, token, 0));

        if (requestedDpi is int target)
        {
            if (!canSet)
                throw new InvalidOperationException("DPI is read-only. The mouse must already be in host mode and support the presets.");
            // Check the same mouse and live mode again before the only mutating command.
            VerifyIdentity(Unit, token);
            if (Feature(0x2201, token) != dpiIndex || Feature(0x8100, token) != modeIndex ||
                Request(modeIndex, 2, token)[0] != 2)
                throw new IOException("Mouse features or mode changed. Reconnect the mouse.");
            Request(dpiIndex, 3, token, 0, (byte)(target >> 8), (byte)target);
            dpi = ReadDpi(dpiIndex, token);
            if (dpi != target) throw new IOException("The mouse did not confirm the requested DPI.");
        }
        return new(battery, dpi, canSet);
    }

    private uint VerifyIdentity(uint expected, CancellationToken token)
    {
        var index = Feature(0x0003, token);
        if (index == 0) throw new IOException("Cannot identify the mouse. Wake it and reconnect.");
        var identity = Request(index, 0, token);
        uint unit = BinaryPrimitives.ReadUInt32BigEndian(identity.AsSpan(1));
        bool matched = false;
        for (int i = 7; i <= 11; i += 2)
        {
            int model = Word(identity, i);
            matched |= model == 0x409f || (slot == 0xff && model == 0xc098);
        }
        if (!matched || unit is 0 or uint.MaxValue || (expected != 0 && expected != unit))
            throw new IOException("The connected device did not match the G502 X LIGHTSPEED. Check the receiver and reconnect.");
        return unit;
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

    // Sensor zero can advertise a discrete list or a minimum, encoded step and maximum.
    private static bool SupportsPresets(byte[] data)
    {
        if (data[0] != 0) return false;
        List<int> values = [];
        for (int i = 1; i < 15 && Word(data, i) != 0; i += 2)
            values.Add(Word(data, i));
        if (values is [int min, > 0xe000, int max] && min < max && max < 0xe000)
            return Presets.All(p => p >= min && p <= max && (p - min) % (values[1] - 0xe000) == 0);
        return values.All(v => v < 0xe000) && Presets.All(values.Contains);
    }

    private byte Feature(ushort id, CancellationToken token)
    {
        byte index = Request(0, 0, token, (byte)(id >> 8), (byte)id)[0];
        return index == 0xff ? (byte)0 : index;
    }

    private byte[] Request(byte index, int function, CancellationToken token, params byte[] args)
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
        while (timer.ElapsedMilliseconds < 500)
        {
            token.ThrowIfCancellationRequested();
            int count;
            try { count = receive(reply, Math.Max(1, 500 - (int)timer.ElapsedMilliseconds)); }
            catch (TimeoutException) { break; }
            if (count != 20 || reply[0] != 0x11 || reply[1] != slot) continue;
            if (reply[2] == index && reply[3] == packet[3]) return reply[4..];
            if (reply[2] == 0xff && reply[3] == index && reply[4] == packet[3] && reply[5] != 8)
                throw new IOException($"G502 X LIGHTSPEED rejected the request (HID++ {reply[5]:X2}).");
        }
        token.ThrowIfCancellationRequested();
        throw new TimeoutException("G502 X LIGHTSPEED did not respond. Wake the mouse and reconnect.");
    }
}

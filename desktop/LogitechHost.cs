using System.Buffers.Binary;
using System.Diagnostics;
using HidSharp;

namespace Decksmith;

// Background HID++ 2.0 0x1b04 (REPROG_CONTROLS_V4) live button divert listener for Host Mode.
internal sealed class LogitechHostListener : IDisposable
{
    private readonly object lifecycleLock = new();
    private CancellationTokenSource? cts;
    private Task? loopTask;
    private bool disposed;

    // Never divert primary mouse clicks so the user cannot lose pointer control.
    public static bool IsProtectedCid(ushort cid) => cid is 0x0050 or 0x0051;

    // 0x1b04 Function 3 (setCidReporting):
    // byte 0..1: big-endian CID
    // byte 2: flags (bit 0 = divert, bit 1 = dvalid, bit 2 = persist=0, bit 3 = pvalid=0)
    //   divert=true  -> 0x03 (divert=1 | dvalid=1, persist=0)
    //   divert=false -> 0x02 (divert=0 | dvalid=1, persist=0)
    // byte 3..4: remap CID = 0x0000
    public static byte[] BuildSetCidReportingArgs(ushort cid, bool divert) =>
    [
        (byte)(cid >> 8),
        (byte)(cid & 0xff),
        divert ? (byte)0x03 : (byte)0x02,
        0x00,
        0x00
    ];

    public static ushort[]? ParseDivertedButtonsEvent(ReadOnlySpan<byte> report, byte expectedSlot, byte rcFeatureIndex)
    {
        if (rcFeatureIndex == 0 ||
            report.Length < 12 ||
            report[0] != 0x11 ||
            report[1] != expectedSlot ||
            report[2] != rcFeatureIndex ||
            (report[3] & 0xf0) != 0x00)
        {
            return null;
        }

        List<ushort>? cids = null;
        for (int offset = 4; offset <= 10; offset += 2)
        {
            ushort cid = BinaryPrimitives.ReadUInt16BigEndian(report.Slice(offset, 2));
            if (cid == 0) break;
            cids ??= new List<ushort>(4);
            cids.Add(cid);
        }

        return cids?.ToArray() ?? [];
    }

    public static List<(ushort Cid, bool Down)> DiffPressedCids(HashSet<ushort> previous, ReadOnlySpan<ushort> current)
    {
        ArgumentNullException.ThrowIfNull(previous);

        var edges = new List<(ushort Cid, bool Down)>();
        var currentSet = new HashSet<ushort>();

        foreach (ushort cid in current)
        {
            if (cid == 0) continue;
            if (currentSet.Add(cid) && !previous.Contains(cid))
                edges.Add((cid, true));
        }

        foreach (ushort cid in previous)
        {
            if (!currentSet.Contains(cid))
                edges.Add((cid, false));
        }

        previous.Clear();
        foreach (ushort cid in currentSet)
            previous.Add(cid);

        return edges;
    }

    public void SyncDivertedCids(HidDevice device, byte slot, ushort[] requestedCids, Action<ushort, bool> onEdge)
    {
        ArgumentNullException.ThrowIfNull(device);
        ArgumentNullException.ThrowIfNull(onEdge);

        ushort[] filtered = (requestedCids ?? [])
            .Where(cid => cid != 0 && !IsProtectedCid(cid))
            .Distinct()
            .ToArray();

        lock (lifecycleLock)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            StopCore();
            if (filtered.Length == 0) return;

            var nextCts = new CancellationTokenSource();
            cts = nextCts;
            loopTask = Task.Run(() => RunLoop(device, slot, filtered, onEdge, nextCts.Token));
        }
    }

    public void Stop()
    {
        lock (lifecycleLock)
        {
            StopCore();
        }
    }

    public void Dispose()
    {
        lock (lifecycleLock)
        {
            disposed = true;
            StopCore();
        }
    }

    private void StopCore()
    {
        var oldCts = cts;
        var oldTask = loopTask;
        cts = null;
        loopTask = null;

        if (oldCts != null)
        {
            try { oldCts.Cancel(); }
            catch (ObjectDisposedException) { }
        }

        if (oldTask != null)
        {
            try { oldTask.Wait(600); }
            catch (AggregateException) { }
            catch (ObjectDisposedException) { }
        }

        oldCts?.Dispose();
    }

    private static void RunLoop(HidDevice device, byte slot, ushort[] cids, Action<ushort, bool> onEdge, CancellationToken token)
    {
        if (!device.TryOpen(out HidStream stream)) return;

        using (stream)
        {
            stream.WriteTimeout = 500;
            byte rcIndex = 0;
            byte swId = (byte)Random.Shared.Next(15);
            var diverted = new List<ushort>(cids.Length);
            var pressed = new HashSet<ushort>();

            try
            {
                rcIndex = QueryFeatureIndex(stream, slot, 0x1b04, ref swId, token);
                if (rcIndex == 0) return;

                foreach (ushort cid in cids)
                {
                    token.ThrowIfCancellationRequested();
                    if (SetCidReporting(stream, slot, rcIndex, cid, divert: true, ref swId, token))
                        diverted.Add(cid);
                }

                if (diverted.Count == 0) return;

                var buffer = new byte[20];
                stream.ReadTimeout = 250;
                while (!token.IsCancellationRequested)
                {
                    int read;
                    try
                    {
                        read = stream.Read(buffer, 0, buffer.Length);
                    }
                    catch (TimeoutException)
                    {
                        continue;
                    }
                    catch (IOException)
                    {
                        break;
                    }
                    catch (ObjectDisposedException)
                    {
                        break;
                    }

                    if (read < 12) continue;
                    // Ignore software-initiated function 0 replies (non-zero software ID).
                    if ((buffer[3] & 0x0f) != 0) continue;

                    ushort[]? held = ParseDivertedButtonsEvent(buffer.AsSpan(0, read), slot, rcIndex);
                    if (held == null) continue;

                    var edges = DiffPressedCids(pressed, held);
                    foreach (var (cid, down) in edges)
                    {
                        if (IsProtectedCid(cid)) continue;
                        try { onEdge(cid, down); }
                        catch { }
                    }
                }
            }
            catch (OperationCanceledException) { }
            catch (IOException) { }
            catch (TimeoutException) { }
            finally
            {
                if (rcIndex != 0 && diverted.Count > 0)
                {
                    foreach (ushort cid in diverted)
                    {
                        try
                        {
                            SetCidReporting(stream, slot, rcIndex, cid, divert: false, ref swId, CancellationToken.None, timeoutMs: 80);
                        }
                        catch { }
                    }
                }
            }
        }
    }

    private static byte QueryFeatureIndex(HidStream stream, byte slot, ushort featureId, ref byte swId, CancellationToken token)
    {
        var reply = Transact(stream, slot, 0, 0, ref swId, token, 700,
            (byte)(featureId >> 8), (byte)(featureId & 0xff));
        if (reply == null) return 0;
        return reply[0] == 0xff ? (byte)0 : reply[0];
    }

    private static bool SetCidReporting(HidStream stream, byte slot, byte rcIndex, ushort cid, bool divert,
        ref byte swId, CancellationToken token, int timeoutMs = 500)
    {
        byte[] args = BuildSetCidReportingArgs(cid, divert);
        return Transact(stream, slot, rcIndex, 3, ref swId, token, timeoutMs, args) != null;
    }

    private static byte[]? Transact(HidStream stream, byte slot, byte featureIndex, int function,
        ref byte swId, CancellationToken token, int timeoutMs, params byte[] args)
    {
        token.ThrowIfCancellationRequested();
        var packet = new byte[20];
        packet[0] = 0x11;
        packet[1] = slot;
        packet[2] = featureIndex;
        swId = (byte)(swId % 15 + 1);
        packet[3] = (byte)((function << 4) | swId);
        args.CopyTo(packet, 4);
        stream.Write(packet, 0, packet.Length);

        var timer = Stopwatch.StartNew();
        var reply = new byte[20];
        while (timer.ElapsedMilliseconds < timeoutMs)
        {
            token.ThrowIfCancellationRequested();
            stream.ReadTimeout = Math.Max(1, timeoutMs - (int)timer.ElapsedMilliseconds);
            int count;
            try { count = stream.Read(reply, 0, reply.Length); }
            catch (TimeoutException) { return null; }

            if (count != 20 || reply[0] != 0x11 || reply[1] != slot) continue;
            if (reply[2] == featureIndex && reply[3] == packet[3]) return reply[4..];
            if (reply[2] == 0xff && reply[3] == featureIndex && reply[4] == packet[3] && reply[5] != 8)
                return null;
        }
        return null;
    }
}

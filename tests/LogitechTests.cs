using System.Text;
using Decksmith;

public sealed class LogitechTests
{
    // Deliberately arbitrary feature indices to catch assumptions about a firmware revision.
    private sealed class Mouse
    {
        public byte Battery = 69;
        public byte ChargingStatus = 0;
        public byte[] DpiList = [0, 0, 100, 0xe0, 50, 0x64, 0];
        public int Dpi = 1200;
        public ushort Model = 0x4099;
        public string? Name = "G502 X PLUS";
        public byte DeviceType = 3;
        public bool ChangeUnit;
        public bool IgnoreSet;
        public bool Noise;
        public bool Reject;
        public int Writes;
        public int Requests;
        public int Identities;
        public byte Slot = 1;
        public readonly Dictionary<int, byte> Features = new()
        {
            [0x0003] = 9, [0x0005] = 4, [0x1004] = 12, [0x2201] = 5, [0x8100] = 14
        };

        private readonly Queue<byte[]> replies = new();

        public LogitechReading Query(int? dpi = null, uint expected = 0, CancellationToken token = default)
        {
            var protocol = new LogitechProtocol(Slot, Send, (buffer, _) =>
            {
                var response = replies.Dequeue();
                response.CopyTo(buffer, 0);
                return response.Length;
            });
            return protocol.Query(expected, dpi, token);
        }

        private void Send(byte[] packet)
        {
            Requests++;
            Assert.Equal(20, packet.Length);
            Assert.Equal(0x11, packet[0]);
            Assert.Equal(Slot, packet[1]);
            Assert.NotEqual(0, packet[3] & 15);
            var reply = new byte[20];
            Array.Copy(packet, reply, 4);
            if (Noise)
            {
                replies.Enqueue(new byte[4]);
                var stale = reply.ToArray();
                stale[3] ^= 1;
                replies.Enqueue(stale);
                var differentMouse = reply.ToArray();
                differentMouse[1] = 2;
                replies.Enqueue(differentMouse);
            }
            if (Noise || Reject)
            {
                var error = reply.ToArray();
                error[2] = 0xff;
                error[3] = packet[2];
                error[4] = packet[3];
                error[5] = Reject ? (byte)2 : (byte)8;
                replies.Enqueue(error);
                if (Reject) return;
            }
            switch (packet[2], packet[3] >> 4)
            {
                case (0, 0):
                    reply[4] = Features.GetValueOrDefault((packet[4] << 8) | packet[5]);
                    break;
                case (0, 1):
                    reply[4] = 4;
                    reply[5] = 2;
                    reply[6] = packet[6];
                    break;
                case (9, 0):
                    Identities++;
                    reply[8] = (byte)(ChangeUnit ? Identities : 1);
                    reply[11] = (byte)(Model >> 8);
                    reply[12] = (byte)Model;
                    break;
                case (4, 0):
                    reply[4] = (byte)(Name?.Length ?? 0);
                    break;
                case (4, 1):
                    var bytes = Encoding.UTF8.GetBytes(Name ?? "");
                    int off = packet[4];
                    int len = Math.Min(16, Math.Max(0, bytes.Length - off));
                    if (len > 0) Array.Copy(bytes, off, reply, 4, len);
                    break;
                case (4, 2):
                    reply[4] = DeviceType;
                    break;
                case (12, 1):
                    reply[4] = Battery;
                    reply[6] = ChargingStatus;
                    break;
                case (13, 0):
                    reply[4] = Battery;
                    reply[6] = ChargingStatus;
                    break;
                case (5, 1):
                    DpiList.CopyTo(reply, 4);
                    break;
                case (5, 2):
                    reply[5] = (byte)(Dpi >> 8);
                    reply[6] = (byte)Dpi;
                    reply[7] = 0x03;
                    reply[8] = 0x20;
                    break;
                case (5, 3):
                    Writes++;
                    Assert.Equal(0, packet[4]);
                    Assert.All(packet[7..], b => Assert.Equal(0, b));
                    if (!IgnoreSet) Dpi = (packet[5] << 8) | packet[6];
                    break;
                default:
                    throw new Exception("Unexpected HID++ command");
            }
            replies.Enqueue(reply);
        }
    }

    [Fact]
    public void DiscoveryAndRefreshOnlyReadAndIgnoreOtherClients()
    {
        var mouse = new Mouse { Noise = true };
        Assert.Equal(new LogitechReading(69, 1200, true, "G502 X PLUS", false), mouse.Query());
        mouse.Battery = 255;
        mouse.ChargingStatus = 1;
        mouse.Dpi = 0;
        Assert.Equal(new LogitechReading(null, 800, true, "G502 X PLUS", true), mouse.Query(expected: 1));
        Assert.Equal(0, mouse.Writes);
    }

    [Fact]
    public void BatteryStillWorksWithoutDpiAndSupportsLegacyBatteryFeature()
    {
        var mouse = new Mouse();
        mouse.Features.Remove(0x2201);
        Assert.Equal(new LogitechReading(69, null, false, "G502 X PLUS", false), mouse.Query());
        Assert.Throws<InvalidOperationException>(() => mouse.Query(800));
        Assert.Equal(0, mouse.Writes);

        mouse.Features.Remove(0x1004);
        mouse.Features[0x1000] = 13;
        mouse.ChargingStatus = 1;
        Assert.Equal(new LogitechReading(69, null, false, "G502 X PLUS", true), mouse.Query());
    }

    [Theory]
    [InlineData(400)]
    [InlineData(800)]
    [InlineData(1200)]
    [InlineData(1600)]
    [InlineData(2400)]
    [InlineData(3200)]
    public void ExplicitPresetWorksOverReceiverOrUsbAndVerifiesReadback(int dpi)
    {
        var mouse = new Mouse { Slot = 0xff, Model = 0xc095 };
        Assert.Equal(new LogitechReading(69, dpi, true, "G502 X PLUS", false), mouse.Query(dpi, expected: 1));
        Assert.Equal(2, mouse.Identities);
        Assert.Equal(1, mouse.Writes);
    }

    [Fact]
    public void DiscreteListOnlyAllowsSupportedPresets()
    {
        var mouse = new Mouse { DpiList = [0, 3, 32, 4, 176, 6, 64, 9, 96] };
        Assert.True(mouse.Query().CanSetDpi);
        Assert.Equal(1600, mouse.Query(1600).Dpi);
        Assert.Throws<InvalidOperationException>(() => mouse.Query(3200));
        mouse.DpiList = [0, 0, 100, 0xe0, 75, 0x64, 0];
        Assert.Throws<InvalidOperationException>(() => mouse.Query(800));
        Assert.Equal(1, mouse.Writes);
    }

    [Fact]
    public void RejectsNonMouseHidppDevicesAndUnknownModels()
    {
        var keyboard = new Mouse { DeviceType = 0, Name = "MX Keys" };
        Assert.Throws<IOException>(() => keyboard.Query());

        var unknown = new Mouse { Model = 0xc098 };
        unknown.Features.Remove(0x0005);
        Assert.Throws<IOException>(() => unknown.Query(800));
        Assert.Equal(0, unknown.Writes);
    }

    [Fact]
    public void RejectsChangedUnit()
    {
        var mouse = new Mouse { ChangeUnit = true };
        Assert.Throws<IOException>(() => mouse.Query(800));
        Assert.Equal(0, mouse.Writes);
        Assert.Throws<IOException>(() => new Mouse().Query(800, expected: 10));
    }

    [Fact]
    public void NeverClaimsAnUnconfirmedChange()
    {
        Assert.Throws<IOException>(() => new Mouse { IgnoreSet = true }.Query(1600));
        Assert.Throws<IOException>(() => new Mouse { Reject = true }.Query(1600));
    }

    [Fact]
    public void CancellationAndInvalidPresetsSendNothing()
    {
        var mouse = new Mouse();
        Assert.Throws<OperationCanceledException>(() => mouse.Query(800, token: new CancellationToken(true)));
        Assert.Throws<ArgumentOutOfRangeException>(() => mouse.Query(50));
        Assert.Throws<ArgumentOutOfRangeException>(() => mouse.Query(40000));
        Assert.Equal(0, mouse.Requests);
    }

    [Fact]
    public void VoltageBatteryCurveMapsStandardLiIonRange()
    {
        Assert.Equal(100, LogitechProtocol.VoltageToPercent(4200));
        Assert.Equal(50, LogitechProtocol.VoltageToPercent(3811));
        Assert.Equal(0, LogitechProtocol.VoltageToPercent(3400));
    }

    [Fact]
    public void OptionsPlusSmartShiftScrollAndEasySwitchWorkEndToEnd()
    {
        byte wheelMode = 2; // Ratchet
        byte threshold = 15;
        byte hiresMode = 0; // Not inverted
        byte thumbFlags = 0;
        byte activeHost = 0; // Host 1
        byte extRateIdx = 4; // 2000 Hz
        var replies = new Queue<byte[]>();

        void Send(byte[] pkt)
        {
            var r = new byte[20];
            Array.Copy(pkt, r, 4);
            switch (pkt[2], pkt[3] >> 4)
            {
                case (0, 0):
                    r[4] = ((pkt[4] << 8) | pkt[5]) switch
                    {
                        0x0003 => 1,
                        0x0005 => 2,
                        0x1001 => 3,
                        0x2201 => 4,
                        0x2111 => 5,
                        0x2121 => 6,
                        0x2150 => 7,
                        0x1814 => 8,
                        0x8061 => 9,
                        0x1b04 => 10,
                        _ => 0
                    };
                    break;
                case (1, 0): r[4] = 1; r[8] = 7; break; // 1 entity, Unit=7
                case (1, 1): r[4] = 0; r[5] = (byte)'M'; r[6] = (byte)'X'; r[7] = (byte)'M'; r[8] = 1; r[9] = 2; break;
                case (2, 0): r[4] = 12; break;
                case (2, 1): Encoding.UTF8.GetBytes("MX Master 3S").CopyTo(r, 4); break;
                case (2, 2): r[4] = 3; break; // Mouse
                case (3, 0): r[4] = 0x0f; r[5] = 0x52; r[6] = 0x00; break; // 3922 mV = 70%
                case (4, 1): new byte[] { 0, 0, 200, 0xe0, 50, 0x1f, 0x40 }.CopyTo(r, 4); break; // 200..8000 step 50
                case (4, 2): r[5] = 0x03; r[6] = 0xe8; break; // 1000 DPI
                case (5, 0): r[4] = 1; r[5] = 15; r[6] = 50; break; // SmartShift Enhanced caps (torque supported)
                case (5, 1): r[4] = wheelMode; r[5] = threshold; r[6] = 50; break;
                case (5, 2): wheelMode = pkt[4]; threshold = pkt[5]; break;
                case (6, 0): r[4] = 8; r[5] = 0x04; break; // HiRes wheel hasInvert
                case (6, 1): r[4] = hiresMode; break;
                case (6, 2): hiresMode = pkt[4]; break;
                case (7, 0): r[6] = 0x02; break; // Thumb wheel hasInvert
                case (7, 1): r[4] = 0; r[5] = thumbFlags; break;
                case (7, 2): thumbFlags = pkt[5]; break;
                case (8, 0): r[4] = 3; r[5] = activeHost; break; // 3 Easy-Switch hosts
                case (9, 0): r[4] = 0x7f; break; // 125..8000 Hz
                case (9, 2): r[4] = extRateIdx; break;
                case (9, 3): extRateIdx = pkt[4]; break;
                case (10, 0): r[4] = 2; break;
                case (10, 1):
                    ushort cid = pkt[4] == 0 ? (ushort)0x00c3 : (ushort)0x00c4;
                    r[4] = (byte)(cid >> 8); r[5] = (byte)cid;
                    break;
            }
            replies.Enqueue(r);
        }

        var proto = new LogitechProtocol(1, Send, (buf, _) => { var b = replies.Dequeue(); b.CopyTo(buf, 0); return b.Length; });
        var initial = proto.Inspect(0, "Bolt Receiver", CancellationToken.None);
        Assert.Equal("MX Master 3S", initial.Name);
        Assert.Equal(70, initial.Battery);
        Assert.Equal(2000, initial.Details?.ReportRateHz);
        Assert.True(initial.Details?.CanSetPollingRate);
        Assert.Equal("Ratchet", initial.Details?.Wheel?.SmartShiftMode);
        Assert.False(initial.Details?.Wheel?.ScrollInverted);
        Assert.False(initial.Details?.Wheel?.ThumbInverted);
        Assert.Equal(3, initial.Details?.EasySwitch?.HostCount);
        Assert.Equal(1, initial.Details?.EasySwitch?.CurrentHost);
        Assert.Contains("B1: Gesture / Thumb", initial.Details?.ExtraControls ?? []);

        var afterSs = proto.SetSmartShift(7, new("Free-spin", 255, 60), "Bolt Receiver", CancellationToken.None);
        Assert.Equal("Free-spin", afterSs.Details?.Wheel?.SmartShiftMode);
        Assert.Equal(255, afterSs.Details?.Wheel?.SmartShiftThreshold);

        var afterInv = proto.SetScrollInvert(7, true, "Bolt Receiver", CancellationToken.None);
        Assert.True(afterInv.Details?.Wheel?.ScrollInverted);

        var afterThumb = proto.SetThumbInvert(7, true, "Bolt Receiver", CancellationToken.None);
        Assert.True(afterThumb.Details?.Wheel?.ThumbInverted);

        var afterRate = proto.SetLivePollingRate(7, 4000, "Bolt Receiver", CancellationToken.None);
        Assert.Equal(4000, afterRate.Details?.ReportRateHz);
    }

    [Fact]
    public void Format5ProfileParsingAndPatchingPreserveButtonsAndCrc()
    {
        var sector = new byte[255];
        Array.Fill(sector, (byte)0xff);
        sector[0] = 2; // 500 Hz
        sector[1] = 2; // default stage #3 (1600)
        sector[2] = 0; // shift stage #1 (800)
        ushort[] dpis = [800, 1200, 1600, 2400, 3200];
        for (int i = 0; i < dpis.Length; i++)
        {
            sector[3 + i * 2] = (byte)dpis[i];
            sector[4 + i * 2] = (byte)(dpis[i] >> 8);
        }
        // Button 1 = Left click, Button 2 = G-Shift, G-Shift Button 1 = Ctrl+T, G-Shift Button 2 = Vol Up
        byte[] btn1 = [0x80, 0x01, 0x00, 0x01];
        byte[] btn2 = [0x90, 0x0a, 0x00, 0x00];
        byte[] shift1 = [0x80, 0x02, 0x01, 0x17];
        byte[] shift2 = [0x80, 0x03, 0x00, 0xe9];
        btn1.CopyTo(sector, 0x20);
        btn2.CopyTo(sector, 0x24);
        shift1.CopyTo(sector, 0x60);
        shift2.CopyTo(sector, 0x64);
        ushort crc = LogitechProtocol.Crc16Ccitt(sector.AsSpan(0, 253));
        sector[253] = (byte)(crc >> 8);
        sector[254] = (byte)crc;

        Assert.True(LogitechProtocol.VerifyCrc16(sector));
        var parsed = LogitechProtocol.ParseFormat5Profile(2, true, true, sector);
        Assert.Equal(500, parsed.ReportRateHz);
        Assert.Equal([800, 1200, 1600, 2400, 3200], parsed.DpiStages);
        Assert.Equal(2, parsed.DefaultDpiIndex);
        Assert.Equal(0, parsed.ShiftDpiIndex);
        Assert.Contains("B1: Left click", parsed.Buttons);
        Assert.Contains("B2: G-Shift", parsed.Buttons);
        Assert.Contains("B1: Ctrl+T", parsed.ShiftButtons);
        Assert.Contains("B2: Vol Up", parsed.ShiftButtons);

        var patched = LogitechProtocol.PatchFormat5Profile(sector, new(2, [400, 800, 1600, 3200, 6400], 1, 0, 1000));
        Assert.True(LogitechProtocol.VerifyCrc16(patched));
        // Button bytes and tail remain completely untouched.
        Assert.True(sector.AsSpan(0x20, 220).SequenceEqual(patched.AsSpan(0x20, 220)));
        var reparsed = LogitechProtocol.ParseFormat5Profile(2, true, true, patched);
        Assert.Equal(1000, reparsed.ReportRateHz);
        Assert.Equal([400, 800, 1600, 3200, 6400], reparsed.DpiStages);
        Assert.Equal(1, reparsed.DefaultDpiIndex);
    }

    [Fact]
    public void CustomArbitraryDpiWorksWhenSensorSupportsStep()
    {
        var mouse = new Mouse();
        var reading = mouse.Query(1050);
        Assert.Equal(1050, reading.Dpi);
        Assert.Throws<InvalidOperationException>(() => mouse.Query(1025)); // Not multiple of 50
    }

    [Fact]
    public async Task DisconnectedOperationsNeverStartDiscovery()
    {
        using var adapter = new LogitechMouse();
        Assert.False(adapter.Connected);
        await Assert.ThrowsAsync<InvalidOperationException>(() => adapter.ReadAsync());
        await Assert.ThrowsAsync<InvalidOperationException>(() => adapter.SetDpiAsync(800));
        Assert.False(adapter.Connected);
    }
}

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

    [Theory]
    // Disabled & mouse clicks
    [InlineData("Disabled", new byte[] { 0x00, 0x00, 0x00, 0x00 })]
    [InlineData("Left click", new byte[] { 0x80, 0x01, 0x00, 0x01 })]
    [InlineData("Right click", new byte[] { 0x80, 0x01, 0x00, 0x02 })]
    [InlineData("Middle click", new byte[] { 0x80, 0x01, 0x00, 0x04 })]
    [InlineData("Back", new byte[] { 0x80, 0x01, 0x00, 0x08 })]
    [InlineData("Forward", new byte[] { 0x80, 0x01, 0x00, 0x10 })]
    // Logitech Special / DPI / Profile functions
    [InlineData("DPI Down", new byte[] { 0x90, 0x01, 0x00, 0x00 })]
    [InlineData("DPI Up", new byte[] { 0x90, 0x02, 0x00, 0x00 })]
    [InlineData("DPI Cycle", new byte[] { 0x90, 0x03, 0x00, 0x00 })]
    [InlineData("DPI Shift", new byte[] { 0x90, 0x04, 0x00, 0x00 })]
    [InlineData("Default DPI", new byte[] { 0x90, 0x05, 0x00, 0x00 })]
    [InlineData("Profile Up", new byte[] { 0x90, 0x06, 0x00, 0x00 })]
    [InlineData("Profile Down", new byte[] { 0x90, 0x07, 0x00, 0x00 })]
    [InlineData("Profile Cycle", new byte[] { 0x90, 0x08, 0x00, 0x00 })]
    [InlineData("G-Shift", new byte[] { 0x90, 0x0a, 0x00, 0x00 })]
    [InlineData("Tilt Left", new byte[] { 0x90, 0x10, 0x00, 0x00 })]
    [InlineData("Tilt Right", new byte[] { 0x90, 0x11, 0x00, 0x00 })]
    [InlineData("Battery Level", new byte[] { 0x90, 0x12, 0x00, 0x00 })]
    // Consumer / Media
    [InlineData("Next track", new byte[] { 0x80, 0x03, 0x00, 0xb5 })]
    [InlineData("Prev track", new byte[] { 0x80, 0x03, 0x00, 0xb6 })]
    [InlineData("Stop", new byte[] { 0x80, 0x03, 0x00, 0xb7 })]
    [InlineData("Play / Pause", new byte[] { 0x80, 0x03, 0x00, 0xcd })]
    [InlineData("Mute", new byte[] { 0x80, 0x03, 0x00, 0xe2 })]
    [InlineData("Vol Up", new byte[] { 0x80, 0x03, 0x00, 0xe9 })]
    [InlineData("Vol Down", new byte[] { 0x80, 0x03, 0x00, 0xea })]
    // Keyboard combos
    [InlineData("Ctrl+C", new byte[] { 0x80, 0x02, 0x01, 0x06 })]
    [InlineData("Ctrl+Shift+S", new byte[] { 0x80, 0x02, 0x03, 0x16 })]
    [InlineData("Alt+Tab", new byte[] { 0x80, 0x02, 0x04, 0x2b })]
    [InlineData("Win+D", new byte[] { 0x80, 0x02, 0x08, 0x07 })]
    [InlineData("F1", new byte[] { 0x80, 0x02, 0x00, 0x3a })]
    [InlineData("F12", new byte[] { 0x80, 0x02, 0x00, 0x45 })]
    [InlineData("F13", new byte[] { 0x80, 0x02, 0x00, 0x68 })]
    [InlineData("F24", new byte[] { 0x80, 0x02, 0x00, 0x73 })]
    [InlineData("Space", new byte[] { 0x80, 0x02, 0x00, 0x2c })]
    [InlineData("Esc", new byte[] { 0x80, 0x02, 0x00, 0x29 })]
    [InlineData("Enter", new byte[] { 0x80, 0x02, 0x00, 0x28 })]
    [InlineData("Backspace", new byte[] { 0x80, 0x02, 0x00, 0x2a })]
    [InlineData("0", new byte[] { 0x80, 0x02, 0x00, 0x27 })]
    [InlineData("1", new byte[] { 0x80, 0x02, 0x00, 0x1e })]
    [InlineData("9", new byte[] { 0x80, 0x02, 0x00, 0x26 })]
    [InlineData("A", new byte[] { 0x80, 0x02, 0x00, 0x04 })]
    [InlineData("Z", new byte[] { 0x80, 0x02, 0x00, 0x1d })]
    public void EncodeButtonRoundTripsLosslesslyWithDecodeButton(string action, byte[] expected)
    {
        byte[] encoded = LogitechProtocol.EncodeButton(action);
        Assert.Equal(expected, encoded);
        Assert.Equal(action, LogitechProtocol.DecodeButton(encoded));
    }

    [Theory]
    [InlineData("  dpi shift  ", "DPI Shift")]
    [InlineData("PLAY / PAUSE", "Play / Pause")]
    [InlineData("ctrl + shift + s", "Ctrl+Shift+S")]
    [InlineData("  alt+tab ", "Alt+Tab")]
    [InlineData("f24", "F24")]
    public void EncodeButtonAcceptsCaseInsensitiveAndTrimmedInputs(string input, string canonical)
    {
        byte[] encoded = LogitechProtocol.EncodeButton(input);
        Assert.Equal(canonical, LogitechProtocol.DecodeButton(encoded));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("Unknown Action")]
    [InlineData("Macro")]
    [InlineData("Key")]
    [InlineData("Ctrl+")]
    [InlineData("+C")]
    [InlineData("Ctrl++C")]
    [InlineData("A+B")]
    [InlineData("C+Ctrl")]
    [InlineData("Ctrl+Ctrl+C")]
    [InlineData("F0")]
    [InlineData("F01")]
    [InlineData("F25")]
    public void EncodeButtonRejectsInvalidActions(string invalidAction)
    {
        var ex = Assert.Throws<ArgumentException>(() => LogitechProtocol.EncodeButton(invalidAction));
        Assert.Contains(invalidAction, ex.Message);
    }

    [Fact]
    public void PatchFormat5ProfileRemapsButtonsAndDpiShiftWhilePreservingUntouchedBytes()
    {
        var sector = new byte[255];
        Array.Fill(sector, (byte)0xff);
        sector[0] = 1; // 1000 Hz
        sector[1] = 1; // default stage #2 (800)
        sector[2] = 1; // shift stage #2 (800)
        ushort[] dpis = [400, 800, 1600, 2400, 3200];
        for (int i = 0; i < dpis.Length; i++)
        {
            sector[3 + i * 2] = (byte)dpis[i];
            sector[4 + i * 2] = (byte)(dpis[i] >> 8);
        }

        // Populate existing buttons across normal and shift layers
        LogitechProtocol.EncodeButton("Left click").CopyTo(sector, 0x20 + 0 * 4);  // B1
        LogitechProtocol.EncodeButton("Right click").CopyTo(sector, 0x20 + 1 * 4); // B2
        LogitechProtocol.EncodeButton("Back").CopyTo(sector, 0x20 + 5 * 4);        // B6
        LogitechProtocol.EncodeButton("Forward").CopyTo(sector, 0x20 + 6 * 4);     // B7
        LogitechProtocol.EncodeButton("Ctrl+T").CopyTo(sector, 0x60 + 0 * 4);      // B1 shift

        // Distinctive lighting / profile metadata tail bytes (0xA0..252)
        for (int i = 0xa0; i < 253; i++)
            sector[i] = (byte)((i * 37) & 0xff);

        ushort initialCrc = LogitechProtocol.Crc16Ccitt(sector.AsSpan(0, 253));
        sector[253] = (byte)(initialCrc >> 8);
        sector[254] = (byte)initialCrc;

        var update = new OnboardProfileUpdate(
            Profile: 1,
            DpiStages: [400, 800, 1600, 2400, 3200],
            DefaultIndex: 1,
            ShiftIndex: 0,
            ReportRateHz: 1000,
            Buttons:
            [
                new OnboardButtonPatch(6, "normal", "DPI Shift"),
                new OnboardButtonPatch(7, "shift", "Mute")
            ]);

        byte[] patched = LogitechProtocol.PatchFormat5Profile(sector, update);
        Assert.True(LogitechProtocol.VerifyCrc16(patched));

        var reparsed = LogitechProtocol.ParseFormat5Profile(1, true, true, patched);
        Assert.Equal(0, reparsed.ShiftDpiIndex);
        Assert.Equal(400, reparsed.DpiStages[reparsed.ShiftDpiIndex]);
        Assert.Contains("B6: DPI Shift", reparsed.Buttons);
        Assert.Contains("B7: Mute", reparsed.ShiftButtons);

        // Untouched buttons remain intact
        Assert.Contains("B1: Left click", reparsed.Buttons);
        Assert.Contains("B2: Right click", reparsed.Buttons);
        Assert.Contains("B7: Forward", reparsed.Buttons);
        Assert.Contains("B1: Ctrl+T", reparsed.ShiftButtons);
        Assert.True(sector.AsSpan(0x20, 20).SequenceEqual(patched.AsSpan(0x20, 20))); // B1..B5 normal
        Assert.True(sector.AsSpan(0x38, 40).SequenceEqual(patched.AsSpan(0x38, 40))); // B7..B16 normal
        Assert.True(sector.AsSpan(0x60, 24).SequenceEqual(patched.AsSpan(0x60, 24))); // B1..B6 shift
        Assert.True(sector.AsSpan(0x7c, 36).SequenceEqual(patched.AsSpan(0x7c, 36))); // B8..B16 shift

        // Untouched lighting and tail bytes (0xA0..252) remain byte-for-byte identical
        Assert.True(sector.AsSpan(0xa0, 253 - 0xa0).SequenceEqual(patched.AsSpan(0xa0, 253 - 0xa0)));
    }

    [Fact]
    public void PatchFormat5ProfileRejectsInvalidButtonIndexLayerAndAction()
    {
        var sector = new byte[255];
        Array.Fill(sector, (byte)0xff);

        Assert.Throws<ArgumentOutOfRangeException>(() => LogitechProtocol.PatchFormat5Profile(
            sector, new(1, [800], 0, 0, 1000, [new(0, "normal", "DPI Shift")])));
        Assert.Throws<ArgumentOutOfRangeException>(() => LogitechProtocol.PatchFormat5Profile(
            sector, new(1, [800], 0, 0, 1000, [new(17, "shift", "Mute")])));
        Assert.Throws<ArgumentException>(() => LogitechProtocol.PatchFormat5Profile(
            sector, new(1, [800], 0, 0, 1000, [new(6, "gshift", "DPI Shift")])));
        Assert.Throws<ArgumentException>(() => LogitechProtocol.PatchFormat5Profile(
            sector, new(1, [800], 0, 0, 1000, [new(6, "normal", "Not A Real Action")])));
    }

    [Fact]
    public void UpdateOnboardProfileVerifiesButtonReadbackAndCreatesBackup()
    {
        var dir = new byte[255];
        dir[0] = 0; dir[1] = 1; dir[2] = 1; // Profile 1 enabled in sector 1

        var sector1 = new byte[255];
        Array.Fill(sector1, (byte)0xff);
        sector1[0] = 1; // 1000 Hz
        sector1[1] = 1; // default 800
        sector1[2] = 1; // shift 800
        ushort[] dpis = [400, 800, 1600, 2400, 3200];
        for (int i = 0; i < dpis.Length; i++)
        {
            sector1[3 + i * 2] = (byte)dpis[i];
            sector1[4 + i * 2] = (byte)(dpis[i] >> 8);
        }
        LogitechProtocol.EncodeButton("Left click").CopyTo(sector1, 0x20);
        LogitechProtocol.EncodeButton("Back").CopyTo(sector1, 0x20 + 5 * 4);
        ushort initCrc = LogitechProtocol.Crc16Ccitt(sector1.AsSpan(0, 253));
        sector1[253] = (byte)(initCrc >> 8);
        sector1[254] = (byte)initCrc;

        bool corruptButtonReadback = false;
        byte[]? writeBuffer = null;
        int writeOffset = 0;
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
                        0x1004 => 3,
                        0x2201 => 4,
                        0x8060 => 5,
                        0x8100 => 6,
                        _ => 0
                    };
                    break;
                case (1, 0): r[4] = 1; r[8] = 9; break;
                case (1, 1): r[4] = 0; r[5] = (byte)'M'; r[6] = (byte)'P'; r[7] = (byte)'M'; r[8] = 1; r[9] = 0; break;
                case (2, 0): r[4] = 11; break;
                case (2, 1): Encoding.UTF8.GetBytes("G502 X PLUS").CopyTo(r, 4); break;
                case (2, 2): r[4] = 3; break;
                case (3, 1): r[4] = 85; break;
                case (4, 1): new byte[] { 0, 0, 100, 0xe0, 50, 0x64, 0 }.CopyTo(r, 4); break;
                case (4, 2): r[5] = 0x03; r[6] = 0x20; break;
                case (5, 0): r[4] = 0x8b; break; // 125/250/500/1000 Hz
                case (5, 1): r[4] = 1; break;
                case (6, 0): r[5] = 5; r[7] = 1; r[9] = 13; r[11] = 0; r[12] = 255; break; // format 5, 1 profile, 13 buttons, 255 bytes
                case (6, 2): r[4] = 1; break; // Onboard memory mode
                case (6, 3): break; // Activate profile
                case (6, 4): r[4] = 0; r[5] = 1; break; // Active profile = 1
                case (6, 5):
                    int secId = (pkt[4] << 8) | pkt[5];
                    int off = (pkt[6] << 8) | pkt[7];
                    byte[] src = secId == 0 ? dir : sector1;
                    Array.Copy(src, off, r, 4, Math.Min(16, src.Length - off));
                    break;
                case (6, 6):
                    int len = (pkt[8] << 8) | pkt[9];
                    writeBuffer = new byte[len];
                    writeOffset = 0;
                    break;
                case (6, 7):
                    if (writeBuffer != null)
                    {
                        int copy = Math.Min(16, writeBuffer.Length - writeOffset);
                        Array.Copy(pkt, 4, writeBuffer, writeOffset, copy);
                        writeOffset += copy;
                    }
                    break;
                case (6, 8):
                    if (writeBuffer != null)
                    {
                        sector1 = writeBuffer.ToArray();
                        if (corruptButtonReadback)
                        {
                            // Keep header (0..12) matching and recompute CRC, but corrupt a button byte
                            sector1[0x20 + 5 * 4] = 0x00;
                            ushort badCrc = LogitechProtocol.Crc16Ccitt(sector1.AsSpan(0, 253));
                            sector1[253] = (byte)(badCrc >> 8);
                            sector1[254] = (byte)badCrc;
                        }
                    }
                    break;
            }
            replies.Enqueue(r);
        }

        var proto = new LogitechProtocol(1, Send, (buf, _) => { var b = replies.Dequeue(); b.CopyTo(buf, 0); return b.Length; });
        byte[]? backedUp = null;
        var update = new OnboardProfileUpdate(
            1, [400, 800, 1600, 2400, 3200], 1, 0, 1000,
            [new(6, "normal", "DPI Shift"), new(7, "shift", "Mute")]);

        var reading = proto.UpdateOnboardProfile(9, update, "Lightspeed Receiver", (_, raw) => backedUp = raw, CancellationToken.None);
        Assert.NotNull(backedUp);
        Assert.Equal(255, backedUp!.Length);
        var p1 = Assert.Single(reading.Details!.Profiles);
        Assert.Contains("B6: DPI Shift", p1.Buttons);
        Assert.Contains("B7: Mute", p1.ShiftButtons);
        Assert.Equal(0, p1.ShiftDpiIndex);

        corruptButtonReadback = true;
        Assert.Throws<IOException>(() =>
            proto.UpdateOnboardProfile(9, update, "Lightspeed Receiver", null, CancellationToken.None));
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
        await Assert.ThrowsAsync<InvalidOperationException>(() => adapter.SetOnboardModeAsync(true));
        await Assert.ThrowsAsync<InvalidOperationException>(() => adapter.SetRgbAsync(new("Fixed", "#ff5422", 80)));
        await Assert.ThrowsAsync<InvalidOperationException>(() => adapter.SetProfileEnabledAsync(2, false, null));
        Assert.False(adapter.Connected);
    }

    [Fact]
    public void BuildRgbEffectPayloadEncodesAllEffectsFor8071AndLegacy8070()
    {
        // Off
        byte[] off8071 = LogitechProtocol.BuildRgbEffectPayload(0, new("Off", "#ff5422", 80, 4000), isLegacy8070: false);
        byte[] off8070 = LogitechProtocol.BuildRgbEffectPayload(1, new("off", "#000000", 0, 500), isLegacy8070: true);
        Assert.Equal(new byte[] { 0, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x01 }, off8071);
        Assert.Equal(new byte[] { 1, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x01 }, off8070);

        // Fixed with brightness scaling and "Static" alias
        byte[] fixedHalf = LogitechProtocol.BuildRgbEffectPayload(0, new("Fixed", "#c86432", 50), isLegacy8070: false);
        Assert.Equal(new byte[] { 0, 0x01, 100, 50, 25, 0, 0, 0, 0, 0, 0, 0, 0, 0x01 }, fixedHalf);

        byte[] staticAlias = LogitechProtocol.BuildRgbEffectPayload(2, new("STATIC", "#FF8000", 150), isLegacy8070: true);
        Assert.Equal(new byte[] { 2, 0x01, 0xff, 0x80, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0x01 }, staticAlias);

        byte[] fixedZero = LogitechProtocol.BuildRgbEffectPayload(0, new("Fixed", "#ffffff", -10), isLegacy8070: false);
        Assert.Equal(new byte[] { 0, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x01 }, fixedZero);

        // Breathing (0x0A on 0x8071, 0x02 on 0x8070; raw RGB + speed clamped to 500..20000 + brightness)
        byte[] breath8071 = LogitechProtocol.BuildRgbEffectPayload(1, new("Breathing", "#ff5422", 75, 4000), isLegacy8070: false);
        Assert.Equal(new byte[] { 1, 0x0a, 0xff, 0x54, 0x22, 0x0f, 0xa0, 0, 75, 0, 0, 0, 0, 0x01 }, breath8071);

        byte[] breath8070 = LogitechProtocol.BuildRgbEffectPayload(0, new("breathing", "#102030", 100, 100), isLegacy8070: true);
        // 100 ms clamped to 500 ms (0x01F4)
        Assert.Equal(new byte[] { 0, 0x02, 0x10, 0x20, 0x30, 0x01, 0xf4, 0, 100, 0, 0, 0, 0, 0x01 }, breath8070);

        // Cycle (speed clamped to 20000 = 0x4E20)
        byte[] cycle8071 = LogitechProtocol.BuildRgbEffectPayload(0, new("Cycle", "#112233", 80, 99999), isLegacy8070: false);
        Assert.Equal(new byte[] { 0, 0x03, 0, 0, 0, 0, 0, 0x4e, 0x20, 80, 0, 0, 0, 0x01 }, cycle8071);

        byte[] cycle8070 = LogitechProtocol.BuildRgbEffectPayload(1, new("CYCLE", "#abcdef", 40, 2000), isLegacy8070: true);
        Assert.Equal(new byte[] { 1, 0x03, 0, 0, 0, 0, 0, 0x07, 0xd0, 40, 0, 0, 0, 0x01 }, cycle8070);
    }

    [Theory]
    [InlineData("Fixed", "")]
    [InlineData("Fixed", "#fff")]
    [InlineData("Fixed", "ff5422")]
    [InlineData("Fixed", "#gggggg")]
    [InlineData("Fixed", "#1234567")]
    [InlineData("Fixed", "red")]
    [InlineData("", "#ff5422")]
    [InlineData("Rainbow", "#ff5422")]
    [InlineData("Wave", "#112233")]
    public void BuildRgbEffectPayloadRejectsMalformedColorOrUnknownEffect(string effect, string color)
    {
        Assert.Throws<ArgumentException>(() =>
            LogitechProtocol.BuildRgbEffectPayload(0, new(effect, color, 80, 4000), isLegacy8070: false));
    }

    [Fact]
    public void SetRgbWorksAcrossZonesOn8071AndLegacy8070()
    {
        bool useLegacy = false;
        int swControlCalls = 0;
        int persistCalls = 0;
        List<byte[]> appliedPayloads = [];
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
                        0x1004 => 3,
                        0x2201 => 4,
                        0x8071 => useLegacy ? (byte)0 : (byte)7,
                        0x8070 => useLegacy ? (byte)8 : (byte)0,
                        _ => 0
                    };
                    break;
                case (1, 0): r[4] = 1; r[8] = 5; break;
                case (1, 1): r[4] = 0; r[5] = (byte)'M'; r[6] = (byte)'P'; r[7] = (byte)'M'; r[8] = 1; r[9] = 0; break;
                case (2, 0): r[4] = 11; break;
                case (2, 1): Encoding.UTF8.GetBytes("G502 X PLUS").CopyTo(r, 4); break;
                case (2, 2): r[4] = 3; break;
                case (3, 1): r[4] = 90; break;
                case (4, 1): new byte[] { 0, 0, 100, 0xe0, 50, 0x64, 0 }.CopyTo(r, 4); break;
                case (4, 2): r[5] = 0x03; r[6] = 0x20; break;
                case (7, 0): r[4] = 3; break; // 3 zones on 0x8071
                case (7, 1): appliedPayloads.Add(pkt[4..18]); break;
                case (7, 5): swControlCalls++; break;
                case (7, 7): persistCalls++; break;
                case (8, 0): r[4] = 2; break; // 2 zones on legacy 0x8070
                case (8, 1):
                    // On legacy 0x8070, Function 1 is read-only getZoneInfo and rejects writes with HID++ 05
                    r[2] = 0xff; r[3] = pkt[2]; r[4] = pkt[3]; r[5] = 0x05;
                    break;
                case (8, 3): appliedPayloads.Add(pkt[4..18]); break; // setLedEffect is Function 3 on 0x8070
            }
            replies.Enqueue(r);
        }

        var proto = new LogitechProtocol(1, Send, (buf, _) => { var b = replies.Dequeue(); b.CopyTo(buf, 0); return b.Length; });

        var initial = proto.Inspect(0, "Lightspeed Receiver", CancellationToken.None);
        Assert.NotNull(initial.Details?.Rgb);
        Assert.True(initial.Details!.Rgb!.Supported);
        Assert.Equal(3, initial.Details.Rgb.ZoneCount);

        var updated8071 = proto.SetRgb(5, new("Breathing", "#FF5422", 60, 3000), "Lightspeed Receiver", CancellationToken.None);
        Assert.Equal(1, swControlCalls);
        Assert.Equal(1, persistCalls);
        Assert.Equal(3, appliedPayloads.Count);
        for (byte z = 0; z < 3; z++)
        {
            Assert.Equal(z, appliedPayloads[z][0]);
            Assert.Equal(0x0a, appliedPayloads[z][1]);
            Assert.Equal(60, appliedPayloads[z][8]);
        }
        Assert.Equal(new MouseRgbInfo(true, 3, "Breathing", "#ff5422", 60, 3000), updated8071.Details?.Rgb);

        // Legacy 0x8070 path uses Function 3 (setLedEffect)
        useLegacy = true;
        appliedPayloads.Clear();
        swControlCalls = 0;
        persistCalls = 0;
        var updated8070 = proto.SetRgb(5, new("Static", "#0080ff", 50, 4000), "Lightspeed Receiver", CancellationToken.None);
        Assert.Equal(0, swControlCalls);
        Assert.Equal(0, persistCalls);
        Assert.Equal(2, appliedPayloads.Count);
        Assert.Equal(new byte[] { 0, 0x01, 0x00, 0x40, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0x01 }, appliedPayloads[0]);
        Assert.Equal(new byte[] { 1, 0x01, 0x00, 0x40, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0x01 }, appliedPayloads[1]);
        Assert.Equal(new MouseRgbInfo(true, 2, "Fixed", "#0080ff", 50, 4000), updated8070.Details?.Rgb);
    }

    [Fact]
    public void SetOnboardModeSwitchesBetweenOnboardAndHostAndRejectsMismatch()
    {
        byte modeByte = 1; // 1 = Onboard memory, 2 = Host software
        bool ignoreSet = false;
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
                        0x1004 => 3,
                        0x2201 => 4,
                        0x8100 => 6,
                        _ => 0
                    };
                    break;
                case (1, 0): r[4] = 1; r[8] = 11; break;
                case (1, 1): r[4] = 0; r[5] = (byte)'M'; r[6] = (byte)'P'; r[7] = (byte)'M'; r[8] = 1; r[9] = 0; break;
                case (2, 0): r[4] = 11; break;
                case (2, 1): Encoding.UTF8.GetBytes("G502 X PLUS").CopyTo(r, 4); break;
                case (2, 2): r[4] = 3; break;
                case (3, 1): r[4] = 80; break;
                case (4, 1): new byte[] { 0, 0, 100, 0xe0, 50, 0x64, 0 }.CopyTo(r, 4); break;
                case (4, 2): r[5] = 0x03; r[6] = 0x20; break;
                case (6, 0): r[5] = 5; r[7] = 0; r[9] = 13; r[11] = 0; r[12] = 0; break;
                case (6, 1):
                    if (!ignoreSet) modeByte = pkt[4];
                    break;
                case (6, 2):
                    r[4] = modeByte;
                    break;
                case (6, 4):
                    r[4] = 0; r[5] = 1;
                    break;
            }
            replies.Enqueue(r);
        }

        var proto = new LogitechProtocol(1, Send, (buf, _) => { var b = replies.Dequeue(); b.CopyTo(buf, 0); return b.Length; });

        var host = proto.SetOnboardMode(11, onboard: false, "Lightspeed Receiver", CancellationToken.None);
        Assert.Equal("Host software", host.Details?.Mode);
        Assert.Equal((byte)2, modeByte);

        var onboard = proto.SetOnboardMode(11, onboard: true, "Lightspeed Receiver", CancellationToken.None);
        Assert.Equal("Onboard memory", onboard.Details?.Mode);
        Assert.Equal((byte)1, modeByte);

        ignoreSet = true;
        var ex = Assert.Throws<IOException>(() =>
            proto.SetOnboardMode(11, onboard: false, "Lightspeed Receiver", CancellationToken.None));
        Assert.Equal("The mouse did not confirm the memory mode change.", ex.Message);
    }

    [Fact]
    public void PatchDirectorySlotEnabledUpdatesSlots2To5WithValidCrcAndProtectsProfile1()
    {
        var dir = new byte[255];
        Array.Fill(dir, (byte)0xff);
        for (int p = 1; p <= 5; p++)
        {
            int off = (p - 1) * 4;
            dir[off] = 0x00;
            dir[off + 1] = (byte)p;
            dir[off + 2] = p <= 2 ? (byte)1 : (byte)0;
            dir[off + 3] = 0x00;
        }
        ushort initCrc = LogitechProtocol.Crc16Ccitt(dir.AsSpan(0, 253));
        dir[253] = (byte)(initCrc >> 8);
        dir[254] = (byte)initCrc;
        Assert.True(LogitechProtocol.VerifyCrc16(dir));

        // Disable Profile 2
        byte[] disabledP2 = LogitechProtocol.PatchDirectorySlotEnabled(dir, 2, enabled: false);
        Assert.True(LogitechProtocol.VerifyCrc16(disabledP2));
        Assert.Equal((byte)0, disabledP2[1 * 4 + 2]);
        Assert.Equal((byte)1, disabledP2[0 * 4 + 2]); // Profile 1 untouched
        Assert.True(dir.AsSpan(20, 233).SequenceEqual(disabledP2.AsSpan(20, 233)));

        // Enable Profile 5
        byte[] enabledP5 = LogitechProtocol.PatchDirectorySlotEnabled(disabledP2, 5, enabled: true);
        Assert.True(LogitechProtocol.VerifyCrc16(enabledP5));
        Assert.Equal((byte)1, enabledP5[4 * 4 + 2]);
        Assert.Equal((byte)0, enabledP5[1 * 4 + 2]);

        // Never allow disabling Profile 1
        Assert.Throws<InvalidOperationException>(() => LogitechProtocol.PatchDirectorySlotEnabled(dir, 1, enabled: false));
        // Reject invalid inputs
        Assert.Throws<ArgumentException>(() => LogitechProtocol.PatchDirectorySlotEnabled(new byte[3], 2, enabled: true));
        Assert.Throws<ArgumentOutOfRangeException>(() => LogitechProtocol.PatchDirectorySlotEnabled(dir, 0, enabled: true));
        Assert.Throws<ArgumentOutOfRangeException>(() => LogitechProtocol.PatchDirectorySlotEnabled(new byte[8], 2, enabled: true));
    }

    [Fact]
    public void SetProfileEnabledUpdatesDirectoryWithBackupAndRefusesActiveOrProfile1()
    {
        var dir = new byte[255];
        Array.Fill(dir, (byte)0xff);
        for (int p = 1; p <= 3; p++)
        {
            int off = (p - 1) * 4;
            dir[off] = 0x00;
            dir[off + 1] = (byte)p;
            dir[off + 2] = p <= 2 ? (byte)1 : (byte)0;
            dir[off + 3] = 0x00;
        }
        ushort dirCrc = LogitechProtocol.Crc16Ccitt(dir.AsSpan(0, 253));
        dir[253] = (byte)(dirCrc >> 8);
        dir[254] = (byte)dirCrc;

        var profileSector = new byte[255];
        Array.Fill(profileSector, (byte)0xff);
        profileSector[0] = 1;
        profileSector[1] = 0;
        profileSector[2] = 0;
        profileSector[3] = 0x20;
        profileSector[4] = 0x03; // 800 DPI
        ushort pCrc = LogitechProtocol.Crc16Ccitt(profileSector.AsSpan(0, 253));
        profileSector[253] = (byte)(pCrc >> 8);
        profileSector[254] = (byte)pCrc;

        int activeProfile = 1;
        byte[]? writeBuffer = null;
        int writeOffset = 0;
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
                        0x1004 => 3,
                        0x2201 => 4,
                        0x8100 => 6,
                        _ => 0
                    };
                    break;
                case (1, 0): r[4] = 1; r[8] = 15; break;
                case (1, 1): r[4] = 0; r[5] = (byte)'M'; r[6] = (byte)'P'; r[7] = (byte)'M'; r[8] = 1; r[9] = 0; break;
                case (2, 0): r[4] = 11; break;
                case (2, 1): Encoding.UTF8.GetBytes("G502 X PLUS").CopyTo(r, 4); break;
                case (2, 2): r[4] = 3; break;
                case (3, 1): r[4] = 75; break;
                case (4, 1): new byte[] { 0, 0, 100, 0xe0, 50, 0x64, 0 }.CopyTo(r, 4); break;
                case (4, 2): r[5] = 0x03; r[6] = 0x20; break;
                case (6, 0): r[5] = 5; r[7] = 3; r[9] = 13; r[11] = 0; r[12] = 255; break;
                case (6, 2): r[4] = 1; break;
                case (6, 4): r[4] = 0; r[5] = (byte)activeProfile; break;
                case (6, 5):
                    int secId = (pkt[4] << 8) | pkt[5];
                    int off = (pkt[6] << 8) | pkt[7];
                    byte[] src = secId == 0 ? dir : profileSector;
                    Array.Copy(src, off, r, 4, Math.Min(16, src.Length - off));
                    break;
                case (6, 6):
                    int len = (pkt[8] << 8) | pkt[9];
                    writeBuffer = new byte[len];
                    writeOffset = 0;
                    break;
                case (6, 7):
                    if (writeBuffer != null)
                    {
                        int copy = Math.Min(16, writeBuffer.Length - writeOffset);
                        Array.Copy(pkt, 4, writeBuffer, writeOffset, copy);
                        writeOffset += copy;
                    }
                    break;
                case (6, 8):
                    if (writeBuffer != null) dir = writeBuffer.ToArray();
                    break;
            }
            replies.Enqueue(r);
        }

        var proto = new LogitechProtocol(1, Send, (buf, _) => { var b = replies.Dequeue(); b.CopyTo(buf, 0); return b.Length; });

        // Refuses disabling Profile 1 without talking to the mouse
        Assert.Throws<InvalidOperationException>(() =>
            proto.SetProfileEnabled(15, 1, enabled: false, "Lightspeed Receiver", null, CancellationToken.None));

        // Refuses disabling currently active profile (Profile 2)
        activeProfile = 2;
        Assert.Throws<InvalidOperationException>(() =>
            proto.SetProfileEnabled(15, 2, enabled: false, "Lightspeed Receiver", null, CancellationToken.None));

        // Switch active back to Profile 1, then disable Profile 2 and enable Profile 3
        activeProfile = 1;
        int? backedUpSector = null;
        byte[]? backedUpBytes = null;
        var afterDisable = proto.SetProfileEnabled(15, 2, enabled: false, "Lightspeed Receiver",
            (sec, raw) => { backedUpSector = sec; backedUpBytes = raw; }, CancellationToken.None);
        Assert.Equal(0, backedUpSector);
        Assert.NotNull(backedUpBytes);
        Assert.Equal(255, backedUpBytes!.Length);
        Assert.False(afterDisable.Details!.Profiles.Single(p => p.Index == 2).Enabled);
        Assert.True(LogitechProtocol.VerifyCrc16(dir));

        var afterEnable = proto.SetProfileEnabled(15, 3, enabled: true, "Lightspeed Receiver", null, CancellationToken.None);
        Assert.True(afterEnable.Details!.Profiles.Single(p => p.Index == 3).Enabled);
        Assert.True(LogitechProtocol.VerifyCrc16(dir));
    }

    [Fact]
    public void SetRgb8071FallsBackToLiveRamPersistenceZeroAndFunction3OnHidpp05()
    {
        bool rejectPersistenceZero = false;
        bool rejectFunction3 = false;
        List<(int Function, byte[] Payload)> accepted = [];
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
                        0x1004 => 3,
                        0x2201 => 4,
                        0x8071 => 7,
                        _ => 0
                    };
                    break;
                case (1, 0): r[4] = 1; r[8] = 21; break;
                case (1, 1): r[4] = 0; r[5] = (byte)'M'; r[6] = (byte)'P'; r[7] = (byte)'M'; r[8] = 1; r[9] = 0; break;
                case (2, 0): r[4] = 11; break;
                case (2, 1): Encoding.UTF8.GetBytes("G502 X PLUS").CopyTo(r, 4); break;
                case (2, 2): r[4] = 3; break;
                case (3, 1): r[4] = 88; break;
                case (4, 1): new byte[] { 0, 0, 100, 0xe0, 50, 0x64, 0 }.CopyTo(r, 4); break;
                case (4, 2): r[5] = 0x03; r[6] = 0x20; break;
                case (7, 0): r[4] = 2; break; // 2 zones on 0x8071
                case (7, 5): break; // setSwControl
                case (7, 7):
                    // Simulate firmware where Function 7 is unsupported (best-effort)
                    r[2] = 0xff; r[3] = pkt[2]; r[4] = pkt[3]; r[5] = 0x02;
                    break;
                case (7, 1):
                    // Reject persistence = 0x01 with HID++ 05 (e.g., Onboard Memory Mode)
                    if (pkt[17] == 0x01 || rejectPersistenceZero)
                    {
                        r[2] = 0xff; r[3] = pkt[2]; r[4] = pkt[3]; r[5] = 0x05;
                    }
                    else
                    {
                        accepted.Add((1, pkt[4..18]));
                    }
                    break;
                case (7, 3):
                    if (rejectFunction3)
                    {
                        r[2] = 0xff; r[3] = pkt[2]; r[4] = pkt[3]; r[5] = 0x05;
                    }
                    else
                    {
                        accepted.Add((3, pkt[4..18]));
                    }
                    break;
            }
            replies.Enqueue(r);
        }

        var proto = new LogitechProtocol(1, Send, (buf, _) => { var b = replies.Dequeue(); b.CopyTo(buf, 0); return b.Length; });

        // Case 1: Function 1 with persistence=0x01 returns HID++ 05 -> retries with persistence=0x00 and succeeds
        var liveRam = proto.SetRgb(21, new("Fixed", "#ff0080", 100, 4000), "Lightspeed Receiver", CancellationToken.None);
        Assert.Equal(2, accepted.Count);
        Assert.All(accepted, entry =>
        {
            Assert.Equal(1, entry.Function);
            Assert.Equal((byte)0x00, entry.Payload[^1]);
        });
        Assert.Equal(new MouseRgbInfo(true, 2, "Fixed", "#ff0080", 100, 4000), liveRam.Details?.Rgb);

        // Case 2: Both persistence=0x01 and 0x00 reject with HID++ 05 -> falls back to Function 3
        accepted.Clear();
        rejectPersistenceZero = true;
        var fn3Fallback = proto.SetRgb(21, new("Breathing", "#112233", 80, 2000), "Lightspeed Receiver", CancellationToken.None);
        Assert.Equal(2, accepted.Count);
        Assert.All(accepted, entry =>
        {
            Assert.Equal(3, entry.Function);
            Assert.Equal((byte)0x02, entry.Payload[1]); // 0x8070-style Breathing effect ID
        });
        Assert.Equal(new MouseRgbInfo(true, 2, "Breathing", "#112233", 80, 2000), fn3Fallback.Details?.Rgb);

        // Case 3: All fallbacks fail -> throws clear human-readable message
        accepted.Clear();
        rejectFunction3 = true;
        var ex = Assert.Throws<InvalidOperationException>(() =>
            proto.SetRgb(21, new("Cycle", "#112233", 80, 2000), "Lightspeed Receiver", CancellationToken.None));
        Assert.Equal(
            "This lighting effect wasn't accepted in the current mouse mode. Try switching to Host Mode or Static/Off.",
            ex.Message);
    }

    [Fact]
    public void InspectAlwaysReadsFull0x1b04HostControlsEvenWithOnboardProfiles()
    {
        var dir = new byte[255];
        Array.Fill(dir, (byte)0xff);
        dir[0] = 0; dir[1] = 1; dir[2] = 1; dir[3] = 0;

        var sector1 = new byte[255];
        Array.Fill(sector1, (byte)0xff);
        sector1[0] = 1; sector1[1] = 0; sector1[2] = 0;
        sector1[3] = 0x20; sector1[4] = 0x03;
        ushort crc = LogitechProtocol.Crc16Ccitt(sector1.AsSpan(0, 253));
        sector1[253] = (byte)(crc >> 8);
        sector1[254] = (byte)crc;

        (ushort Cid, byte Flags)[] cids =
        [
            (0x0050, 0x01), // Left Click (primary, not divertable)
            (0x0051, 0x01), // Right Click (primary, not divertable)
            (0x0053, 0x31), // Back (divertable)
            (0x0112, 0x20), // DPI Shift / Sniper (divertable)
            (0x0112, 0x20), // Duplicate CID (must be deduplicated)
            (0x00fe, 0x20), // DPI Down (divertable)
            (0x0199, 0x20), // Unknown CID -> Button 0x0199
        ];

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
                        0x1004 => 3,
                        0x2201 => 4,
                        0x8100 => 6,
                        0x1b04 => 10,
                        _ => 0
                    };
                    break;
                case (1, 0): r[4] = 1; r[8] = 33; break;
                case (1, 1): r[4] = 0; r[5] = (byte)'M'; r[6] = (byte)'P'; r[7] = (byte)'M'; r[8] = 1; r[9] = 0; break;
                case (2, 0): r[4] = 11; break;
                case (2, 1): Encoding.UTF8.GetBytes("G502 X PLUS").CopyTo(r, 4); break;
                case (2, 2): r[4] = 3; break;
                case (3, 1): r[4] = 80; break;
                case (4, 1): new byte[] { 0, 0, 100, 0xe0, 50, 0x64, 0 }.CopyTo(r, 4); break;
                case (4, 2): r[5] = 0x03; r[6] = 0x20; break;
                case (6, 0): r[5] = 5; r[7] = 1; r[9] = 13; r[11] = 0; r[12] = 255; break;
                case (6, 2): r[4] = 1; break;
                case (6, 4): r[4] = 0; r[5] = 1; break;
                case (6, 5):
                    int secId = (pkt[4] << 8) | pkt[5];
                    int off = (pkt[6] << 8) | pkt[7];
                    byte[] src = secId == 0 ? dir : sector1;
                    Array.Copy(src, off, r, 4, Math.Min(16, src.Length - off));
                    break;
                case (10, 0): r[4] = (byte)cids.Length; break;
                case (10, 1):
                    var (cid, flags) = cids[pkt[4]];
                    r[4] = (byte)(cid >> 8);
                    r[5] = (byte)(cid & 0xff);
                    r[8] = flags; // info[4]
                    break;
            }
            replies.Enqueue(r);
        }

        var proto = new LogitechProtocol(1, Send, (buf, _) => { var b = replies.Dequeue(); b.CopyTo(buf, 0); return b.Length; });
        var reading = proto.Inspect(0, "Lightspeed Receiver", CancellationToken.None);

        Assert.Single(reading.Details!.Profiles);
        Assert.NotNull(reading.Details.Controls);
        var controls = reading.Details.Controls!;
        Assert.Equal(6, controls.Length); // 7 entries minus 1 duplicate
        Assert.Equal(new MouseControlInfo(0x0050, "Left Click", false, true), controls[0]);
        Assert.Equal(new MouseControlInfo(0x0051, "Right Click", false, true), controls[1]);
        Assert.Equal(new MouseControlInfo(0x0053, "Back", true, false), controls[2]);
        Assert.Equal(new MouseControlInfo(0x0112, "DPI Shift / Sniper", true, false), controls[3]);
        Assert.Equal(new MouseControlInfo(0x00fe, "DPI Down", true, false), controls[4]);
        Assert.Equal(new MouseControlInfo(0x0199, "Button 0x0199", true, false), controls[5]);
    }

    [Theory]
    [InlineData(0x0050, true)]
    [InlineData(0x0051, true)]
    [InlineData(0x0052, false)]
    [InlineData(0x0053, false)]
    [InlineData(0x0056, false)]
    [InlineData(0x00fd, false)]
    [InlineData(0x0112, false)]
    public void HostListenerProtectsPrimaryClicksOnly(ushort cid, bool expectedProtected)
    {
        Assert.Equal(expectedProtected, LogitechHostListener.IsProtectedCid(cid));
    }

    [Fact]
    public void HostListenerBuildSetCidReportingArgsEncodesDivertAndUndivertWithPersistZero()
    {
        byte[] divertArgs = LogitechHostListener.BuildSetCidReportingArgs(0x0112, divert: true);
        Assert.Equal(new byte[] { 0x01, 0x12, 0x03, 0x00, 0x00 }, divertArgs);
        Assert.Equal(0, divertArgs[2] & 0x0c); // persist=0, pvalid=0

        byte[] undivertArgs = LogitechHostListener.BuildSetCidReportingArgs(0x0053, divert: false);
        Assert.Equal(new byte[] { 0x00, 0x53, 0x02, 0x00, 0x00 }, undivertArgs);
        Assert.Equal(0, undivertArgs[2] & 0x0c); // persist=0, pvalid=0
    }

    [Fact]
    public void HostListenerParseDivertedButtonsEventParsesPressChordReleaseAndFiltersMismatches()
    {
        // Single CID press (0x0053)
        byte[] single = new byte[20];
        single[0] = 0x11; single[1] = 0x01; single[2] = 0x0a; single[3] = 0x00;
        single[4] = 0x00; single[5] = 0x53;
        Assert.Equal(new ushort[] { 0x0053 }, LogitechHostListener.ParseDivertedButtonsEvent(single, 0x01, 0x0a));

        // Chord of 2 CIDs (0x0053 + 0x0112)
        byte[] chord = new byte[20];
        chord[0] = 0x11; chord[1] = 0x01; chord[2] = 0x0a; chord[3] = 0x00;
        chord[4] = 0x00; chord[5] = 0x53;
        chord[6] = 0x01; chord[7] = 0x12;
        Assert.Equal(new ushort[] { 0x0053, 0x0112 }, LogitechHostListener.ParseDivertedButtonsEvent(chord, 0x01, 0x0a));

        // All released -> empty array (not null)
        byte[] released = new byte[20];
        released[0] = 0x11; released[1] = 0x01; released[2] = 0x0a; released[3] = 0x00;
        var empty = LogitechHostListener.ParseDivertedButtonsEvent(released, 0x01, 0x0a);
        Assert.NotNull(empty);
        Assert.Empty(empty!);

        // Ignores non-matching report ID, slot, feature index, function nibble, and short reports
        Assert.Null(LogitechHostListener.ParseDivertedButtonsEvent(single, expectedSlot: 0x02, rcFeatureIndex: 0x0a));
        Assert.Null(LogitechHostListener.ParseDivertedButtonsEvent(single, expectedSlot: 0x01, rcFeatureIndex: 0x0b));
        Assert.Null(LogitechHostListener.ParseDivertedButtonsEvent(single.AsSpan(0, 11), expectedSlot: 0x01, rcFeatureIndex: 0x0a));

        byte[] wrongFunc = single.ToArray();
        wrongFunc[3] = 0x10;
        Assert.Null(LogitechHostListener.ParseDivertedButtonsEvent(wrongFunc, 0x01, 0x0a));

        byte[] wrongReportId = single.ToArray();
        wrongReportId[0] = 0x10;
        Assert.Null(LogitechHostListener.ParseDivertedButtonsEvent(wrongReportId, 0x01, 0x0a));
    }

    [Fact]
    public void HostListenerDiffPressedCidsTracksPressChordPartialReleaseAndFullRelease()
    {
        var previous = new HashSet<ushort>();

        // 1. Press 0x0053
        var e1 = LogitechHostListener.DiffPressedCids(previous, [0x0053]);
        Assert.Equal([(Cid: (ushort)0x0053, Down: true)], e1);
        Assert.Equal(new HashSet<ushort> { 0x0053 }, previous);

        // 2. Chord 0x0053 + 0x0112
        var e2 = LogitechHostListener.DiffPressedCids(previous, [0x0053, 0x0112]);
        Assert.Equal([(Cid: (ushort)0x0112, Down: true)], e2);
        Assert.Equal(new HashSet<ushort> { 0x0053, 0x0112 }, previous);

        // 3. Partial release (0x0053 released, 0x0112 still held)
        var e3 = LogitechHostListener.DiffPressedCids(previous, [0x0112]);
        Assert.Equal([(Cid: (ushort)0x0053, Down: false)], e3);
        Assert.Equal(new HashSet<ushort> { 0x0112 }, previous);

        // 4. Full release
        var e4 = LogitechHostListener.DiffPressedCids(previous, []);
        Assert.Equal([(Cid: (ushort)0x0112, Down: false)], e4);
        Assert.Empty(previous);
    }
}

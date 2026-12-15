using System.Buffers.Binary;
using System.Text;
using Decksmith;

public sealed class MirajazzTests
{
    private static byte[] MakeAckReport(byte code, byte state = 0x01, bool includeReportId = true)
    {
        byte[] header = "ACK\0\0OK\0\0"u8.ToArray();
        int offset = includeReportId ? 1 : 0;
        var report = new byte[64 + offset];
        if (includeReportId) report[0] = 0x00;
        header.CopyTo(report, offset);
        report[offset + 9] = code;
        report[offset + 10] = state;
        return report;
    }

    [Fact]
    public void LoadsDeclarativeMirajazzCatalogWithValidSpecs()
    {
        Assert.True(MirajazzDeck.KnownDevices.Count >= 18);

        // Key representative devices across vendors and protocol versions
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x5548, 0x6674))); // Ajazz AKP153
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x0300, 0x1010))); // Ajazz AKP153E
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x0300, 0x1001))); // Ajazz AKP03
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x0300, 0x3004))); // Ajazz AKP05
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x5548, 0x6670))); // Mirabox HSV293S
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x6603, 0x1005))); // Mirabox HSV293SV3
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x6603, 0x1002))); // Mirabox Stream Dock N3
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x6603, 0x1007))); // Mirabox Stream Dock N4
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x1500, 0x3003))); // Soomfon CN001
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x5548, 0x1004))); // VSDinside N4
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x3142, 0x0007))); // Fifine D6
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x0200, 0x2000))); // Redragon SS-551
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x0B00, 0x1000))); // Mars Gaming MSD-ONE
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x0600, 0x1000))); // Womier D15
        Assert.True(MirajazzDeck.KnownDevices.ContainsKey((0x5548, 0x1001))); // TreasLin N3

        foreach (var (key, spec) in MirajazzDeck.KnownDevices)
        {
            Assert.Equal(key.Vid, spec.VendorId);
            Assert.Equal(key.Pid, spec.ProductId);
            Assert.False(string.IsNullOrWhiteSpace(spec.Name));
            Assert.False(string.IsNullOrWhiteSpace(spec.Vendor));
            Assert.InRange(spec.ProtocolVersion, 1, 3);
            Assert.True(spec.PacketSize is 512 or 1024);
            Assert.True(spec.KeyCount > 0 && spec.KeyPixels > 0);
        }

        Assert.True(MirajazzDeck.TryParseHex("0x6603", out int vid) && vid == 0x6603);
        Assert.True(MirajazzDeck.TryParseHex("3004", out int pid) && pid == 0x3004);
        Assert.False(MirajazzDeck.TryParseHex("not-hex", out _));
        Assert.False(MirajazzDeck.TryParseHex("", out _));
    }

    [Fact]
    public void BuildsZeroPaddedCrtPacketsFor512And1024ByteFrames()
    {
        var cmd = MirajazzProtocol.BuildCrtCommand("DIS");
        Assert.Equal(new byte[] { 0x43, 0x52, 0x54, 0x00, 0x00, 0x44, 0x49, 0x53 }, cmd);

        var p512 = MirajazzProtocol.BuildPacket(512, cmd);
        Assert.Equal(513, p512.Length);
        Assert.Equal(0x00, p512[0]); // Leading HID report ID
        Assert.Equal(cmd, p512[1..(1 + cmd.Length)]);
        Assert.All(p512[(1 + cmd.Length)..], b => Assert.Equal(0x00, b));

        var p1024 = MirajazzProtocol.BuildPacket(1024, cmd);
        Assert.Equal(1025, p1024.Length);
        Assert.Equal(0x00, p1024[0]);
        Assert.Equal(cmd, p1024[1..(1 + cmd.Length)]);
        Assert.All(p1024[(1 + cmd.Length)..], b => Assert.Equal(0x00, b));
    }

    [Fact]
    public void WakeBrightnessClampingClearAllAndRefreshEmitExpectedCrtFrames()
    {
        var spec = MirajazzDeck.KnownDevices[(0x0300, 0x1010)]; // Ajazz AKP153E (512B)
        List<byte[]> sent = [];
        var proto = new MirajazzProtocol(spec, sent.Add);

        proto.Wake();
        proto.SetBrightness(-25);
        proto.SetBrightness(70);
        proto.SetBrightness(250);
        proto.ClearAll();
        proto.Refresh();

        Assert.Equal(6, sent.Count);
        Assert.All(sent, pkt =>
        {
            Assert.Equal(513, pkt.Length);
            Assert.Equal(0x00, pkt[0]);
            Assert.Equal("CRT\0\0", Encoding.ASCII.GetString(pkt, 1, 5));
        });

        // Wake -> DIS
        Assert.Equal("DIS", Encoding.ASCII.GetString(sent[0], 6, 3));

        // Brightness -> LIG + 0x00 0x00 + clamped percent
        Assert.Equal("LIG", Encoding.ASCII.GetString(sent[1], 6, 3));
        Assert.Equal(0, sent[1][11]);
        Assert.Equal(70, sent[2][11]);
        Assert.Equal(100, sent[3][11]);

        // ClearAll -> CLE + 0x00 0x00 0x00 0xFF
        Assert.Equal("CLE", Encoding.ASCII.GetString(sent[4], 6, 3));
        Assert.Equal(new byte[] { 0x00, 0x00, 0x00, 0xFF }, sent[4][9..13]);

        // Refresh -> STP
        Assert.Equal("STP", Encoding.ASCII.GetString(sent[5], 6, 3));
    }

    [Fact]
    public void UploadKeyImageChunksPayloadAndFlushesWithStp()
    {
        var spec512 = MirajazzDeck.KnownDevices[(0x5548, 0x6670)]; // HSV293S (512B, 15 keys)
        List<byte[]> sent = [];
        var proto = new MirajazzProtocol(spec512, sent.Add);

        byte[] fakeJpeg = new byte[1200]; // Requires 3 chunks of 512 bytes (512 + 512 + 176)
        for (int i = 0; i < fakeJpeg.Length; i++) fakeJpeg[i] = (byte)((i * 31) & 0xFF);

        proto.UploadKeyImage(keyIndex: 4, fakeJpeg);

        // 1 BAT header + 3 payload chunks + 1 STP refresh = 5 packets
        Assert.Equal(5, sent.Count);
        Assert.All(sent, pkt =>
        {
            Assert.Equal(513, pkt.Length);
            Assert.Equal(0x00, pkt[0]);
        });

        // BAT header: CRT\0\0 + BAT + u32be(1200) + 1-based key index (5)
        Assert.Equal("CRT\0\0BAT", Encoding.ASCII.GetString(sent[0], 1, 8));
        Assert.Equal(1200u, BinaryPrimitives.ReadUInt32BigEndian(sent[0].AsSpan(9, 4)));
        Assert.Equal(5, sent[0][13]);

        // Reassemble payload chunks
        Assert.Equal(fakeJpeg[0..512], sent[1][1..513]);
        Assert.Equal(fakeJpeg[512..1024], sent[2][1..513]);
        Assert.Equal(fakeJpeg[1024..1200], sent[3][1..177]);
        Assert.All(sent[3][177..], b => Assert.Equal(0x00, b));

        // Final STP packet
        Assert.Equal("CRT\0\0STP", Encoding.ASCII.GetString(sent[4], 1, 8));

        Assert.Throws<ArgumentOutOfRangeException>(() => proto.UploadKeyImage(-1, fakeJpeg));
        Assert.Throws<ArgumentOutOfRangeException>(() => proto.UploadKeyImage(15, fakeJpeg));
    }

    [Fact]
    public void UploadKeyImageUses1024ByteChunksOnV3Decks()
    {
        var spec1024 = MirajazzDeck.KnownDevices[(0x6603, 0x1007)]; // Mirabox N4 (1024B, 10 keys)
        List<byte[]> sent = [];
        var proto = new MirajazzProtocol(spec1024, sent.Add);

        byte[] fakeJpeg = new byte[2048]; // Exact multiple of 1024 -> 2 chunks
        Array.Fill(fakeJpeg, (byte)0xAB);

        proto.UploadKeyImage(keyIndex: 0, fakeJpeg);

        // 1 BAT + 2 data chunks + 1 STP = 4 packets
        Assert.Equal(4, sent.Count);
        Assert.All(sent, pkt => Assert.Equal(1025, pkt.Length));
        Assert.Equal(2048u, BinaryPrimitives.ReadUInt32BigEndian(sent[0].AsSpan(9, 4)));
        Assert.Equal(1, sent[0][13]);
        Assert.Equal("CRT\0\0STP", Encoding.ASCII.GetString(sent[3], 1, 8));
    }

    [Fact]
    public void ParsesKeyPressAndReleaseForProtocolV3AndPressOnlyForV1()
    {
        var pv3 = new MirajazzProtocol(MirajazzDeck.KnownDevices[(0x6603, 0x1005)], _ => { }); // HSV293SV3
        var down = pv3.ParseInputReport(MakeAckReport(code: 0x03, state: 0x01, includeReportId: true));
        Assert.Equal(new DeckEvent("key", 2, Down: true), down);

        var up = pv3.ParseInputReport(MakeAckReport(code: 0x03, state: 0x00, includeReportId: true));
        Assert.Equal(new DeckEvent("key", 2, Down: false), up);

        // Also supports raw payload without leading 0x00 report ID
        var rawDown = pv3.ParseInputReport(MakeAckReport(code: 0x0F, state: 0x01, includeReportId: false));
        Assert.Equal(new DeckEvent("key", 14, Down: true), rawDown);

        // PV1/PV2 reports press even when state byte is 0x00
        var pv1 = new MirajazzProtocol(MirajazzDeck.KnownDevices[(0x5548, 0x6674)], _ => { }); // AKP153
        var pv1Press = pv1.ParseInputReport(MakeAckReport(code: 0x01, state: 0x00));
        Assert.Equal(new DeckEvent("key", 0, Down: true), pv1Press);
    }

    [Fact]
    public void ParsesThreeDialAndFourDialEncodersAndSideButtons()
    {
        // 3-dial deck: Ajazz AKP03 / Mirabox N3
        var n3 = new MirajazzProtocol(MirajazzDeck.KnownDevices[(0x6603, 0x1002)], _ => { });
        Assert.Equal(new DeckEvent("dial", 0, Down: true, Delta: -1), n3.ParseInputReport(MakeAckReport(0x90, 0x00)));
        Assert.Equal(new DeckEvent("dial", 0, Down: true, Delta: 1), n3.ParseInputReport(MakeAckReport(0x91, 0x01)));
        Assert.Equal(new DeckEvent("dial", 1, Down: true, Delta: -1), n3.ParseInputReport(MakeAckReport(0x50, 0x01)));
        Assert.Equal(new DeckEvent("dial", 1, Down: true, Delta: 1), n3.ParseInputReport(MakeAckReport(0x51, 0x01)));
        Assert.Equal(new DeckEvent("dial", 2, Down: true, Delta: -1), n3.ParseInputReport(MakeAckReport(0x60, 0x01)));
        Assert.Equal(new DeckEvent("dial", 2, Down: true, Delta: 1), n3.ParseInputReport(MakeAckReport(0x61, 0x01)));
        Assert.Equal(new DeckEvent("dialPress", 0, Down: true), n3.ParseInputReport(MakeAckReport(0x33, 0x01)));
        Assert.Equal(new DeckEvent("dialPress", 1, Down: false), n3.ParseInputReport(MakeAckReport(0x34, 0x00)));
        Assert.Equal(new DeckEvent("dialPress", 2, Down: true), n3.ParseInputReport(MakeAckReport(0x35, 0x01)));
        Assert.Equal(new DeckEvent("button", 0, Down: true), n3.ParseInputReport(MakeAckReport(0x25, 0x01)));
        Assert.Equal(new DeckEvent("button", 1, Down: true), n3.ParseInputReport(MakeAckReport(0x30, 0x01)));
        Assert.Equal(new DeckEvent("button", 2, Down: false), n3.ParseInputReport(MakeAckReport(0x31, 0x00)));

        // 4-dial deck: Ajazz AKP05 / Mirabox N4
        var akp05 = new MirajazzProtocol(MirajazzDeck.KnownDevices[(0x0300, 0x3004)], _ => { });
        Assert.Equal(new DeckEvent("dial", 0, Down: true, Delta: -1), akp05.ParseInputReport(MakeAckReport(0xA0, 0x01)));
        Assert.Equal(new DeckEvent("dial", 0, Down: true, Delta: 1), akp05.ParseInputReport(MakeAckReport(0xA1, 0x01)));
        Assert.Equal(new DeckEvent("dial", 1, Down: true, Delta: -1), akp05.ParseInputReport(MakeAckReport(0x50, 0x01)));
        Assert.Equal(new DeckEvent("dial", 1, Down: true, Delta: 1), akp05.ParseInputReport(MakeAckReport(0x51, 0x01)));
        Assert.Equal(new DeckEvent("dial", 2, Down: true, Delta: -1), akp05.ParseInputReport(MakeAckReport(0x90, 0x01)));
        Assert.Equal(new DeckEvent("dial", 2, Down: true, Delta: 1), akp05.ParseInputReport(MakeAckReport(0x91, 0x01)));
        Assert.Equal(new DeckEvent("dial", 3, Down: true, Delta: -1), akp05.ParseInputReport(MakeAckReport(0x70, 0x01)));
        Assert.Equal(new DeckEvent("dial", 3, Down: true, Delta: 1), akp05.ParseInputReport(MakeAckReport(0x71, 0x01)));
        Assert.Equal(new DeckEvent("dialPress", 0, Down: true), akp05.ParseInputReport(MakeAckReport(0x37, 0x01)));
        Assert.Equal(new DeckEvent("dialPress", 1, Down: true), akp05.ParseInputReport(MakeAckReport(0x35, 0x01)));
        Assert.Equal(new DeckEvent("dialPress", 2, Down: false), akp05.ParseInputReport(MakeAckReport(0x33, 0x00)));
        Assert.Equal(new DeckEvent("dialPress", 3, Down: true), akp05.ParseInputReport(MakeAckReport(0x36, 0x01)));
    }

    [Fact]
    public void RejectsMalformedEmptyAndUnknownInputReports()
    {
        var proto = new MirajazzProtocol(MirajazzDeck.KnownDevices[(0x6603, 0x1005)], _ => { });

        Assert.Null(proto.ParseInputReport(ReadOnlySpan<byte>.Empty));
        Assert.Null(proto.ParseInputReport([0x00, 0x41, 0x43, 0x4B]));
        Assert.Null(proto.ParseInputReport(new byte[64]));
        Assert.Null(proto.ParseInputReport(MakeAckReport(code: 0x00, state: 0x01)));
        Assert.Null(proto.ParseInputReport(MakeAckReport(code: 0xFE, state: 0x01)));

        // Corrupted header
        var bad = MakeAckReport(code: 0x01, state: 0x01);
        bad[1] = (byte)'X';
        Assert.Null(proto.ParseInputReport(bad));
    }

    [Fact]
    public void EncodesRgba72x72ToValidJpeg()
    {
        byte[] rgba = new byte[72 * 72 * 4];
        for (int i = 0; i < rgba.Length; i += 4)
        {
            rgba[i] = 0x20;     // R
            rgba[i + 1] = 0x80; // G
            rgba[i + 2] = 0xE0; // B
            rgba[i + 3] = 0xFF; // A
        }

        byte[] jpeg = MirajazzDeck.EncodeRgbaToJpeg(rgba, 72, 72, targetPixels: 85, rotationDegrees: 90);
        Assert.True(jpeg.Length > 100);
        Assert.Equal(0xFF, jpeg[0]); // JPEG SOI
        Assert.Equal(0xD8, jpeg[1]);
        Assert.Equal(0xFF, jpeg[^2]); // JPEG EOI
        Assert.Equal(0xD9, jpeg[^1]);
    }
}

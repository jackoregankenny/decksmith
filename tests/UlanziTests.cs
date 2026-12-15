using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using System.Text.Json;
using Decksmith;

public sealed class UlanziTests
{
    private static byte[] BuildInputReport(ushort command, byte index, byte state, bool includeReportId = true)
    {
        int offset = includeReportId ? 1 : 0;
        var buf = new byte[offset + UlanziProtocol.HeaderLength + 2];
        if (includeReportId) buf[0] = 0x00;
        buf[offset] = UlanziProtocol.Magic0;
        buf[offset + 1] = UlanziProtocol.Magic1;
        BinaryPrimitives.WriteUInt16BigEndian(buf.AsSpan(offset + 2, 2), command);
        BinaryPrimitives.WriteUInt32LittleEndian(buf.AsSpan(offset + 4, 4), 2u);
        buf[offset + 8] = index;
        buf[offset + 9] = state;
        return buf;
    }

    private static byte[] ReassemblePayload(IReadOnlyList<byte[]> packets, out ushort command, out uint payloadLength)
    {
        Assert.NotEmpty(packets);
        var first = packets[0];
        Assert.Equal(1025, first.Length);
        Assert.Equal(0x00, first[0]);
        Assert.Equal(0x7C, first[1]);
        Assert.Equal(0x7C, first[2]);
        command = BinaryPrimitives.ReadUInt16BigEndian(first.AsSpan(3, 2));
        payloadLength = BinaryPrimitives.ReadUInt32LittleEndian(first.AsSpan(5, 4));

        var result = new byte[payloadLength];
        int written = 0;

        int firstTake = (int)Math.Min(payloadLength, 1024 - UlanziProtocol.HeaderLength);
        first.AsSpan(1 + UlanziProtocol.HeaderLength, firstTake).CopyTo(result);
        written += firstTake;

        for (int i = 1; i < packets.Count; i++)
        {
            var pkt = packets[i];
            Assert.Equal(1025, pkt.Length);
            Assert.Equal(0x00, pkt[0]);
            int take = (int)Math.Min(payloadLength - written, 1024);
            pkt.AsSpan(1, take).CopyTo(result.AsSpan(written, take));
            written += take;
        }

        Assert.Equal((int)payloadLength, written);
        return result;
    }

    [Fact]
    public void LoadsDeclarativeUlanziCatalogWithD200D200HAndD200X()
    {
        var devices = UlanziDeck.KnownDevices;
        Assert.True(devices.Count >= 3);

        var d200 = UlanziDeck.FindById("ulanzi-d200");
        var d200h = UlanziDeck.FindById("ulanzi-d200h");
        var d200x = UlanziDeck.FindById("ulanzi-d200x");

        Assert.NotNull(d200);
        Assert.NotNull(d200h);
        Assert.NotNull(d200x);

        Assert.Equal("Ulanzi D200", d200.Name);
        Assert.Equal(0x2207, d200.VendorId);
        Assert.Equal(0x0019, d200.ProductId);
        Assert.Equal(1024, d200.PacketSize);
        Assert.Equal(5, d200.Columns);
        Assert.Equal(3, d200.Rows);
        Assert.Equal(14, d200.KeyCount);
        Assert.Equal(196, d200.KeyPixels);
        Assert.Equal(0, d200.DialCount);
        Assert.Equal(0, d200.SideButtonCount);
        Assert.True(d200.HasInfoStrip);

        Assert.Equal("Ulanzi D200H", d200h.Name);
        Assert.Equal(0x2207, d200h.VendorId);
        Assert.Equal(0x0019, d200h.ProductId);
        Assert.Equal(14, d200h.KeyCount);
        Assert.Equal(0, d200h.DialCount);
        Assert.True(d200h.HasInfoStrip);

        Assert.Equal("Ulanzi D200X Creative Deck", d200x.Name);
        Assert.Equal(0x2207, d200x.VendorId);
        Assert.Equal(0x0019, d200x.ProductId);
        Assert.Equal(1024, d200x.PacketSize);
        Assert.Equal(14, d200x.KeyCount);
        Assert.Equal(196, d200x.KeyPixels);
        Assert.Equal(3, d200x.DialCount);
        Assert.Equal(2, d200x.SideButtonCount);
        Assert.True(d200x.HasInfoStrip);

        // Verify the JSON catalog file on disk parses cleanly as well.
        string jsonPath = Path.Combine(AppContext.BaseDirectory, "devices", "ulanzi.json");
        Assert.True(File.Exists(jsonPath), $"Expected catalog at {jsonPath}");
        var parsed = UlanziDeck.LoadCatalogFromJson(File.ReadAllText(jsonPath));
        Assert.Equal(3, parsed.Count);
        Assert.Equal("ulanzi-d200x", UlanziDeck.MatchSpec(0x2207, 0x0019, "Ulanzi D200X Creative Deck")?.Id);
        Assert.Equal("ulanzi-d200h", UlanziDeck.MatchSpec(0x2207, 0x0019, "Ulanzi D200H")?.Id);
        Assert.Equal("ulanzi-d200", UlanziDeck.MatchSpec(0x2207, 0x0019, "Ulanzi Stream Controller")?.Id);
        Assert.True(UlanziDeck.TryParseHex("0x2207", out int vid) && vid == 0x2207);
        Assert.True(UlanziDeck.TryParseHex("0x0019", out int pid) && pid == 0x0019);
    }

    [Fact]
    public void FramesHeaderLittleEndianLengthAndMultiPacketChunksWithReportId()
    {
        var spec = UlanziDeck.FindById("ulanzi-d200x")!;
        var proto = new UlanziProtocol(spec, _ => { });

        // Exact single-packet boundary (8-byte header + 1016-byte payload = 1024 bytes).
        var boundary1016 = new byte[1016];
        for (int i = 0; i < boundary1016.Length; i++) boundary1016[i] = (byte)(i & 0xFF);
        var single = proto.FrameCommand(UlanziProtocol.CmdSetButtons, boundary1016);
        Assert.Single(single);
        Assert.Equal(1025, single[0].Length);
        Assert.Equal(0x00, single[0][0]);
        Assert.Equal(boundary1016, ReassemblePayload(single, out ushort cmdSingle, out uint lenSingle));
        Assert.Equal(UlanziProtocol.CmdSetButtons, cmdSingle);
        Assert.Equal(1016u, lenSingle);

        // One byte past boundary forces 2 packets.
        var boundary1017 = new byte[1017];
        boundary1017[^1] = 0xAB;
        var twoPackets = proto.FrameCommand(UlanziProtocol.CmdSetButtons, boundary1017);
        Assert.Equal(2, twoPackets.Length);
        Assert.Equal(0x00, twoPackets[1][0]);
        Assert.Equal(0xAB, twoPackets[1][1]);
        Assert.Equal(0x00, twoPackets[1][2]);

        // Multi-packet payload spanning 3 packets (1016 + 1024 + 460 = 2500 bytes).
        var payload = new byte[2500];
        for (int i = 0; i < payload.Length; i++) payload[i] = (byte)((i * 31 + 7) & 0xFF);
        var chunks = proto.FrameCommand(UlanziProtocol.CmdSetButtons, payload);
        Assert.Equal(3, chunks.Length);

        // Verify raw header bytes directly on packet 0.
        Assert.Equal(0x00, chunks[0][0]); // HidSharp report ID
        Assert.Equal(0x7C, chunks[0][1]); // Magic0
        Assert.Equal(0x7C, chunks[0][2]); // Magic1
        Assert.Equal(0x00, chunks[0][3]); // cmdHi
        Assert.Equal(0x01, chunks[0][4]); // cmdLo
        Assert.Equal(0xC4, chunks[0][5]); // 2500 = 0x000009C4 little-endian
        Assert.Equal(0x09, chunks[0][6]);
        Assert.Equal(0x00, chunks[0][7]);
        Assert.Equal(0x00, chunks[0][8]);

        var reassembled = ReassemblePayload(chunks, out ushort cmd, out uint len);
        Assert.Equal(UlanziProtocol.CmdSetButtons, cmd);
        Assert.Equal(2500u, len);
        Assert.Equal(payload, reassembled);

        // Trailing unused bytes in the last packet must be zero-padded.
        for (int i = 1 + 460; i < chunks[2].Length; i++)
            Assert.Equal(0x00, chunks[2][i]);
    }

    [Fact]
    public void BuildsBrightnessAndKeepAliveCommandsWithClamping()
    {
        var spec = UlanziDeck.FindById("ulanzi-d200")!;
        List<byte[]> sent = [];
        var proto = new UlanziProtocol(spec, sent.Add);

        proto.SetBrightness(75);
        proto.SetBrightness(-20);
        proto.SetBrightness(150);

        Assert.Equal(3, sent.Count);

        var p0 = ReassemblePayload([sent[0]], out ushort c0, out _);
        Assert.Equal(UlanziProtocol.CmdSetBrightness, c0);
        Assert.Equal("75", Encoding.ASCII.GetString(p0));

        var p1 = ReassemblePayload([sent[1]], out ushort c1, out _);
        Assert.Equal(UlanziProtocol.CmdSetBrightness, c1);
        Assert.Equal("0", Encoding.ASCII.GetString(p1));

        var p2 = ReassemblePayload([sent[2]], out ushort c2, out _);
        Assert.Equal(UlanziProtocol.CmdSetBrightness, c2);
        Assert.Equal("100", Encoding.ASCII.GetString(p2));

        var keepAlive = proto.KeepAlive(new DateTime(2026, 1, 2, 14, 30, 45));
        var kaPayload = ReassemblePayload([keepAlive], out ushort kaCmd, out _);
        Assert.Equal(UlanziProtocol.CmdKeepAlive, kaCmd);
        Assert.Equal("1|0|0|14:30:45|0", Encoding.ASCII.GetString(kaPayload));
    }

    [Fact]
    public void BuildButtonZipProducesValidArchiveWithManifestAndKeyPng()
    {
        var spec = UlanziDeck.FindById("ulanzi-d200x")!;
        List<byte[]> sent = [];
        var proto = new UlanziProtocol(spec, sent.Add);

        // Synthesize a small valid PNG via EncodeRgbaToPng (scaled to 196x196).
        var rgba = new byte[4 * 4 * 4];
        for (int i = 0; i < rgba.Length; i += 4)
        {
            rgba[i] = 0x20;     // R
            rgba[i + 1] = 0x90; // G
            rgba[i + 2] = 0xF0; // B
            rgba[i + 3] = 0xFF; // A
        }
        byte[] png = UlanziDeck.EncodeRgbaToPng(rgba, 4, 4, spec.KeyPixels);
        Assert.True(png.Length > 8);
        Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, png[..8]);

        // Key index 7 in a 5-column grid => col=2, row=1 => "2_1", icon "7.png".
        byte[] zipBytes = proto.BuildButtonZip(7, png);
        using (var ms = new MemoryStream(zipBytes))
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Read))
        {
            Assert.Equal(2, archive.Entries.Count);

            var manifestEntry = archive.GetEntry("manifest.json");
            Assert.NotNull(manifestEntry);
            using var reader = new StreamReader(manifestEntry.Open(), Encoding.UTF8);
            using var jsonDoc = JsonDocument.Parse(reader.ReadToEnd());
            Assert.True(jsonDoc.RootElement.TryGetProperty("2_1", out var slot));
            Assert.Equal("7.png", slot.GetProperty("ViewParam")[0].GetProperty("Icon").GetString());

            var pngEntry = archive.GetEntry("7.png");
            Assert.NotNull(pngEntry);
            using var pngStream = pngEntry.Open();
            using var copy = new MemoryStream();
            pngStream.CopyTo(copy);
            Assert.Equal(png, copy.ToArray());
        }

        // SendKeyPng must transmit the ZIP across 1025-byte HID packets with command 0x0001.
        proto.SendKeyPng(7, png);
        Assert.NotEmpty(sent);
        var wireZip = ReassemblePayload(sent, out ushort wireCmd, out _);
        Assert.Equal(UlanziProtocol.CmdSetButtons, wireCmd);
        using (var ms = new MemoryStream(wireZip))
        using (var archive = new ZipArchive(ms, ZipArchiveMode.Read))
        {
            Assert.NotNull(archive.GetEntry("manifest.json"));
            Assert.NotNull(archive.GetEntry("7.png"));
        }

        Assert.Throws<ArgumentOutOfRangeException>(() => proto.BuildButtonZip(-1, png));
        Assert.Throws<ArgumentOutOfRangeException>(() => proto.BuildButtonZip(spec.KeyCount, png));
        Assert.Throws<ArgumentException>(() => proto.BuildButtonZip(0, []));
    }

    [Fact]
    public void ParsesInputReportsForKeysD200XDialsSideButtonsAndRejectsInvalidFrames()
    {
        var d200x = UlanziDeck.FindById("ulanzi-d200x")!;
        var protoX = new UlanziProtocol(d200x, _ => { });

        // LCD key press & release (with and without leading 0x00 HID report ID).
        Assert.Equal(
            new DeckEvent("key", 0, Down: true),
            protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 0, 1, includeReportId: true)));
        Assert.Equal(
            new DeckEvent("key", 13, Down: false),
            protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEventAlt, 13, 0, includeReportId: false)));

        // D200X side buttons (hardware indices 15..16 -> button indices 0..1).
        Assert.Equal(
            new DeckEvent("button", 0, Down: true),
            protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 15, 1)));
        Assert.Equal(
            new DeckEvent("button", 1, Down: false),
            protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 16, 0)));

        // D200X rotary dials (hardware indices 17..19 -> dial indices 0..2).
        Assert.Equal(
            new DeckEvent("dialPress", 0, Down: true),
            protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 17, 1)));
        Assert.Equal(
            new DeckEvent("dialPress", 0, Down: false),
            protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 17, 0)));
        Assert.Equal(
            new DeckEvent("dial", 1, Down: true, Delta: -1),
            protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 18, 2)));
        Assert.Equal(
            new DeckEvent("dial", 2, Down: true, Delta: 1),
            protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 19, 3)));

        // Standard D200 (no dials or side buttons) ignores dial and side button indices.
        var d200 = UlanziDeck.FindById("ulanzi-d200")!;
        var protoD200 = new UlanziProtocol(d200, _ => { });
        Assert.Null(protoD200.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 15, 1)));
        Assert.Null(protoD200.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 17, 2)));
        Assert.Equal(
            new DeckEvent("key", 5, Down: true),
            protoD200.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 5, 1)));

        // Invalid, truncated, wrong magic, wrong command, out-of-range index, bad state, and empty packets.
        Assert.Null(protoX.ParseInputReport([]));
        Assert.Null(protoX.ParseInputReport([0x7C, 0x7C, 0x01, 0x01])); // truncated header
        Assert.Null(protoX.ParseInputReport([0x00, 0x7C, 0x7C, 0x01, 0x01, 0x02, 0x00, 0x00, 0x00, 0x01])); // truncated payload
        Assert.Null(protoX.ParseInputReport([0x00, 0xAA, 0xBB, 0x01, 0x01, 0x02, 0x00, 0x00, 0x00, 0x01, 0x01])); // bad magic
        Assert.Null(protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdSetBrightness, 0, 1))); // non-input cmd
        Assert.Null(protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 14, 1))); // gap index
        Assert.Null(protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 99, 1))); // out-of-range
        Assert.Null(protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 0, 0xFF))); // invalid key state
        Assert.Null(protoX.ParseInputReport(BuildInputReport(UlanziProtocol.CmdInputEvent, 17, 0x09))); // invalid dial state

        // Declared payload length larger than available bytes.
        var badLen = BuildInputReport(UlanziProtocol.CmdInputEvent, 0, 1);
        BinaryPrimitives.WriteUInt32LittleEndian(badLen.AsSpan(5, 4), 500u);
        Assert.Null(protoX.ParseInputReport(badLen));

        // Declared payload length < 2.
        var shortLen = BuildInputReport(UlanziProtocol.CmdInputEvent, 0, 1);
        BinaryPrimitives.WriteUInt32LittleEndian(shortLen.AsSpan(5, 4), 1u);
        Assert.Null(protoX.ParseInputReport(shortLen));
    }
}

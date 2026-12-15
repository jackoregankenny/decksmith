using System.Buffers.Binary;
using Decksmith;

public sealed class Ch57xTests
{
    [Fact]
    public void LoadsDeclarativeMacroPadCatalogFromJson()
    {
        string catalogPath = Path.Combine(AppContext.BaseDirectory, "devices", "macropads.json");
        Assert.True(File.Exists(catalogPath), $"Expected catalog file at {catalogPath}");

        var fromFile = Ch57xPad.LoadCatalogFromFile(catalogPath);
        Assert.Equal(6, fromFile.Count);

        var k3 = fromFile[(0x1189, 0x8890)];
        Assert.Equal("CH57x 3-Key + 1 Knob", k3.Name);
        Assert.Equal("ch57x", k3.Protocol);
        Assert.Equal(3, k3.Keys);
        Assert.Equal(1, k3.Knobs);
        Assert.Equal(3, k3.Layers);
        Assert.True(k3.HasLeds);

        var k4 = fromFile[(0x1189, 0x8840)];
        Assert.Equal(4, k4.Keys);
        Assert.Equal(1, k4.Knobs);
        Assert.Equal("ch57x", k4.Protocol);

        var k6 = fromFile[(0x1189, 0x8842)];
        Assert.Equal(6, k6.Keys);
        Assert.Equal(1, k6.Knobs);
        Assert.Equal("ch57x", k6.Protocol);

        var k12 = fromFile[(0x1189, 0x8850)];
        Assert.Equal(12, k12.Keys);
        Assert.Equal(2, k12.Knobs);
        Assert.Equal("ch57x", k12.Protocol);

        var o3c = fromFile[(0x8089, 0x0009)];
        Assert.Equal("SayoDevice", o3c.Vendor);
        Assert.Equal("sayodevice", o3c.Protocol);
        Assert.Equal(3, o3c.Keys);
        Assert.Equal(1, o3c.Knobs);
        Assert.Equal(4, o3c.Layers);
        Assert.True(o3c.HasLeds);

        var o3cpp = fromFile[(0x8089, 0x000A)];
        Assert.Equal("SayoDevice", o3cpp.Vendor);
        Assert.Equal("sayodevice", o3cpp.Protocol);
        Assert.Equal(3, o3cpp.Keys);
        Assert.Equal(1, o3cpp.Knobs);

        // Verify static KnownDevices also exposes all CH57x and SayoDevice entries.
        Assert.True(Ch57xPad.KnownDevices.ContainsKey((0x1189, 0x8890)));
        Assert.True(Ch57xPad.KnownDevices.ContainsKey((0x1189, 0x8840)));
        Assert.True(Ch57xPad.KnownDevices.ContainsKey((0x1189, 0x8842)));
        Assert.True(Ch57xPad.KnownDevices.ContainsKey((0x1189, 0x8850)));
        Assert.True(Ch57xPad.KnownDevices.ContainsKey((0x8089, 0x0009)));
        Assert.True(Ch57xPad.KnownDevices.ContainsKey((0x8089, 0x000A)));

        Assert.True(Ch57xPad.TryParseHex("0x1189", out int vid) && vid == 0x1189);
        Assert.True(Ch57xPad.TryParseHex("8890", out int pid) && pid == 0x8890);
        Assert.False(Ch57xPad.TryParseHex("not-hex", out _));
    }

    [Theory]
    [InlineData("Ctrl+C", 0x01, 0x06)]
    [InlineData("Win+Shift+S", 0x0A, 0x16)]
    [InlineData("Ctrl+Shift+S", 0x03, 0x16)]
    [InlineData("Win+D", 0x08, 0x07)]
    [InlineData("Alt+F4", 0x04, 0x3D)]
    [InlineData("ctrl+alt+f12", 0x05, 0x45)]
    [InlineData("F24", 0x00, 0x73)]
    [InlineData("Space", 0x00, 0x2C)]
    [InlineData("Enter", 0x00, 0x28)]
    [InlineData("1", 0x00, 0x1E)]
    [InlineData("0", 0x00, 0x27)]
    public void ParsesHotkeysToHidModifiersAndUsages(string hotkey, byte expectedModifiers, byte expectedUsage)
    {
        var (modifiers, usage) = Ch57xProtocol.ParseHotkeyToHid(hotkey);
        Assert.Equal(expectedModifiers, modifiers);
        Assert.Equal(expectedUsage, usage);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("Ctrl")]
    [InlineData("Ctrl+Shift")]
    [InlineData("Ctrl++C")]
    [InlineData("+C")]
    [InlineData("Ctrl+")]
    [InlineData("Ctrl+Ctrl+C")]
    [InlineData("Meta+Win+D")]
    [InlineData("Ctrl+NotAKey")]
    [InlineData("BogusMod+C")]
    public void RejectsInvalidHotkeys(string hotkey)
    {
        Assert.Throws<ArgumentException>(() => Ch57xProtocol.ParseHotkeyToHid(hotkey));
    }

    [Fact]
    public void BuildsLayerPacketAndValidatesBounds()
    {
        var pkt = Ch57xProtocol.BuildLayerPacket(0x03, 2);
        Assert.Equal(Ch57xProtocol.ReportLength, pkt.Length);
        Assert.Equal(0x03, pkt[0]);
        Assert.Equal(0xA1, pkt[1]);
        Assert.Equal(0x02, pkt[2]);
        Assert.All(pkt[3..], b => Assert.Equal(0x00, b));

        var fallbackPkt = Ch57xProtocol.BuildLayerPacket(0x00, 3);
        Assert.Equal(0x00, fallbackPkt[0]);
        Assert.Equal(0xA1, fallbackPkt[1]);
        Assert.Equal(0x03, fallbackPkt[2]);

        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildLayerPacket(0x03, 0));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildLayerPacket(0x03, 4));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildLayerPacket(0x01, 1));
    }

    [Fact]
    public void BuildsKeyBindingPacketAndValidatesBounds()
    {
        var (mods, key) = Ch57xProtocol.ParseHotkeyToHid("Ctrl+Shift+S");
        var pkt = Ch57xProtocol.BuildKeyBindingPacket(0x03, layer: 1, keyIndex: 2, modifiers: mods, hidKeyCode: key);

        Assert.Equal(Ch57xProtocol.ReportLength, pkt.Length);
        Assert.Equal(0x03, pkt[0]);
        Assert.Equal(0xFE, pkt[1]);
        Assert.Equal(0x03, pkt[2]); // 0-based keyIndex 2 -> wire key ID 3
        Assert.Equal(0x01, pkt[3]); // layer 1
        Assert.Equal(0x01, pkt[4]); // basic key binding
        Assert.Equal(0x01, pkt[5]); // chord length 1
        Assert.Equal(0x00, pkt[6]); // step index 0
        Assert.Equal(0x03, pkt[7]); // Ctrl | Shift
        Assert.Equal(0x16, pkt[8]); // 'S'
        Assert.All(pkt[9..], b => Assert.Equal(0x00, b));

        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildKeyBindingPacket(0x03, 0, 0, mods, key));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildKeyBindingPacket(0x03, 4, 0, mods, key));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildKeyBindingPacket(0x03, 1, -1, mods, key));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildKeyBindingPacket(0x03, 1, 12, mods, key));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildKeyBindingPacket(0x02, 1, 0, mods, key));
        Assert.Throws<ArgumentException>(() => Ch57xProtocol.BuildKeyBindingPacket(0x03, 1, 0, 0x00, 0x00));
    }

    [Fact]
    public void BuildsMediaBindingPacketAndValidatesBounds()
    {
        var pkt = Ch57xProtocol.BuildMediaBindingPacket(0x03, layer: 2, keyIndex: 0, consumerUsage: 0x0183);

        Assert.Equal(Ch57xProtocol.ReportLength, pkt.Length);
        Assert.Equal(0x03, pkt[0]);
        Assert.Equal(0xFE, pkt[1]);
        Assert.Equal(0x01, pkt[2]); // keyIndex 0 -> wire key ID 1
        Assert.Equal(0x02, pkt[3]); // layer 2
        Assert.Equal(0x02, pkt[4]); // media / consumer control
        Assert.Equal(0x0183, BinaryPrimitives.ReadUInt16LittleEndian(pkt.AsSpan(5, 2)));
        Assert.All(pkt[7..], b => Assert.Equal(0x00, b));

        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildMediaBindingPacket(0x03, 1, 0, 0x0000));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildMediaBindingPacket(0x03, 0, 0, 0x00E9));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildMediaBindingPacket(0x03, 1, 12, 0x00E9));
    }

    [Theory]
    [InlineData(0, "left", 13)]
    [InlineData(0, "press", 14)]
    [InlineData(0, "right", 15)]
    [InlineData(1, "LEFT", 16)]
    [InlineData(1, "Press", 17)]
    [InlineData(1, "right", 18)]
    public void BuildsKnobBindingPacketsForDirectionsAndKnobs(int knobIndex, string direction, byte expectedControlId)
    {
        var (mods, key) = Ch57xProtocol.ParseHotkeyToHid("Alt+F4");
        var pkt = Ch57xProtocol.BuildKnobBindingPacket(0x03, layer: 3, knobIndex, direction, mods, key);

        Assert.Equal(Ch57xProtocol.ReportLength, pkt.Length);
        Assert.Equal(0x03, pkt[0]);
        Assert.Equal(0xFE, pkt[1]);
        Assert.Equal(expectedControlId, pkt[2]);
        Assert.Equal(0x03, pkt[3]);
        Assert.Equal(0x01, pkt[4]);
        Assert.Equal(0x01, pkt[5]);
        Assert.Equal(0x00, pkt[6]);
        Assert.Equal(0x04, pkt[7]); // Alt
        Assert.Equal(0x3D, pkt[8]); // F4
        Assert.All(pkt[9..], b => Assert.Equal(0x00, b));
    }

    [Fact]
    public void RejectsInvalidKnobBindingParameters()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildKnobBindingPacket(0x03, 1, -1, "left", 0x01, 0x06));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildKnobBindingPacket(0x03, 1, 4, "left", 0x01, 0x06));
        Assert.Throws<ArgumentException>(() => Ch57xProtocol.BuildKnobBindingPacket(0x03, 1, 0, "up", 0x01, 0x06));
        Assert.Throws<ArgumentException>(() => Ch57xProtocol.BuildKnobBindingPacket(0x03, 1, 0, "", 0x01, 0x06));
        Assert.Throws<ArgumentException>(() => Ch57xProtocol.BuildKnobBindingPacket(0x03, 1, 0, "press", 0x00, 0x00));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(2)]
    public void BuildsLedModePacketAndValidatesBounds(int mode)
    {
        var pkt = Ch57xProtocol.BuildLedModePacket(0x03, mode);

        Assert.Equal(Ch57xProtocol.ReportLength, pkt.Length);
        Assert.Equal(0x03, pkt[0]);
        Assert.Equal(0xB0, pkt[1]);
        Assert.Equal(0x18, pkt[2]);
        Assert.Equal((byte)mode, pkt[3]);
        Assert.All(pkt[4..], b => Assert.Equal(0x00, b));
    }

    [Fact]
    public void RejectsInvalidLedModesAndBuildsCommitPacket()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildLedModePacket(0x03, -1));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildLedModePacket(0x03, 3));
        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildLedModePacket(0x05, 1));

        var commit = Ch57xProtocol.BuildCommitPacket(0x03);
        Assert.Equal(Ch57xProtocol.ReportLength, commit.Length);
        Assert.Equal(0x03, commit[0]);
        Assert.Equal(0xAA, commit[1]);
        Assert.Equal(0xAA, commit[2]);
        Assert.All(commit[3..], b => Assert.Equal(0x00, b));

        var commitZero = Ch57xProtocol.BuildCommitPacket(0x00);
        Assert.Equal(0x00, commitZero[0]);
        Assert.Equal(0xAA, commitZero[1]);
        Assert.Equal(0xAA, commitZero[2]);

        Assert.Throws<ArgumentOutOfRangeException>(() => Ch57xProtocol.BuildCommitPacket(0x04));
    }

    [Fact]
    public void ProgrammingSequencesSendLayerPayloadAndCommitInOrder()
    {
        List<byte[]> sent = [];
        var proto = new Ch57xProtocol(0x03, sent.Add, _ => { });

        var (mods, usage) = Ch57xProtocol.ParseHotkeyToHid("Ctrl+C");
        proto.ProgramKey(layer: 2, keyIndex: 1, mods, usage);

        Assert.Equal(3, sent.Count);
        Assert.Equal(0xA1, sent[0][1]);
        Assert.Equal(0x02, sent[0][2]);
        Assert.Equal(0xFE, sent[1][1]);
        Assert.Equal(0x02, sent[1][2]);
        Assert.Equal(0x01, sent[1][7]);
        Assert.Equal(0x06, sent[1][8]);
        Assert.Equal(0xAA, sent[2][1]);
        Assert.Equal(0xAA, sent[2][2]);

        sent.Clear();
        proto.ProgramMediaKey(layer: 1, keyIndex: 0, consumerUsage: 0x00E9);
        Assert.Equal(3, sent.Count);
        Assert.Equal(0xA1, sent[0][1]);
        Assert.Equal(0xFE, sent[1][1]);
        Assert.Equal(0x02, sent[1][4]);
        Assert.Equal(0xE9, sent[1][5]);
        Assert.Equal(0xAA, sent[2][1]);

        sent.Clear();
        proto.ProgramKnob(layer: 3, knobIndex: 0, direction: "right", modifiers: 0x08, hidKeyCode: 0x07);
        Assert.Equal(3, sent.Count);
        Assert.Equal(0xA1, sent[0][1]);
        Assert.Equal(0x03, sent[0][2]);
        Assert.Equal(0xFE, sent[1][1]);
        Assert.Equal(15, sent[1][2]);
        Assert.Equal(0xAA, sent[2][1]);

        sent.Clear();
        proto.SetLedMode(mode: 2);
        Assert.Equal(3, sent.Count);
        Assert.Equal(0xA1, sent[0][1]);
        Assert.Equal(0x01, sent[0][2]);
        Assert.Equal(0xB0, sent[1][1]);
        Assert.Equal(0x18, sent[1][2]);
        Assert.Equal(0x02, sent[1][3]);
        Assert.Equal(0xAA, sent[2][1]);
    }
}

using Decksmith;

public sealed class ControllerTests
{
    static RawController Device(int handle, string kind, Guid container) =>
        new(new($"device-{handle}", "Same product name", kind, kind == "keyboard" ? "Keyboard / pedal" : "Media controls"),
            handle, kind == "keyboard" ? (ushort)6 : (ushort)1, container);

    [Fact]
    public void PairsByUniquePhysicalContainerAndPreservesKeyboardIdentity()
    {
        var one = Guid.NewGuid();
        var two = Guid.NewGuid();
        var devices = RawController.Pair([
            Device(1, "keyboard", one), Device(2, "consumer", two),
            Device(3, "keyboard", two), Device(4, "consumer", one)
        ]).ToArray();
        Assert.Equal(2, devices.Length);
        var keyboard = Assert.Single(devices, d => d.Info.Id == "device-1");
        Assert.Equal("keyboard", keyboard.Info.Kind);
        Assert.Equal("Keyboard + media", keyboard.Info.Detail);
        Assert.True(keyboard.Owns(1));
        Assert.True(keyboard.Owns(4)); // Removal of either handle disconnects the pair.
        Assert.False(keyboard.Owns(2));
        Assert.False(keyboard.Owns(3));
    }

    [Theory]
    [InlineData("00000000-0000-0000-0000-000000000000")]
    [InlineData("00000000-0000-0000-ffff-ffffffffffff")]
    public void MissingOrSystemContainerLeavesMediaAsStandalone(string id)
    {
        Guid container = new(id);
        var devices = RawController.Pair([Device(1, "keyboard", container), Device(2, "consumer", container)]).ToArray();
        Assert.Equal(2, devices.Length);
        Assert.False(devices[0].Owns(2));
        Assert.Equal("consumer", devices[1].Info.Kind);
    }

    [Theory]
    [InlineData("keyboard")]
    [InlineData("consumer")]
    public void AmbiguousCompositeReceiverDoesNotCombineCollections(string third)
    {
        var id = Guid.NewGuid();
        var devices = RawController.Pair([Device(1, "keyboard", id), Device(2, "consumer", id), Device(3, third, id)]).ToArray();
        Assert.Equal(3, devices.Length);
        Assert.False(devices[0].Owns(2));
        Assert.False(devices[0].Owns(3));
    }

    [Fact]
    public void ConsumerSnapshotsProduceOnePressAndReleasePerButton()
    {
        var media = new ConsumerReports();
        List<(string, string, bool)> transitions = [];
        void Edge(string id, string name, bool down) => transitions.Add((id, name, down));
        media.Update(2, [0xe9, 0, 0xe9], Edge);
        media.Update(2, [0xe9, 0x0224], Edge);
        media.Update(2, [0xe9, 0x0224], Edge);
        media.Update(2, [0x0224], Edge);
        media.Update(2, [], Edge);
        media.Update(2, [0], Edge);
        Assert.Equal([("cc-00e9", "Volume up", true), ("cc-0224", "Back", true),
            ("cc-00e9", "Volume up", false), ("cc-0224", "Back", false)], transitions);
    }

    [Fact]
    public void ConsumerReleaseIsScopedToItsReportAndDisconnectClearsState()
    {
        var media = new ConsumerReports();
        List<(string, bool)> transitions = [];
        void Edge(string id, string name, bool down) => transitions.Add((id, down));
        media.Update(2, [0xcd], Edge);
        media.Update(3, [0xe2, 0xcd], Edge);
        media.Update(2, [], Edge);
        media.Update(3, [0xe2], Edge);
        media.Reset();
        media.Update(3, [], Edge);
        media.Update(3, [0xe2], Edge);
        Assert.Equal([("cc-00cd", true), ("cc-00e2", true), ("cc-00cd", false), ("cc-00e2", true)], transitions);
    }

    [Fact]
    public void PairedMediaDuplicatesDoNotIncludeOrdinaryKeyboardKeys()
    {
        Assert.True(ConsumerReports.IsMediaKey(0xaf)); // volume up
        Assert.True(ConsumerReports.IsMediaKey(0xb3)); // play/pause
        Assert.False(ConsumerReports.IsMediaKey(0x7c)); // F13
        Assert.False(ConsumerReports.IsMediaKey(0xa5)); // right Alt
    }

    [Fact]
    public void OpaqueDeviceIdIsCaseInsensitiveAndSourceSpecific()
    {
        string id = ControllerReports.Id("keyboard", "USB#my-device");
        Assert.Matches("^[a-f0-9]{32}$", id);
        Assert.Equal(id, ControllerReports.Id("keyboard", "usb#MY-DEVICE"));
        Assert.NotEqual(id, ControllerReports.Id("keyboard", "USB#other-device"));
        Assert.NotEqual(id, ControllerReports.Id("gamepad", "USB#my-device"));
    }

    [Fact]
    public void PedalDecodesAllCombinationsAndIgnoresPadding()
    {
        for (int mask = 0; mask < 8; mask++)
        {
            byte[] report = [1, 0, 3, 0, (byte)(mask & 1), (byte)((mask >> 1) & 1), (byte)(mask >> 2), 0, 0];
            Assert.Equal(mask, ControllerReports.Pedal(report));
        }
    }

    [Fact]
    public void InvalidReportsDoNotGeneratePhantomReleases()
    {
        Assert.Null(ControllerReports.Pedal([1, 0, 3, 0, 1, 1]));
        Assert.Null(ControllerReports.Pedal([3, 0, 3, 0, 1, 1, 0]));
        Assert.Null(ControllerReports.Pedal([1, 2, 3, 0, 1, 1, 0]));
        Assert.Null(ControllerReports.Pedal([1, 0, 0, 3, 1, 1, 0]));
        Assert.Null(ControllerReports.Pedal([1, 0, 3, 0, 1, 2, 0]));
    }

    [Fact]
    public void ExtendedKeyboardScansRemainDistinctAndIndependentOfLayout()
    {
        Assert.Equal("sc-001c", ControllerReports.Key(0x1c, 0, 13));
        Assert.Equal("sc-001c", ControllerReports.Key(0x1c, 1, 20));
        Assert.Equal("sc-e01c", ControllerReports.Key(0x1c, 2, 13));
        Assert.Equal("sc-e01c", ControllerReports.Key(0x1c, 3, 13));
        Assert.Equal("sc-e145", ControllerReports.Key(0x45, 4, 19));
        Assert.Equal("vk-00b3", ControllerReports.Key(0, 0, 0xb3));
        Assert.Null(ControllerReports.Key(0xff, 0, 13));
        Assert.Null(ControllerReports.Key(0, 0, 0));
    }

    [Fact]
    public void KeyRepeatsOrReleasesAfterDisconnectAreIgnored()
    {
        List<bool> changes = [];
        var edges = new ControllerEdges((_, _, down) => changes.Add(down));
        edges.Emit("sc-001c", "Enter", false);
        edges.Emit("sc-001c", "Enter", true);
        edges.Emit("sc-001c", "Enter", true);
        edges.Reset();
        edges.Emit("sc-001c", "Enter", false);
        edges.Emit("sc-001c", "Enter", true);
        edges.Emit("sc-001c", "Enter", false);
        Assert.Equal([true, true, false], changes);
    }

    [Fact]
    public void GamepadIgnoresReservedBitsAndAppliesTriggerThreshold()
    {
        Assert.Equal(0u, ControllerReports.Gamepad(0x0c00, 0, 30));
        Assert.Equal(0x11001u, ControllerReports.Gamepad(0x1001, 31, 30));
        Assert.Equal(0x28000u, ControllerReports.Gamepad(0x8000, 0, 255));
    }

    [Fact]
    public void JoystickTracksSimultaneousButtonsAndSkipsInitiallyHeldOnes()
    {
        List<(string, bool)> changes = [];
        var edges = new ControllerEdges((id, _, down) => changes.Add((id, down)));
        edges.Reset(ControllerReports.Joystick([2]));
        edges.Update(ControllerReports.Joystick([0, 1, 2, 64, 65]));
        edges.Update(ControllerReports.Joystick([1, 64]));
        edges.Update(ControllerReports.Joystick([64]));
        edges.Update(0);
        Assert.Equal([("button-1", true), ("button-64", true), ("button-1", false), ("button-64", false)], changes);
    }
}

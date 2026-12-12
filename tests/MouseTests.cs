using System.Runtime.InteropServices;
using Decksmith;

public sealed class MouseTests
{
    readonly MouseReports mouse = new();
    readonly List<(string Id, bool Down)> events = [];
    readonly ControllerEdges edges;

    public MouseTests() => edges = new((id, _, down) => events.Add((id, down)));

    void Send(ushort flags, short delta = 0) =>
        mouse.Update(new MouseReport { Buttons = flags, Delta = delta }, edges);

    [Fact]
    public void ReceiverOnlyRoutesTheSelectedMouseHandle()
    {
        var container = Guid.NewGuid();
        var devices = RawController.Pair([
            new(new("a", "Mouse", "mouse", ""), 1, 2, container),
            new(new("b", "Mouse", "mouse", ""), 2, 2, container),
            new(new("c", "Media", "consumer", ""), 3, 1, container),
            new(new("d", "Keyboard", "keyboard", ""), 4, 6, container)
        ]).ToArray();
        var selected = Assert.Single(devices, d => d.Info.Id == "a");
        Assert.True(selected.Owns(1));
        Assert.False(selected.Owns(2));
        Assert.False(selected.Owns(3));
        Assert.False(selected.Owns(4));
    }

    [Fact]
    public void RawMouseReadsOnlyAlignedButtonFlagsAndSignedDelta()
    {
        var bytes = new byte[24];
        Assert.Equal(bytes.Length, Marshal.SizeOf<MouseReport>());
        Array.Fill(bytes, (byte)0xff); // Include motion, raw buttons and device-specific data.
        bytes[4] = 0x0f; // Left and right down and up.
        bytes[5] = 0;
        mouse.Update(MemoryMarshal.Read<MouseReport>(bytes), edges);
        Assert.Empty(events);
        bytes[5] = 0x08; // Horizontal wheel.
        bytes[6] = 0x88; // -120 (0xff88).
        mouse.Update(MemoryMarshal.Read<MouseReport>(bytes), edges);
        Assert.Equal(("wheel-left", true), Assert.Single(events));
    }

    [Theory]
    [InlineData(0x10, "mouse-middle")]
    [InlineData(0x40, "mouse-back")]
    [InlineData(0x100, "mouse-forward")]
    public void ButtonsNeverRepeatWhileHeld(ushort press, string id)
    {
        ushort release = (ushort)(press << 1);
        Send(release);
        Send(press);
        Send(press);
        Send(0);
        Send(release);
        Assert.Equal([(id, true), (id, false)], events);
    }

    [Fact]
    public void WheelFractionsAccumulatePerAxisAndCancelOnReversal()
    {
        Send(0x400, 90);
        Send(0x800, 90);
        Send(0x400, -30);
        Assert.Empty(events);
        Send(0x800, 30);
        Send(0x400, 60);
        Send(0x400, -240);
        Send(0x800, -120);
        Assert.Equal([
            ("wheel-right", true), ("wheel-up", true), ("wheel-down", true),
            ("wheel-down", true), ("wheel-left", true)
        ], events);
    }

    [Fact]
    public void DisconnectDiscardsPartialWheelMovement()
    {
        Send(0x400, -80);
        Send(0x800, 80);
        mouse.Reset();
        Send(0x400, -80);
        Send(0x800, 80);
        Assert.Empty(events);
    }

    [Fact]
    public void ExtremeWheelDeltaIsBoundedAndDoesNotBlockOtherButtons()
    {
        Send(0x440, short.MinValue);
        Send(0x80);
        Assert.Equal(("mouse-back", true), events.First());
        Assert.Equal(("mouse-back", false), events.Last());
        Assert.Equal(8, events.Count(e => e.Id == "wheel-down"));
    }
}

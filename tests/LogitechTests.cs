using Decksmith;

public sealed class LogitechTests
{
    // Deliberately arbitrary feature indices to catch assumptions about a firmware revision.
    private sealed class Mouse
    {
        public byte Mode = 2;
        public byte Battery = 69;
        public byte[] DpiList = [0, 0, 100, 0xe0, 50, 0x64, 0];
        public int Dpi = 1200;
        public ushort Model = 0x409f;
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
            [0x0003] = 9, [0x1004] = 12, [0x2201] = 5, [0x8100] = 14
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
                case (9, 0):
                    Identities++;
                    reply[8] = (byte)(ChangeUnit ? Identities : 1);
                    reply[11] = (byte)(Model >> 8);
                    reply[12] = (byte)Model;
                    break;
                case (12, 1):
                    reply[4] = Battery;
                    break;
                case (14, 2):
                    reply[4] = Mode;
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
        Assert.Equal(new LogitechReading(69, 1200, true), mouse.Query());
        mouse.Battery = 255;
        mouse.Dpi = 0;
        Assert.Equal(new LogitechReading(null, 800, true), mouse.Query(expected: 1));
        Assert.Equal(0, mouse.Writes);
    }

    [Fact]
    public void BatteryStillWorksWithoutDpi()
    {
        var mouse = new Mouse();
        mouse.Features.Remove(0x2201);
        Assert.Equal(new LogitechReading(69, null, false), mouse.Query());
        Assert.Throws<InvalidOperationException>(() => mouse.Query(800));
        Assert.Equal(0, mouse.Writes);
    }

    [Theory]
    [InlineData(800)]
    [InlineData(1200)]
    [InlineData(1600)]
    [InlineData(2400)]
    public void ExplicitPresetRequiresHostModeAndReadback(int dpi)
    {
        var mouse = new Mouse { Slot = 0xff, Model = 0xc098 };
        Assert.Equal(new LogitechReading(69, dpi, true), mouse.Query(dpi, expected: 1));
        Assert.Equal(2, mouse.Identities);
        Assert.Equal(1, mouse.Writes);
    }

    [Fact]
    public void DiscreteListMustIncludeAllPresets()
    {
        var mouse = new Mouse { DpiList = [0, 3, 32, 4, 176, 6, 64, 9, 96] };
        Assert.True(mouse.Query().CanSetDpi);
        mouse.DpiList[8] = 95;
        Assert.False(mouse.Query().CanSetDpi);
        mouse.DpiList = [0, 0, 100, 0xe0, 75, 0x64, 0];
        Assert.Throws<InvalidOperationException>(() => mouse.Query(800));
        Assert.Equal(0, mouse.Writes);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(0)]
    [InlineData(3)]
    public void OnboardOrUnknownModeStaysReadOnly(byte mode)
    {
        var mouse = new Mouse { Mode = mode };
        Assert.False(mouse.Query().CanSetDpi);
        Assert.Throws<InvalidOperationException>(() => mouse.Query(1600));
        Assert.Equal(0, mouse.Writes);
    }

    [Fact]
    public void RejectsAmbiguousReceiverOrChangedUnit()
    {
        var mouse = new Mouse { Model = 0xc098 };
        Assert.Throws<IOException>(() => mouse.Query(800));
        mouse = new Mouse { ChangeUnit = true };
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
        Assert.Throws<ArgumentOutOfRangeException>(() => mouse.Query(900));
        Assert.Equal(0, mouse.Requests);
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

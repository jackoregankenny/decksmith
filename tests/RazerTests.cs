using System.Buffers.Binary;
using System.Text;
using Decksmith;

public sealed class RazerTests
{
    private sealed class FakeRazer(RazerDeviceSpec spec)
    {
        public int Dpi = 1600;
        public byte BatteryRaw = 204; // 80%
        public bool Charging = true;
        public byte PollingV1 = 0x01; // 1000 Hz
        public byte PollingV2 = 0x08; // 1000 Hz
        public bool CorruptCrc;
        public int BusyRetries;
        public int Writes;
        private byte[] lastResponse = new byte[RazerProtocol.FeatureReportLength];

        public LogitechReading Query(int? dpi = null, int? pollingHz = null)
        {
            var proto = new RazerProtocol(spec, SetFeature, GetFeature, _ => { });
            return proto.Query(dpi, pollingHz, CancellationToken.None);
        }

        private void SetFeature(byte[] report)
        {
            Assert.Equal(RazerProtocol.FeatureReportLength, report.Length);
            Assert.Equal(0x00, report[0]);
            var msg = report.AsSpan(1, RazerProtocol.PacketLength);
            Assert.Equal(spec.TransactionId, msg[1]);
            Assert.Equal(RazerProtocol.ComputeCrc(msg), msg[88]);

            var resp = report.ToArray();
            var rMsg = resp.AsSpan(1, RazerProtocol.PacketLength);
            rMsg[0] = 0x02; // Success
            var args = rMsg.Slice(8, 80);

            switch (msg[6], msg[7])
            {
                case (0x00, 0x81): // Firmware
                    args[0] = 2;
                    args[1] = 14;
                    break;
                case (0x00, 0x82): // Serial
                    Encoding.ASCII.GetBytes("PM2412H001234").CopyTo(args);
                    break;
                case (0x04, 0x85): // Get DPI
                    BinaryPrimitives.WriteUInt16BigEndian(args.Slice(1, 2), (ushort)Dpi);
                    BinaryPrimitives.WriteUInt16BigEndian(args.Slice(3, 2), (ushort)Dpi);
                    break;
                case (0x04, 0x05): // Set DPI
                    Writes++;
                    Dpi = BinaryPrimitives.ReadUInt16BigEndian(msg.Slice(9, 2));
                    break;
                case (0x07, 0x80): // Battery
                    args[1] = BatteryRaw;
                    break;
                case (0x07, 0x84): // Charging
                    args[1] = Charging ? (byte)1 : (byte)0;
                    break;
                case (0x00, 0x85): // Get Polling v1
                    args[0] = PollingV1;
                    break;
                case (0x00, 0x05): // Set Polling v1
                    Writes++;
                    PollingV1 = msg[8];
                    break;
                case (0x00, 0xc0): // Get Polling v2
                    args[1] = PollingV2;
                    break;
                case (0x00, 0x40): // Set Polling v2
                    Writes++;
                    PollingV2 = msg[9];
                    break;
                default:
                    rMsg[0] = 0x05; // Unsupported
                    break;
            }

            rMsg[88] = RazerProtocol.ComputeCrc(rMsg);
            if (CorruptCrc) rMsg[88] ^= 0xff;
            lastResponse = resp;
        }

        private void GetFeature(byte[] buffer)
        {
            if (BusyRetries > 0)
            {
                BusyRetries--;
                lastResponse.CopyTo(buffer, 0);
                buffer[1] = 0x01; // Busy
                return;
            }
            lastResponse.CopyTo(buffer, 0);
        }
    }

    [Fact]
    public void ReadsWirelessBatteryDpiPollingAndFirmware()
    {
        var spec = RazerMouse.KnownDevices[0x00c1]; // Viper V3 Pro Wireless
        var mouse = new FakeRazer(spec) { BusyRetries = 1 };
        var r = mouse.Query();

        Assert.Equal("Razer Viper V3 Pro (Wireless)", r.Name);
        Assert.Equal(80, r.Battery);
        Assert.True(r.Charging);
        Assert.Equal(1600, r.Dpi);
        Assert.True(r.CanSetDpi);
        Assert.Equal("Razer", r.Details?.Vendor);
        Assert.Equal("v2.14", r.Details?.Firmware);
        Assert.Equal(1000, r.Details?.ReportRateHz);
        Assert.True(r.Details?.CanSetPollingRate);
        Assert.Equal(0, mouse.Writes);
    }

    [Fact]
    public void SetsDpiAndHyperPollingRateWithReadback()
    {
        var spec = RazerMouse.KnownDevices[0x00c1]; // Viper V3 Pro Wireless (35000 DPI, 8000 Hz)
        var mouse = new FakeRazer(spec);
        var r = mouse.Query(dpi: 3200, pollingHz: 4000);

        Assert.Equal(3200, r.Dpi);
        Assert.Equal(4000, r.Details?.ReportRateHz);
        Assert.Equal(2, mouse.Writes);
    }

    [Fact]
    public void ClassicWiredMouseSetsStandardPollingAndSkipsBattery()
    {
        var spec = RazerMouse.KnownDevices[0x008a]; // Viper Mini (wired, 8500 DPI)
        var mouse = new FakeRazer(spec);
        var r = mouse.Query(dpi: 800, pollingHz: 500);

        Assert.Null(r.Battery);
        Assert.Equal(800, r.Dpi);
        Assert.Equal(500, r.Details?.ReportRateHz);
        Assert.Throws<ArgumentOutOfRangeException>(() => mouse.Query(dpi: 12000));
    }

    [Fact]
    public void RejectsCorruptedChecksum()
    {
        var spec = RazerMouse.KnownDevices[0x00b7]; // DeathAdder V3 Pro
        var mouse = new FakeRazer(spec) { CorruptCrc = true };
        Assert.Throws<IOException>(() => mouse.Query());
    }

    [Fact]
    public void LoadsDeclarativeRazerDeviceCatalog()
    {
        Assert.True(RazerMouse.KnownDevices.Count >= 20);
        Assert.True(RazerMouse.KnownDevices.ContainsKey(0x00c1));
        Assert.True(RazerMouse.KnownDevices.ContainsKey(0x0099));
        Assert.True(RazerMouse.TryParseHex("0x00C1", out int pid) && pid == 0x00c1);
    }
}

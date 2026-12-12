using System.Text.Json;
using Decksmith;

public sealed class SystemSnapshotTests
{
    [Fact]
    public void CpuMeasuresUtilizationBetweenConsecutiveSamples()
    {
        var meter = new CpuUsage();
        Assert.Null(meter.Sample(500, 750, 200, 1));
        Assert.Equal(30, meter.Sample(570, 830, 220, 1001));
        Assert.Equal(0, meter.Sample(670, 930, 220, 2001));
        Assert.Equal(100, meter.Sample(670, 930, 320, 3001));
    }

    [Fact]
    public void InvalidOrStaleIntervalsHaveNoReadingAndRecover()
    {
        var meter = new CpuUsage();
        meter.Sample(10, 20, 30, 0);
        Assert.Null(meter.Sample(10, 20, 30, 1000));
        Assert.Null(meter.Sample(20, 30, 40, 9000));
        Assert.Null(meter.Sample(5, 10, 10, 10000));
        Assert.Equal(50, meter.Sample(10, 15, 15, 11000));
    }

    [Fact]
    public void MissingEndpointIsDistinctFromMutedOrZero()
    {
        var sample = new SystemSnapshot(13, 71, 0, true, null, null);
        using var json = JsonDocument.Parse(JsonSerializer.Serialize(sample, JsonSerializerOptions.Web));
        var result = json.RootElement;
        Assert.True(result.GetProperty("muted").GetBoolean());
        Assert.Equal(0, result.GetProperty("volume").GetInt32());
        Assert.Equal(JsonValueKind.Null, result.GetProperty("micMuted").ValueKind);
        Assert.Equal(JsonValueKind.Null, result.GetProperty("app").ValueKind);
    }
}

using Decksmith;

public sealed class BatteryHistoryTests
{
    [Fact]
    public void RecordsOnlyChangesOrFifteenMinuteIntervalsAndCapsAt288()
    {
        var dir = Directory.CreateTempSubdirectory("decksmith-batt-").FullName;
        try
        {
            var store = new BatteryHistory(dir);
            long t = 1_700_000_000;
            var s1 = store.Record("logi-1", 80, false, t);
            Assert.Single(s1.Points);

            // Duplicate reading 5 min later is skipped.
            var s2 = store.Record("logi-1", 80, false, t + 300);
            Assert.Single(s2.Points);

            // Percentage drop 5 min later is recorded.
            var s3 = store.Record("logi-1", 78, false, t + 600);
            Assert.Equal(2, s3.Points.Length);

            // Same percentage after 15+ min is recorded.
            var s4 = store.Record("logi-1", 78, false, t + 1600);
            Assert.Equal(3, s4.Points.Length);

            // Reload from disk preserves points.
            var reloaded = new BatteryHistory(dir).Read("logi-1");
            Assert.Equal(3, reloaded.Points.Length);

            // Ring buffer caps at 288 points.
            for (int i = 0; i < 320; i++)
                store.Record("logi-cap", i % 100, false, t + i * 60);
            Assert.Equal(288, store.Read("logi-cap").Points.Length);
        }
        finally
        {
            Directory.Delete(dir, true);
        }
    }

    [Fact]
    public void ComputesDrainAndChargeRatesWithoutCrossContaminatingCycles()
    {
        long t = 1_700_000_000;
        BatteryPoint[] discharge =
        [
            new(t - 7200, 90, false),
            new(t - 3600, 86, false),
            new(t, 82, false)
        ];
        var d = BatteryHistory.Summarize(discharge);
        Assert.Equal(-4.0, d.RatePerHour);
        Assert.Equal(1230, d.EstimatedMinutes); // 82 / 4 * 60 = 1230 min

        // Previous discharge should not contaminate current charging segment.
        BatteryPoint[] charging =
        [
            new(t - 7200, 50, false),
            new(t - 3600, 10, true),
            new(t, 50, true)
        ];
        var c = BatteryHistory.Summarize(charging);
        Assert.Equal(40.0, c.RatePerHour);
        Assert.Equal(75, c.EstimatedMinutes); // 50 / 40 * 60 = 75 min
    }
}

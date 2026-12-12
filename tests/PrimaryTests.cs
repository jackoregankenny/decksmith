using Decksmith;

public sealed class PrimaryTests
{
    [Fact]
    public void PrimaryRequiresExplicitOptInAndSmokeAlwaysWins()
    {
        Assert.Equal(default, LaunchMode.Parse([]));
        Assert.Equal(default, LaunchMode.Parse(["--background"]));
        Assert.Equal(new LaunchMode(false, true, false), LaunchMode.Parse(["--primary"]));
        Assert.Equal(new LaunchMode(false, true, true), LaunchMode.Parse(["--background", "--primary"]));
        Assert.Equal(new LaunchMode(true, false, false), LaunchMode.Parse(["--primary", "--smoke", "--background"]));
    }

    [Fact]
    public void NormalStartupNeverTouchesHardware()
    {
        var session = new PrimarySession(null);
        session.Initialize();
        Assert.False(session.Start(Unexpected, Unexpected, Unexpected));
    }

    [Fact]
    public void ValidatedStartupConnectsBeforeArmingOnlyOnce()
    {
        List<string> calls = [];
        var session = new PrimarySession(_ => { });
        Assert.False(session.Start(Unexpected, Unexpected, Unexpected));
        session.Initialize();
        Assert.True(session.Start(() => calls.Add("open"), () => calls.Add("brightness"), () => calls.Add("arm")));
        Assert.Equal(["open", "brightness", "arm"], calls);
        Assert.False(session.Start(Unexpected, Unexpected, Unexpected));
        session.Initialize();
        Assert.False(session.Start(Unexpected, Unexpected, Unexpected));
    }

    [Fact]
    public void DisarmAndReloadBeforeReadyCancelAutomaticConnection()
    {
        var session = new PrimarySession(_ => { });
        session.Initialize();
        session.Cancel();
        Assert.False(session.Start(Unexpected, Unexpected, Unexpected));

        var reload = new PrimarySession(_ => { });
        reload.Initialize();
        reload.Initialize();
        Assert.False(reload.Start(Unexpected, Unexpected, Unexpected));
    }

    [Fact]
    public void BusyDeckNeverArmsOrRetriesAndDoesNotLogExceptionContents()
    {
        List<string> log = [];
        var session = new PrimarySession(log.Add);
        session.Initialize();
        var error = new InvalidOperationException("private device path");
        Assert.Throws<InvalidOperationException>(() => session.Start(() => throw error, Unexpected, Unexpected));
        session.Error("Primary startup", error);
        Assert.Contains(log, line => line.Contains("refused"));
        Assert.DoesNotContain(log, line => line.Contains("private"));
        Assert.False(session.Start(Unexpected, Unexpected, Unexpected));
    }

    [Fact]
    public void UnavailableBrightnessIsOptionalButConnectionLossPreventsArming()
    {
        var session = new PrimarySession(_ => { });
        session.Initialize();
        bool armed = false;
        Assert.True(session.Start(() => { }, () => throw new NotSupportedException(), () => armed = true));
        Assert.True(armed);

        var unplugged = new PrimarySession(_ => { });
        unplugged.Initialize();
        Assert.Throws<IOException>(() => unplugged.Start(() => { }, () => throw new IOException(), Unexpected));
        Assert.False(unplugged.Start(Unexpected, Unexpected, Unexpected));
    }

    [Fact]
    public void DiagnosticsTimestampTransitionsAndBoundImageProgress()
    {
        List<string> log = [];
        var session = new PrimarySession(log.Add);
        session.State(true, true);
        session.State(true, true);
        session.ImageWritten(-1);
        session.ImageWritten(15);
        for (int i = 0; i < 3; i++)
            for (int key = 14; key >= 0; key--) session.ImageWritten(key);
        session.State(false, false);
        Assert.All(log, line => Assert.True(DateTimeOffset.TryParse(line.Split(' ')[0], out _)));
        Assert.Single(log, line => line.Contains("actions armed"));
        Assert.Single(log, line => line.Contains("actions disarmed"));
        Assert.Equal(15, log.Count(line => line.Contains("images written")));
        Assert.Single(log, line => line.Contains("15/15"));
    }

    [Fact]
    public void DiagnosticsFailureDoesNotBlockDeviceStartup()
    {
        var session = new PrimarySession(_ => throw new UnauthorizedAccessException());
        session.Initialize();
        Assert.True(session.Start(() => { }, () => { }, () => { }));
    }

    static void Unexpected() => Assert.Fail("Unexpected device operation.");
}

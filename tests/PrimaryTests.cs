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

    [Fact]
    public void LowBatteryAlertFiresOnceAtOrBelowThresholdWhileDischarging()
    {
        var tracker = new LowBatteryAlertTracker();

        Assert.False(tracker.ShouldNotify("logi-001", 25, charging: false));
        Assert.False(tracker.ShouldNotify("logi-001", 16, charging: false));
        Assert.True(tracker.ShouldNotify("logi-001", 15, charging: false));
        Assert.False(tracker.ShouldNotify("logi-001", 15, charging: false));
        Assert.False(tracker.ShouldNotify("logi-001", 14, charging: false));
        Assert.False(tracker.ShouldNotify("logi-001", 10, charging: false));
        Assert.False(tracker.ShouldNotify("logi-001", null, charging: false));
        Assert.False(tracker.ShouldNotify("logi-001", 12, charging: false));
    }

    [Fact]
    public void LowBatteryAlertSkipsChargingAndResetsWithHysteresis()
    {
        var tracker = new LowBatteryAlertTracker();

        Assert.False(tracker.ShouldNotify("logi-001", 12, charging: true));
        Assert.True(tracker.ShouldNotify("logi-001", 12, charging: false));

        // Staying below ResetThreshold (20%) keeps alert suppressed even after small fluctuations.
        Assert.False(tracker.ShouldNotify("logi-001", 19, charging: false));
        Assert.False(tracker.ShouldNotify("logi-001", 15, charging: false));

        // Reaching ResetThreshold (20%) resets alert so a subsequent drop fires again.
        Assert.False(tracker.ShouldNotify("logi-001", 20, charging: false));
        Assert.True(tracker.ShouldNotify("logi-001", 15, charging: false));

        // Plugging in resets alert so unplugging while still low can notify again.
        Assert.False(tracker.ShouldNotify("logi-001", 14, charging: true));
        Assert.True(tracker.ShouldNotify("logi-001", 14, charging: false));
    }

    [Fact]
    public void LowBatteryAlertResetsOnDeviceSwitchDisconnectOrExplicitReset()
    {
        var tracker = new LowBatteryAlertTracker();

        Assert.True(tracker.ShouldNotify("logi-001", 14, charging: false));
        Assert.False(tracker.ShouldNotify("logi-001", 14, charging: false));

        // Switching to a different device alerts once for the new device.
        Assert.True(tracker.ShouldNotify("razer-002", 14, charging: false));
        Assert.False(tracker.ShouldNotify("razer-002", 13, charging: false));

        // Disconnecting (null/whitespace device id) resets state.
        Assert.False(tracker.ShouldNotify(null, null, charging: false));
        Assert.True(tracker.ShouldNotify("razer-002", 13, charging: false));

        Assert.False(tracker.ShouldNotify("   ", 10, charging: false));
        Assert.True(tracker.ShouldNotify("razer-002", 10, charging: false));

        // Explicit Reset clears state.
        tracker.Reset();
        Assert.True(tracker.ShouldNotify("razer-002", 10, charging: false));
    }

    [Fact]
    public void TrayFormatterFormatsMouseAndLightLabels()
    {
        Assert.Equal([800, 1200, 1600, 2400], TrayFormatter.QuickDpiSteps);
        Assert.Equal("Mouse: Disconnected", TrayFormatter.FormatMouseLabel(null));

        var wireless = new LogitechReading(82, 1600, true, "G502 X PLUS", false);
        Assert.Equal("G502 X PLUS · 82% · 1600 DPI", TrayFormatter.FormatMouseLabel(wireless));

        var charging = new LogitechReading(82, 1600, true, "Razer Viper V3 Pro (Wireless)", true);
        Assert.Equal("Razer Viper V3 Pro · 82% · Charging · 1600 DPI", TrayFormatter.FormatMouseLabel(charging));

        var wired = new LogitechReading(null, 1200, true, "Razer Viper V3 Pro (Wired)", null);
        Assert.Equal("Razer Viper V3 Pro · 1200 DPI", TrayFormatter.FormatMouseLabel(wired));

        Assert.Equal("Key Light: Offline", TrayFormatter.FormatLightActionLabel(null));
        Assert.Equal("Key Light: Turn Off (65%)", TrayFormatter.FormatLightActionLabel(new LightState("192.168.1.42", true, 65, 4500)));
        Assert.Equal("Key Light: Turn On", TrayFormatter.FormatLightActionLabel(new LightState("192.168.1.42", false, 65, 4500)));
    }

    [Fact]
    public void TrayFormatterTooltipReflectsStateAndNeverExceedsWinFormsLimit()
    {
        Assert.Equal("Decksmith · Live", TrayFormatter.FormatTooltip(true, true, null, null));
        Assert.Equal("Decksmith · Preview", TrayFormatter.FormatTooltip(true, false, null, null));
        Assert.Equal("Decksmith · Ready", TrayFormatter.FormatTooltip(false, false, null, null));

        var mouse = new LogitechReading(82, 1600, true, "G502 X PLUS", false);
        Assert.Equal("Decksmith · Mouse 82% · Live", TrayFormatter.FormatTooltip(true, true, mouse, null));

        var charging = new LogitechReading(82, 1600, true, "G502 X PLUS", true);
        Assert.Equal("Decksmith · Mouse 82% (Charging) · Ready", TrayFormatter.FormatTooltip(false, false, charging, null));

        var longNameNoBattery = new LogitechReading(null, null, false, new string('M', 120) + " (Wireless)", null);
        var lightOn = new LightState("192.168.1.42", true, 100, 5000);
        string longTooltip = TrayFormatter.FormatTooltip(true, false, longNameNoBattery, lightOn);
        Assert.True(longTooltip.Length <= 63, $"Tooltip exceeded 63 chars: {longTooltip.Length}");
        Assert.EndsWith("…", longTooltip);

        var longNameWithBattery = new LogitechReading(82, 1600, true, new string('X', 120), true);
        string batteryTooltip = TrayFormatter.FormatTooltip(true, false, longNameWithBattery, lightOn);
        Assert.True(batteryTooltip.Length <= 63, $"Tooltip exceeded 63 chars: {batteryTooltip.Length}");
    }

    static void Unexpected() => Assert.Fail("Unexpected device operation.");
}

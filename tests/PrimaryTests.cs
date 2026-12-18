using System.Drawing;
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

    [Fact]
    public void TrayConfigSummaryParsesCustomPagesDeskProfilesAndActiveState()
    {
        const string json = """
        {
          "version": 1,
          "active": "studio",
          "activeDeskProfile": "stream",
          "pages": [
            { "id": "everyday", "name": "Everyday" },
            { "id": "studio", "name": "Studio" },
            { "id": "studio", "name": "Duplicate Ignored" }
          ],
          "deskProfiles": [
            {
              "id": "stream",
              "name": "Live Stream",
              "pageId": "studio",
              "mouseProfile": 3,
              "mouseDpi": 1200,
              "light": { "on": true, "brightness": 80, "kelvin": 5000 }
            },
            {
              "id": "focus",
              "name": "Deep Focus",
              "pageId": "everyday",
              "mouseDpi": 1600,
              "lightOn": false
            }
          ]
        }
        """;

        var summary = TrayConfigSummary.Parse(json);

        Assert.Equal("studio", summary.ActivePageId);
        Assert.Equal("stream", summary.ActiveDeskProfileId);
        Assert.Equal(
            [new TrayPageItem("everyday", "Everyday"), new TrayPageItem("studio", "Studio")],
            summary.Pages);
        Assert.Equal(2, summary.DeskProfiles.Length);

        var stream = summary.DeskProfiles[0];
        Assert.Equal(new TrayDeskProfileItem("stream", "Live Stream", "studio", 3, 1200, true, 80, 5000), stream);

        var focus = summary.DeskProfiles[1];
        Assert.Equal(new TrayDeskProfileItem("focus", "Deep Focus", "everyday", null, 1600, false, null, null), focus);
    }

    [Fact]
    public void TrayConfigSummaryFallsBackToBuiltInDeskProfilesWhenAbsentOrEmpty()
    {
        const string absentJson = """
        {
          "version": 1,
          "active": "work",
          "pages": [
            { "id": "everyday", "name": "Everyday" },
            { "id": "work", "name": "Work" },
            { "id": "media", "name": "Media" }
          ]
        }
        """;

        var fromAbsent = TrayConfigSummary.Parse(absentJson);
        Assert.Equal("work", fromAbsent.ActivePageId);
        Assert.Null(fromAbsent.ActiveDeskProfileId);
        Assert.Equal(3, fromAbsent.Pages.Length);
        Assert.Equal(3, fromAbsent.DeskProfiles.Length);
        Assert.Equal(new TrayDeskProfileItem("work", "Daily / Work", "everyday", 1, 1600, true, 55, 4500), fromAbsent.DeskProfiles[0]);
        Assert.Equal(new TrayDeskProfileItem("gaming", "Gaming", "work", 2, 800, false, null, null), fromAbsent.DeskProfiles[1]);
        Assert.Equal(new TrayDeskProfileItem("call", "Video Call", "media", 1, null, true, 70, 4200), fromAbsent.DeskProfiles[2]);

        const string emptyJson = """
        {
          "version": 1,
          "active": "everyday",
          "pages": [{ "id": "everyday", "name": "Everyday" }],
          "deskProfiles": []
        }
        """;

        var fromEmpty = TrayConfigSummary.Parse(emptyJson);
        Assert.Equal(TrayConfigSummary.DefaultDeskProfiles, fromEmpty.DeskProfiles);
    }

    [Fact]
    public void TrayConfigSummaryHandlesNullEmptyAndMalformedJsonGracefully()
    {
        foreach (string? input in new[] { null, "", "   ", "{not valid json", "[]", "42", "null" })
        {
            var summary = TrayConfigSummary.Parse(input);
            Assert.Empty(summary.Pages);
            Assert.Null(summary.ActivePageId);
            Assert.Null(summary.ActiveDeskProfileId);
            Assert.Equal(TrayConfigSummary.DefaultDeskProfiles, summary.DeskProfiles);
        }
    }

    [Fact]
    public void TrayFormatterFormatsDeckActionAndMouseProfileLabels()
    {
        Assert.Equal("Stream Deck: Connect MK.2", TrayFormatter.FormatDeckActionLabel(false, false));
        Assert.Equal("Stream Deck: Preview (Go Live)", TrayFormatter.FormatDeckActionLabel(true, false));
        Assert.Equal("Stream Deck: Live (Pause)", TrayFormatter.FormatDeckActionLabel(true, true));

        var withRate = new MouseProfileInfo(1, true, true, 1000, [800, 1600], 1, 0, [], []);
        Assert.Equal("P1 · 1000Hz", TrayFormatter.FormatMouseProfileLabel(withRate));

        var withoutRate = new MouseProfileInfo(3, true, false, null, [1200], 0, 0, [], []);
        Assert.Equal("P3", TrayFormatter.FormatMouseProfileLabel(withoutRate));
    }

    [Fact]
    public void TrayFormatterFormatsSleepingMouseLabel()
    {
        Assert.Equal("Mouse: Disconnected", TrayFormatter.FormatMouseLabel(null));
        Assert.Equal("Mouse: Disconnected", TrayFormatter.FormatMouseLabel(null, sleeping: false));
        Assert.Equal("Mouse: Sleeping (move to wake)", TrayFormatter.FormatMouseLabel(null, sleeping: true));

        var awake = new LogitechReading(82, 1600, true, "G502 X PLUS", false);
        Assert.Equal("G502 X PLUS · 82% · 1600 DPI", TrayFormatter.FormatMouseLabel(awake, sleeping: true));
    }

    [Fact]
    public void MouseAutoReconnectAutoConnectsHighestPriorityOnStartup()
    {
        var policy = new MouseAutoReconnectPolicy();
        DetectedMouse wired = new("logi:C095", "G502 X PLUS (Wired)", "Logitech", "USB");
        DetectedMouse wireless = new("logi:C547", "LIGHTSPEED Receiver", "Logitech", "LIGHTSPEED");

        Assert.True(policy.AutoConnectEnabled);
        Assert.False(policy.Sleeping);
        Assert.Null(policy.PickReconnectTarget(currentlyConnected: false, activeCandidateId: null, []));
        Assert.Equal("logi:C095", policy.PickReconnectTarget(currentlyConnected: false, activeCandidateId: null, [wired, wireless]));
        Assert.Equal("logi:C547", policy.PickReconnectTarget(currentlyConnected: false, activeCandidateId: null, [wireless]));
    }

    [Fact]
    public void MouseAutoReconnectRespectsExplicitUserDisconnectUntilUserReconnects()
    {
        var policy = new MouseAutoReconnectPolicy();
        DetectedMouse wireless = new("logi:C547", "LIGHTSPEED Receiver", "Logitech", "LIGHTSPEED");

        policy.OnUserDisconnect();
        Assert.False(policy.AutoConnectEnabled);
        Assert.False(policy.Sleeping);
        Assert.Null(policy.PickReconnectTarget(currentlyConnected: false, activeCandidateId: null, [wireless]));
        Assert.Null(policy.PickReconnectTarget(currentlyConnected: true, activeCandidateId: "logi:C095", [wireless]));

        policy.OnUserConnect();
        Assert.True(policy.AutoConnectEnabled);
        Assert.False(policy.Sleeping);
        Assert.Equal("logi:C547", policy.PickReconnectTarget(currentlyConnected: false, activeCandidateId: null, [wireless]));
    }

    [Fact]
    public void MouseAutoReconnectKeepsAutoConnectEnabledAcrossWirelessSleep()
    {
        var policy = new MouseAutoReconnectPolicy();
        DetectedMouse wireless = new("logi:C547", "LIGHTSPEED Receiver", "Logitech", "LIGHTSPEED");

        policy.OnMouseSleep();
        Assert.True(policy.AutoConnectEnabled);
        Assert.True(policy.Sleeping);
        Assert.Equal("logi:C547", policy.PickReconnectTarget(currentlyConnected: false, activeCandidateId: null, [wireless]));

        policy.OnMouseConnected();
        Assert.True(policy.AutoConnectEnabled);
        Assert.False(policy.Sleeping);
    }

    [Fact]
    public void MouseAutoReconnectHandsOffSeamlesslyBetweenWiredAndWireless()
    {
        var policy = new MouseAutoReconnectPolicy();
        DetectedMouse wired = new("logi:C095", "G502 X PLUS (Wired)", "Logitech", "USB");
        DetectedMouse wireless = new("logi:C547", "LIGHTSPEED Receiver", "Logitech", "LIGHTSPEED");

        // Plugging in wired USB-C while connected to wireless receiver hands off to wired.
        Assert.Equal("logi:C095", policy.PickReconnectTarget(
            currentlyConnected: true,
            activeCandidateId: "logi:C547",
            [wired, wireless]));

        // Unplugging wired USB-C when wireless receiver is still present falls back to wireless.
        Assert.Equal("logi:C547", policy.PickReconnectTarget(
            currentlyConnected: true,
            activeCandidateId: "logi:C095",
            [wireless]));
    }

    [Fact]
    public void MouseAutoReconnectStaysPutWhenActiveConnectionStillPresentAndNoWiredUpgrade()
    {
        var policy = new MouseAutoReconnectPolicy();
        DetectedMouse wired = new("logi:C095", "G502 X PLUS (Wired)", "Logitech", "USB");
        DetectedMouse wireless = new("logi:C547", "LIGHTSPEED Receiver", "Logitech", "LIGHTSPEED");
        DetectedMouse razer = new("razer:00B6", "Razer Viper V3 Pro (Wired)", "Razer", "USB");

        // Already connected to wired Logitech -> stay put.
        Assert.Null(policy.PickReconnectTarget(
            currentlyConnected: true,
            activeCandidateId: "logi:C095",
            [wired, wireless]));

        // Already connected to wireless Logitech and only wireless is present -> stay put.
        Assert.Null(policy.PickReconnectTarget(
            currentlyConnected: true,
            activeCandidateId: "logi:C547",
            [wireless]));

        // Already connected to wireless Logitech and a non-Logitech USB mouse appears -> stay put.
        Assert.Null(policy.PickReconnectTarget(
            currentlyConnected: true,
            activeCandidateId: "logi:C547",
            [razer, wireless]));

        // Case-insensitive match on active candidate ID -> stay put.
        Assert.Null(policy.PickReconnectTarget(
            currentlyConnected: true,
            activeCandidateId: "LOGI:c095",
            [wired, wireless]));
    }

    [Fact]
    public void TrayPopoverLayoutAnchorsAboveTaskbarAndClampsToWorkArea()
    {
        var workArea = new Rectangle(0, 0, 1920, 1032);
        var popupSize = new Size(328, 420);

        // Normal bottom-right taskbar anchor with room on both sides: centered horizontally on cursor.
        Assert.Equal(
            new Point(1500 - 164, 1032 - 420 - 12),
            TrayPopoverLayout.AnchorAboveTray(new Point(1500, 1055), workArea, popupSize));

        // Right-edge clamping when tray icon sits near the far right corner.
        Assert.Equal(
            new Point(1920 - 328 - 12, 1032 - 420 - 12),
            TrayPopoverLayout.AnchorAboveTray(new Point(1870, 1055), workArea, popupSize));

        // Left-edge clamping when cursor is near the left edge.
        Assert.Equal(
            new Point(12, 1032 - 420 - 12),
            TrayPopoverLayout.AnchorAboveTray(new Point(40, 1055), workArea, popupSize));

        // Top-edge clamping when work area is shorter than the popup height.
        var shortWorkArea = new Rectangle(0, 0, 1920, 300);
        Assert.Equal(
            new Point(1500 - 164, 12),
            TrayPopoverLayout.AnchorAboveTray(new Point(1500, 320), shortWorkArea, popupSize));

        // Multi-monitor non-zero origin work area.
        var secondaryWorkArea = new Rectangle(1920, 40, 1920, 1000);
        Assert.Equal(
            new Point(1920 + 1920 - 328 - 12, 40 + 1000 - 420 - 12),
            TrayPopoverLayout.AnchorAboveTray(new Point(3810, 1060), secondaryWorkArea, popupSize));
    }

    [Fact]
    public void TrayPopoverLayoutValidatesArbitraryDpiInput()
    {
        foreach (var (text, expected) in new[]
        {
            ("100", 100),
            ("450", 450),
            ("1600", 1600),
            ("35000", 35000),
            (" 2400 ", 2400)
        })
        {
            Assert.True(TrayPopoverLayout.IsValidDpiInput(text, out int dpi), $"Expected valid DPI for '{text}'");
            Assert.Equal(expected, dpi);
        }

        foreach (string invalid in new[] { "50", "99", "35001", "40000", "", "   ", "abc", "-800", "1600.5", "1,600" })
        {
            Assert.False(TrayPopoverLayout.IsValidDpiInput(invalid, out int dpi), $"Expected invalid DPI for '{invalid}'");
            Assert.Equal(0, dpi);
        }
    }

    static void Unexpected() => Assert.Fail("Unexpected device operation.");
}

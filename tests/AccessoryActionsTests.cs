using Decksmith;

public class AccessoryActionsTests
{
    [Fact]
    public async Task MissingDeviceStopsTheEntireChainBeforeTheFirstStep()
    {
        using var live = new LiveSession();
        live.Set(true);
        var ticket = live.Issue()!.Value;
        Step[] steps = [new("media", "Mute"), new("light", "on"), new("dpi", "800")];
        List<string> calls = [];
        await Assert.ThrowsAsync<InvalidOperationException>(() => live.Run(ticket, steps, s => calls.Add(s.Kind),
            applyAccessory: (s, _) => { calls.Add(s.Kind); return Task.CompletedTask; }, ready: s => s.Kind == "light"));
        Assert.Empty(calls);
        await Assert.ThrowsAsync<InvalidOperationException>(() => live.Run(ticket, steps[..1], s => calls.Add(s.Kind)));
        Assert.Empty(calls);
    }

    [Theory]
    [InlineData("dpi", "0800")]
    [InlineData("dpi", "50")]
    [InlineData("dpi", "40000")]
    [InlineData("light", "brightness:101")]
    [InlineData("light", "http://192.168.1.5")]
    public void InvalidSettingsAreRejected(string kind, string value)
        => Assert.False(WindowsActions.Valid(new(kind, value)));

    [Fact]
    public async Task AccessoriesCompleteBeforeTheNextAction()
    {
        using var live = new LiveSession();
        live.Set(true);
        List<string> calls = [];
        await live.Run(live.Issue()!.Value, [new("dpi", "1600"), new("light", "brightness:65"), new("app", "Notepad")],
            s => calls.Add(s.Value), applyAccessory: async (s, token) =>
            {
                await Task.Yield();
                Assert.True(token.CanBeCanceled);
                calls.Add(s.Value);
            }, ready: _ => true);
        Assert.Equal(["1600", "brightness:65", "Notepad"], calls);
    }

    [Fact]
    public async Task DisarmingCancelsPendingHardwareWorkAndSubsequentSteps()
    {
        using var live = new LiveSession();
        live.Set(true);
        bool ran = false;
        var pending = live.Run(live.Issue()!.Value, [new("light","toggle"), new("app", "Notepad")],
            _ => ran = true, applyAccessory: (_, token) => Task.Delay(Timeout.Infinite, token), ready: _ => true);
        live.Set(false);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending);
        Assert.False(ran);
    }

    [Theory]
    [InlineData("100")]
    [InlineData("450")]
    [InlineData("650")]
    [InlineData("1600")]
    [InlineData("35000")]
    public void DpiShiftAcceptsArbitraryVariableDpi(string value)
        => Assert.True(WindowsActions.Valid(new("dpiShift", value)));

    [Theory]
    [InlineData("50")]
    [InlineData("0800")]
    [InlineData("40000")]
    [InlineData("")]
    [InlineData("abc")]
    [InlineData("-400")]
    public void DpiShiftRejectsInvalidDpi(string value)
        => Assert.False(WindowsActions.Valid(new("dpiShift", value)));

    [Fact]
    public async Task LiveSessionRunsDpiShiftAlongsideDpi()
    {
        using var live = new LiveSession();
        live.Set(true);
        List<string> calls = [];
        await live.Run(live.Issue()!.Value, [new("dpiShift", "650"), new("dpi", "1600")],
            s => calls.Add(s.Value), applyAccessory: (s, _) => { calls.Add($"{s.Kind}:{s.Value}"); return Task.CompletedTask; },
            ready: s => s.Kind is "dpi" or "dpiShift");
        Assert.Equal(["dpiShift:650", "dpi:1600"], calls);

        var ticket = live.Issue()!.Value;
        await Assert.ThrowsAsync<InvalidOperationException>(() => live.Run(ticket, [new("dpiShift", "450")],
            _ => { }, applyAccessory: (_, _) => Task.CompletedTask, ready: _ => false));
    }

    [Fact]
    public void MouseBindingsParserParsesHoldDpiAndStepsAndSkipsProtectedAndInvalidEntries()
    {
        const string json = """
        {
          "mouseBindings": [
            { "cid": 80, "name": "Left Click", "mode": "holdDpi", "holdDpi": 400 },
            { "cid": 81, "name": "Right Click", "mode": "steps", "steps": [{ "kind": "media", "value": "Mute" }] },
            { "cid": 83, "name": "Back Sniper", "mode": "holdDpi", "holdDpi": 450 },
            { "cid": 86, "name": "Forward Macro", "mode": "steps", "steps": [
                { "kind": "hotkey", "value": "Ctrl+C" },
                { "kind": "wait", "value": "50" },
                { "kind": "light", "value": "toggle" }
              ]
            },
            { "cid": 83, "name": "Duplicate Back", "mode": "holdDpi", "holdDpi": 1200 },
            { "cid": 82, "name": "Too Low DPI", "mode": "holdDpi", "holdDpi": 50 },
            { "cid": 84, "name": "Too High DPI", "mode": "holdDpi", "holdDpi": 40000 },
            { "cid": 85, "name": "Empty Steps", "mode": "steps", "steps": [] },
            { "cid": 87, "name": "Too Many Steps", "mode": "steps", "steps": [
                { "kind": "media", "value": "Mute" }, { "kind": "media", "value": "Mute" },
                { "kind": "media", "value": "Mute" }, { "kind": "media", "value": "Mute" },
                { "kind": "media", "value": "Mute" }, { "kind": "media", "value": "Mute" },
                { "kind": "media", "value": "Mute" }, { "kind": "media", "value": "Mute" },
                { "kind": "media", "value": "Mute" }
              ]
            },
            { "cid": 0, "name": "Zero CID", "mode": "holdDpi", "holdDpi": 800 },
            { "cid": 70000, "name": "Overflow CID", "mode": "holdDpi", "holdDpi": 800 },
            { "cid": 88, "name": "Unknown Mode", "mode": "other", "holdDpi": 800 }
          ]
        }
        """;

        var bindings = MouseBindingsParser.Parse(json);

        Assert.Equal(2, bindings.Length);

        Assert.Equal(83, bindings[0].Cid);
        Assert.Equal("Back Sniper", bindings[0].Name);
        Assert.Equal("holdDpi", bindings[0].Mode);
        Assert.Equal(450, bindings[0].HoldDpi);
        Assert.Null(bindings[0].Steps);

        Assert.Equal(86, bindings[1].Cid);
        Assert.Equal("Forward Macro", bindings[1].Name);
        Assert.Equal("steps", bindings[1].Mode);
        Assert.Null(bindings[1].HoldDpi);
        Assert.NotNull(bindings[1].Steps);
        Assert.Equal(3, bindings[1].Steps!.Length);
        Assert.Equal(new Step("hotkey", "Ctrl+C"), bindings[1].Steps![0]);
        Assert.Equal(new Step("wait", "50"), bindings[1].Steps![1]);
        Assert.Equal(new Step("light", "toggle"), bindings[1].Steps![2]);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("{}")]
    [InlineData("{\"mouseBindings\": null}")]
    [InlineData("{\"mouseBindings\": \"bad\"}")]
    [InlineData("not valid json")]
    [InlineData("[]")]
    public void MouseBindingsParserHandlesMissingOrMalformedJsonCleanly(string? json)
        => Assert.Empty(MouseBindingsParser.Parse(json));
}

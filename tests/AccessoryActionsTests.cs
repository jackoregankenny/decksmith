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
}

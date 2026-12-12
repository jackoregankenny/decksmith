using Decksmith;

public class AppShelfTests
{
    static string TestHost => Path.Combine(AppContext.BaseDirectory, "testhost.exe");
    static string Decksmith => Path.Combine(AppContext.BaseDirectory, "Decksmith.exe");

    [Fact]
    public void PinnedAppsComeFirstAndRunningWindowsDoNotDuplicatePins()
    {
        var shelf = new AppShelf(() => [Decksmith], () => [TestHost, Decksmith.ToUpperInvariant(), TestHost]);
        var apps = shelf.Refresh();

        Assert.Equal(2, apps.Count);
        Assert.Equal("pinned", apps[0].Source);
        Assert.Equal("running", apps[1].Source);
        Assert.Equal(Decksmith, shelf.Resolve(apps[0].Id), ignoreCase: true);
        Assert.Equal(TestHost, shelf.Resolve(apps[1].Id), ignoreCase: true);
        Assert.StartsWith("data:image/png;base64,", apps[0].Icon);
    }

    [Fact]
    public void StaleAndUnrecognizedIdsCannotSelectAnApplication()
    {
        var shelf = new AppShelf(() => [], () => [Decksmith]);
        var oldId = Assert.Single(shelf.Refresh()).Id;
        var newId = Assert.Single(shelf.Refresh()).Id;

        Assert.NotEqual(oldId, newId);
        Assert.True(Guid.TryParseExact(newId, "N", out _));
        Assert.Throws<InvalidOperationException>(() => shelf.Resolve(oldId));
        Assert.Throws<InvalidOperationException>(() => shelf.Resolve(Decksmith));
    }

    [Fact]
    public void MissingPinsAndNonAppsDoNotBlockTheRemainingChoices()
    {
        var shelf = new AppShelf(() => [AppContext.BaseDirectory, TestHost + ".missing.lnk"], () => [TestHost]);
        var item = Assert.Single(shelf.Refresh());
        Assert.Equal("running", item.Source);
    }
}

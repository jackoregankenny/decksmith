using System.Text.Json;
using Decksmith;

public sealed class ToggleAppsTests : IDisposable
{
    const string Id = "0123456789abcdef0123456789abcdef";
    readonly DirectoryInfo folder = Directory.CreateTempSubdirectory("Decksmith-toggle-");
    string Store => Path.Combine(folder.FullName, "toggles.json");

    ToggleApps Save(params ToggleTarget[] entries)
    {
        File.WriteAllText(Store, JsonSerializer.Serialize(entries));
        return new ToggleApps(folder.FullName);
    }

    [Theory]
    [InlineData("Example", @"shell:AppsFolder\Example.App_456!App")]
    [InlineData("Chat.Root|Chat", @"shell:AppsFolder\Chat.Root_987!App")]
    [InlineData("Editor (Beta)", @"shell:AppsFolder\Editor-Beta.12")]
    [InlineData("", "spotify:")]
    [InlineData("Store", "steam://open/main")]
    [InlineData("Synthetic Game", "steam://rungameid/123456")]
    [InlineData("Game", "battlenet://WoW")]
    public void ResolvesReviewedTargets(string process, string launch)
    {
        var target = new ToggleTarget(Id, "Example", process, launch);
        Assert.Equal(target, Save(target).Find(Id));
    }

    [Fact]
    public void TerminalFilterIsOptInAndLimitedToTheMappedWindows()
    {
        var target = new ToggleTarget(Id, "Terminal", "Console|Console (Beta)", @"shell:AppsFolder\Example.Console");
        Assert.Null(ToggleApps.TerminalQuery(target, [601]));
        var enabled = target with { ExcludeTerminalCommands = true };
        var saved = Save(enabled).Find(Id);
        Assert.NotNull(saved);
        Assert.Null(ToggleApps.TerminalQuery(saved, []));
        Assert.Equal("SELECT ProcessId FROM Win32_Process WHERE (ProcessId=601 OR ProcessId=704) AND CommandLine LIKE '% -e %'",
            ToggleApps.TerminalQuery(saved, [601, 704, 601]));
    }

    [Theory]
    [InlineData("cmd.exe /c whoami")]
    [InlineData("https://example.org")]
    [InlineData("spotify:other")]
    [InlineData("steam://rungameid/")]
    [InlineData("steam://rungameid/1?args")]
    [InlineData("steam://open/main\n")]
    [InlineData("battlenet://other")]
    [InlineData(@"shell:AppsFolder\..\program.exe")]
    [InlineData(@"shell:AppsFolder\app ""--args""")]
    [InlineData(@"shell:AppsFolder\app;extra")]
    [InlineData(@"shell:AppsFolder\app:extra")]
    [InlineData(@"\\server\share\app.exe")]
    [InlineData(@"C:\Example\script.ps1")]
    public void RejectsOtherProtocolsPathsAndArguments(string launch)
    {
        var toggles = Save(new ToggleTarget(Id, "Example", "", launch));
        Assert.Null(toggles.Find(Id));
    }

    [Fact]
    public void RevalidatesLocalExecutableWithoutRunningIt()
    {
        var path = Path.Combine(folder.FullName, "Sample App.exe");
        var target = new ToggleTarget(Id, "Example", "Sample", path);
        File.WriteAllText(path, "Synthetic test only");
        var apps = Save(target);
        Assert.Equal(target, apps.Find(Id));
        Assert.Null(Save(target with { Launch = path + " --help" }).Find(Id));
        Assert.Null(Save(target with { Launch = Path.Combine(folder.FullName, "other", "..", "Sample App.exe") }).Find(Id));
        Save(target);
        File.Delete(path);
        Assert.Null(apps.Find(Id));
    }

    [Fact]
    public void RejectsMissingDuplicateOrMalformedEntries()
    {
        var target = new ToggleTarget(Id, "Example", "App", "spotify:");
        Assert.Null(new ToggleApps(folder.FullName).Find(Id));
        Assert.Null(Save(target, target).Find(Id));
        Assert.Null(Save(target with { Process = "app||other" }).Find(Id));
        Assert.Null(Save(target with { Process = "app/path" }).Find(Id));
        Assert.Null(Save(target with { Id = Id.ToUpperInvariant() }).Find(Id.ToUpperInvariant()));
        File.WriteAllText(Store, "[");
        Assert.Null(new ToggleApps(folder.FullName).Find(Id));
    }

    public void Dispose()
    {
        foreach (var file in folder.GetFiles()) file.Delete();
        folder.Delete();
    }
}

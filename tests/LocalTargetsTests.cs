using System.Runtime.InteropServices;
using Decksmith;

public sealed class LocalTargetsTests : IDisposable
{
    readonly DirectoryInfo folder = Directory.CreateTempSubdirectory("Decksmith-targets-");
    string PathFor(string name) => Path.Combine(folder.FullName, name);

    string Document(string name = "Plan & notes.txt")
    {
        var path = PathFor(name);
        File.WriteAllText(path, "Decksmith test");
        return path;
    }

    [Fact]
    public void PreviewUsesShellIconsWithoutTrustingTheItem()
    {
        var app = LocalTargets.Preview(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"));
        var document = LocalTargets.Preview(Document());
        var directory = LocalTargets.Preview(folder.FullName);
        Assert.Equal("app", app.Kind);
        Assert.Equal("file", document.Kind);
        Assert.Equal("folder", directory.Kind);
        Assert.Equal("Plan & notes.txt", document.Name);
        foreach (var preview in new[] { app, document, directory })
        {
            Assert.Empty(preview.Id);
            Assert.StartsWith("data:image/png;base64,iVBOR", preview.Icon);
        }
        Assert.False(File.Exists(PathFor("targets.json")));
    }

    [Fact]
    public void RegistrationSurvivesRestartAndNeverAcceptsRawPaths()
    {
        var targets = new LocalTargets(folder.FullName);
        var path = Document();
        var item = targets.Register(path);
        Assert.Matches("^[0-9a-f]{32}$", item.Id);
        Assert.Equal(item.Id, targets.Register(path).Id);
        Assert.DoesNotContain("base64", File.ReadAllText(PathFor("targets.json")));
        var reopened = new LocalTargets(folder.FullName);
        Assert.Equal(item.Path, reopened.Find(item.Id)?.Path);
        Assert.Null(reopened.Find(path));
        Assert.False(WindowsActions.Valid(new("local", path), reopened));
        Assert.False(WindowsActions.Valid(new("local", item.Id)));
        Assert.True(WindowsActions.Valid(new("local", item.Id), reopened));
        File.Delete(path);
        Assert.Null(reopened.Find(item.Id));
        Assert.False(WindowsActions.Valid(new("local", item.Id), reopened));
    }

    [Fact]
    public async Task InvalidTargetPreventsTheEntireSequence()
    {
        var targets = new LocalTargets(folder.FullName);
        var item = targets.Register(Document());
        using var session = new LiveSession();
        session.Set(true);
        Step[] plan = [new("app", "Calculator"), new("local", item.Id)];
        var seen = new List<Step>();
        await session.Run(session.Issue()!.Value, plan, seen.Add, targets);
        Assert.Equal(plan, seen);
        seen.Clear();
        File.Delete(item.Path);
        await Assert.ThrowsAsync<ArgumentException>(() => session.Run(session.Issue()!.Value, plan, seen.Add, targets));
        Assert.Empty(seen);
    }

    [Theory]
    [InlineData("file.cmd")]
    [InlineData("file.bat")]
    [InlineData("file.ps1")]
    [InlineData("file.url")]
    [InlineData("file.js")]
    [InlineData("file.scr")]
    [InlineData("file.txt.vbs")]
    public void ScriptsAndIndirectLaunchersAreRejected(string name)
    {
        var targets = new LocalTargets(folder.FullName);
        var path = Document(name);
        Assert.Throws<IOException>(() => targets.Register(path));
        Assert.False(File.Exists(PathFor("targets.json")));
    }

    [Theory]
    [InlineData(@"\\server\docs\report.txt")]
    [InlineData(@"\\?\C:\folder\report.txt")]
    [InlineData(@"C:\folder\report.txt:stream")]
    [InlineData(@"C:report.txt")]
    [InlineData("file:///C:/folder/report.txt")]
    [InlineData("report.txt")]
    public void RejectNonlocalOrAmbiguousPathsBeforeAccess(string path)
    {
        var error = Assert.Throws<IOException>(() => LocalTargets.Preview(path));
        Assert.Contains("local drive path", error.Message);
    }

    [Fact]
    public void ShortcutIsResolvedOnceAndArgumentsAreRefused()
    {
        var path = Document();
        var link = PathFor("Project.lnk");
        var targets = new LocalTargets(folder.FullName);
        CreateShortcut(link, path, "");
        var item = targets.Register(link);
        Assert.Equal("Project", item.Name);
        Assert.Equal("file", item.Kind);
        Assert.Equal(path, item.Path, ignoreCase: true);
        File.Delete(link);
        CreateShortcut(link, Document("Other.txt"), "--example");
        var error = Assert.Throws<IOException>(() => targets.Register(link));
        Assert.Contains("arguments", error.Message);
        Assert.Equal(path, targets.Find(item.Id)?.Path, ignoreCase: true);
    }

    static void CreateShortcut(string link, string path, string arguments)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true)!)!;
        try
        {
            dynamic shortcut = shell.CreateShortcut(link);
            try
            {
                shortcut.TargetPath = path;
                shortcut.Arguments = arguments;
                shortcut.Save();
            }
            finally { Marshal.ReleaseComObject(shortcut); }
        }
        finally { Marshal.ReleaseComObject(shell); }
    }

    public void Dispose()
    {
        foreach (var file in folder.GetFiles()) file.Delete();
        folder.Delete();
    }
}

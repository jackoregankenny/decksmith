using System.Text.Json;
using Decksmith;

public sealed class StatusFileTests : IDisposable
{
    readonly DirectoryInfo root = Directory.CreateTempSubdirectory("decksmith-status-");

    string Write(string channel, string json)
    {
        var folder = root.CreateSubdirectory("status");
        string path = Path.Combine(folder.FullName, channel + ".json");
        File.WriteAllText(path, json);
        return path;
    }

    [Fact]
    public void OnlyVisibleFilesAndRecognizedFieldsReachTheUi()
    {
        Write("train", """{"text":"3 min","gauge":0,"ttlSeconds":90,"action":"ignored"}""");
        Write("other", """{"text":"Hidden"}""");
        var values = StatusFiles.Read(root.FullName, ["train", "train", "missing"]);
        Assert.Single(values);
        Assert.Equal(new StatusValue("3 min", 0), values["train"]);
        var sample = new SystemSnapshot(null, null, null, null, null, null) { Statuses = values };
        string json = JsonSerializer.Serialize(sample, JsonSerializerOptions.Web);
        Assert.Contains("\"statuses\":{\"train\":", json);
        Assert.DoesNotContain("ignored", json);
    }

    [Fact]
    public void ExpiryUsesLastWriteTimeAndClearsOnRefresh()
    {
        var path = Write("ci_2", """{"text":"Building","ttlSeconds":60}""");
        File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddMinutes(-2));
        Assert.True(StatusFiles.Read(root.FullName, ["ci_2"])["ci_2"].Stale);
        Write("ci_2", """{"text":"Done","gauge":100}""");
        Assert.Equal(new StatusValue("Done", 100), StatusFiles.Read(root.FullName, ["ci_2"])["ci_2"]);
    }

    [Fact]
    public void InvalidNamesTraversalAndExcessFilesAreIgnored()
    {
        Write("valid", """{"text":"OK"}""");
        Write(new string('a', 41), """{"text":"Too long"}""");
        File.WriteAllText(Path.Combine(root.FullName, "outside.json"), """{"text":"Outside"}""");
        Assert.Empty(StatusFiles.Read(root.FullName, ["../outside", @"..\outside", "VALID",
            "valid\n", new string('a', 41), "", "nul", "com1"]));
        Assert.Empty(StatusFiles.Read(root.FullName, Enumerable.Repeat("missing", 15).Append("valid")));
    }

    [Theory]
    [InlineData("[]")]
    [InlineData("{")]
    [InlineData("""{"text":"hello","text":"world"}""")]
    [InlineData("""{"text":"12345678901234567"}""")]
    [InlineData("""{"text":"a\nb"}""")]
    [InlineData("""{"text":"  "}""")]
    [InlineData("""{"text":"good","gauge":101}""")]
    [InlineData("""{"text":"good","gauge":-1}""")]
    [InlineData("""{"text":"good","ttlSeconds":0}""")]
    [InlineData("""{"text":"good","ttlSeconds":"99"}""")]
    public void MalformedChannelsDoNotBlockValidNeighbors(string json)
    {
        Write("bad", json);
        Write("huge", new string(' ', 4096) + """{"text":"big"}""");
        Write("ok", "\uFEFF" + """{"text":"Ready"}""");
        var result = StatusFiles.Read(root.FullName, ["bad", "huge", "ok"]);
        Assert.Equal("Ready", Assert.Single(result).Value.Text);
    }

    public void Dispose() => root.Delete(recursive: true);
}

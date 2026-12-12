using Decksmith;
using StreamDeckSharp;
using OpenMacroBoard.SDK;

public class RuntimeTests
{
    [Fact]
    public void ModelAndImagesMatchTheTargetWithoutOpeningHid()
    {
        Assert.Contains(new UsbVendorProductPair(0x0fd9, 0x0080), Hardware.StreamDeckMK2.UsbIds);
        var bitmap = KeyBitmap.Create.FromRgba32Array(72, 72, new byte[72 * 72 * 4]);
        Assert.Equal(72, bitmap.Width);
        Assert.Equal(72, bitmap.Height);
    }

    [Fact]
    public void DecodeWinMm()
    {
        Assert.Equal(new MidiSignal("note", 1, 60, 100), MidiSignal.Decode(0x643c90));
        Assert.Null(MidiSignal.Decode(0x003c90));
        Assert.Null(MidiSignal.Decode(0x643c80));
        Assert.Equal(new MidiSignal("cc", 16, 7, 127), MidiSignal.Decode(0x7f07bf));
        Assert.Equal(new MidiSignal("cc", 2, 1, 0), MidiSignal.Decode(0x0001b1));
    }

    [Theory]
    [InlineData("app", "cmd.exe")]
    [InlineData("app", "Notepad /a")]
    [InlineData("script", "calc.exe")]
    [InlineData("url", "file:///C:/Windows")]
    [InlineData("url", "shell:startup")]
    [InlineData("url", "https://u:p@example.org")]
    [InlineData("url", "https://example.org\" --argument")]
    [InlineData("hotkey", "Ctrl+Ctrl+S")]
    [InlineData("hotkey", "Ctrl+S+Enter")]
    [InlineData("volume", "101")]
    [InlineData("wait", "-1")]
    public void InvalidActions(string kind, string value) => Assert.False(WindowsActions.Valid(new(kind, value)));

    [Fact]
    public async Task TicketsAreOptInSingleUseAndRevocable()
    {
        using var session = new LiveSession();
        Assert.Null(session.Issue());
        var seen = new List<Step>();
        Step[] steps = [new("app", "Calculator"), new("wait", "1"), new("url", "https://example.com/"), new("media", "Mute"), new("hotkey", "Win+Shift+S")];
        session.Set(true);
        var id = session.Issue()!.Value;
        await session.Run(id, steps, seen.Add);
        Assert.Equal(steps.Where(s => s.Kind != "wait"), seen);
        await Assert.ThrowsAsync<InvalidOperationException>(() => session.Run(id, steps, seen.Add));
        id = session.Issue()!.Value;
        session.Set(false);
        session.Set(true);
        await Assert.ThrowsAsync<InvalidOperationException>(() => session.Run(id, steps, seen.Add));
        Assert.Equal(4, seen.Count);
    }

    [Fact]
    public async Task NeverExecuteAPartiallyInvalidSequence()
    {
        using var session = new LiveSession();
        session.Set(true);
        var seen = new List<Step>();
        await Assert.ThrowsAsync<ArgumentException>(() => session.Run(session.Issue()!.Value,
            [new("app", "Notepad"), new("app", "malicious.exe")], seen.Add));
        Assert.Empty(seen);
    }

    [Fact]
    public async Task DisarmCancelsPendingActions()
    {
        using var session = new LiveSession();
        session.Set(true);
        var seen = new List<Step>();
        var executing = session.Run(session.Issue()!.Value, [new("wait", "1000"), new("volume", "0")], seen.Add);
        session.Set(false);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => executing);
        Assert.Empty(seen);
    }

    [Fact]
    public void AtomicStorageRetainsPreviousRevision()
    {
        var folder = Directory.CreateTempSubdirectory();
        try
        {
            var store = new ProfileStore(folder.FullName);
            Assert.Null(store.Read());
            store.Save("first"); store.Save("second");
            Assert.Equal("second", new ProfileStore(folder.FullName).Read());
            Assert.Equal("first", File.ReadAllText(Path.Combine(folder.FullName, "pages.json.bak")));
        }
        finally
        {
            foreach (var file in folder.GetFiles()) file.Delete();
            folder.Delete();
        }
    }
}

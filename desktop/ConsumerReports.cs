namespace Decksmith;

// HID Consumer page (0x0c). Windows HidP_GetUsages returns a snapshot of the
// active buttons for a single report ID. Both ZMK's 8-bit and 16-bit array
// formats become ushort usages here, without assuming a firmware layout.
internal sealed class ConsumerReports
{
    readonly Dictionary<byte, HashSet<ushort>> byReport = [];

    // When paired, use the Consumer collection as the single source of
    // browser, media and launch commands, even on keyboards mirroring them
    // as VK_BROWSER_BACK through VK_LAUNCH_APP2.
    public static bool IsMediaKey(ushort vk) => vk is >= 0xa6 and <= 0xb7;

    public void Reset() => byReport.Clear();

    public void Update(byte reportId, ReadOnlySpan<ushort> pressed, Action<string, string, bool> edge)
    {
        var next = new HashSet<ushort>();
        foreach (ushort usage in pressed)
            if (usage != 0) next.Add(usage);

        // Independent report IDs can carry different buttons. An empty
        // report only releases the buttons held by that particular report.
        byReport.Remove(reportId, out var before);
        if (before != null)
            foreach (ushort usage in before)
                if (!next.Contains(usage) && !HeldElsewhere(usage))
                    edge($"cc-{usage:x4}", Label(usage), false);
        foreach (ushort usage in next)
            if (before?.Contains(usage) != true && !HeldElsewhere(usage))
                edge($"cc-{usage:x4}", Label(usage), true);

        if (next.Count > 0) byReport[reportId] = next;
    }

    bool HeldElsewhere(ushort usage) => byReport.Values.Any(keys => keys.Contains(usage));

    static string Label(ushort usage) => usage switch
    {
        0x006f => "Brightness up",
        0x0070 => "Brightness down",
        0x00b0 => "Play",
        0x00b1 => "Pause",
        0x00b2 => "Record",
        0x00b3 => "Fast forward",
        0x00b4 => "Rewind",
        0x00b5 => "Next track",
        0x00b6 => "Previous track",
        0x00b7 => "Stop",
        0x00b8 => "Eject",
        0x00cd => "Play / pause",
        0x00e2 => "Mute",
        0x00e9 => "Volume up",
        0x00ea => "Volume down",
        0x018a => "Mail",
        0x0192 => "Calculator",
        0x0221 => "Search",
        0x0223 => "Home",
        0x0224 => "Back",
        0x0225 => "Forward",
        0x0226 => "Stop loading",
        0x0227 => "Refresh",
        0x022a => "Bookmarks",
        _ => $"Consumer 0x{usage:X4}"
    };
}

namespace Decksmith;

internal sealed record DeckSpec(
    string Id,
    string Name,
    string Vendor,
    string Family,
    int Columns,
    int Rows,
    int KeyCount,
    int KeyPixels,
    int DialCount = 0,
    int SideButtonCount = 0,
    bool HasInfoStrip = false,
    bool Simulated = false);

// Unified hardware event across Elgato, Mirabox/Ajazz (mirajazz), Ulanzi D200/D200X, and mini pads.
// Kind: "key" | "dial" (Delta = -1/+1) | "dialPress" | "button"
internal sealed record DeckEvent(
    string Kind,
    int Index,
    bool Down = true,
    int Delta = 0);

// Contributor extension point for LCD decks & rotary control surfaces.
// ScanCandidates() must remain passive (never open HID handles).
internal interface IDeckAdapter : IDisposable
{
    string Family { get; }
    DeckSpec? ConnectedSpec { get; }
    DeckSpec[] ScanCandidates();
    void Connect(string? candidateId, Action<DeckEvent> onEvent, Action<string> onLost);
    void SetBrightness(int percent);
    bool SetKeyRgba(int index, byte[] rgba, int width, int height);
    void Disconnect();
}

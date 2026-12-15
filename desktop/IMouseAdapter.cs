namespace Decksmith;

internal sealed record DetectedMouse(
    string Id,
    string Name,
    string Vendor,
    string Transport);

internal sealed record DeskPresence(
    bool HasDeck,
    DetectedMouse[] Mice,
    string[] Keyboards,
    BluetoothBatteryInfo[] Bluetooth,
    DeckSpec[]? Decks = null);

// Contributor extension point: implement IMouseAdapter to add a new mouse
// protocol family (e.g. Corsair, SteelSeries, CompX, SinoWealth) without
// modifying the UI, battery history, or Stream Deck integration.
internal interface IMouseAdapter : IDisposable
{
    string Vendor { get; }
    bool Connected { get; }
    string? DeviceKey { get; }
    string? ActiveCandidateId { get; }
    DetectedMouse[] ScanCandidates();
    Task<LogitechReading> ConnectAsync(string? candidateId = null, CancellationToken token = default);
    Task<LogitechReading> ReadAsync(CancellationToken token = default);
    Task<LogitechReading> SetDpiAsync(int dpi, CancellationToken token = default);
    Task<LogitechReading> SetPollingRateAsync(int hz, CancellationToken token = default);
    void Disconnect();
}

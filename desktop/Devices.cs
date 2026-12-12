using System.Diagnostics;
using NAudio.Midi;
using OpenMacroBoard.SDK;
using StreamDeckSharp;

namespace Decksmith;

public record MidiSignal(string Type, int Channel, int Number, int Value)
{
    public static MidiSignal? Decode(int raw)
    {
        int channel = (raw & 15) + 1, number = (raw >> 8) & 127, value = (raw >> 16) & 127;
        return (raw & 0xf0) switch
        {
            0x90 when value > 0 => new("note", channel, number, value),
            0xb0 => new("cc", channel, number, value),
            _ => null
        };
    }
}

sealed class Devices(Control window, Action<object> input, Action<string> lost) : IDisposable
{
    IMacroBoard? board;
    MidiIn? midi;
    public bool DeckConnected => board != null;
    public string? MidiName { get; private set; }
    public static string[] Ports() => Enumerable.Range(0, MidiIn.NumberOfDevices)
        .Select(i => MidiIn.DeviceInfo(i).ProductName).ToArray();

    public void ConnectDeck()
    {
        if (board != null) return;
        // HID devices can be shareable. Don't assume a successful open means
        // another editor is absent.
        foreach (var name in new[] { "OpenDeck", "StreamDeck" })
        {
            var processes = Process.GetProcessesByName(name);
            foreach (var p in processes) p.Dispose();
            if (processes.Length > 0) throw new InvalidOperationException($"Quit {name} before connecting. Simulator still available.");
        }
        var device = StreamDeck.EnumerateDevices(Hardware.StreamDeckMK2)
            .FirstOrDefault(d => d.DevicePath.Contains("vid_0fd9&pid_0080", StringComparison.OrdinalIgnoreCase))
            ?? throw new FileNotFoundException("No compatible Stream Deck MK.2 found. Check USB and retry.");
        try
        {
            var current = device.Open();
            board = current;
            current.KeyStateChanged += (_, e) =>
            {
                if (e.IsDown && e.Key is >= 0 and < 15) Post(() =>
                {
                    if (board == current) input(new { type = "key", index = e.Key });
                });
            };
            current.ConnectionStateChanged += (_, e) =>
            {
                if (!e.NewConnectionState) Post(() =>
                {
                    if (board == current) lost("Stream Deck disconnected. Reconnect manually.");
                });
            };
            if (!current.IsConnected) throw new IOException("Device offline.");
        }
        catch
        {
            DisconnectDeck();
            throw new IOException("Cannot open the MK.2. Close other controller apps and retry.");
        }
    }
    public void SetPrimaryBrightness()
    {
        if (board?.IsConnected != true) throw new IOException("MK.2 disconnected during startup.");
        board.SetBrightness(70);
    }
    public bool Image(int index, string pixels)
    {
        if (board == null || index is < 0 or >= 15) return false;
        var rgba = Convert.FromBase64String(pixels);
        if (rgba.Length != 72 * 72 * 4) throw new InvalidDataException("Invalid key image.");
        board.SetKeyBitmap(index, KeyBitmap.Create.FromRgba32Array(72, 72, rgba));
        return true;
    }
    public void ConnectMidi(int index, string name)
    {
        if (MidiName != null) return;
        if (Ports().ElementAtOrDefault(index) != name) throw new IOException("MIDI ports changed. Refresh the list.");
        var current = new MidiIn(index);
        midi = current;
        try
        {
            current.MessageReceived += (_, e) =>
            {
                if (MidiSignal.Decode(e.RawMessage) is { } signal) Post(() =>
                {
                    if (midi == current) input(signal);
                });
            };
            current.Start();
            MidiName = name;
        }
        catch { DisconnectMidi(); throw; }
    }
    void Post(Action work)
    {
        try { if (window.IsHandleCreated) window.BeginInvoke(work); }
        catch (InvalidOperationException) when (window.Disposing || window.IsDisposed) { }
    }
    public void DisconnectDeck()
    {
        var old = board;
        board = null;
        old?.Dispose();
    }
    public void DisconnectMidi()
    {
        var old = midi;
        midi = null;
        MidiName = null;
        old?.Dispose();
    }
    public void Dispose()
    {
        try { DisconnectDeck(); } finally { DisconnectMidi(); }
    }
}

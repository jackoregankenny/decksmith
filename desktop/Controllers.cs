using System.Buffers.Binary;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using HidSharp;

[assembly: InternalsVisibleTo("tests")]

namespace Decksmith;

public record ControllerInfo(string Id, string Name, string Kind, string Detail);

internal static class ControllerReports
{
    public static string Id(string source, string path) => Convert.ToHexStringLower(
        SHA256.HashData(Encoding.UTF8.GetBytes($"{source}:{path.ToUpperInvariant()}")).AsSpan(0, 16));

    // Stream Deck Pedal 0FD9:0086. HID input report 1, key command 0,
    // little-endian payload size and three key states. Ignore HID padding.
    public static int? Pedal(ReadOnlySpan<byte> report)
    {
        if (report.Length < 7 || report[0] != 1 || report[1] != 0 ||
            BinaryPrimitives.ReadUInt16LittleEndian(report[2..]) != 3 ||
            report[4] > 1 || report[5] > 1 || report[6] > 1) return null;
        return report[4] | report[5] << 1 | report[6] << 2;
    }

    public static string? Key(ushort scan, ushort flags, ushort vk)
    {
        if (scan >= 0xff || vk >= 0xff || (flags & 6) == 6) return null;
        if (scan == 0) return vk == 0 ? null : $"vk-{vk:x4}";
        int prefix = (flags & 6) switch { 2 => 0xe000, 4 => 0xe100, _ => 0 };
        return $"sc-{prefix | scan:x4}";
    }

    public static uint Gamepad(ushort buttons, byte left, byte right) =>
        (uint)(buttons & 0xf3ff) | (left > 30 ? 1u << 16 : 0) | (right > 30 ? 1u << 17 : 0);

    public static ulong Joystick(ReadOnlySpan<ushort> usages)
    {
        ulong result = 0;
        foreach (int usage in usages)
            if (usage is >= 1 and <= 64) result |= 1UL << (usage - 1);
        return result;
    }
}

internal sealed class ControllerEdges(Action<string, string, bool> edge)
{
    readonly HashSet<string> held = [];
    ulong previous;

    public void Reset(ulong initial = 0)
    {
        held.Clear();
        previous = initial;
    }

    public void Update(ulong mask, (string Id, string Label)[]? mapping = null)
    {
        ulong changed = previous ^ mask;
        previous = mask;
        while (changed != 0)
        {
            int bit = System.Numerics.BitOperations.TrailingZeroCount(changed);
            changed &= changed - 1;
            var (id, name) = mapping == null ? ($"button-{bit + 1}", $"Button {bit + 1}") : mapping[bit];
            Emit(id, name, (mask & (1UL << bit)) != 0);
        }
    }

    public void Emit(string id, string name, bool down)
    {
        // Discard key repeat and releases without a corresponding press.
        if (down ? held.Add(id) : held.Remove(id)) edge(id, name, down);
    }

    // Wheel notches are instantaneous. Never hold them or issue a second live ticket.
    public void Pulse(string id, string name) => edge(id, name, true);
}

// One opt-in controller alongside the independent Deck and MIDI connections.
// All lifecycle methods and callbacks run on the WinForms thread.
public sealed class Controllers(Control window, Action<string, string, bool> edge, Action<string> lost) : IDisposable
{
    static readonly (string Id, string Label)[] Pedals =
        [("left", "Left pedal"), ("center", "Center pedal"), ("right", "Right pedal")];
    static readonly (string Id, string Label)[] Buttons =
    [
        ("dpad-up", "D-pad up"), ("dpad-down", "D-pad down"), ("dpad-left", "D-pad left"), ("dpad-right", "D-pad right"),
        ("start", "Start"), ("back", "Back"), ("ls", "Left stick"), ("rs", "Right stick"),
        ("lb", "Left bumper"), ("rb", "Right bumper"), default, default,
        ("a", "A"), ("b", "B"), ("x", "X"), ("y", "Y"), ("lt", "Left trigger"), ("rt", "Right trigger")
    ];

    sealed record Candidate(ControllerInfo Info, HidDevice? Pedal = null, RawController? Raw = null, uint? Slot = null);
    readonly Dictionary<string, Candidate> available = [];
    readonly ControllerEdges edges = new(edge);
    HidStream? pedal;
    RawController? raw;
    System.Windows.Forms.Timer? timer;
    bool disposed;

    public ControllerInfo? Connected { get; private set; }

    public IReadOnlyList<ControllerInfo> Scan()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        available.Clear();
        foreach (var device in DeviceList.Local.GetHidDevices(0x0fd9, 0x0086))
        {
            string id = ControllerReports.Id("pedal", device.DevicePath);
            available[id] = new(new(id, "Stream Deck Pedal", "pedal", $"Elgato · 3 pedals · {id[..6]}"), Pedal: device);
        }
        for (uint i = 0; i < 4; i++)
        {
            if (XInputGetState(i, out _) != 0) continue;
            string id = ControllerReports.Id("xinput", i.ToString());
            available[id] = new(new(id, $"Xbox controller {i + 1}", "gamepad", $"XInput slot {i + 1} · Buttons and triggers"), Slot: i);
        }
        foreach (var device in RawController.Scan())
            available[device.Info.Id] = new(device.Info, Raw: device);
        return available.Values.Select(d => d.Info).ToArray();
    }

    public void Connect(string id)
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (Connected?.Id == id) return;
        if (!available.TryGetValue(id, out var device)) throw new IOException("Scan and select a controller first.");
        Disconnect();
        try
        {
            if (device.Pedal != null) ConnectPedal(device.Pedal);
            else if (device.Slot is uint slot) ConnectGamepad(slot);
            else
            {
                device.Raw!.Register(window.Handle);
                raw = device.Raw;
            }
            Connected = device.Info;
        }
        catch
        {
            Disconnect();
            throw;
        }
    }

    void ConnectPedal(HidDevice device)
    {
        // HID allows shared opens. Avoid duplicate actions with another editor.
        foreach (var name in new[] { "OpenDeck", "StreamDeck" })
        {
            var processes = Process.GetProcessesByName(name);
            foreach (var process in processes) process.Dispose();
            if (processes.Length > 0) throw new InvalidOperationException($"Quit {name} before connecting the pedal.");
        }
        try
        {
            int length = device.GetMaxInputReportLength();
            if (length is < 7 or > 4096) throw new IOException();
            var stream = pedal = device.Open();
            stream.ReadTimeout = 500;
            _ = Task.Run(() => ReadPedal(stream, new byte[length]));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            throw new IOException("Pedal is busy or unavailable. Check USB and scan again.", e);
        }
    }

    void ReadPedal(HidStream stream, byte[] buffer)
    {
        void Post(Action action)
        {
            try { window.BeginInvoke(() => { if (pedal == stream) action(); }); }
            catch (InvalidOperationException) { } // Window closed.
        }

        int last = 0;
        try
        {
            while (Volatile.Read(ref pedal) == stream)
            {
                int length;
                try { length = stream.Read(buffer, 0, buffer.Length); }
                catch (TimeoutException) { continue; }
                if (length <= 0) break;
                if (ControllerReports.Pedal(buffer.AsSpan(0, length)) is int current && current != last)
                {
                    last = current;
                    Post(() => edges.Update((uint)current, Pedals));
                }
            }
        }
        catch (Exception e) when (e is IOException or ObjectDisposedException or UnauthorizedAccessException) { }
        Post(Lost);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct GamepadState
    {
        public uint Packet;
        public ushort Buttons;
        public byte Left, Right;
        public short LX, LY, RX, RY;
        public readonly uint Mask => ControllerReports.Gamepad(Buttons, Left, Right);
    }

    [DllImport("xinput1_4.dll")]
    static extern uint XInputGetState(uint slot, out GamepadState state);

    void ConnectGamepad(uint slot)
    {
        if (XInputGetState(slot, out var initial) != 0) throw new IOException("Controller offline. Scan again.");
        edges.Reset(initial.Mask); // Already held buttons must be released before use.
        var poll = timer = new System.Windows.Forms.Timer { Interval = 16 };
        poll.Tick += (_, _) =>
        {
            if (timer != poll) return;
            if (XInputGetState(slot, out var state) != 0) Lost();
            else edges.Update(state.Mask, Buttons);
        };
        poll.Start();
    }

    public void HandleMessage(ref Message m)
    {
        if (raw == null) return;
        if (m.Msg == 0xfe && m.WParam == 2 && raw.Owns(m.LParam)) Lost();
        else if (m.Msg == 0xff) raw.Read(m.LParam, edges);
    }

    void Lost()
    {
        var name = Connected?.Name;
        Disconnect();
        if (name != null) lost($"{name} disconnected. Scan to reconnect.");
    }

    public void Disconnect()
    {
        Connected = null;
        edges.Reset();
        timer?.Dispose();
        timer = null;
        raw?.Unregister();
        raw = null;
        Interlocked.Exchange(ref pedal, null)?.Dispose();
    }

    public void Dispose()
    {
        disposed = true;
        Disconnect();
    }
}

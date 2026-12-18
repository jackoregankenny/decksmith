using System.Diagnostics;
using System.Runtime.InteropServices;
using NAudio.CoreAudioApi;

namespace Decksmith;

public record Step(string Kind, string Value);

// Only physical input can issue a short-lived, single-use ticket. Disarming
// invalidates queued input and cancels any delay currently in progress.
public sealed class LiveSession : IDisposable
{
    readonly Dictionary<Guid, long> tickets = new();
    CancellationTokenSource? lifetime;
    public bool Armed => lifetime != null;
    public void Set(bool enabled)
    {
        lifetime?.Cancel();
        lifetime?.Dispose();
        tickets.Clear();
        lifetime = enabled ? new() : null;
    }
    public Guid? Issue()
    {
        if (!Armed) return null;
        var now = Environment.TickCount64;
        if (tickets.Count >= 128)
            foreach (var item in tickets.Where(t => t.Value < now).ToArray()) tickets.Remove(item.Key);
        if (tickets.Count >= 512) return null;
        var id = Guid.NewGuid();
        tickets.Add(id, now + 1500);
        return id;
    }
    public async Task Run(Guid id, Step[] steps, Action<Step> execute, LocalTargets? targets = null,
        Func<Step, CancellationToken, Task>? applyAccessory = null, Func<Step, bool>? ready = null)
    {
        if (lifetime == null || !tickets.Remove(id, out var expires) || expires < Environment.TickCount64)
            throw new InvalidOperationException("Input expired or live actions disabled.");
        if (steps.Length is < 1 or > 8 || !steps.All(step => WindowsActions.Valid(step, targets)))
            throw new ArgumentException("Unsupported action. Check the key's settings.");
        foreach (var step in steps)
            if (step.Kind is "light" or "dpi" or "dpiShift" && (applyAccessory == null || ready?.Invoke(step) != true))
                throw new InvalidOperationException(step.Kind == "light" ? "Connect a Key Light in Devices first." :
                    "Connect a compatible mouse with DPI control available in Devices first.");
        var token = lifetime.Token;
        foreach (var step in steps)
        {
            token.ThrowIfCancellationRequested();
            if (step.Kind == "wait") await Task.Delay(int.Parse(step.Value), token);
            else if (step.Kind is "light" or "dpi" or "dpiShift") await applyAccessory!(step, token);
            else execute(step);
        }
    }
    public void Dispose() => Set(false);
}

public static class WindowsActions
{
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool LockWorkStation();
    static readonly Dictionary<string, ushort> Media = new()
    {
        ["Volume up"] = 0xaf,
        ["Volume down"] = 0xae,
        ["Mute"] = 0xad,
        ["Play / pause"] = 0xb3,
        ["Next track"] = 0xb0,
        ["Previous track"] = 0xb1,
        ["Stop"] = 0xb2
    };
    static readonly Dictionary<string, string> Apps = new()
    {
        ["Calculator"] = "calc.exe",
        ["Notepad"] = "notepad.exe",
        ["File Explorer"] = "explorer.exe",
        ["Paint"] = "mspaint.exe",
        ["Task Manager"] = "Taskmgr.exe",
        ["Settings"] = "ms-settings:"
    };
    static readonly Dictionary<string, ushort> Mods = new() { ["Ctrl"] = 17, ["Alt"] = 18, ["Shift"] = 16, ["Win"] = 91 };
    static readonly Dictionary<string, ushort> Main = new()
    {
        ["Enter"] = 13,
        ["Esc"] = 27,
        ["Space"] = 32,
        ["Tab"] = 9,
        ["Backspace"] = 8,
        ["Delete"] = 46,
        ["Insert"] = 45,
        ["Home"] = 36,
        ["End"] = 35,
        ["Left"] = 37,
        ["Right"] = 39,
        ["Up"] = 38,
        ["Down"] = 40,
        ["PageUp"] = 33,
        ["PageDown"] = 34,
        ["PrintScreen"] = 44
    };
    static WindowsActions()
    {
        foreach (char c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") Main[c.ToString()] = c;
        for (int i = 1; i <= 24; i++) Main["F" + i] = (ushort)(111 + i);
    }

    public static bool Valid(Step s, LocalTargets? targets = null)
    {
        if (s?.Value is not { Length: > 0 and <= 1024 } v) return false;
        switch (s.Kind)
        {
            case "hotkey":
                var parts = v.Split('+');
                return Main.ContainsKey(parts[^1]) && parts[..^1].All(Mods.ContainsKey) && parts.Distinct().Count() == parts.Length;
            case "media": return Media.ContainsKey(v);
            case "light": return KeyLights.Valid(v);
            case "dpi":
            case "dpiShift":
                return v.Length is >= 3 and <= 5 && v[0] != '0' && v.All(char.IsAsciiDigit)
                    && int.TryParse(v, out var dpi) && dpi is >= 100 and <= 35000;
            case "app": return Apps.ContainsKey(v) || v == "Lock PC";
            case "local": return targets?.Find(v) != null;
            case "volume": return int.TryParse(v, out var level) && level is >= 0 and <= 100;
            case "wait": return int.TryParse(v, out var ms) && ms is >= 1 and <= 10000;
            case "page": return v.Length <= 40 && v.All(c => char.IsAsciiLetterOrDigit(c) || c == '-');
            case "url":
                return !v.Any(c => char.IsControl(c) || char.IsWhiteSpace(c) || c is '"' or '\\')
                && Uri.TryCreate(v, UriKind.Absolute, out var uri) && uri.Scheme is "https" or "http"
                && !string.IsNullOrEmpty(uri.Host) && uri.UserInfo.Length == 0 && !uri.IsUnc;
            default: return false;
        }
    }

    public static void Perform(Step s)
    {
        var v = s.Value;
        switch (s.Kind)
        {
            case "media": SendKeys([Media[v]]); break;
            case "hotkey": SendKeys(v.Split('+').Select(k => Mods.TryGetValue(k, out var mod) ? mod : Main[k]).ToArray()); break;
            case "app" when v == "Lock PC":
                if (!LockWorkStation()) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
                break;
            case "app":
                var file = Apps[v];
                if (file == "ms-settings:") OpenUri(file);
                else
                {
                    var root = file == "explorer.exe" ? Environment.GetFolderPath(Environment.SpecialFolder.Windows) : Environment.SystemDirectory;
                    var path = Path.Combine(root, file);
                    if (file is "notepad.exe" or "mspaint.exe" && !File.Exists(path))
                    {
                        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                        if (Path.IsPathFullyQualified(local))
                            path = Path.Combine(local, "Microsoft", "WindowsApps", file);
                    }
                    Process.Start(new ProcessStartInfo(path) { UseShellExecute = false })?.Dispose();
                }
                break;
            case "url": OpenUri(new Uri(v).AbsoluteUri); break;
            case "volume":
                using (var devices = new MMDeviceEnumerator())
                using (var endpoint = devices.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia))
                    endpoint.AudioEndpointVolume.MasterVolumeLevelScalar = int.Parse(v) / 100f;
                break;
            default: throw new ArgumentException("Unknown action");
        }
    }
    static void OpenUri(string address) => Process.Start(new ProcessStartInfo(address) { UseShellExecute = true })?.Dispose();

    // INPUT is aligned to a pointer and its union is sized to MOUSEINPUT.
    [StructLayout(LayoutKind.Sequential)]
    struct Input
    {
        public uint Type;
        public Keyboard Data;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Keyboard
    {
        public ushort Key, Scan;
        public uint Flags, Time;
        public nuint Extra, Padding;
    }
    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint count, Input[] inputs, int size);
    static void SendKeys(ushort[] keys)
    {
        static Input Event(ushort key, uint release) => new()
        {
            Type = 1,
            Data = new Keyboard
            {
                Key = key,
                Flags = release | (key is >= 33 and <= 40 or 44 or 45 or 46 or 91 or >= 0xad and <= 0xb3 ? 1u : 0u)
            }
        };
        var events = keys.Select(k => Event(k, 0)).Concat(keys.Reverse().Select(k => Event(k, 2))).ToArray();
        if (SendInput((uint)events.Length, events, Marshal.SizeOf<Input>()) != events.Length)
            throw new InvalidOperationException("Windows blocked keyboard input.");
    }
}

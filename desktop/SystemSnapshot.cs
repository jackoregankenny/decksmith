using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using NAudio.CoreAudioApi;

namespace Decksmith;

// Null means that a meter has no reading. In particular, never infer "unmuted"
// from an unavailable capture endpoint. No sample buffers are opened.
public sealed record SystemSnapshot(
    int? Cpu, int? Ram, int? Volume, bool? Muted, bool? MicMuted, string? App)
{
    static readonly CpuUsage cpu = new();
    public IReadOnlyDictionary<string, StatusValue>? Statuses { get; init; }

    public static SystemSnapshot Read(bool foreground, bool audio)
    {
        int? usage = GetSystemTimes(out var idle, out var kernel, out var user)
            ? cpu.Sample(idle, kernel, user, Environment.TickCount64)
            : null;
        var memory = new MemoryStatus { Length = (uint)Marshal.SizeOf<MemoryStatus>() };
        int? ram = GlobalMemoryStatusEx(ref memory) ? (int)memory.MemoryLoad : null;
        var output = audio ? Audio(DataFlow.Render) : default;
        bool? mic = audio ? Audio(DataFlow.Capture).Muted : null;
        return new(usage, ram, output.Volume, output.Muted, mic, foreground ? ForegroundApp() : null);
    }

    static (int? Volume, bool? Muted) Audio(DataFlow flow)
    {
        try
        {
            using var devices = new MMDeviceEnumerator();
            using var endpoint = devices.GetDefaultAudioEndpoint(flow, Role.Multimedia);
            var control = endpoint.AudioEndpointVolume;
            int? volume = flow == DataFlow.Render
                ? (int)Math.Round(control.MasterVolumeLevelScalar * 100)
                : null;
            return (volume, control.Mute);
        }
        catch (Exception ex) when (ex is CoreAudioException or ExternalException
            or UnauthorizedAccessException or InvalidOperationException or NotSupportedException)
        {
            // Devices can disappear or be disabled independently between samples.
            return default;
        }
    }

    static string? ForegroundApp()
    {
        var window = GetForegroundWindow();
        if (window == 0 || GetWindowThreadProcessId(window, out var pid) == 0 ||
            pid <= 0 || pid == Environment.ProcessId) return null;
        try
        {
            using var process = Process.GetProcessById(pid);
            // ProcessName omits .exe. Never request a window title, path or command line.
            var name = process.ProcessName;
            return string.IsNullOrWhiteSpace(name) ? null : name + ".exe";
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException
            or Win32Exception or UnauthorizedAccessException)
        {
            return null;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MemoryStatus
    {
        public uint Length, MemoryLoad;
        public ulong TotalPhys, AvailPhys, TotalPageFile, AvailPageFile,
            TotalVirtual, AvailVirtual, AvailExtendedVirtual;
    }

    [DllImport("kernel32.dll")]
    static extern bool GlobalMemoryStatusEx(ref MemoryStatus memory);
    [DllImport("kernel32.dll")]
    static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
    [DllImport("user32.dll")]
    static extern nint GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(nint window, out int pid);
}

public sealed class CpuUsage
{
    (long Idle, long Kernel, long User, long Time)? previous;

    public int? Sample(long idle, long kernel, long user, long now)
    {
        var prior = previous;
        previous = (idle, kernel, user, now);
        // Don't report the average since boot or across a long gap with widgets off.
        if (prior is not { } p || now - p.Time is <= 0 or > 5000 ||
            kernel < p.Kernel || user < p.User || idle < p.Idle) return null;
        // GetSystemTimes includes idle time in kernel time.
        var elapsed = (kernel - p.Kernel) + (user - p.User);
        var busy = elapsed - (idle - p.Idle);
        if (elapsed <= 0 || busy < 0) return null;
        return (int)Math.Round(100d * busy / elapsed);
    }
}

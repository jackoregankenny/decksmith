using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace Decksmith;

public sealed record ToggleTarget(string Id, string Name, string Process, string Launch, bool ExcludeTerminalCommands = false);

// Only the separately reviewed local store can specify a process or a launch
// destination. A profile can refer to an entry by opaque ID.
public sealed class ToggleApps(string directory)
{
    const string AppsFolder = @"shell:AppsFolder\";
    const string SteamGame = "steam://rungameid/";
    readonly string store = Path.Combine(directory, "toggles.json");

    public ToggleTarget? Find(string id)
    {
        if (id is not { Length: 32 } || !id.All(char.IsAsciiHexDigitLower)) return null;
        try
        {
            if (!File.Exists(store)) return null;
            var entries = JsonSerializer.Deserialize<ToggleTarget[]>(File.ReadAllText(store));
            if (entries == null) return null;
            var matches = entries.Where(t => t?.Id == id).Take(2).ToArray();
            if (matches.Length != 1) return null;
            var target = matches[0];
            if (string.IsNullOrWhiteSpace(target.Name) || target.Name.Any(char.IsControl) ||
                target.Process == null || target.Process.Length > 512 ||
                target.Process != "" && !target.Process.Split('|').All(ValidProcess) ||
                !ValidLaunch(target.Launch)) return null;
            return target;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or JsonException)
        {
            return null;
        }
    }

    static bool ValidProcess(string name) => name.Length is > 0 and <= 255 &&
        name.Trim() == name && name.All(c => char.IsLetterOrDigit(c) || "._- ()".Contains(c));

    static bool ValidLaunch(string launch)
    {
        if (string.IsNullOrWhiteSpace(launch)) return false;
        if (launch is "spotify:" or "steam://open/main" or "battlenet://WoW") return true;
        if (launch.StartsWith(SteamGame, StringComparison.Ordinal))
        {
            var id = launch[SteamGame.Length..];
            return id.Length is > 0 and <= 20 && id.All(char.IsAsciiDigit);
        }
        if (launch.StartsWith(AppsFolder, StringComparison.Ordinal))
        {
            var app = launch[AppsFolder.Length..];
            return app.Length is > 0 and <= 255 && app.Trim() == app && !app.Contains("..") &&
                app.Any(char.IsLetterOrDigit) && app.All(c => char.IsLetterOrDigit(c) || " ._!-".Contains(c));
        }
        if (launch.Length < 7 || !char.IsAsciiLetter(launch[0]) || launch[1] != ':' || launch[2] != '\\' ||
            launch.AsSpan(3).Contains(':') || !launch.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ||
            launch != Path.GetFullPath(launch) ||
            new DriveInfo(launch[..3]).DriveType is not (DriveType.Fixed or DriveType.Removable)) return false;
        var current = launch[..3];
        foreach (string part in launch[3..].Split('\\'))
        {
            if (part.EndsWith(' ') || part.EndsWith('.') || part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                return false;
            current = Path.Combine(current, part);
            if (File.GetAttributes(current).HasFlag(FileAttributes.ReparsePoint)) return false;
        }
        return File.Exists(launch);
    }

    public void Open(string id)
    {
        var target = Find(id) ?? throw new IOException("This app mapping is unavailable. Check its local launch target.");
        if (target.Process != "" && TryToggle(target)) return;
        var launch = target.Launch;
        ProcessStartInfo start;
        if (launch.StartsWith(AppsFolder, StringComparison.Ordinal))
        {
            var windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
            start = new(Path.Combine(windows, "explorer.exe")) { UseShellExecute = false };
            start.ArgumentList.Add(launch);
        }
        else if (launch.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            start = new(launch) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(launch)! };
        }
        else start = new(launch) { UseShellExecute = true };
        Process.Start(start)?.Dispose();
    }

    // Some terminal emulators use -e for a dedicated command window. Only
    // inspect candidates of an opted-in mapping. No names enter WQL and
    // only matching IDs come back from Windows.
    internal static string? TerminalQuery(ToggleTarget target, IEnumerable<int> candidates)
    {
        if (!target.ExcludeTerminalCommands) return null;
        var ids = candidates.Where(id => id > 0).Distinct().Select(id => $"ProcessId={id}");
        var filter = string.Join(" OR ", ids);
        return filter.Length == 0 ? null :
            $"SELECT ProcessId FROM Win32_Process WHERE ({filter}) AND CommandLine LIKE '% -e %'";
    }

    static HashSet<int> CommandTerminals(string query)
    {
        var ids = new HashSet<int>();
        try
        {
            dynamic locator = Activator.CreateInstance(Type.GetTypeFromProgID("WbemScripting.SWbemLocator", true)!)!;
            dynamic service = locator.ConnectServer(".", @"root\cimv2");
            foreach (dynamic row in service.ExecQuery(query))
                ids.Add((int)row.ProcessId);
        }
        catch (Exception e) when (e is COMException or TypeLoadException or Microsoft.CSharp.RuntimeBinder.RuntimeBinderException)
        {
            throw new IOException("Cannot distinguish terminal windows on this computer.", e);
        }
        return ids;
    }

    static bool TryToggle(ToggleTarget target)
    {
        const int Minimize = 6, Restore = 9;
        var foreground = GetForegroundWindow();
        GetWindowThreadProcessId(foreground, out var activeId);
        var windows = new Dictionary<int, nint>();
        foreach (var name in target.Process.Split('|'))
        {
            foreach (var process in Process.GetProcessesByName(name))
            {
                using (process)
                {
                    try
                    {
                        var window = process.Id == activeId ? foreground : process.MainWindowHandle;
                        if (window != 0 && IsWindowVisible(window)) windows[process.Id] = window;
                    }
                    catch (Exception ex) when (ex is Win32Exception or InvalidOperationException)
                    {
                        // A process can exit or become inaccessible during enumeration.
                    }
                }
            }
        }
        if (TerminalQuery(target, windows.Keys) is { } query)
            foreach (var id in CommandTerminals(query)) windows.Remove(id);
        var preferred = windows.TryGetValue(activeId, out var active) ? active : windows.Values.FirstOrDefault();
        if (preferred == 0 || !IsWindowVisible(preferred)) return false;
        if (preferred == foreground) ShowWindowAsync(preferred, Minimize);
        else
        {
            if (IsIconic(preferred)) ShowWindowAsync(preferred, Restore);
            SetForegroundWindow(preferred);
        }
        return true;
    }

    [DllImport("user32.dll")] static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint window, out int processId);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint window);
    [DllImport("user32.dll")] static extern bool IsIconic(nint window);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(nint window, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(nint window);
}

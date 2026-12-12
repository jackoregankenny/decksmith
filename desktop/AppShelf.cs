using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Decksmith;

public sealed record ShelfItem(string Id, string Name, string? Icon, string Source);

// Shelf ids live only until the next refresh. Looking at an icon must never
// authorize a launch or put an app in the persistent local target registry.
public sealed class AppShelf(Func<IEnumerable<string>> pinned, Func<IEnumerable<string>> running)
{
    public AppShelf() : this(PinnedShortcuts, VisibleApplications) { }

    volatile Dictionary<string, string> choices = new();

    public string Resolve(string id) => choices.TryGetValue(id, out var path) ? path
        : throw new InvalidOperationException("The app list changed. Choose the app again.");

    public IReadOnlyList<ShelfItem> Refresh()
    {
        var next = new Dictionary<string, string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var items = new List<ShelfItem>();
        void Add(string path, string source)
        {
            try
            {
                if (seen.Contains(path)) return;
                var target = LocalTargets.Preview(path);
                if (target.Kind != "app" || !seen.Add(target.Path)) return;
                var id = Guid.NewGuid().ToString("N");
                // Keep the inspected destination, never a mutable shortcut.
                next.Add(id, target.Path);
                items.Add(new(id, target.Name, target.Icon, source));
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or InvalidOperationException)
            {
                // A stale pin, unsupported link or inaccessible app should
                // not prevent dragging the other apps.
            }
        }
        foreach (var path in pinned()) Add(path, "pinned");
        foreach (var path in running()) Add(path, "running");
        choices = next;
        return items;
    }

    static IEnumerable<string> PinnedShortcuts()
    {
        // The shell has no complete, public list of pins. Classic desktop
        // links are a useful subset; don't parse private Taskband data.
        var roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        if (string.IsNullOrEmpty(roaming) || roaming.StartsWith(@"\\")) return [];
        var folder = Path.Combine(roaming, @"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar");
        try { return Directory.GetFiles(folder, "*.lnk").Order(StringComparer.CurrentCultureIgnoreCase); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return []; }
    }

    static IEnumerable<string> VisibleApplications()
    {
        // Match the usual rules for taskbar buttons without reading window
        // titles or command lines. EnumWindows visits foreground windows first.
        const int GwlExStyle = -20, ToolWindow = 0x80, AppWindow = 0x40000;
        const uint Owner = 4, Cloaked = 14;
        var ids = new HashSet<int>();
        var shell = GetShellWindow();
        EnumWindows((window, _) =>
        {
            if (window == shell || !IsWindowVisible(window)) return true;
            var style = GetWindowLongW(window, GwlExStyle);
            if ((style & ToolWindow) != 0) return true;
            if ((style & AppWindow) == 0 && GetWindow(window, Owner) != 0) return true;
            if (DwmGetWindowAttribute(window, Cloaked, out var cloaked, sizeof(int)) == 0 && cloaked != 0) return true;
            GetWindowThreadProcessId(window, out var pid);
            if (pid > 0 && pid != Environment.ProcessId) ids.Add(pid);
            return true;
        }, 0);
        foreach (var id in ids)
        {
            string? path;
            try
            {
                using var process = Process.GetProcessById(id);
                path = process.MainModule?.FileName;
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or Win32Exception)
            {
                continue; // Window closed or process is protected.
            }
            if (path == null || !path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) continue;
            // Launching a host directly won't reopen the application it hosts.
            if (Path.GetFileName(path).ToLowerInvariant() is "applicationframehost.exe" or "shellexperiencehost.exe"
                or "conhost.exe" or "msedgewebview2.exe" or "dllhost.exe" or "rundll32.exe") continue;
            yield return path;
        }
    }

    delegate bool WindowCallback(nint window, nint state);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, nint state);
    [DllImport("user32.dll")] static extern nint GetShellWindow();
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint window);
    [DllImport("user32.dll")] static extern nint GetWindow(nint window, uint command);
    [DllImport("user32.dll")] static extern int GetWindowLongW(nint window, int index);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint window, out int processId);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(nint window, uint attribute, out int value, int size);
}

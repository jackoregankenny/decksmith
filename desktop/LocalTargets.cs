using System.Diagnostics;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Text.Json;

namespace Decksmith;

public record LocalTarget(string Id, string Name, string Path, string Kind, string? Icon)
{
    public bool Toggle { get; init; }
}

// Only explicit native drops and selections are registered. A mapping holds an
// opaque reference, never a path to execute, arguments or a shell command.
public sealed class LocalTargets(string directory)
{
    readonly string store = Path.Combine(directory, "targets.json");
    readonly ToggleApps toggles = new(directory);
    readonly Dictionary<string, LocalTarget> targets = new();
    bool loaded;

    // Accept regular documents and media via their default file associations.
    // Shell shortcuts and executables require separate handling below.
    static readonly HashSet<string> Documents = new(StringComparer.OrdinalIgnoreCase)
    {
        ".txt", ".md", ".log", ".json", ".xml", ".yaml", ".yml", ".toml", ".csv", ".tsv",
        ".pdf", ".rtf", ".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp", ".epub",
        ".jpg", ".jpeg", ".png", ".webp", ".gif", ".tiff", ".tif", ".heic", ".bmp", ".ico", ".avif",
        ".mp3", ".mp4", ".wav", ".flac", ".ogg", ".m4a", ".mov", ".mkv", ".webm", ".avi", ".mid", ".midi",
        ".psd", ".ai", ".blend", ".glb", ".gltf", ".obj", ".stl", ".als", ".flp", ".rpp", ".zip", ".7z"
    };

    void Load()
    {
        if (loaded) return;
        if (File.Exists(store))
        {
            var data = JsonSerializer.Deserialize<LocalTarget[]>(File.ReadAllText(store))
                ?? throw new JsonException();
            foreach (var target in data)
            {
                if (target == null || !Guid.TryParseExact(target.Id, "N", out _) ||
                    string.IsNullOrEmpty(target.Path) || string.IsNullOrEmpty(target.Name))
                    throw new JsonException();
                targets[target.Id] = target with { Icon = null };
            }
        }
        loaded = true;
    }

    public static LocalTarget Preview(string path)
    {
        var (source, kind) = Inspect(path);
        var name = kind is "app" or "shortcut" ? Path.GetFileNameWithoutExtension(source) : Path.GetFileName(source);
        if (kind == "app")
        {
            try
            {
                var title = FileVersionInfo.GetVersionInfo(source).FileDescription?.Trim();
                if (title is { Length: > 0 and <= 100 } && !title.Any(char.IsControl)) name = title;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ExternalException)
            {
                // Some execution aliases don't have readable version resources.
            }
        }
        var resolved = source;
        if (kind == "shortcut")
        {
            (resolved, kind) = Inspect(Shortcut.Read(source));
            if (kind == "shortcut") throw new IOException("Drop the original item instead of a chain of shortcuts.");
        }
        return new("", string.IsNullOrWhiteSpace(name) ? resolved : name, resolved, kind, ShellIcon.Read(resolved, kind));
    }

    public LocalTarget Register(string path)
    {
        var item = Preview(path);
        try { Load(); }
        catch (JsonException ex) { throw new IOException("Cannot read targets.json. Check your local app mappings.", ex); }
        var match = targets.Values.FirstOrDefault(t => t.Kind == item.Kind &&
            string.Equals(t.Path, item.Path, StringComparison.OrdinalIgnoreCase));
        item = item with { Id = match?.Id ?? Guid.NewGuid().ToString("N") };
        if (match == null)
        {
            var records = targets.Values.Append(item).Select(t => t with { Icon = null });
            File.WriteAllText(store + ".tmp", JsonSerializer.Serialize(records));
            File.Move(store + ".tmp", store, true);
        }
        else item = item with { Name = match.Name };
        targets[item.Id] = item;
        return item;
    }

    public LocalTarget? Find(string id)
    {
        if (!Guid.TryParseExact(id, "N", out _)) return null;
        try
        {
            Load();
            if (!targets.TryGetValue(id, out var item))
                return toggles.Find(id) is { } t ? new LocalTarget(t.Id, t.Name, t.Launch, "app", null) { Toggle = t.Process.Length > 0 } : null;
            var (path, kind) = Inspect(item.Path);
            if (kind == "shortcut" || kind != item.Kind || path != item.Path) return null;
            if (item.Icon == null)
                targets[id] = item = item with { Icon = ShellIcon.Read(path, kind) };
            return item;
        }
        catch (Exception ex) when (ex is IOException or JsonException or ArgumentException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    public void Open(string id)
    {
        // Recheck at execution too, in case the item disappeared during a delay.
        var item = Find(id) ?? throw new IOException("Item unavailable. Drop it onto this key again.");
        if (!targets.ContainsKey(id)) { toggles.Open(id); return; }
        var start = new ProcessStartInfo(item.Path) { UseShellExecute = item.Kind != "app" };
        if (item.Kind == "app") start.WorkingDirectory = Path.GetDirectoryName(item.Path)!;
        Process.Start(start)?.Dispose();
    }

    static (string Path, string Kind) Inspect(string path)
    {
        if (string.IsNullOrEmpty(path) || path.Length < 3 || !char.IsAsciiLetter(path[0]) ||
            path[1] != ':' || path[2] is not ('\\' or '/') || path.AsSpan(2).Contains(':') ||
            path.Any(c => char.IsControl(c) || c is '"' or '*' or '?' or '<' or '>' or '|'))
            throw new IOException("Choose a local drive path.");
        path = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path));
        if (new DriveInfo(path[..3]).DriveType is not (DriveType.Fixed or DriveType.Removable))
            throw new IOException("Only local drives are supported.");

        // Walk from the root outwards so a junction cannot turn a subsequent
        // attributes or icon lookup into an access to a network share.
        var current = path[..3];
        var attributes = File.GetAttributes(current);
        foreach (var part in path[3..].Split('\\', StringSplitOptions.RemoveEmptyEntries))
        {
            if (part.EndsWith(' ') || part.EndsWith('.')) throw new IOException("Invalid Windows path.");
            current = Path.Combine(current, part);
            attributes = File.GetAttributes(current);
            if (attributes.HasFlag(FileAttributes.ReparsePoint) && new FileInfo(current).LinkTarget != null)
                throw new IOException("Choose the original item instead of a symbolic link or junction.");
        }
        if (attributes.HasFlag(FileAttributes.Directory)) return (path, "folder");
        var extension = Path.GetExtension(path);
        if (extension.Equals(".lnk", StringComparison.OrdinalIgnoreCase)) return (path, "shortcut");
        if (extension.Equals(".exe", StringComparison.OrdinalIgnoreCase)) return (path, "app");
        if (Documents.Contains(extension)) return (path, "file");
        throw new IOException("Unsupported file type. Choose an app, folder, document or media file.");
    }
}

static class Shortcut
{
    // Only the first eight slots of IShellLinkW are needed. Read the raw path
    // without asking the shell to search for or repair a broken shortcut.
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size, nint findData, uint flags);
        void GetIDList(out nint id);
        void SetIDList(nint id);
        void GetDescription(nint text, int size);
        void SetDescription(nint text);
        void GetWorkingDirectory(nint path, int size);
        void SetWorkingDirectory(nint path);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int size);
    }

    public static string Read(string path)
    {
        var type = Type.GetTypeFromCLSID(new("00021401-0000-0000-C000-000000000046"))!;
        var link = (IShellLinkW)Activator.CreateInstance(type)!;
        try
        {
            ((IPersistFile)link).Load(path, 0);
            var target = new StringBuilder(260);
            var args = new StringBuilder(32768);
            link.GetArguments(args, args.Capacity);
            if (args.Length != 0) throw new IOException("This shortcut uses arguments. Drop the app itself instead.");
            const uint RawPath = 4;
            link.GetPath(target, target.Capacity, 0, RawPath);
            if (target.Length is 0 or >= 259) throw new IOException("Cannot resolve the shortcut. Drop the original item.");
            return Environment.ExpandEnvironmentVariables(target.ToString());
        }
        catch (COMException ex) { throw new IOException("Cannot read this shortcut. Drop the original item.", ex); }
        finally { Marshal.ReleaseComObject(link); }
    }
}

static class ShellIcon
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct FileInfoNative
    {
        public nint Icon;
        public int Index;
        public uint Attributes;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string DisplayName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)] public string TypeName;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern nuint SHGetFileInfo(string name, FileAttributes attributes, out FileInfoNative info, uint size, uint flags);
    [DllImport("user32.dll")]
    static extern bool DestroyIcon(nint icon);

    public static string? Read(string path, string kind)
    {
        try
        {
            if (kind == "app")
            {
                using var embedded = Icon.ExtractIcon(path, 0, 64);
                if (embedded != null) return Encode(embedded);
            }
            // Ask for the registered type icon, never a shell thumbnail or
            // custom icon location supplied by an untrusted document.
            const uint IconFlag = 0x100, UseAttributes = 0x10;
            bool folder = kind == "folder";
            var name = folder ? "folder" : "file" + Path.GetExtension(path);
            if (SHGetFileInfo(name, folder ? FileAttributes.Directory : FileAttributes.Normal,
                out var info, (uint)Marshal.SizeOf<FileInfoNative>(), IconFlag | UseAttributes) == 0 || info.Icon == 0)
                return null;
            try
            {
                using var icon = Icon.FromHandle(info.Icon);
                return Encode(icon);
            }
            finally { DestroyIcon(info.Icon); }
        }
        catch (Exception ex) when (ex is ArgumentException or ExternalException or IOException or InvalidOperationException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    static string Encode(Icon icon)
    {
        using var image = icon.ToBitmap();
        using var data = new MemoryStream();
        image.Save(data, ImageFormat.Png);
        return "data:image/png;base64," + Convert.ToBase64String(data.ToArray());
    }
}

using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace Decksmith;

sealed partial class Editor
{
    readonly LocalTargets targets;
    readonly AppShelf apps = new();
    bool refreshing;

    async Task RefreshShelf()
    {
        if (refreshing) return;
        refreshing = true;
        try
        {
            // Icon extraction can take a moment on cold start.
            var items = smoke
                ? new ShelfItem[] { new("fixture", "Decksmith", LocalTargets.Preview(Application.ExecutablePath).Icon, "running") }
                : await Task.Run(apps.Refresh);
            Send(new { type = "shelf", items });
        }
        catch (Exception ex) { Send(new { type = "shelf", items = Array.Empty<ShelfItem>(), error = ex.Message }); }
        finally { refreshing = false; }
    }

    async Task AcceptItems(string command, JsonElement msg, CoreWebView2WebMessageReceivedEventArgs e)
    {
        var request = msg.GetProperty("request").GetString();
        var items = new List<LocalTarget>();
        var errors = new List<string>();
        try
        {
            string[] paths;
            switch (command)
            {
                case "drop":
                    // Only accept actual File objects passed by the browser, never
                    // paths supplied as text by a page or layout.
                    paths = e.AdditionalObjects.OfType<CoreWebView2File>().Take(15).Select(f => f.Path).ToArray();
                    if (paths.Length == 0) throw new IOException("No local path received. Try Browse files or Choose folder.");
                    break;
                case "fromShelf":
                    var id = msg.GetProperty("id").GetString()!;
                    paths = [smoke && id == "fixture" ? Application.ExecutablePath : apps.Resolve(id)];
                    break;
                default:
                    // A WebView2 event cannot run a nested modal loop.
                    var folder = msg.GetProperty("folder").GetBoolean();
                    await Task.Yield();
                    paths = Browse(folder);
                    break;
            }
            foreach (var path in paths)
            {
                try
                {
                    if (smoke && path != Application.ExecutablePath && path != Path.Combine(directory, "Ideas.txt") && path != Path.Combine(directory, "Projects"))
                        throw new IOException("Unexpected smoke test path.");
                    items.Add(targets.Register(path));
                }
                catch (Exception ex) { errors.Add(ex.Message); }
            }
        }
        catch (Exception ex) { errors.Add(ex.Message); }
        Send(new { type = "targets", request, items, errors });
    }

    string[] Browse(bool folder)
    {
        if (folder)
        {
            using var picker = new FolderBrowserDialog { Description = "Choose a folder for this key", UseDescriptionForTitle = true, ShowNewFolderButton = false };
            return picker.ShowDialog(this) == DialogResult.OK ? [picker.SelectedPath] : [];
        }
        using var files = new OpenFileDialog { Title = "Choose apps or files", Multiselect = true, DereferenceLinks = false, RestoreDirectory = true };
        if (files.ShowDialog(this) != DialogResult.OK) return [];
        if (files.FileNames.Length > 15) throw new IOException("Choose up to 15 items at a time.");
        return files.FileNames;
    }

    async Task PrepareTestDrop()
    {
        // Supply native DOM File objects to the smoke test without touching the
        // user's files, desktop, clipboard, taskbar or keyboard.
        var file = Path.Combine(directory, "Ideas.txt");
        var folder = Directory.CreateDirectory(Path.Combine(directory, "Projects")).FullName;
        File.WriteAllText(file, "Decksmith");
        var web = view.CoreWebView2;
        using var root = JsonDocument.Parse(await web.CallDevToolsProtocolMethodAsync("DOM.getDocument", "{}"));
        var nodeId = root.RootElement.GetProperty("root").GetProperty("nodeId").GetInt32();
        using var input = JsonDocument.Parse(await web.CallDevToolsProtocolMethodAsync("DOM.querySelector",
            JsonSerializer.Serialize(new { nodeId, selector = "#test-files" })));
        await web.CallDevToolsProtocolMethodAsync("DOM.setFileInputFiles",
            JsonSerializer.Serialize(new { nodeId = input.RootElement.GetProperty("nodeId").GetInt32(), files = new[] { file, folder } }));
    }
}

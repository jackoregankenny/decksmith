using System.Text.Json;
using System.Text.RegularExpressions;

namespace Decksmith;

public sealed record StatusValue(string Text, int? Gauge = null, bool Stale = false);

public static partial class StatusFiles
{
    const int Limit = 4096;

    // Profiles can choose a channel, never a path. Block Windows device names
    // even with a .json extension, and don't follow junctions or symlinks.
    [GeneratedRegex(@"\A(?!(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\z)[a-z0-9_-]{1,40}\z")]
    private static partial Regex Channel();

    public static IReadOnlyDictionary<string, StatusValue> Read(
        string directory, IEnumerable<string> channels)
    {
        var values = new Dictionary<string, StatusValue>(StringComparer.Ordinal);
        var visible = channels.Take(15).Distinct(StringComparer.Ordinal).ToArray();
        if (visible.Length == 0) return values;
        var folder = Path.Combine(directory, "status");
        var info = new DirectoryInfo(folder);
        if (!info.Exists || info.Attributes.HasFlag(FileAttributes.ReparsePoint)) return values;
        foreach (var channel in visible)
        {
            if (channel is null || !Channel().IsMatch(channel)) continue;
            try
            {
                var path = Path.Combine(folder, channel + ".json");
                var candidate = new FileInfo(path);
                if (!candidate.Exists || candidate.Attributes.HasFlag(FileAttributes.ReparsePoint)) continue;
                using var file = new FileStream(path, FileMode.Open, FileAccess.Read,
                    FileShare.ReadWrite | FileShare.Delete);
                if (file.Length is < 1 or > Limit) continue;
                // Bound the read even if a writer grows the file.
                var bytes = new byte[Limit + 1];
                int length = file.ReadAtLeast(bytes, bytes.Length, throwOnEndOfStream: false);
                if (length > Limit) continue;
                int start = bytes.AsSpan(0, length).StartsWith("\uFEFF"u8) ? 3 : 0;
                using var data = JsonDocument.Parse(bytes.AsMemory(start, length - start),
                    new JsonDocumentOptions { MaxDepth = 4, AllowDuplicateProperties = false });
                var root = data.RootElement;
                if (root.ValueKind != JsonValueKind.Object ||
                    !root.TryGetProperty("text", out var field) || field.ValueKind != JsonValueKind.String ||
                    field.GetString() is not { Length: > 0 and <= 16 } text ||
                    string.IsNullOrWhiteSpace(text) || text.Any(char.IsControl)) continue;
                int? gauge = null;
                if (root.TryGetProperty("gauge", out field))
                {
                    if (field.ValueKind != JsonValueKind.Number || !field.TryGetInt32(out int n) ||
                        n is < 0 or > 100) continue;
                    gauge = n;
                }
                bool stale = false;
                if (root.TryGetProperty("ttlSeconds", out field))
                {
                    if (field.ValueKind != JsonValueKind.Number || !field.TryGetInt32(out int ttl) ||
                        ttl is < 1 or > 604800) continue;
                    var age = DateTime.UtcNow - File.GetLastWriteTimeUtc(file.SafeFileHandle);
                    stale = age.TotalSeconds >= ttl;
                }
                values[channel] = new(text.Trim(), gauge, stale);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException
                or InvalidOperationException)
            {
                // A channel can be missing or between writes. Retry on the next tick.
            }
        }
        return values;
    }
}

using System.Text.Json;

namespace Decksmith;

internal sealed record BatteryPoint(long At, int Percent, bool Charging);

internal sealed record BatteryHistorySnapshot(
    BatteryPoint[] Points,
    double? RatePerHour,
    int? EstimatedMinutes);

// Ultra-lightweight local ring buffer for device battery curves (~6 KB per device).
// Records only on percentage/charging change or every 15 minutes to avoid disk churn.
internal sealed class BatteryHistory(string directory)
{
    private const int MaxPoints = 288;
    private const long MinIntervalSeconds = 900;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly string path = Path.Combine(directory, "battery-history.json");
    private readonly object sync = new();
    private Dictionary<string, List<BatteryPoint>>? cache;

    public BatteryHistorySnapshot Record(string deviceId, int percent, bool charging, long? nowUnix = null)
    {
        if (string.IsNullOrWhiteSpace(deviceId) || percent is < 0 or > 100)
            return new([], null, null);

        long now = nowUnix ?? DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        lock (sync)
        {
            var data = LoadLocked();
            if (!data.TryGetValue(deviceId, out var list))
            {
                list = [];
                data[deviceId] = list;
            }

            bool shouldAdd = list.Count == 0 ||
                list[^1].Percent != percent ||
                list[^1].Charging != charging ||
                now - list[^1].At >= MinIntervalSeconds;

            if (shouldAdd && (list.Count == 0 || now >= list[^1].At))
            {
                list.Add(new(now, percent, charging));
                if (list.Count > MaxPoints)
                    list.RemoveRange(0, list.Count - MaxPoints);
                SaveLocked(data);
            }

            return Summarize(list);
        }
    }

    public BatteryHistorySnapshot Read(string deviceId)
    {
        if (string.IsNullOrWhiteSpace(deviceId)) return new([], null, null);
        lock (sync)
        {
            var data = LoadLocked();
            return data.TryGetValue(deviceId, out var list) ? Summarize(list) : new([], null, null);
        }
    }

    internal static BatteryHistorySnapshot Summarize(IReadOnlyList<BatteryPoint> points)
    {
        if (points.Count == 0) return new([], null, null);
        var array = points.ToArray();
        if (array.Length < 2) return new(array, null, null);

        var latest = array[^1];
        // Walk backwards across the current contiguous charging/discharging segment.
        int start = array.Length - 1;
        while (start > 0 && array[start - 1].Charging == latest.Charging)
        {
            // Stop at a large gap (>12h) or direction reversal that indicates an unrecorded charge cycle.
            if (array[start].At - array[start - 1].At > 12 * 3600) break;
            if (!latest.Charging && array[start - 1].Percent < array[start].Percent) break;
            if (latest.Charging && array[start - 1].Percent > array[start].Percent) break;
            start--;
        }

        var anchor = array[start];
        long elapsedSec = latest.At - anchor.At;
        int delta = latest.Percent - anchor.Percent;
        // Require at least 15 minutes and 2% change to avoid noisy estimates.
        if (elapsedSec < 900 || Math.Abs(delta) < 2)
            return new(array, null, null);

        double hours = elapsedSec / 3600.0;
        double rate = Math.Round(delta / hours, 1);
        int? minutes = null;
        if (latest.Charging && rate > 0.2 && latest.Percent < 100)
            minutes = (int)Math.Clamp(Math.Round((100 - latest.Percent) / rate * 60), 1, 24 * 60);
        else if (!latest.Charging && rate < -0.1 && latest.Percent > 0)
            minutes = (int)Math.Clamp(Math.Round(latest.Percent / -rate * 60), 1, 60 * 24 * 60);

        return new(array, rate, minutes);
    }

    private Dictionary<string, List<BatteryPoint>> LoadLocked()
    {
        if (cache != null) return cache;
        cache = new(StringComparer.OrdinalIgnoreCase);
        try
        {
            if (File.Exists(path))
            {
                var parsed = JsonSerializer.Deserialize<Dictionary<string, List<BatteryPoint>>>(File.ReadAllText(path), Json);
                if (parsed != null)
                {
                    foreach (var (key, list) in parsed)
                        cache[key] = list.Where(p => p.Percent is >= 0 and <= 100).TakeLast(MaxPoints).ToList();
                }
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        return cache;
    }

    private void SaveLocked(Dictionary<string, List<BatteryPoint>> data)
    {
        try
        {
            Directory.CreateDirectory(directory);
            string tmp = path + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(data, Json));
            if (File.Exists(path)) File.Replace(tmp, path, null);
            else File.Move(tmp, path);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }
}

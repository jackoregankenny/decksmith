using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace Decksmith;

public sealed record LightState(string Address, bool On, int Brightness, int Kelvin);

// One explicitly selected LAN light per session. Actions never contain an address.
public sealed class KeyLights : IDisposable
{
    sealed class Session(string address)
    {
        public readonly string Address = address;
        public readonly CancellationTokenSource Stop = new();
        public readonly SemaphoreSlim Serial = new(1);
        public LightState? State;
        public Pending? Tail;
    }

    sealed class Pending(string value, CancellationToken caller)
    {
        public string Value = value;
        public readonly CancellationToken Caller = caller;
        public Task<LightState> Completion = null!;
    }

    sealed record Accessory(string? ProductName);
    sealed record Report(int? NumberOfLights, Lamp[]? Lights);
    sealed record Lamp(int? On, int? Brightness, int? Temperature);

    static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        MaxDepth = 12,
        AllowDuplicateProperties = false
    };
    readonly HttpClient http;
    readonly object sync = new();
    Session? current;
    bool disposed;

    public KeyLights() : this(new SocketsHttpHandler
    {
        UseProxy = false,
        UseCookies = false,
        AllowAutoRedirect = false,
        MaxResponseHeadersLength = 8,
        ConnectTimeout = TimeSpan.FromSeconds(2)
    }) { }

    public KeyLights(HttpMessageHandler handler)
    {
        http = new(handler) { MaxResponseContentBufferSize = 16_384 };
    }

    public LightState? State { get { lock (sync) return current?.State; } }

    public static bool Valid(string? value) =>
        value is "toggle" or "on" or "off" or "brighter" or "dimmer" or "warmer" or "cooler" ||
        Setting(value, "brightness:", 1, 100) || Setting(value, "temperature:", 2900, 7000);

    static bool Setting(string? value, string prefix, int min, int max) =>
        value is { Length: <= 16 } && value.StartsWith(prefix, StringComparison.Ordinal) &&
        int.TryParse(value.AsSpan(prefix.Length), NumberStyles.None, CultureInfo.InvariantCulture, out var n) &&
        n >= min && n <= max && value.AsSpan(prefix.Length).SequenceEqual(n.ToString(CultureInfo.InvariantCulture));

    static bool PrivateAddress(string address)
    {
        if (!IPAddress.TryParse(address, out var ip) || ip.AddressFamily != AddressFamily.InterNetwork ||
            ip.ToString() != address) return false;
        var bytes = ip.GetAddressBytes();
        return bytes[3] is not (0 or 255) &&
            bytes is [10, ..] or [172, >= 16 and <= 31, ..] or [192, 168, ..];
    }

    public Task<LightState> ConnectAsync(string address, CancellationToken token = default)
    {
        if (!PrivateAddress(address))
            throw new ArgumentException("Enter the Key Light’s private IPv4 address, such as 192.168.1.42.");
        lock (sync)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            Disconnect();
            current = new Session(address);
            return RunAsync(current, new("connect", token));
        }
    }

    public Task<LightState> RefreshAsync(CancellationToken token = default) => Queue("refresh", token);

    public Task<LightState> ApplyAsync(string value, CancellationToken token = default)
    {
        if (!Valid(value)) throw new ArgumentException("Unsupported Key Light action.");
        return Queue(value, token);
    }

    Task<LightState> Queue(string value, CancellationToken token)
    {
        lock (sync)
        {
            if (current?.State == null) throw new InvalidOperationException("Connect a Key Light in Devices first.");
            // Collapse bursts from a fader into the latest absolute setting. Taps,
            // relative steps, other settings and disarm boundaries keep their order.
            int colon = value.IndexOf(':');
            if (colon >= 0 && current.Tail is { } pending && pending.Caller == token &&
                pending.Value.StartsWith(value[..(colon + 1)], StringComparison.Ordinal))
            {
                pending.Value = value;
                return pending.Completion;
            }
            var request = current.Tail = new Pending(value, token);
            return request.Completion = RunAsync(current, request);
        }
    }

    async Task<LightState> RunAsync(Session session, Pending request)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(session.Stop.Token, request.Caller);
        limit.CancelAfter(TimeSpan.FromSeconds(5));
        var token = limit.Token;
        try
        {
            await session.Serial.WaitAsync(token).ConfigureAwait(false);
            try
            {
                if (request.Value.Contains(':')) await Task.Delay(50, token).ConfigureAwait(false);
                string command;
                lock (sync)
                {
                    if (session.Tail == request) session.Tail = null;
                    command = request.Value;
                }
                if (command == "connect")
                {
                    var info = await ReadAsync<Accessory>(session, "accessory-info", token).ConfigureAwait(false);
                    if (info.ProductName is not ("Elgato Key Light" or "Elgato Key Light Air" or "Elgato Key Light Mini"))
                        throw new InvalidDataException("That device did not identify itself as an Elgato Key Light.");
                }
                else if (command != "refresh")
                    await WriteAsync(session, command, token).ConfigureAwait(false);

                var state = await ReadStateAsync(session, token).ConfigureAwait(false);
                lock (sync)
                {
                    token.ThrowIfCancellationRequested();
                    if (session != current) throw new OperationCanceledException();
                    return session.State = state;
                }
            }
            finally { session.Serial.Release(); }
        }
        catch (OperationCanceledException) when (!request.Caller.IsCancellationRequested && !session.Stop.IsCancellationRequested)
        {
            throw new TimeoutException("Key Light timed out. Check its address and Wi-Fi connection.");
        }
        catch (HttpRequestException ex)
        {
            throw new IOException("Could not reach the Key Light. Check its address and Wi-Fi connection.", ex);
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException("The device returned an invalid Key Light response.", ex);
        }
        finally
        {
            lock (sync)
                if (session.Tail == request) session.Tail = null;
        }
    }

    static string Endpoint(Session session, string resource) => $"http://{session.Address}:9123/elgato/{resource}";

    async Task<T> ReadAsync<T>(Session session, string resource, CancellationToken token) where T : class
    {
        token.ThrowIfCancellationRequested();
        using var response = await http.GetAsync(Endpoint(session, resource), token).ConfigureAwait(false);
        response.EnsureSuccessStatusCode();
        var data = await response.Content.ReadAsByteArrayAsync(token).ConfigureAwait(false);
        return JsonSerializer.Deserialize<T>(data, Json) ?? throw new InvalidDataException("Empty Key Light response.");
    }

    async Task<LightState> ReadStateAsync(Session session, CancellationToken token)
    {
        var report = await ReadAsync<Report>(session, "lights", token).ConfigureAwait(false);
        if (report is not { NumberOfLights: 1, Lights: [{ On: 0 or 1, Brightness: >= 0 and <= 100, Temperature: >= 143 and <= 344 } light] })
            throw new InvalidDataException("Unexpected Key Light state. Only single white lights are supported.");
        return new(session.Address, light.On == 1, light.Brightness.Value, Reciprocal(light.Temperature.Value));
    }

    // The device uses reciprocal megakelvin (mireds). Only write the property
    // being changed, so other settings made in Control Center survive.
    static int Reciprocal(int n) => (int)Math.Round(1_000_000d / n);

    async Task WriteAsync(Session session, string command, CancellationToken token)
    {
        // Relative commands must read fresh state, even when no meter is visible.
        object patch;
        if (command is "on" or "off") patch = new { on = command == "on" ? 1 : 0 };
        else if (command.Contains(':'))
        {
            int n = int.Parse(command.AsSpan(command.IndexOf(':') + 1), CultureInfo.InvariantCulture);
            patch = command.StartsWith("brightness:", StringComparison.Ordinal)
                ? new { brightness = n } : new { temperature = Math.Clamp(Reciprocal(n), 143, 344) };
        }
        else
        {
            var state = await ReadStateAsync(session, token).ConfigureAwait(false);
            patch = command switch
            {
                "toggle" => new { on = state.On ? 0 : 1 },
                "brighter" or "dimmer" => new { brightness = Math.Clamp(state.Brightness + (command == "brighter" ? 5 : -5), 1, 100) },
                "warmer" or "cooler" => new { temperature = Math.Clamp(Reciprocal(state.Kelvin + (command == "warmer" ? -200 : 200)), 143, 344) },
                _ => throw new ArgumentException("Unsupported Key Light action.")
            };
        }
        token.ThrowIfCancellationRequested();
        var body = JsonSerializer.Serialize(new { numberOfLights = 1, lights = new[] { patch } });
        using var content = new StringContent(body, Encoding.UTF8, "application/json");
        using var response = await http.PutAsync(Endpoint(session, "lights"), content, token).ConfigureAwait(false);
        response.EnsureSuccessStatusCode();
    }

    public void Disconnect()
    {
        lock (sync)
        {
            var old = current;
            current = null;
            old?.Stop.Cancel();
            old?.Stop.Dispose();
        }
    }

    public void Dispose()
    {
        lock (sync)
        {
            disposed = true;
            Disconnect();
            http.Dispose();
        }
    }
}

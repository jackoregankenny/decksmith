using System.Net;
using System.Text.Json;
using Decksmith;

public sealed class KeyLightTests
{
    const string Address = "192.168.1.42";

    // All tests terminate in this handler, including tests using a valid LAN address.
    sealed class FakeLight : HttpMessageHandler
    {
        public int On = 1, Brightness = 50, Temperature = 200;
        public readonly List<(HttpMethod Method, string Url)> Requests = [];
        public readonly List<(string Property, int Value)> Patches = [];
        public Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>>? Override;
        public static HttpResponseMessage Reply(string json) => new(HttpStatusCode.OK) { Content = new StringContent(json) };

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            var uri = request.RequestUri!;
            Requests.Add((request.Method, uri.AbsoluteUri));
            if (Override != null) return await Override(request, token);
            if (uri.AbsolutePath == "/elgato/accessory-info")
                return Reply("""{"productName":"Elgato Key Light","firmwareVersion":"1.0.3","features":["lights"]}""");

            Assert.Equal("/elgato/lights", uri.AbsolutePath);
            if (request.Method == HttpMethod.Put)
            {
                Assert.Equal("application/json", request.Content!.Headers.ContentType!.MediaType);
                using var body = JsonDocument.Parse(await request.Content.ReadAsStringAsync(token));
                Assert.Equal(1, body.RootElement.GetProperty("numberOfLights").GetInt32());
                var first = Assert.Single(body.RootElement.GetProperty("lights").EnumerateArray());
                var field = Assert.Single(first.EnumerateObject());
                var n = field.Value.GetInt32();
                Patches.Add((field.Name, n));
                switch (field.Name)
                {
                    case "on": On = n; break;
                    case "brightness": Brightness = n; break;
                    case "temperature": Temperature = n; break;
                    default: throw new InvalidDataException("Unexpected property");
                }
                return new(HttpStatusCode.NoContent);
            }
            return Reply($$"""{"numberOfLights":1,"lights":[{"on":{{On}},"brightness":{{Brightness}},"temperature":{{Temperature}}}]}""");
        }
    }

    [Theory]
    [InlineData("0.0.0.0")]
    [InlineData("127.0.0.1")]
    [InlineData("172.15.1.2")]
    [InlineData("172.32.1.2")]
    [InlineData("169.254.169.254")]
    [InlineData("8.8.8.8")]
    [InlineData("10.0.0.255")]
    [InlineData("192.168.0.0")]
    [InlineData("10.1")]
    [InlineData("192.168.1.042")]
    [InlineData("::ffff:192.168.1.2")]
    [InlineData("localhost")]
    [InlineData("light.local")]
    [InlineData("http://192.168.1.2")]
    [InlineData("192.168.1.42:9123")]
    [InlineData("192.168.1.42/path")]
    [InlineData("192.168.1.42@example.com")]
    public async Task AcceptsOnlyExplicitPrivateIPv4(string address)
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        await Assert.ThrowsAsync<ArgumentException>(() => lights.ConnectAsync(address));
        Assert.Empty(device.Requests);
    }

    [Theory]
    [InlineData("10.0.1.2")]
    [InlineData("172.16.1.2")]
    [InlineData("172.31.1.2")]
    [InlineData(Address)]
    public async Task ConnectAndRefreshAreReadOnly(string address)
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        var state = await lights.ConnectAsync(address);
        Assert.Equal(new LightState(address, true, 50, 5000), state);
        Assert.Equal(state, lights.State);
        device.Brightness = 73;
        Assert.Equal(73, (await lights.RefreshAsync()).Brightness);
        Assert.Equal((HttpMethod.Get, $"http://{address}:9123/elgato/accessory-info"), device.Requests[0]);
        Assert.All(device.Requests.Skip(1), r => Assert.Equal((HttpMethod.Get, $"http://{address}:9123/elgato/lights"), r));
        Assert.Equal(3, device.Requests.Count);
        lights.Disconnect();
        Assert.Null(lights.State);
        await Assert.ThrowsAsync<InvalidOperationException>(() => lights.ApplyAsync("on"));
        Assert.Empty(device.Patches);
    }

    [Fact]
    public async Task RequiresAValidIdentityAndStateBeforeWrites()
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        device.Override = (_, _) => Task.FromResult(FakeLight.Reply("""{"productName":"Other"}"""));
        await Assert.ThrowsAsync<InvalidDataException>(() => lights.ConnectAsync(Address));
        device.Override = null;
        device.Temperature = 0;
        await Assert.ThrowsAsync<InvalidDataException>(() => lights.ConnectAsync(Address));
        await Assert.ThrowsAsync<InvalidOperationException>(() => lights.ApplyAsync("toggle"));
        Assert.Null(lights.State);
        Assert.Empty(device.Patches);
    }

    [Fact]
    public async Task RejectsRedirectsInvalidJsonAndOversizedResponses()
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        device.Override = (_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.Found)
        {
            Headers = { Location = new Uri("https://example.org/") }
        });
        await Assert.ThrowsAsync<IOException>(() => lights.ConnectAsync(Address));
        Assert.Single(device.Requests);
        device.Override = (_, _) => Task.FromResult(FakeLight.Reply("not-json"));
        await Assert.ThrowsAsync<InvalidDataException>(() => lights.ConnectAsync(Address));
        device.Override = (_, _) => Task.FromResult(FakeLight.Reply(new string('x', 20_000)));
        await Assert.ThrowsAsync<IOException>(() => lights.ConnectAsync(Address));
        Assert.Null(lights.State);
    }

    [Theory]
    [InlineData("brightness:0")]
    [InlineData("brightness:101")]
    [InlineData("brightness: 50")]
    [InlineData("brightness:04")]
    [InlineData("temperature:2899")]
    [InlineData("temperature:7001")]
    [InlineData("on\0")]
    [InlineData("brightness:50\0")]
    [InlineData("http://192.168.1.42:9123/elgato/lights")]
    [InlineData("connect")]
    [InlineData("refresh")]
    public async Task StepsCannotSupplyATargetOrUnvalidatedSettings(string action)
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        await lights.ConnectAsync(Address);
        Assert.False(KeyLights.Valid(action));
        await Assert.ThrowsAsync<ArgumentException>(() => lights.ApplyAsync(action));
        Assert.Equal(2, device.Requests.Count);
    }

    [Theory]
    [InlineData("on", "on", 1)]
    [InlineData("off", "on", 0)]
    [InlineData("toggle", "on", 0)]
    [InlineData("brighter", "brightness", 55)]
    [InlineData("dimmer", "brightness", 45)]
    [InlineData("brightness:80", "brightness", 80)]
    [InlineData("temperature:2900", "temperature", 344)]
    [InlineData("temperature:7000", "temperature", 143)]
    [InlineData("temperature:4000", "temperature", 250)]
    [InlineData("warmer", "temperature", 208)]
    [InlineData("cooler", "temperature", 192)]
    public async Task UpdatesJustOneFieldAndReadsBackDeviceState(string action, string field, int value)
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        await lights.ConnectAsync(Address);
        var state = await lights.ApplyAsync(action);
        Assert.Equal((field, value), Assert.Single(device.Patches));
        Assert.Equal(HttpMethod.Get, device.Requests[^1].Method);
        Assert.Equal(state, lights.State);
        Assert.Equal(device.On == 1, state.On);
        Assert.Equal(device.Brightness, state.Brightness);
        Assert.Equal((int)Math.Round(1_000_000d / device.Temperature), state.Kelvin);
    }

    [Fact]
    public async Task RelativeActionsRespectExternalChangesAndDeviceLimits()
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        await lights.ConnectAsync(Address);
        device.On = 0;
        device.Brightness = 98;
        Assert.True((await lights.ApplyAsync("toggle")).On);
        Assert.Equal(100, (await lights.ApplyAsync("brighter")).Brightness);
        device.Brightness = 2;
        Assert.Equal(1, (await lights.ApplyAsync("dimmer")).Brightness);
    }

    [Fact]
    public async Task CombinesFaderUpdatesWithoutReorderingButtonPresses()
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        await lights.ConnectAsync(Address);
        // Hold a refresh open to queue the whole burst deterministically.
        var response = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        device.Override = (_, _) => response.Task;
        var refresh = lights.RefreshAsync();
        var writes = Enumerable.Range(1, 50).Select(n => lights.ApplyAsync($"brightness:{n}")).ToList();
        writes.Add(lights.ApplyAsync("brighter"));
        writes.Add(lights.ApplyAsync("brightness:30"));
        device.Override = null;
        response.SetResult(FakeLight.Reply("""{"numberOfLights":1,"lights":[{"on":1,"brightness":50,"temperature":200}]}"""));
        await refresh;
        await Task.WhenAll(writes);
        Assert.Equal(new[] { ("brightness", 50), ("brightness", 55), ("brightness", 30) }, device.Patches);
        Assert.Equal(30, lights.State!.Brightness);
    }

    [Fact]
    public async Task DisconnectCancelsInFlightConnections()
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        device.Override = async (_, token) =>
        {
            await Task.Delay(Timeout.Infinite, token);
            return FakeLight.Reply("{}");
        };
        var connecting = lights.ConnectAsync(Address);
        lights.Disconnect();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => connecting);
        Assert.Null(lights.State);
    }

    [Fact]
    public async Task DisarmOrReconnectCannotSendQueuedWritesToAnotherLight()
    {
        var device = new FakeLight();
        using var lights = new KeyLights(device);
        await lights.ConnectAsync(Address);
        var response = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        device.Override = (_, _) => response.Task;
        var stale = lights.RefreshAsync();
        using var stop = new CancellationTokenSource();
        var change = lights.ApplyAsync("brightness:10", stop.Token);
        stop.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => change);
        var original = lights.ApplyAsync("brightness:20");
        var queued = lights.ApplyAsync("toggle");
        device.Override = null;
        await lights.ConnectAsync("10.0.0.8");
        response.SetResult(FakeLight.Reply("""{"numberOfLights":1,"lights":[{"on":0,"brightness":10,"temperature":143}]}"""));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => stale);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => original);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => queued);
        Assert.Equal(new LightState("10.0.0.8", true, 50, 5000), lights.State);
        Assert.Empty(device.Patches);
    }
}

namespace Decksmith;

// Synthetic hardware scenarios for offscreen UI testing (`--smoke --scenario=...`)
// so contributors can preview multi-device and non-Stream-Deck layouts without owning each device.
sealed partial class Editor
{
    void SendSimulatedScenario(string name)
    {
        DeskPresence presence = name switch
        {
            "razer" => new(
                HasDeck: false,
                Mice: [new("razer:00C1:sim01", "Razer Viper V3 Pro (Wireless)", "Razer", "HyperSpeed / USB")],
                Keyboards: ["Keychron Q1 Pro"],
                Bluetooth: [new("Keychron Q1 Pro", 84)]),
            "mx" => new(
                HasDeck: false,
                Mice: [new("logi:B034:sim02", "MX Master 3S", "Logitech", "Bolt Receiver")],
                Keyboards: ["MX Mechanical Mini"],
                Bluetooth: [new("MX Mechanical Mini", 91)]),
            "multi" => new(
                HasDeck: false,
                Mice:
                [
                    new("logi:C547:sim01", "G502 X PLUS", "Logitech", "Lightspeed Receiver"),
                    new("logi:B034:sim02", "MX Master 3S", "Logitech", "Bolt Receiver"),
                    new("razer:00C1:sim01", "Razer Viper V3 Pro (Wireless)", "Razer", "HyperSpeed / USB")
                ],
                Keyboards: ["Wooting 60HE+", "MX Mechanical Mini"],
                Bluetooth: [new("MX Mechanical Mini", 91)]),
            "ulanzi" => new(
                HasDeck: true,
                Mice: [],
                Keyboards: [],
                Bluetooth: [],
                Decks:
                [
                    new("ulanzi:2207:0019:sim01", "Ulanzi D200X", "Ulanzi", "ulanzi", 5, 3, 14, 196, 3, 2, true, true)
                ]),
            "mirajazz" => new(
                HasDeck: true,
                Mice: [],
                Keyboards: [],
                Bluetooth: [],
                Decks:
                [
                    new("mirajazz:0300:1001:sim01", "Ajazz AKP03 / Mirabox N3", "Mirabox / Ajazz", "mirajazz", 3, 2, 6, 60, 3, 3, false, true)
                ]),
            "presets" => new(HasDeck: true, Mice: [], Keyboards: [], Bluetooth: []),
            "desk" => new(
                HasDeck: true,
                Mice:
                [
                    new("logi:C547:sim01", "G502 X PLUS", "Logitech", "Lightspeed Receiver"),
                    new("logi:B034:sim02", "MX Master 3S", "Logitech", "Bolt Receiver"),
                    new("razer:00C1:sim01", "Razer Viper V3 Pro (Wireless)", "Razer", "HyperSpeed / USB")
                ],
                Keyboards: ["Wooting 60HE+", "MX Mechanical Mini"],
                Bluetooth: [new("MX Mechanical Mini", 91), new("AirPods Max", 18)],
                Decks:
                [
                    new("ulanzi:2207:0019:sim01", "Ulanzi D200X", "Ulanzi", "ulanzi", 5, 3, 14, 196, 3, 2, true, true)
                ]),
            _ => new(true, [], [], [])
        };
        if (name == "desk")
        {
            simulatedLight = new("192.168.1.42", true, 68, 4200);
        }
        Send(new { type = "desk", desk = presence });
        if (presence.Mice.Length > 0)
        {
            SelectSimulatedMouse(presence.Mice[0].Id);
            Send(new
            {
                type = "accessories",
                device = "mouse",
                light = simulatedLight,
                mouse = simulatedMouse,
                activeMouseId = simulatedMouseId,
                batteryHistory = simulatedBatteryHistory,
                bluetooth = presence.Bluetooth,
                completed = true
            });
        }
    }

    void SelectSimulatedMouse(string id)
    {
        long now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        if (id.StartsWith("razer:", StringComparison.OrdinalIgnoreCase))
        {
            simulatedMouseId = "razer:00C1:sim01";
            simulatedMouse = new(78, 1600, true, "Razer Viper V3 Pro (Wireless)", true,
                new("HyperSpeed / USB", "v2.14", "Good", 100, 35000, 50, null, 4000,
                    [125, 250, 500, 1000, 2000, 4000, 8000],
                    "Direct HID", null, null, null, false, [],
                    ["Razer HID (No Synapse)", "Battery", "Adjustable DPI", "Polling Rate"],
                    Vendor: "Razer", CanSetPollingRate: true));
            simulatedBatteryHistory = new(
                [
                    new(now - 90 * 60, 42, true),
                    new(now - 60 * 60, 55, true),
                    new(now - 30 * 60, 67, true),
                    new(now, 78, true)
                ], 24.0, 55);
            return;
        }

        if (id.Contains("B034", StringComparison.OrdinalIgnoreCase))
        {
            simulatedMouseId = "logi:B034:sim02";
            simulatedMouse = new(64, 1400, true, "MX Master 3S", false,
                new("Bolt Receiver", "RQM73.01_B0012", "Good", 200, 8000, 50, null, 125, [125],
                    null, null, 7, null, false, [],
                    ["Battery", "Adjustable DPI", "SmartShift Wheel", "Hi-Res Scroll", "Thumb Wheel", "Easy-Switch", "Reprogrammable Buttons"],
                    Vendor: "Logitech", CanSetPollingRate: false,
                    Wheel: new(true, "Ratchet", 18, true, 50, true, false, true, false),
                    EasySwitch: new(3, 1),
                    ExtraControls: ["B1: Left click", "B2: Right click", "B3: Middle click", "B4: Back", "B5: Forward", "B6: Gesture / Thumb", "B7: SmartShift Toggle"]));
            simulatedBatteryHistory = new(
                [
                    new(now - 12 * 3600, 72, false),
                    new(now - 8 * 3600, 69, false),
                    new(now - 4 * 3600, 67, false),
                    new(now, 64, false)
                ], -0.7, 5480);
            return;
        }

        simulatedMouseId = "logi:C547:sim01";
        simulatedMouse = new(82, 1200, true, "G502 X PLUS", false,
            new("Lightspeed Receiver", "MPM27.00_B0016", "Good", 100, 25600, 50, null, 1000, [125, 250, 500, 1000],
                "Onboard memory", 5, 11, 1, true,
                [
                    new(1, true, true, 1000, [800, 1200, 1600, 2400, 3200], 1, 0,
                        ["B1: Left click", "B2: Right click", "B3: Middle click", "B4: Back", "B5: DPI Shift"], []),
                    new(2, true, false, 500, [800, 1200, 1600, 2400, 3200], 2, 0, [], [])
                ],
                ["Battery", "Adjustable DPI", "Onboard Profiles", "Polling Rate", "Hi-Res Scroll", "RGB Lighting"],
                Vendor: "Logitech", CanSetPollingRate: false,
                Wheel: new(false, null, null, false, null, true, false, false, null)));
        simulatedBatteryHistory = new(
            [
                new(now - 6 * 3600, 96, false),
                new(now - 5 * 3600, 94, false),
                new(now - 4 * 3600, 91, false),
                new(now - 3 * 3600, 88, false),
                new(now - 2 * 3600, 86, false),
                new(now - 1 * 3600, 84, false),
                new(now, 82, false)
            ], -2.3, 2140);
    }
}

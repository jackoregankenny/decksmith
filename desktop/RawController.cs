using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

namespace Decksmith;

// Windows registers an entire top-level collection, not an individual device.
// Filter WM_INPUT by hDevice before requesting the payload.
internal sealed class RawController(ControllerInfo info, nint handle, ushort usage, Guid container)
{
    const uint Mouse = 0, Keyboard = 1, Hid = 2;
    const ushort ConsumerControl = 1, ConsumerPage = 0x0c, MouseUsage = 2, KeyboardUsage = 6;
    const uint DeviceName = 0x20000007, DeviceInfo = 0x2000000b, PreparsedData = 0x20000005;
    const uint InputSink = 0x100, Notify = 0x2000, Remove = 1;
    const uint InputHeader = 0x10000005, InputData = 0x10000003;
    static readonly uint HeaderSize = (uint)Marshal.SizeOf<Header>();
    static readonly uint MouseSize = (uint)Marshal.SizeOf<MousePacket>();

    public ControllerInfo Info => companion == null ? info :
        info with { Detail = info.Detail.Replace("Keyboard / pedal", "Keyboard + media") };
    Guid Container => container;
    nint Handle => handle;
    RawController? companion;
    readonly ConsumerReports media = new();
    readonly MouseReports mouse = new();
    byte[]? descriptor;

    public bool Owns(nint device) => device == handle || device == companion?.Handle;

    [StructLayout(LayoutKind.Sequential)]
    struct Device { public nint Handle; public uint Type; }

    [StructLayout(LayoutKind.Sequential)]
    struct Registration { public ushort Page, Usage; public uint Flags; public nint Target; }

    [StructLayout(LayoutKind.Sequential)]
    struct Header { public uint Type, Size; public nint Device, Param; }

    [StructLayout(LayoutKind.Sequential)]
    struct MousePacket { public Header Header; public MouseReport Report; }

    [StructLayout(LayoutKind.Sequential, Size = 32)]
    struct Details
    {
        public uint Size, Type, Vendor, Product, Version;
        public ushort Page, Usage;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Key
    {
        public ushort Scan, Flags, Reserved, Virtual;
        public uint Message, Extra;
    }

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint GetRawInputDeviceList([Out] Device[]? devices, ref uint count, uint size);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool RegisterRawInputDevices(ref Registration device, uint count, uint size);
    [DllImport("user32.dll")]
    static extern uint GetRawInputDeviceInfoW(nint device, uint command, [Out] byte[]? data, ref uint size);
    [DllImport("user32.dll")]
    static extern uint GetRawInputDeviceInfoW(nint device, uint command, ref Details data, ref uint size);
    [DllImport("user32.dll")]
    static extern uint GetRawInputData(nint input, uint command, out Header data, ref uint size, uint headerSize);
    [DllImport("user32.dll")]
    static extern uint GetRawInputData(nint input, uint command, out MousePacket data, ref uint size, uint headerSize);
    [DllImport("user32.dll")]
    static extern uint GetRawInputData(nint input, uint command, [Out] byte[] data, ref uint size, uint headerSize);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetKeyNameTextW(int param, StringBuilder name, int size);
    [DllImport("hid.dll")]
    static extern int HidP_GetUsages(int reportType, ushort page, ushort collection,
        [Out] ushort[] usages, ref uint count, byte[] descriptor, byte[] report, uint length);

    static byte[]? GetInfo(nint device, uint command)
    {
        uint size = 0;
        if (GetRawInputDeviceInfoW(device, command, null, ref size) != 0 || size is 0 or > 65536) return null;
        // RIDI_DEVICENAME lengths are in UTF-16 characters. Other sizes are bytes.
        byte[] data = new byte[command == DeviceName ? size * 2 : size];
        return GetRawInputDeviceInfoW(device, command, data, ref size) == uint.MaxValue ? null : data;
    }

    static string? PathOf(nint device) => GetInfo(device, DeviceName) is byte[] bytes
        ? Encoding.Unicode.GetString(bytes).TrimEnd('\0') : null;

    public static IEnumerable<RawController> Scan() => Pair(Collections());

    // A wireless receiver can expose several keyboards. A name, VID:PID,
    // shared system container or ambiguous set of collections is insufficient
    // evidence to route one device's media commands to another device.
    internal static IEnumerable<RawController> Pair(IEnumerable<RawController> devices)
    {
        var system = new Guid("00000000-0000-0000-ffff-ffffffffffff");
        foreach (var group in devices.GroupBy(device => device.Container))
        {
            RawController? paired = null;
            if (group.Key != Guid.Empty && group.Key != system)
            {
                var keyboards = group.Where(d => d.Info.Kind == "keyboard").ToArray();
                var consumers = group.Where(d => d.Info.Kind == "consumer").ToArray();
                if (keyboards.Length == 1 && consumers.Length == 1)
                    keyboards[0].companion = paired = consumers[0];
            }
            foreach (var device in group)
                if (device != paired) yield return device;
        }
    }

    static IEnumerable<RawController> Collections()
    {
        uint size = (uint)Marshal.SizeOf<Device>(), count = 0;
        if (GetRawInputDeviceList(null, ref count, size) != 0 || count == 0) yield break;
        var devices = new Device[count];
        uint found = GetRawInputDeviceList(devices, ref count, size);
        if (found == uint.MaxValue) yield break; // A device changed mid-scan.
        foreach (var device in devices.Take((int)found))
        {
            if (device.Type is not (Mouse or Keyboard or Hid)) continue;
            ushort usage = device.Type == Mouse ? MouseUsage : KeyboardUsage;
            if (device.Type == Hid)
            {
                uint bytes = (uint)Marshal.SizeOf<Details>();
                var details = new Details { Size = bytes };
                if (GetRawInputDeviceInfoW(device.Handle, DeviceInfo, ref details, ref bytes) == uint.MaxValue ||
                    !((details.Page == 1 && details.Usage is 4 or 5) ||
                      (details.Page == ConsumerPage && details.Usage == ConsumerControl))) continue;
                usage = details.Usage;
            }

            if (PathOf(device.Handle) is not { Length: > 0 } path) continue;
            if (usage is 4 or 5 && path.Contains("IG_", StringComparison.OrdinalIgnoreCase)) continue; // XInput
            string kind = usage switch
            {
                MouseUsage => "mouse", KeyboardUsage => "keyboard", ConsumerControl => "consumer", _ => "gamepad"
            };
            string id = ControllerReports.Id(kind, path);
            var usb = Regex.Match(path, @"VID(?:_|&0[12])([0-9A-F]{4})&PID(?:_|&)([0-9A-F]{4})", RegexOptions.IgnoreCase);
            string model = usb.Success ? $"{usb.Groups[1].Value}:{usb.Groups[2].Value}" : "Raw Input";
            string type = usage switch
            {
                MouseUsage => "Mouse", 4 => "Joystick", 5 => "HID gamepad",
                ConsumerControl => "Media controls", _ => "Keyboard / pedal"
            };
            var metadata = ControllerName.Lookup(path);
            var name = metadata.Name ?? type;
            // One wireless receiver can share its name across keyboard, media and mouse entries.
            if (usage == MouseUsage && !name.Contains("mouse", StringComparison.OrdinalIgnoreCase))
                name = $"Mouse · {name}";
            yield return new(new(id, $"{name} · {id[..6]}", kind, $"{type} · {model}"),
                device.Handle, usage, metadata.Container);
        }
    }

    public void Register(nint window)
    {
        companion?.RegisterCollection(window, true);
        try { RegisterCollection(window, companion != null); }
        catch
        {
            companion?.Unregister();
            throw;
        }
    }

    ushort UsagePage => usage == ConsumerControl ? ConsumerPage : (ushort)1;
    uint InputType => usage switch { MouseUsage => Mouse, KeyboardUsage => Keyboard, _ => Hid };

    void RegisterCollection(nint window, bool checkContainer)
    {
        if (PathOf(handle) is not string path || ControllerReports.Id(info.Kind, path) != info.Id ||
            (checkContainer && ControllerName.Lookup(path).Container != container))
            throw new IOException("Controller changed. Scan again.");
        if (InputType == Hid)
            descriptor = GetInfo(handle, PreparsedData) ?? throw new IOException("Cannot read the controller layout.");
        // No RIDEV_NOLEGACY or suppression. Other programs still receive keys, clicks and scrolling.
        var registration = new Registration { Page = UsagePage, Usage = usage, Flags = InputSink | Notify, Target = window };
        if (!RegisterRawInputDevices(ref registration, 1, (uint)Marshal.SizeOf<Registration>()))
            throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    public void Unregister()
    {
        companion?.Unregister();
        var registration = new Registration { Page = UsagePage, Usage = usage, Flags = Remove };
        RegisterRawInputDevices(ref registration, 1, (uint)Marshal.SizeOf<Registration>());
        descriptor = null;
        media.Reset();
        mouse.Reset();
    }

    public void Read(nint input, ControllerEdges edges)
    {
        uint size = HeaderSize;
        if (GetRawInputData(input, InputHeader, out Header header, ref size, HeaderSize) != HeaderSize ||
            !Owns(header.Device) || header.Size < HeaderSize + 8 || header.Size > 65536) return;
        var source = header.Device == handle ? this : companion!;
        if (header.Type != source.InputType) return;

        size = header.Size;
        if (header.Type == Mouse)
        {
            // Keep high-rate pointer reports off the managed heap.
            if (size == MouseSize && GetRawInputData(input, InputData, out MousePacket packet, ref size, HeaderSize) == MouseSize)
                mouse.Update(packet.Report, edges);
            return;
        }
        byte[] data = new byte[size];
        if (GetRawInputData(input, InputData, data, ref size, HeaderSize) != header.Size) return;
        var payload = data.AsSpan((int)HeaderSize);
        if (header.Type == Keyboard)
        {
            if (!MemoryMarshal.TryRead(payload, out Key k) ||
                (companion != null && ConsumerReports.IsMediaKey(k.Virtual)) ||
                ControllerReports.Key(k.Scan, k.Flags, k.Virtual) is not string id) return;
            var name = new StringBuilder(33);
            int param = k.Scan << 16 | ((k.Flags & 2) << 23);
            string label = k.Scan != 0 && GetKeyNameTextW(param, name, name.Capacity) > 0
                ? name.ToString() : ((Keys)k.Virtual).ToString();
            edges.Emit(id, label, (k.Flags & 1) == 0);
            return;
        }

        source.ReadHid(payload, edges);
    }

    // A RAWHID packet can contain several reports, including a press and
    // release in a single message. Let Windows parse the actual descriptor.
    void ReadHid(ReadOnlySpan<byte> payload, ControllerEdges edges)
    {
        if (descriptor == null) return;
        int length = BitConverter.ToInt32(payload), count = BitConverter.ToInt32(payload[4..]);
        if (length <= 0 || count <= 0 || count > (payload.Length - 8) / length) return;
        byte[] report = new byte[length];
        ushort[] usages = new ushort[128];
        for (int i = 0; i < count; i++)
        {
            payload.Slice(8 + i * length, length).CopyTo(report);
            uint total = (uint)usages.Length;
            ushort page = usage == ConsumerControl ? ConsumerPage : (ushort)9;
            if (HidP_GetUsages(0, page, 0, usages, ref total, descriptor, report, (uint)length) != 0x00110000)
                continue; // An invalid or unrelated report must not release held controls.
            var pressed = usages.AsSpan(0, (int)total);
            if (usage == ConsumerControl) media.Update(report[0], pressed, edges.Emit);
            else edges.Update(ControllerReports.Joystick(pressed));
        }
    }
}

// RAWMOUSE aligns the button union at byte 4. Leave pointer coordinates
// and device-specific data opaque so they never become controller events.
[StructLayout(LayoutKind.Explicit, Size = 24)]
internal struct MouseReport
{
    [FieldOffset(4)] public ushort Buttons;
    [FieldOffset(6)] public short Delta;
}

internal sealed class MouseReports
{
    int vertical, horizontal;

    public void Reset() => vertical = horizontal = 0;

    public void Update(MouseReport report, ControllerEdges edges)
    {
        var flags = report.Buttons;
        if ((flags & 0xff0) == 0) return; // Motion and primary/secondary clicks.
        if ((flags & 0x010) != 0) edges.Emit("mouse-middle", "Middle click", true);
        if ((flags & 0x020) != 0) edges.Emit("mouse-middle", "Middle click", false);
        if ((flags & 0x040) != 0) edges.Emit("mouse-back", "Back", true);
        if ((flags & 0x080) != 0) edges.Emit("mouse-back", "Back", false);
        if ((flags & 0x100) != 0) edges.Emit("mouse-forward", "Forward", true);
        if ((flags & 0x200) != 0) edges.Emit("mouse-forward", "Forward", false);
        if ((flags & 0x400) != 0) Scroll(ref vertical, report.Delta, false, edges);
        if ((flags & 0x800) != 0) Scroll(ref horizontal, report.Delta, true, edges);
    }

    static void Scroll(ref int remainder, int delta, bool sideways, ControllerEdges edges)
    {
        const int wheelDelta = 120;
        int total = remainder + delta;
        remainder = total % wheelDelta;
        int steps = total / wheelDelta;
        if (steps == 0) return;
        var (id, label) = sideways
            ? steps > 0 ? ("wheel-right", "Tilt right") : ("wheel-left", "Tilt left")
            : steps > 0 ? ("wheel-up", "Scroll up") : ("wheel-down", "Scroll down");
        // Bound action bursts from unusual drivers.
        for (int i = 0; i < Math.Min(8, Math.Abs(steps)); i++)
            edges.Pulse(id, label);
    }
}

// Use Plug and Play metadata to distinguish several keyboards in the picker.
// Opening each HID interface to ask for its product string would also touch
// devices the user has not selected.
internal static class ControllerName
{
    [StructLayout(LayoutKind.Sequential)]
    struct Property(Guid format, uint id)
    {
        public Guid Format = format;
        public uint Id = id;
    }

    // devpkey.h: DEVPKEY_Device_InstanceId and DEVPKEY_Device_BusReportedDeviceDesc
    static readonly Property Instance = new(new("78c34fc8-104a-4aca-9ea4-524d52996e57"), 256);
    static readonly Property Description = new(new("540b947e-8b40-45bc-a8a2-6a0b894cbda2"), 4);
    static readonly Property ContainerId = new(new("8c7ed206-3f8a-4827-b3ab-ae9e1faefc6c"), 2);

    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern uint CM_Get_Device_Interface_PropertyW(string path, in Property key, out uint type,
        [Out] byte[] value, ref uint size, uint flags);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern uint CM_Locate_DevNodeW(out uint node, string instance, uint flags);
    [DllImport("cfgmgr32.dll")]
    static extern uint CM_Get_DevNode_PropertyW(uint node, in Property key, out uint type,
        [Out] byte[] value, ref uint size, uint flags);
    [DllImport("cfgmgr32.dll")]
    static extern uint CM_Get_Parent(out uint parent, uint node, uint flags);

    public static (string? Name, Guid Container) Lookup(string path)
    {
        const uint StringType = 0x12; // DEVPROP_TYPE_STRING
        byte[] buffer = new byte[1024];
        uint size = (uint)buffer.Length;
        if (CM_Get_Device_Interface_PropertyW(path, Instance, out var type, buffer, ref size, 0) != 0 ||
            type != StringType) return default;
        string instance = Encoding.Unicode.GetString(buffer, 0, (int)size).TrimEnd('\0');
        if (CM_Locate_DevNodeW(out var node, instance, 0) != 0) return default;

        // Read only the collection's own container ID, never a shared parent hub.
        size = (uint)buffer.Length;
        Guid container = CM_Get_DevNode_PropertyW(node, ContainerId, out type, buffer, ref size, 0) == 0 &&
            type == 0x0d && size == 16 ? new Guid(buffer.AsSpan(0, 16)) : Guid.Empty;

        // The USB product name generally belongs to the composite parent.
        for (int level = 0; level < 3; level++)
        {
            size = (uint)buffer.Length;
            if (CM_Get_DevNode_PropertyW(node, Description, out type, buffer, ref size, 0) == 0 && type == StringType)
            {
                string name = Encoding.Unicode.GetString(buffer, 0, (int)size).TrimEnd('\0').Trim();
                if (name.Length is > 0 and <= 64 && !name.Any(char.IsControl)) return (name, container);
            }
            if (CM_Get_Parent(out uint parent, node, 0) != 0) break;
            node = parent;
        }
        return (null, container);
    }
}

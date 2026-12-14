using System.Runtime.InteropServices;
using System.Text;

namespace Decksmith;

internal sealed record BluetoothBatteryInfo(string Name, int Battery);

// Reads cached OS battery percentages for standard Bluetooth / BLE devices
// (GATT Battery Service 0x180F) via Plug and Play without opening HID or GATT handles.
internal static class BluetoothBattery
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Property(Guid format, uint id)
    {
        public Guid Format = format;
        public uint Id = id;
    }

    // Windows Bluetooth PnP battery property (DEVPROP_TYPE_BYTE, 0..100).
    private static readonly Property BtBattery = new(new("104ea319-6ee2-4701-bd47-8ddbf425bbe5"), 2);
    private static readonly Property FriendlyName = new(new("a45c254e-df1c-4efd-8020-67d146a850e0"), 14);
    private static readonly Property DeviceDesc = new(new("a45c254e-df1c-4efd-8020-67d146a850e0"), 2);

    private const uint GetIdListPresent = 0x00000100;
    private const uint DevPropByte = 0x03;
    private const uint DevPropString = 0x12;

    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    private static extern uint CM_Get_Device_ID_List_SizeW(out uint length, string? filter, uint flags);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    private static extern uint CM_Get_Device_ID_ListW(string? filter, [Out] char[] buffer, uint length, uint flags);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    private static extern uint CM_Locate_DevNodeW(out uint node, string instance, uint flags);
    [DllImport("cfgmgr32.dll")]
    private static extern uint CM_Get_DevNode_PropertyW(uint node, in Property key, out uint type,
        [Out] byte[] value, ref uint size, uint flags);

    public static BluetoothBatteryInfo[] Scan()
    {
        if (CM_Get_Device_ID_List_SizeW(out uint length, null, GetIdListPresent) != 0 || length == 0)
            return [];
        var chars = new char[length];
        if (CM_Get_Device_ID_ListW(null, chars, length, GetIdListPresent) != 0)
            return [];

        var seen = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var buffer = new byte[512];
        int start = 0;
        for (int i = 0; i < chars.Length; i++)
        {
            if (chars[i] != '\0') continue;
            if (i == start) break;
            var id = new string(chars, start, i - start);
            start = i + 1;
            if (!id.StartsWith("BTHENUM\\", StringComparison.OrdinalIgnoreCase) &&
                !id.StartsWith("BTHLE\\", StringComparison.OrdinalIgnoreCase) &&
                !id.StartsWith("BTHLEDEVICE\\", StringComparison.OrdinalIgnoreCase))
                continue;
            if (CM_Locate_DevNodeW(out uint node, id, 0) != 0) continue;

            uint size = (uint)buffer.Length;
            if (CM_Get_DevNode_PropertyW(node, BtBattery, out uint type, buffer, ref size, 0) != 0 ||
                type != DevPropByte || size < 1 || buffer[0] > 100)
                continue;
            int percent = buffer[0];
            string? name = ReadString(node, FriendlyName, buffer) ?? ReadString(node, DeviceDesc, buffer);
            if (string.IsNullOrWhiteSpace(name)) continue;
            seen[name] = percent;
        }
        return seen.Select(kv => new BluetoothBatteryInfo(kv.Key, kv.Value))
            .OrderBy(item => item.Name, StringComparer.OrdinalIgnoreCase)
            .ToArray();
    }

    private static string? ReadString(uint node, in Property key, byte[] buffer)
    {
        uint size = (uint)buffer.Length;
        if (CM_Get_DevNode_PropertyW(node, key, out uint type, buffer, ref size, 0) != 0 ||
            type != DevPropString || size < 2)
            return null;
        string value = Encoding.Unicode.GetString(buffer, 0, (int)size).TrimEnd('\0').Trim();
        return value.Length is > 0 and <= 64 && !value.Any(char.IsControl) ? value : null;
    }
}

import ApplicationServices
import Foundation
import IOKit
import SystemConfiguration

// 会话字典里的锁屏键没有公开保证。缺键时不能断言已经解锁。
func locked() -> Bool? {
    (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool
}

func state() throws {
    var result: [String: Any] = [:]
    result["locked"] = locked()
    if #available(macOS 12.0, *) { result["lowPower"] = ProcessInfo.processInfo.isLowPowerModeEnabled }
    var ids = [CGDirectDisplayID](repeating: 0, count: 32)
    var count: UInt32 = 0
    if CGGetOnlineDisplayList(UInt32(ids.count), &ids, &count) == .success, count > 0, count < ids.count {
        result["dark"] = ids.prefix(Int(count)).allSatisfy { CGDisplayIsAsleep($0) != 0 }
    }

    // 只认有硬件设备路径的以太网和无线口。实际地址由后台从当前链路读取。
    var ports: [String: Bool] = [:]
    for port in SCNetworkInterfaceCopyAll() as? [SCNetworkInterface] ?? [] {
        guard let name = SCNetworkInterfaceGetBSDName(port) as String?,
              let type = SCNetworkInterfaceGetInterfaceType(port) as String?,
              type == kSCNetworkInterfaceTypeEthernet as String || type == kSCNetworkInterfaceTypeIEEE80211 as String,
              let match = IOBSDNameMatching(kIOMainPortDefault, 0, name) else { continue }
        let device = IOServiceGetMatchingService(kIOMainPortDefault, match)
        if device == 0 { continue }
        defer { IOObjectRelease(device) }
        guard IOObjectConformsTo(device, "IOEthernetInterface") != 0,
              IORegistryEntrySearchCFProperty(device, kIOServicePlane, "built-in" as CFString,
                  nil, UInt32(kIORegistryIterateRecursively | kIORegistryIterateParents)) != nil ||
              IORegistryEntrySearchCFProperty(device, kIOServicePlane, "USB Vendor Name" as CFString,
                  nil, UInt32(kIORegistryIterateRecursively | kIORegistryIterateParents)) != nil else { continue }
        ports[name] = type == kSCNetworkInterfaceTypeEthernet as String
    }
    result["ports"] = ports
    print(String(decoding: try JSONSerialization.data(withJSONObject: result), as: UTF8.self))
}

func verifyLock() -> Never {
    for _ in 0..<30 {
        usleep(100_000)
        if locked() == true { exit(0) }
    }
    exit(1)
}

switch Array(CommandLine.arguments.dropFirst()) {
case ["state"]: try state()
case ["locked"]: print(locked() == true ? "yes" : "unknown")
case ["verify-lock"]: verifyLock()
default: exit(64)
}

import ApplicationServices
import Foundation
import IOKit.pwr_mgt
import OpenDirectory

private let args = CommandLine.arguments
private var fakeDark = args.contains("--asleep"), fakeLocked = args.contains("--locked")

func say(_ line: String) { print(line); fflush(stdout) }

func dark() -> Bool {
    if dry { return fakeDark }
    var ids = [CGDirectDisplayID](repeating: 0, count: 32), count: UInt32 = 0
    guard CGGetOnlineDisplayList(UInt32(ids.count), &ids, &count) == .success else { return false }
    return ids.prefix(Int(count)).allSatisfy { CGDisplayIsAsleep($0) != 0 }
}

// 会话字典里的锁屏键没有公开保证，而且没锁的时候它就不在。这一回见过它，后来没了才敢说解开了；从没见过就当不知道。
private var everLocked = false
func locked() -> Bool? {
    if dry { return fakeLocked }
    guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return nil }
    if let value = session["CGSSessionScreenIsLocked"] as? Bool {
        if value { everLocked = true }
        return value
    }
    return everLocked ? false : nil
}

private var told = ""
func reportMac() {
    let line = "{\"k\":\"mac\",\"dark\":\(dark())\(locked().map { ",\"locked\":\($0)" } ?? "")}"
    if line != told { told = line; say(line) }
}

func wake() {
    if dry {
        emit(["event":"wake"])
        if !args.contains("--no-light") { fakeDark = false }
        return
    }
    var id: IOPMAssertionID = 0
    IOPMAssertionDeclareUserActivity("Shoal" as CFString, kIOPMUserActiveLocal, &id)
}
private var touchedAt = 0.0
/// 屏幕要一会儿才亮，这期间手指一直在滑，不用每一下都去叫。
func touch() {
    let now = ProcessInfo.processInfo.systemUptime
    if dry || now - touchedAt > 0.5 { touchedAt = now; wake() }
}

// 点亮和解锁要等好几秒。放到一边做，主线程才能接着抬键、回状态。演练时原地做完，输出才有准顺序。
private let work = DispatchQueue(label: "unlock", qos: .userInitiated)
private func aside(_ fn: @escaping () -> Void) { if dry { fn() } else { work.async(execute: fn) } }
private func back(_ fn: @escaping () -> Void) { if dry { fn() } else { DispatchQueue.main.async(execute: fn) } }
private func pause(_ ms: UInt32) { if !dry { usleep(ms * 1000) } }

private func lit() -> Bool {
    wake()
    for _ in 0..<30 {
        if !dark() { return true }
        pause(100)
    }
    return !dark()
}

func light() {
    aside {
        let ok = lit()
        back { reportMac(); say("{\"k\":\"lit\",\"ok\":\(ok)}") }
    }
}

/// 自己管的一块内存，用完清零。Swift 的字符串清不掉，所以密码从头到尾不变成字符串。
final class Secret {
    private let units: UnsafeMutableBufferPointer<UInt16>
    private(set) var count = 0

    /// b 是 JSON 引号里面的原文。
    init?(json b: UnsafeRawBufferPointer) {
        units = .allocate(capacity: b.count + 1)
        units.initialize(repeating: 0)
        var i = 0
        func add(_ unit: UInt16) { units[count] = unit; count += 1 }
        while i < b.count {
            let c = b[i]
            i += 1
            if c == 0x5c {
                guard i < b.count else { return nil }
                let e = b[i]
                i += 1
                switch e {
                case 0x22, 0x2f, 0x5c: add(UInt16(e))
                case 0x62: add(8)
                case 0x66: add(12)
                case 0x6e: add(10)
                case 0x72: add(13)
                case 0x74: add(9)
                case 0x75:
                    guard i + 4 <= b.count else { return nil }
                    var unit: UInt16 = 0
                    for h in b[i..<i+4] {
                        switch h {
                        case 0x30...0x39: unit = unit << 4 | UInt16(h - 0x30)
                        case 0x41...0x46: unit = unit << 4 | UInt16(h - 0x37)
                        case 0x61...0x66: unit = unit << 4 | UInt16(h - 0x57)
                        default: return nil
                        }
                    }
                    add(unit)
                    i += 4
                default: return nil
                }
                continue
            }
            if c < 0x80 { add(UInt16(c)); continue }
            let more = c >= 0xf0 ? 3 : c >= 0xe0 ? 2 : 1
            guard c >= 0xc2, c <= 0xf4, i + more <= b.count else { return nil }
            var scalar = UInt32(c) & (0x3f >> UInt32(more))
            for next in b[i..<i+more] {
                guard next & 0xc0 == 0x80 else { return nil }
                scalar = scalar << 6 | UInt32(next & 0x3f)
            }
            i += more
            guard let checked = Unicode.Scalar(scalar) else { return nil }
            for unit in UTF16.encode(checked)! { add(unit) }
        }
    }
    deinit { wipe(); units.deallocate() }

    func wipe() {
        let bytes = units.count * 2
        memset_s(units.baseAddress, bytes, 0, bytes)
        count = 0
    }

    /// 一个字一个字给，表情和生僻字占两个单元，要一起打。
    func each(_ fn: (UnsafeBufferPointer<UInt16>) -> Bool) {
        var i = 0
        while i < count {
            let n = units[i] & 0xfc00 == 0xd800 && i + 1 < count ? 2 : 1
            if !fn(UnsafeBufferPointer(rebasing: units[i..<i+n])) { return }
            i += n
        }
    }

    /// 借给系统看一眼，不复制。
    func lend<T>(_ fn: (CFString) -> T) -> T? {
        guard let text = CFStringCreateWithCharactersNoCopy(nil, units.baseAddress, count, kCFAllocatorNull) else { return nil }
        return fn(text)
    }
    func matches(_ text: String) -> Bool { units.prefix(count).elementsEqual(text.utf16) }
}

/// 认出 {"k":"unlock","pass":"…"} 并直接从原始字节里取密码。交给 JSONSerialization 会留下一份清不掉的。
func secret(in b: UnsafeRawBufferPointer) -> Secret? {
    var i = 0
    func skip() { while i < b.count, [9, 13, 32].contains(b[i]) { i += 1 } }
    func eat(_ c: UInt8) -> Bool {
        skip()
        guard i < b.count, b[i] == c else { return false }
        i += 1
        return true
    }
    func string() -> Range<Int>? {
        guard eat(0x22) else { return nil }
        let from = i
        while i < b.count {
            if b[i] == 0x22 { i += 1; return from..<i-1 }
            i += b[i] == 0x5c ? 2 : 1
        }
        return nil
    }
    func same(_ r: Range<Int>, _ word: StaticString) -> Bool {
        r.count == word.utf8CodeUnitCount && memcmp(b.baseAddress! + r.lowerBound, word.utf8Start, r.count) == 0
    }
    guard eat(0x7b) else { return nil }
    var ours = false, pass: Range<Int>?
    repeat {
        guard let key = string(), eat(0x3a), let value = string() else { return nil }
        if same(key, "k") { ours = same(value, "unlock") }
        if same(key, "pass") { pass = value }
    } while eat(0x2c)
    guard ours, let pass, eat(0x7d) else { return nil }
    return Secret(json: UnsafeRawBufferPointer(rebasing: b[pass]))
}

/// 对了是 nil。先核对再打字：锁屏上打错会让系统越锁越久。演练和测试不碰真的账户。
private let check: (Secret) -> String? = dry ? { pass in
    emit(["event":"check"])
    return pass.matches(ProcessInfo.processInfo.environment["SP_DRY_PASS"] ?? "") ? nil : "wrong"
} : { pass in
    guard pass.count > 0, let user = getpwuid(getuid()) else { return "wrong" }
    guard let node = ODNodeCreateWithNodeType(nil, nil, ODNodeType(kODNodeTypeAuthentication), nil)?.takeRetainedValue(),
          let record = ODNodeCopyRecord(node, kODRecordTypeUsers, String(cString: user.pointee.pw_name) as CFString, nil, nil)?.takeRetainedValue()
    else { return "failed" }
    var error: Unmanaged<CFError>?
    if pass.lend({ ODRecordVerifyPassword(record, $0, &error) }) == true { return nil }
    let code = error.map { CFErrorGetCode($0.takeRetainedValue()) }
    // 账户被锁、目录连不上，都不是密码的错。
    return code == Int(kODErrorCredentialsInvalid.rawValue) ? "wrong" : "failed"
}

private let strokes: [UInt16: (code: CGKeyCode, flags: CGEventFlags)] = {
    var map: [UInt16: (code: CGKeyCode, flags: CGEventFlags)] = [32: (49, [])]
    for (unit, code) in zip(base.utf16, physical) { map[unit] = (code, []) }
    for (unit, code) in zip(shifted.utf16, physical) { map[unit] = (code, .maskShift) }
    return map
}()

private func type(_ pass: Secret) {
    var n = 0
    pass.each { units in
        // 人刚好在电脑前解开了：剩下的不能打进他眼前的窗口里。
        guard locked() == true else { return false }
        n += 1
        if dry { return true }
        let key = strokes[units[0]] ?? (0, [])
        for down in [true, false] {
            guard let event = CGEvent(keyboardEventSource: nil, virtualKey: key.code, keyDown: down) else { continue }
            event.flags = key.flags
            event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units.baseAddress)
            event.post(tap: .cghidEventTap)
        }
        pause(8)
        return true
    }
    emit(["event":"type", "n":n])
}

/// 解开了是 nil，不然是为什么。
private func attempt(_ pass: Secret) -> String? {
    guard locked() == true else { return nil }
    guard lit() else { return "dark" }
    // 亮了以后锁屏的输入框还要一会儿才出来。
    pause(500)
    guard dry ? !args.contains("--no-access") : AXIsProcessTrusted() else { return "denied" }
    if let why = check(pass) { return why }
    guard locked() == true else { return nil }
    // 用 Shift 请出输入框，它不留下字。Esc 会让锁屏熄掉，不能用。
    if dry { emit(["event":"shift"]) } else {
        for down in [true, false] {
            guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 56, keyDown: down) else { continue }
            event.type = .flagsChanged
            event.flags = down ? .maskShift : []
            event.post(tap: .cghidEventTap)
        }
    }
    pause(200)
    stroke(0, .maskCommand)
    pause(40)
    stroke(51)
    pause(40)
    type(pass)
    if locked() == true {
        stroke(36)
        if dry && !args.contains("--stuck") { fakeLocked = false }
    }
    for _ in 0..<50 {
        if locked() == false { return nil }
        pause(100)
    }
    return locked() == false ? nil : "failed"
}

/// 打密码的几秒里，手机那边的点按和按键一律不收，免得混进输入框。
private(set) var unlocking = false
func unlock(_ pass: Secret) {
    releaseAll()
    unlocking = true
    aside {
        let why = attempt(pass)
        pass.wipe()
        back {
            unlocking = false
            reportMac()
            say("{\"k\":\"unlocked\",\"ok\":\(why == nil)\(why.map { ",\"why\":\"\($0)\"" } ?? "")}")
        }
    }
}

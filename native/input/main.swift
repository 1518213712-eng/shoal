import AppKit
import Foundation
import ApplicationServices
import CoreGraphics

typealias Message = [String: Any]
pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0)
let dry = CommandLine.arguments.contains("--dry-run")
let keyGuard = KeyGuard()
var display: CGDirectDisplayID = dry ? 1 : CGMainDisplayID()
var simulated = CGRect(x:0,y:0,width:1280,height:800)
var simulatedHz = 60.0
var seq = 0, epoch = 0
var held = [CGMouseButton]()
/// 上一下把鼠标挪到了哪儿、什么时候。事件发出去要一会儿才落定，这时问系统拿到的是旧位置：
/// 连着滑会丢路程，「挪过去再点」会点在原来的地方。
var spot = CGPoint.zero, movedAt = Date.distantPast
func here() -> CGPoint? { dry || Date().timeIntervalSince(movedAt) < 0.12 ? spot : CGEvent(source: nil)?.location }
/// 滚动不到一个像素的零头。
var rest = CGPoint.zero
let buttons: [String: CGMouseButton] = ["left": .left, "right": .right]
let modifiers: [String: CGEventFlags] = [
    "cmd": .maskCommand, "alt": .maskAlternate, "shift": .maskShift, "ctrl": .maskControl
]
var codes: [String: CGKeyCode] = [
    "Enter":36, "Tab":48, "Space":49, "Backspace":51, "Escape":53,
    "Home":115, "PageUp":116, "Delete":117, "End":119, "PageDown":121,
    "ArrowLeft":123, "ArrowRight":124, "ArrowDown":125, "ArrowUp":126
]
let base = "abcdefghijklmnopqrstuvwxyz1234567890-=[]\\;',./`"
let shifted = "ABCDEFGHIJKLMNOPQRSTUVWXYZ!@#$%^&*()_+{}|:\"<>?~"
let physical: [CGKeyCode] = [
    0,11,8,2,14,3,5,4,34,38,40,37,46,45,31,35,12,15,1,17,32,9,13,7,16,6,
    18,19,20,21,23,22,26,28,25,29,27,24,33,30,42,41,39,43,47,44,50
]
for (key, code) in zip(base, physical) { codes[String(key)] = code }

/// 真键盘上方向键、功能键、翻页这些自带 fn 标志；少了它，⌃↑ 这类系统快捷键认不出来。
let functionKeys: Set<CGKeyCode> = [64,79,80,90,96,97,98,99,100,101,103,105,106,107,109,111,113,114,115,116,117,118,119,120,121,122,123,124,125,126]
func native(_ code: CGKeyCode) -> CGEventFlags {
    !functionKeys.contains(code) ? [] : (123...126).contains(code) ? [.maskSecondaryFn, .maskNumericPad] : .maskSecondaryFn
}
let modifierKeys: [(code: CGKeyCode, flag: CGEventFlags)] = [(59, .maskControl), (58, .maskAlternate), (56, .maskShift), (55, .maskCommand)]
@discardableResult
func stroke(_ code: CGKeyCode, _ flags: CGEventFlags = [], _ units: [UniChar] = []) -> Bool {
    let own = units.isEmpty ? native(code) : []
    // 切换应用、调度中心由系统自己接：要看见修饰键真的按下又松开，不然切换条会留在屏幕上
    let wrap = units.isEmpty && (code == 48 || !own.isEmpty) ? modifierKeys.filter { flags.contains($0.flag) } : []
    if dry { emit(["event":"stroke", "code":code, "flags":flags.union(own).rawValue, "wrap":wrap.map(\.code)]); return true }
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else { return false }
    var pressed: CGEventFlags = []
    func turn(_ key: CGKeyCode, _ on: Bool) {
        guard let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: on) else { return }
        event.type = .flagsChanged; event.flags = pressed; event.post(tap: .cghidEventTap)
    }
    for m in wrap { pressed.insert(m.flag); turn(m.code, true) }
    defer { for m in wrap.reversed() { pressed.remove(m.flag); turn(m.code, false) } }
    for event in [down, up] {
        event.flags = flags.union(own)
        if !units.isEmpty {
            event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        }
        event.post(tap: .cghidEventTap)
    }
    return true
}

// 熄屏时按键可能只唤醒屏幕。优先直接请求锁屏，不依赖辅助功能和当前显示器。
func lockScreen() -> Bool {
    if let library = dlopen("/System/Library/PrivateFrameworks/login.framework/Versions/A/login", RTLD_LAZY | RTLD_LOCAL) {
        defer { dlclose(library) }
        if let symbol = dlsym(library, "SACLockScreenImmediate"),
           !(dry && CommandLine.arguments.contains("--no-login")) {
            if dry { emit(["event":"SACLockScreenImmediate"]); return true }
            let lock = unsafeBitCast(symbol, to: (@convention(c) () -> OSStatus).self)
            return lock() == noErr
        }
    }
    if dry { emit(["event":"ctrl-cmd-q"]); return true }
    return AXIsProcessTrusted() && stroke(12, [.maskControl, .maskCommand])
}

func typeText(_ text: String) {
    var chunk = [UniChar]()
    func flush() {
        if !chunk.isEmpty { stroke(0, [], chunk); chunk.removeAll() }
    }
    for scalar in text.replacingOccurrences(of: "\r\n", with: "\n").unicodeScalars {
        if scalar == "\n" || scalar == "\r" {
            flush()
            stroke(36)
        } else {
            let units = String(scalar).utf16
            if chunk.count + units.count > 20 { flush() }
            chunk.append(contentsOf: units)
        }
    }
    flush()
}

// 系统定义事件的子类型 8 是媒体键。高 16 位是键号，低 16 位是按下或抬起。
let mediaKeys = ["louder":0, "quieter":1, "mute":7, "play":16, "next":17, "prev":18]
func media(_ code: Int) {
    for state in [0xA00, 0xB00] {
        let data = code << 16 | state
        if dry { emit(["event":"media", "data":data]); continue }
        NSEvent.otherEvent(with:.systemDefined, location:.zero,
            modifierFlags:NSEvent.ModifierFlags(rawValue:UInt(state)), timestamp:0,
            windowNumber:0, context:nil, subtype:8, data1:data, data2:-1)?.cgEvent?.post(tap:.cghidEventTap)
    }
}

var mouseFlags = [CGMouseButton: CGEventFlags]()
func mouse(_ button: CGMouseButton, _ down: Bool, _ count: Int = 1, _ mods: CGEventFlags? = nil) {
    let flags = mods ?? (down ? [] : mouseFlags[button] ?? [])
    let type: CGEventType = button == .left
        ? (down ? .leftMouseDown : .leftMouseUp) : (down ? .rightMouseDown : .rightMouseUp)
    guard let point = here() else { return }
    if dry { emit(["event":down ? "down":"up","x":point.x,"y":point.y,"seq":seq,"flags":flags.rawValue,"count":count,"ms":ProcessInfo.processInfo.systemUptime*1000]) }
    else {
        guard let event = CGEvent(mouseEventSource:nil, mouseType:type, mouseCursorPosition:point, mouseButton:button) else { return }
        event.flags = flags
        event.setIntegerValueField(.mouseEventClickState, value:Int64(count))
        event.post(tap:.cghidEventTap)
    }
    mouseFlags[button] = down ? flags : nil
    held.removeAll { $0 == button }
    if down { held.append(button) }
}

func releaseAll() {
    cancelWheel()
    releaseKeys()
    keyGuard.stop()
    for button in held { mouse(button, false) }
}

/// 按下时屏幕黑着、那一下已经用来点亮了，后来的抬起没有东西可松。
func spent(_ msg: Message) -> Bool {
    msg["k"] as? String == "up" && !(buttons[msg["b"] as? String ?? ""].map { held.contains($0) } ?? false)
}

func handle(_ msg: Message) {
    guard let k = msg["k"] as? String else { return }
    switch k {
    case "raw": rawKey(msg)
    case "guardScene" where dry: keyGuard.simulate(msg)
    case "advance" where dry: checkIdle(advance: msg["seconds"] as? Double ?? 0)
    case "status", "ask":
        if dry { return emit(["k":"status","input":true,"screen":true,"keys":true]) }
        if k == "ask" {
            if msg["what"] as? String == "screen" { _ = CGRequestScreenCaptureAccess() }
            if msg["what"] as? String == "input" {
                _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
            }
        }
        print("{\"k\":\"status\",\"keys\":true,\"input\":\(AXIsProcessTrusted()),\"screen\":\(CGPreflightScreenCaptureAccess())}")
        fflush(stdout)
    case "media":
        guard dry || AXIsProcessTrusted(), let key = msg["key"] as? String, let code = mediaKeys[key] else { return }
        inputActivity()
        media(code)
    case "release": releaseAll()
    case "lock":
        print("{\"k\":\"locked\",\"ok\":\(lockScreen())}")
        fflush(stdout)
    case "where":
        // 鼠标真在哪（占这块屏幕的比例）：手机放大时画面跟着它走。不在这块屏幕上就不说
        guard let p = dry ? spot : CGEvent(source:nil)?.location else { return }
        guard let at = relative(p, in:bounds()) else { return }
        let extra = epoch == 0 ? "" : ",\"epoch\":\(epoch),\"seq\":\(seq),\"shape\":\"\(shape())\""
        print("{\"k\":\"at\",\"x\":\(at.x),\"y\":\(at.y)\(extra)}")
        fflush(stdout)
    case "stopFrames": stopFrames()
    case "fit", "pace": adjustFrames(msg)
    case "wake": wake()
    case "light": light()
    // 正常的一句在读进来时就拿走了（secret(in:)）。走到这儿的写法不对，也要回话，不能让后台干等。
    case "unlock": say("{\"k\":\"unlocked\",\"ok\":false,\"why\":\"failed\"}")
    case "display":
        releaseAll()
        if let id = (msg["id"] as? String).flatMap({ UInt32($0) }) { display = id }
        movedAt = .distantPast
        seq = 0
        epoch = msg["epoch"] as? Int ?? 0
        if dry, let r = msg["bounds"] as? [Double], r.count == 4 {
            simulated = CGRect(x:r[0], y:r[1], width:r[2], height:r[3])
            simulatedHz = msg["hz"] as? Double ?? 60
        }
        startFrames(msg["quality"] as? String ?? "sharp", msg["still"] as? Int ?? 1920)
    default:
        guard !bounds().isEmpty, !unlocking else { return }
        // 和真鼠标一样，黑着时的这一下只点亮，不算点击也不算打字。抬起不叫醒：按着时屏幕黑了，仍要松开。
        let asleep = k != "up" && dark()
        if asleep { touch() }
        guard dry || AXIsProcessTrusted() else { return }
        inputActivity()
        var flags = CGEventFlags()
        if let raw = msg["mods"] {
            guard let list = raw as? [String], list.count <= 4, Set(list).count == list.count else { return }
            for mod in list {
                guard let flag = modifiers[mod] else { return }
                flags.insert(flag)
            }
        }
        if let n = msg["seq"] as? Int {
            guard n > seq, msg["epoch"] as? Int == epoch,
                  let x = msg["x"] as? Double, let y = msg["y"] as? Double,
                  (0...1).contains(x), (0...1).contains(y) else { return }
            seq = n
            if asleep || spent(msg) { return }
            let p = position(x, y, in:bounds())
            if k != "scroll" { cancelWheel() }
            if k != "scroll" || msg["phase"] as? String == "begin" {
                place(k == "click" ? target(p,msg) : p)
            }
        }
        if asleep || spent(msg) { return }
        switch k {
        case "move", "to":
            guard let p = here(),
                  let x = msg[k == "move" ? "dx" : "x"] as? Double,
                  let y = msg[k == "move" ? "dy" : "y"] as? Double, x.isFinite, y.isFinite else { return }
            let r = bounds()
            let tx = k == "move" ? p.x + x * r.width : r.minX + x * r.width
            let ty = k == "move" ? p.y + y * r.height : r.minY + y * r.height
            place(CGPoint(x:tx,y:ty))
        case "down", "up", "click":
            guard let b = buttons[msg["b"] as? String ?? ""] else { return }
            let count = msg["n"] as? Int ?? 1
            guard (1...3).contains(count) else { return }
            if k != "up" { mouse(b, true, count, flags) }
            if k != "down" { mouse(b, false, count, msg["mods"] == nil ? nil : flags) }
        case "scroll":
            guard let x = msg["dx"] as? Double, let y = msg["dy"] as? Double,
                  abs(x) <= 1, abs(y) <= 1 else { return }
            scroll(msg,x,y)
        case "text":
            guard let s = msg["s"] as? String, !s.isEmpty, s.utf16.count <= 2000 else { return }
            keyGuard.beforeKey()
            typeText(s)
        case "key":
            guard let key = msg["key"] as? String, codes[key] != nil || key.unicodeScalars.count == 1 else { return }
            keyGuard.beforeKey()
            if let code = codes[key] { stroke(code, flags) }
            else if let index = Array(shifted).firstIndex(of: Character(key)) {
                stroke(physical[index], flags.union(.maskShift))
            } else { stroke(0, flags, Array(key.utf16)) }
        default: break
        }
    }
}

// 管道断开后仍要有机会抬键，信号处理也串到主队列。
signal(SIGPIPE, SIG_IGN)
let exits = [SIGTERM, SIGINT, SIGHUP, SIGQUIT].map { sig -> DispatchSourceSignal in
    signal(sig, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal:sig, queue:.main)
    source.setEventHandler { releaseAll(); stopFrames(); exit(0) }
    source.resume()
    return source
}

func take(_ line: UnsafeRawBufferPointer) {
    if let pass = secret(in: line) {
        DispatchQueue.main.sync { unlock(pass) }
    } else if let msg = try? JSONSerialization.jsonObject(with: Data(line)) as? Message {
        DispatchQueue.main.sync { handle(msg); if dry { reportMac() } }
    }
}

// 标准输入空闲时主线程仍须按刷新率发惯性。同步交接避免把过时的移动积在主队列。
// 密码也从这里进来，所以自己管缓冲区、处理完就清零。readLine 给的字符串清不掉。
DispatchQueue.global(qos:.userInteractive).async {
    let size = 1 << 20, buffer = UnsafeMutableRawPointer.allocate(byteCount:size, alignment:16)
    var used = 0, skipping = false
    while true {
        let n = read(0, buffer + used, size - used)
        if n < 0 && errno == EINTR { continue }
        if n <= 0 { break }
        used += n
        var from = 0
        while let end = memchr(buffer + from, 10, used - from) {
            let length = end - (buffer + from)
            if !skipping { autoreleasepool { take(UnsafeRawBufferPointer(start:buffer + from, count:length)) } }
            skipping = false
            from += length + 1
        }
        // 没有哪句话会有这么长，丢到下一个换行为止。
        if used - from == size { skipping = true; from = used }
        let rest = used - from
        memmove(buffer, buffer + from, rest)
        memset_s(buffer + rest, size - rest, 0, used - rest)
        used = rest
    }
    if used > 0 && !skipping { take(UnsafeRawBufferPointer(start:buffer, count:used)) }
    memset_s(buffer, size, 0, size)
    DispatchQueue.main.sync { releaseAll(); stopFrames(); exit(0) }
}
// 万一崩了也不把内存写到磁盘上。
var noCore = rlimit(rlim_cur:0, rlim_max:0)
setrlimit(RLIMIT_CORE, &noCore)
reportMac()
let watch = DispatchSource.makeTimerSource(queue:.main)
if !dry {
    watch.schedule(deadline:.now() + 1, repeating:1, leeway:.milliseconds(100))
    watch.setEventHandler { reportMac() }
}
watch.resume()
RunLoop.main.run()

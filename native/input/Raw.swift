import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

// 位置按 macOS Events.h，ISO 的额外键和 JIS 的英数、假名也按位置发。
let rawCodes: [String: CGKeyCode] = [
    "KeyA": 0, "KeyS": 1, "KeyD": 2, "KeyF": 3, "KeyH": 4, "KeyG": 5,
    "KeyZ": 6, "KeyX": 7, "KeyC": 8, "KeyV": 9, "IntlBackslash": 10, "KeyB": 11,
    "KeyQ": 12, "KeyW": 13, "KeyE": 14, "KeyR": 15, "KeyY": 16, "KeyT": 17,
    "Digit1": 18, "Digit2": 19, "Digit3": 20, "Digit4": 21, "Digit6": 22, "Digit5": 23,
    "Equal": 24, "Digit9": 25, "Digit7": 26, "Minus": 27, "Digit8": 28, "Digit0": 29,
    "BracketRight": 30, "KeyO": 31, "KeyU": 32, "BracketLeft": 33, "KeyI": 34, "KeyP": 35,
    "Enter": 36, "KeyL": 37, "KeyJ": 38, "Quote": 39, "KeyK": 40, "Semicolon": 41,
    "Backslash": 42, "Comma": 43, "Slash": 44, "KeyN": 45, "KeyM": 46, "Period": 47,
    "Tab": 48, "Space": 49, "Backquote": 50, "Backspace": 51, "Escape": 53, "MetaRight": 54,
    "MetaLeft": 55, "ShiftLeft": 56, "CapsLock": 57, "AltLeft": 58, "ControlLeft": 59, "ShiftRight": 60,
    "AltRight": 61, "ControlRight": 62, "Fn": 63, "F17": 64, "NumpadDecimal": 65, "NumpadMultiply": 67,
    "NumpadAdd": 69, "NumLock": 71, "AudioVolumeUp": 72, "AudioVolumeDown": 73, "AudioVolumeMute": 74, "NumpadDivide": 75,
    "NumpadEnter": 76, "NumpadSubtract": 78, "F18": 79, "F19": 80, "NumpadEqual": 81, "Numpad0": 82,
    "Numpad1": 83, "Numpad2": 84, "Numpad3": 85, "Numpad4": 86, "Numpad5": 87, "Numpad6": 88,
    "Numpad7": 89, "F20": 90, "Numpad8": 91, "Numpad9": 92, "IntlYen": 93, "IntlRo": 94,
    "NumpadComma": 95, "F5": 96, "F6": 97, "F7": 98, "F3": 99, "F8": 100,
    "F9": 101, "Lang2": 102, "F11": 103, "Lang1": 104, "F13": 105, "F16": 106,
    "F14": 107, "F10": 109, "ContextMenu": 110, "F12": 111, "F15": 113, "Insert": 114,
    "Home": 115, "PageUp": 116, "Delete": 117, "F4": 118, "End": 119, "F2": 120,
    "PageDown": 121, "F1": 122, "ArrowLeft": 123, "ArrowRight": 124, "ArrowDown": 125, "ArrowUp": 126,
    "Help": 114, "KanaMode": 104, "NumpadClear": 71,
]

// 保留设备侧标志位（IOLLEvent.h），松开一侧时按另一侧重新算公共标志。
private let rawMods: [CGKeyCode: CGEventFlags] = [
    54: [.maskCommand, .init(rawValue: 0x10)], 55: [.maskCommand, .init(rawValue: 8)],
    56: [.maskShift, .init(rawValue: 2)], 60: [.maskShift, .init(rawValue: 4)],
    58: [.maskAlternate, .init(rawValue: 0x20)], 61: [.maskAlternate, .init(rawValue: 0x40)],
    59: [.maskControl, .init(rawValue: 1)], 62: [.maskControl, .init(rawValue: 0x2000)],
    63: .maskSecondaryFn
]
private var keys: [CGKeyCode] = []
/// 大写锁定以电脑眼下的为准；远程按过以后，到松手断开之前以远程的为准。
private var remoteCaps: Bool?
private var caps: Bool { remoteCaps ?? (!dry && CGEventSource.flagsState(.combinedSessionState).contains(.maskAlphaShift)) }
private let padKeys = Set(rawCodes.compactMap { name, code in name.hasPrefix("Numpad") || name == "NumLock" ? code : nil })
private var simulatedTime = 0.0
private var lastInput = 0.0
var inputClock: Double { dry ? simulatedTime : ProcessInfo.processInfo.systemUptime }
private let timeout: DispatchSourceTimer = {
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.setEventHandler { checkIdle() }
    timer.resume()
    return timer
}()

func inputActivity() {
    guard !keys.isEmpty else { return }
    lastInput = inputClock
    if !dry {
        timeout.schedule(deadline: .now() + 60)
    }
}

func checkIdle(advance: Double = 0) {
    if dry {
        simulatedTime += advance
        keyGuard.check()
    }
    if !keys.isEmpty && inputClock - lastInput >= 60 { releaseAll() }
}

var heldModifiers: CGEventFlags {
    keys.reduce(into:CGEventFlags()) { $0.formUnion(rawMods[$1] ?? []) }
}

private func sendKey(_ key: CGKeyCode, down: Bool, again: Bool = false) {
    var flags = heldModifiers
    if caps { flags.insert(.maskAlphaShift) }
    if padKeys.contains(key) { flags.insert(.maskNumericPad) }
    flags.formUnion(native(key))
    let modifier = rawMods[key] != nil || key == 57
    if dry && !traceKeys {
        emit(["event":"raw", "code":key, "down":down, "again":again, "flags":flags.rawValue, "modifier":modifier])
        return
    }
    postKey(key, down:down, flags:flags, modifier:modifier, again:again)
}

// 熄屏时助手会全松。单独记住手指是否仍在续期，避免每半秒点亮一次。
private var pressUntil = [CGKeyCode: Double]()
private struct Lease {
    let earliestUp: Double
    var lifting = false
    var expires: Double
    var next: Double
    let interval: Double
}
private var leases = [CGKeyCode: Lease]()
private struct Tap {
    let expires: Double
    let flags: CGEventFlags
    let units: [UniChar]
    let wrap: [(code: CGKeyCode, flag: CGEventFlags)]
}
private var taps = [CGKeyCode: Tap]()
private var now: Double { ProcessInfo.processInfo.systemUptime }
private let clockTimer: DispatchSourceTimer = {
    let timer = DispatchSource.makeTimerSource(flags:.strict, queue:.main)
    timer.setEventHandler { tick() }
    timer.resume()
    return timer
}()

// 同一主队列只排最近一次到期，不为每次续期积压一个延迟任务。
private func schedule() {
    let tap = taps.values.map(\.expires).min() ?? .infinity
    let lease = leases.values.map { min($0.expires, $0.next) }.min() ?? .infinity
    let delay = min(tap, lease) - now
    clockTimer.schedule(deadline:delay.isFinite ? .now() + max(0,delay) : .distantFuture)
}

private func tick() {
    let time = now
    for (key,tap) in taps where time >= tap.expires { liftTap(key) }
    if !leases.isEmpty && (!canInput || unlocking || dark()) { return releaseAll() }
    for (key,lease) in leases {
        if time >= lease.expires { liftKey(key) }
        else if time >= lease.next {
            sendKey(key, down:true, again:true)
            // 以系统间隔为准，不累计调度误差。卡顿后跳过错过的次数。
            let next = lease.next + lease.interval
            leases[key]?.next = next > time ? next : time + lease.interval
        }
    }
    schedule()
}

private func liftKey(_ key: CGKeyCode) {
    leases[key] = nil
    guard let i = keys.firstIndex(of:key) else { return }
    keys.remove(at:i)
    sendKey(key, down:false)
}

private func liftTap(_ key: CGKeyCode) {
    guard let tap = taps.removeValue(forKey:key) else { return }
    postKey(key, down:false, flags:tap.flags.union(heldModifiers), units:tap.units)
    var flags = tap.wrap.reduce(heldModifiers) { $0.union($1.flag) }
    for mod in tap.wrap.reversed() where !heldModifiers.contains(mod.flag) {
        flags.remove(mod.flag)
        postKey(mod.code, down:false, flags:flags, modifier:true)
    }
}

func tapKey(_ key: CGKeyCode, _ flags: CGEventFlags = [], _ units: [UniChar] = []) {
    let own = native(key)
    // 切换应用、调度中心需要成对的修饰键事件，否则切换条会留在屏幕上。
    let wrap = units.isEmpty && (key == 48 || !own.isEmpty)
        ? modifierKeys.filter { flags.contains($0.flag) && !heldModifiers.contains($0.flag) } : []
    let combined = flags.union(own)
    if dry && !traceKeys {
        return emit(["event":"stroke", "code":key, "flags":combined.union(heldModifiers).rawValue, "wrap":wrap.map(\.code)])
    }
    liftTap(key)
    liftKey(key)
    var pressed = heldModifiers
    for mod in wrap {
        pressed.insert(mod.flag)
        postKey(mod.code, down:true, flags:pressed, modifier:true)
    }
    postKey(key, down:true, flags:combined.union(heldModifiers), units:units)
    taps[key] = Tap(expires:now + 0.09, flags:combined, units:units, wrap:wrap)
    schedule()
}

func rawKey(_ msg: Message) {
    guard let code = msg["code"] as? String, let key = rawCodes[code],
          let down = msg["down"] as? Bool else { return }
    let press = msg["k"] as? String == "press"
    let again = !press && msg["again"] as? Bool == true
    if press && !down { pressUntil[key] = nil }
    if down {
        let time = now
        let renewing = press && (pressUntil[key] ?? 0) > time
        if press { pressUntil[key] = time + 1.5 }
        if !unlocking && dark() {
            if !renewing && !again { touch() }
            return
        }
        guard canInput, !unlocking else { return }
        if let lease = leases[key], now >= lease.expires || (press && lease.lifting) { liftKey(key) }
        if press && leases[key] != nil {
            leases[key]?.expires = now + 1.5
            schedule()
            inputActivity()
            return
        }
        guard leases[key] == nil, keys.contains(key) == again else { return }
        keyGuard.beforeKey()
        if !again {
            liftTap(key)
            keys.append(key)
            if key == 57 { remoteCaps = !caps }
        }
        sendKey(key, down:true, again:again)
        if press {
            let time = now
            let delay = NSEvent.keyRepeatDelay, interval = NSEvent.keyRepeatInterval
            let repeats = rawMods[key] == nil && key != 57 && delay > 0 && interval > 0
            leases[key] = Lease(earliestUp:time + 0.05, expires:time + 1.5, next:repeats ? time + delay : .infinity, interval:interval)
            schedule()
        }
    } else {
        guard !again, keys.contains(key), press == (leases[key] != nil) else { return }
        if let lease = leases[key], now < lease.earliestUp {
            // 极短点按也要跨过游戏帧。复用到期计时器，全松和同键重按仍可直接打断。
            leases[key]?.lifting = true
            leases[key]?.expires = lease.earliestUp
            leases[key]?.next = .infinity
            schedule()
            return
        }
        keyGuard.beforeKey()
        liftKey(key)
        if press { schedule() }
    }
    inputActivity()
}

func releaseKeys(recover: [String] = []) {
    // 上一代异常退出时，系统仍可能记着这些键。按虚拟键码去重，沿用倒序松开。
    if !recover.isEmpty && canInput {
        for name in recover {
            if let key = rawCodes[name], !keys.contains(key), taps[key] == nil { keys.append(key) }
        }
    }
    for key in taps.keys { liftTap(key) }
    while let key = keys.last { liftKey(key) }
    clockTimer.schedule(deadline:.distantFuture)
    remoteCaps = nil
}

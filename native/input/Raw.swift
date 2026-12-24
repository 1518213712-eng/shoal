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
private var simulatedSleep = CommandLine.arguments.contains("--asleep")
private let padKeys = Set(rawCodes.compactMap { name, code in name.hasPrefix("Numpad") || name == "NumLock" ? code : nil })
private var simulatedTime = 0.0
private var lastInput = 0.0
private var clock: Double { dry ? simulatedTime : ProcessInfo.processInfo.systemUptime }
private let timeout: DispatchSourceTimer = {
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.setEventHandler { checkIdle() }
    timer.resume()
    return timer
}()

func inputActivity() {
    guard !keys.isEmpty else { return }
    lastInput = clock
    if !dry {
        timeout.schedule(deadline: .now() + 60)
    }
}

func checkIdle(advance: Double = 0) {
    if dry { simulatedTime += advance }
    if !keys.isEmpty && clock - lastInput >= 60 { releaseAll() }
}

private func sendKey(_ key: CGKeyCode, down: Bool, again: Bool = false) {
    var flags: CGEventFlags = caps ? .maskAlphaShift : []
    for k in keys { if let mod = rawMods[k] { flags.formUnion(mod) } }
    if padKeys.contains(key) { flags.insert(.maskNumericPad) }
    flags.formUnion(native(key))
    let modifier = rawMods[key] != nil || key == 57
    if dry {
        emit(["event":"raw", "code":key, "down":down, "again":again, "flags":flags.rawValue, "modifier":modifier])
        return
    }
    guard let event = CGEvent(keyboardEventSource:nil, virtualKey:key, keyDown:down) else { return }
    if modifier { event.type = .flagsChanged }
    event.flags = flags
    event.setIntegerValueField(.keyboardEventAutorepeat, value:again ? 1 : 0)
    event.post(tap:.cghidEventTap)
}

func rawKey(_ msg: Message) {
    guard let code = msg["code"] as? String, let key = rawCodes[code],
          let down = msg["down"] as? Bool else { return }
    let again = msg["again"] as? Bool == true
    if down {
        guard dry || AXIsProcessTrusted(), keys.contains(key) == again else { return }
        if dry ? simulatedSleep : CGDisplayIsAsleep(display) != 0 {
            handle(["k":"wake"])
            simulatedSleep = false
        }
        if !again {
            keys.append(key)
            if key == 57 { remoteCaps = !caps }
        }
    } else {
        guard !again, let i = keys.firstIndex(of:key) else { return }
        keys.remove(at:i)
    }
    sendKey(key, down:down, again:again)
    inputActivity()
}

func releaseKeys() {
    while let key = keys.popLast() { sendKey(key, down:false) }
    remoteCaps = nil
}

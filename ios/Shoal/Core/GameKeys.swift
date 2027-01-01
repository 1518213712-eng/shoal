import UIKit

@MainActor final class GameKeys {
    enum Source: Hashable { case touch(ObjectIdentifier), keyboard(Int), voice }
    static func direction(_ cell: Int, arrows: Bool) -> [String] {
        guard (0..<9).contains(cell) else { return [] }
        let vertical = arrows ? ["ArrowUp", "", "ArrowDown"] : ["KeyW", "", "KeyS"]
        let horizontal = arrows ? ["ArrowLeft", "", "ArrowRight"] : ["KeyA", "", "KeyD"]
        return [vertical[cell / 3], horizontal[cell % 3]].filter { !$0.isEmpty }
    }

    private let clock: Clock
    private var owners = [Source: Set<String>]()
    private var renewals = [String: Ticket]()
    var acceptsInput: () -> Bool = { true }
    var input: (InputMsg) -> Void = { _ in }
    var changed: () -> Void = {}
    var held: Set<String> { Set(renewals.keys) }

    init(clock: Clock) { self.clock = clock }

    // 一根手指从 W 滑到 W+D，或者蓝牙键盘和手指一起按 W，都只发差量。
    func update(_ source: Source, _ codes: [String]) {
        guard codes.isEmpty || acceptsInput() else { return releaseAll() }
        let next = Set(codes)
        guard owners[source] != next else { return }
        owners[source] = next
        let all = owners.values.reduce(into: Set<String>()) { $0.formUnion($1) }
        let released = held.subtracting(all), added = all.subtracting(held)
        guard !released.isEmpty || !added.isEmpty else { return }
        for code in released.sorted() {
            renewals.removeValue(forKey: code)?.cancel()
            input(.press(code, down: false))
        }
        for code in codes where added.contains(code) { renew(code) }
        changed()
    }

    func move(_ source: Source, _ codes: [String]) {
        // 转屏、切方向或失焦时已清空，直到下一次落指才重新接收。
        if owners[source] != nil { update(source, codes) }
    }

    func end(_ source: Source) {
        move(source, [])
        owners.removeValue(forKey: source)
    }

    static func isModifier(_ usage: Int) -> Bool {
        (224...231).contains(usage) || usage == UIKeyboardHIDUsage.keyboardCapsLock.rawValue
    }

    func keyboardDown(_ key: UIKeyboardHIDUsage, flags: UIKeyModifierFlags = []) {
        guard let code = Self.physical(key) else { return }
        let source = Source.keyboard(key.rawValue)
        update(source, [code])
        // ⌘ 组合键可能收不到普通键的松开事件，不能让它一直续期。
        if !Self.isModifier(key.rawValue), flags.contains(.command) || held.contains("MetaLeft") || held.contains("MetaRight") {
            end(source)
        }
    }

    func keyboardUp(_ key: UIKeyboardHIDUsage) {
        if key == .keyboardLeftGUI || key == .keyboardRightGUI {
            // 先于 ⌘ 按下的普通键也可能丢失松开事件。只撤掉外接键盘的持有。
            for case let .keyboard(usage) in owners.keys where !Self.isModifier(usage) {
                end(.keyboard(usage))
            }
        }
        end(.keyboard(key.rawValue))
    }

    func releaseAll() {
        owners.removeAll()
        let codes = held.sorted()
        for code in codes { renewals.removeValue(forKey: code)?.cancel() }
        for code in codes { input(.press(code, down: false)) }
        if !codes.isEmpty { changed() }
    }

    private func renew(_ code: String) {
        renewals[code] = clock.after(500) { [weak self] in
            guard let self else { return }
            if self.acceptsInput() { self.renew(code) } else { self.releaseAll() }
        }
        input(.press(code, down: true))
    }

    // USB HID 键位与键盘布局无关，不能从 characters 反推。
    static func physical(_ key: UIKeyboardHIDUsage) -> String? {
        let n = key.rawValue
        switch n {
        case 4...29: return "Key" + String(UnicodeScalar(n - 4 + 65)!)
        case 30...39: return "Digit" + String((n - 29) % 10)
        case 40...57: return ["Enter", "Escape", "Backspace", "Tab", "Space", "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Backslash", "Semicolon", "Quote", "Backquote", "Comma", "Period", "Slash", "CapsLock"][n-40]
        case 58...69: return "F" + String(n-57)
        case 70...88: return ["PrintScreen", "ScrollLock", "Pause", "Insert", "Home", "PageUp", "Delete", "End", "PageDown", "ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "NumLock", "NumpadDivide", "NumpadMultiply", "NumpadSubtract", "NumpadAdd", "NumpadEnter"][n-70]
        case 89...98: return "Numpad" + String((n-88) % 10)
        case 99: return "NumpadDecimal"
        case 100: return "IntlBackslash"
        case 101: return "ContextMenu"
        case 103: return "NumpadEqual"
        case 104...115: return "F" + String(n-91)
        case 127...129: return ["AudioVolumeMute", "AudioVolumeUp", "AudioVolumeDown"][n-127]
        case 133: return "NumpadComma"
        case 135: return "IntlRo"
        case 137: return "IntlYen"
        case 144: return "Lang1"
        case 145: return "Lang2"
        case 224...231: return ["ControlLeft", "ShiftLeft", "AltLeft", "MetaLeft", "ControlRight", "ShiftRight", "AltRight", "MetaRight"][n-224]
        default: return nil
        }
    }
}

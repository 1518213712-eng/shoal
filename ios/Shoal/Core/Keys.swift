// 键盘：输入法选好词才发；快捷键条；外接键盘。规则照 phone/src/keyboard.ts。
import Foundation
import UIKit

@MainActor final class KeyModel {
    enum ModState { case off, once, locked }
    /** 电脑一条最多收这么长（UTF-16 单元）。 */
    static let chunk = 2000

    var input: (InputMsg) -> Void = { _ in }
    var changed: () -> Void = {}
    var beforeKey: () -> Void = {}
    var hasModifiers: Bool { mods.values.contains { $0 != .off } }
    private(set) var mods: [Mod: ModState] = [:]

    func state(_ m: Mod) -> ModState { mods[m] ?? .off }
    /** 点一下用一次，再点锁定，再点放开。 */
    func tap(_ m: Mod) {
        mods[m] = switch state(m) { case .off: .once; case .once: .locked; case .locked: .off }
        changed()
    }
    func clear() { mods = [:]; changed() }

    func text(_ raw: String) {
        guard !raw.isEmpty else { return }
        if raw == "\n" { return key("Enter") }
        if raw == "\t" { return key("Tab") }
        // 按着修饰键打一个字母，是快捷键不是打字
        if hasModifiers, raw.utf16.count == 1 { return key(raw == " " ? "Space" : raw.lowercased()) }
        for part in Self.split(raw) { input(.text(part)) }
    }
    func key(_ key: String, _ extra: [Mod] = []) {
        beforeKey()
        var all = extra
        var used = false
        for m in Mod.allCases where state(m) != .off {
            if !all.contains(m) { all.append(m) }
            if state(m) == .once { mods[m] = .off; used = true }
        }
        if used { changed() }
        input(.key(key, mods: all))
    }

    /** 按 UTF-16 单元限长，不把一个字拆成两半。 */
    static func split(_ raw: String) -> [String] {
        var out: [String] = [], part = "", units = 0
        for u in raw.unicodeScalars {
            let n = UTF16.width(u)
            if units + n > chunk, !part.isEmpty { out.append(part); part = ""; units = 0 }
            part.unicodeScalars.append(u); units += n
        }
        if !part.isEmpty { out.append(part) }
        return out
    }

    /** 外接键盘上那些不出字的键，和按着 ⌘⌥⌃ 的组合。返回空的交给输入法，照常打字。 */
    static func hardware(_ code: UIKeyboardHIDUsage, _ plain: String, _ flags: UIKeyModifierFlags) -> (key: String, mods: [Mod])? {
        var mods: [Mod] = []
        if flags.contains(.command) { mods.append(.cmd) }
        if flags.contains(.alternate) { mods.append(.alt) }
        if flags.contains(.control) { mods.append(.ctrl) }
        if flags.contains(.shift) { mods.append(.shift) }
        let special: [UIKeyboardHIDUsage: String] = [
            .keyboardEscape: "Escape", .keyboardTab: "Tab", .keyboardUpArrow: "ArrowUp", .keyboardDownArrow: "ArrowDown", .keyboardLeftArrow: "ArrowLeft", .keyboardRightArrow: "ArrowRight",
            .keyboardHome: "Home", .keyboardEnd: "End", .keyboardPageUp: "PageUp", .keyboardPageDown: "PageDown", .keyboardDeleteForward: "Delete",
        ]
        if let k = special[code] { return (k, mods) }
        guard !mods.filter({ $0 != .shift }).isEmpty else { return nil }
        switch code {
        case .keyboardDeleteOrBackspace: return ("Backspace", mods)
        case .keyboardReturnOrEnter, .keypadEnter: return ("Enter", mods)
        case .keyboardSpacebar: return ("Space", mods)
        default:
            // ⌥ 加字母是在打特殊符号，照打出来的字发
            if mods == [.alt] || mods == [.alt, .shift] { return nil }
            let k = plain.lowercased()
            return k.count == 1 && k.unicodeScalars.first.map({ !CharacterSet.controlCharacters.contains($0) }) == true ? (k, mods) : nil
        }
    }
}

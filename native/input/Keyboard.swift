import AppKit
import Carbon.HIToolbox
import ApplicationServices

let traceKeys = dry && CommandLine.arguments.contains("--trace-keys")
var canInput: Bool { dry ? !CommandLine.arguments.contains("--no-access") : AXIsProcessTrusted() }

// 试跑也构造真正的事件，只读回字段，不把它发到系统。
@discardableResult
func postKey(_ code: CGKeyCode, down: Bool, flags: CGEventFlags, units: [UniChar] = [],
             modifier: Bool = false, again: Bool = false) -> Bool {
    if dry && !traceKeys { return true }
    guard let event = CGEvent(keyboardEventSource:nil, virtualKey:code, keyDown:down) else { return false }
    if modifier { event.type = .flagsChanged }
    event.flags = flags
    event.setIntegerValueField(.keyboardEventAutorepeat, value:again ? 1 : 0)
    if !units.isEmpty { event.keyboardSetUnicodeString(stringLength:units.count, unicodeString:units) }
    if dry {
        var length = 0, buffer = [UniChar](repeating:0, count:32)
        event.keyboardGetUnicodeString(maxStringLength:32, actualStringLength:&length, unicodeString:&buffer)
        emit(["event":"key", "ms":ProcessInfo.processInfo.systemUptime * 1000,
              "code":event.getIntegerValueField(.keyboardEventKeycode), "down":down,
              "modifier":event.type == .flagsChanged, "flags":event.flags.rawValue,
              "again":event.getIntegerValueField(.keyboardEventAutorepeat) != 0,
              "s":String(decoding:buffer.prefix(length), as:UTF16.self)])
    } else {
        event.post(tap:.cghidEventTap)
    }
    return true
}

private typealias Position = (code: CGKeyCode, flags: CGEventFlags)
private var layoutID = ""
private var positions = [String: Position]()

// 输入法本身可能没有布局数据，取它下面实际使用的键盘布局。
func prepareKeyboard() {
    // 首次查询会加载系统布局，趁画面刚建立时做，避免耽误第一键。
    _ = positionFor(" ")
    _ = NSEvent.keyRepeatDelay
}

private func positionFor(_ character: String) -> Position? {
    guard let layout = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
          let identifier = TISGetInputSourceProperty(layout, kTISPropertyInputSourceID),
          let data = TISGetInputSourceProperty(layout, kTISPropertyUnicodeKeyLayoutData) else { return nil }
    let keyboard = UInt32(LMGetKbdType())
    let id = (Unmanaged<CFString>.fromOpaque(identifier).takeUnretainedValue() as String) + "-\(keyboard)"
    if id != layoutID {
        guard let bytes = CFDataGetBytePtr(Unmanaged<CFData>.fromOpaque(data).takeUnretainedValue()) else { return nil }
        let table = UnsafeRawPointer(bytes).assumingMemoryBound(to:UCKeyboardLayout.self)
        var result = [String: Position]()
        for shift in [false,true] {
            for code in physical + [49,10,93,94] {
                var state: UInt32 = 0, count = 0, chars = [UniChar](repeating:0, count:4)
                let status = UCKeyTranslate(table, code, UInt16(kUCKeyActionDown), shift ? UInt32(shiftKey >> 8) : 0,
                                            keyboard, 0, &state, 4, &count, &chars)
                guard status == noErr, state == 0, count == 1 else { continue }
                let key = String(decoding:chars.prefix(1), as:UTF16.self)
                if result[key] == nil { result[key] = (code, shift ? .maskShift : []) }
            }
        }
        positions = result
        layoutID = id
    }
    return positions[character]
}

// 输入法候选框不能再接一次实体字母。只问控件角色，不读正在编辑的内容。
private func inputMethodEditor() -> Bool {
    if dry { return CommandLine.arguments.contains("--input-method-editor") }
    guard let source = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
          let property = TISGetInputSourceProperty(source, kTISPropertyInputSourceType) else { return false }
    let type = Unmanaged<CFString>.fromOpaque(property).takeUnretainedValue()
    guard CFEqual(type, kTISTypeKeyboardInputMode) ||
          CFEqual(type, kTISTypeKeyboardInputMethodWithoutModes) ||
          CFEqual(type, kTISTypeKeyboardInputMethodModeEnabled) else { return false }
    let system = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(system, 0.03)
    var focused: CFTypeRef?, role: CFTypeRef?
    guard AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &focused) == .success,
          let focused, CFGetTypeID(focused) == AXUIElementGetTypeID() else { return false }
    let element = focused as! AXUIElement
    AXUIElementSetMessagingTimeout(element, 0.03)
    guard AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &role) == .success,
          let name = role as? String else { return false }
    return ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"].contains(name)
}

func typeSingle(_ s: String) -> Bool {
    guard s.utf8.count == 1, let byte = s.utf8.first else { return false }
    let pos: Position
    switch byte {
    case 8,127: pos = (51, [])
    case 9: pos = (48, [])
    case 10,13: pos = (36, [])
    case 32...126:
        if inputMethodEditor() { return false }
        if let local = positionFor(s) { pos = local }
        else if byte == 32 { pos = (49, []) }
        else if let code = codes[s] { pos = (code, []) }
        else if let index = Array(shifted).firstIndex(of:Character(s)) { pos = (physical[index], .maskShift) }
        else { return false }
    default: return false
    }
    tapKey(pos.code, pos.flags, Array(s.utf16))
    return true
}

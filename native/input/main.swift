import IOKit.pwr_mgt
import Foundation
import ApplicationServices
import CoreGraphics

typealias Message = [String: Any]
var display = CGMainDisplayID()
var held = [CGMouseButton]()
/// 上一下把鼠标挪到了哪儿、什么时候。事件发出去要一会儿才落定，这时问系统拿到的是旧位置：
/// 连着滑会丢路程，「挪过去再点」会点在原来的地方。
var spot = CGPoint.zero, movedAt = Date.distantPast
func here() -> CGPoint? { Date().timeIntervalSince(movedAt) < 0.12 ? spot : CGEvent(source: nil)?.location }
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

func stroke(_ code: CGKeyCode, _ flags: CGEventFlags = [], _ units: [UniChar] = []) {
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else { return }
    for event in [down, up] {
        event.flags = flags
        if !units.isEmpty {
            event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        }
        event.post(tap: .cghidEventTap)
    }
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

func mouse(_ button: CGMouseButton, _ down: Bool, _ count: Int = 1) {
    let type: CGEventType = button == .left
        ? (down ? .leftMouseDown : .leftMouseUp) : (down ? .rightMouseDown : .rightMouseUp)
    guard let point = here(),
          let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button) else { return }
    event.setIntegerValueField(.mouseEventClickState, value: Int64(count))
    event.post(tap: .cghidEventTap)
    held.removeAll { $0 == button }
    if down { held.append(button) }
}

func releaseAll() {
    // 键盘只发成对的按下和抬起，修饰键只设 flags。
    for button in held { mouse(button, false) }
}

func handle(_ msg: Message) {
    guard let k = msg["k"] as? String else { return }
    switch k {
    case "status", "ask":
        if k == "ask" {
            if msg["what"] as? String == "screen" { _ = CGRequestScreenCaptureAccess() }
            if msg["what"] as? String == "input" {
                _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
            }
        }
        print("{\"k\":\"status\",\"input\":\(AXIsProcessTrusted()),\"screen\":\(CGPreflightScreenCaptureAccess())}")
        fflush(stdout)
    case "release": releaseAll()
    case "where":
        // 鼠标真在哪（占这块屏幕的比例）：手机放大时画面跟着它走。不在这块屏幕上就不说
        guard let p = here() else { return }
        let r = CGDisplayBounds(display)
        guard r.width > 0, r.height > 0, r.contains(p) else { return }
        print("{\"k\":\"at\",\"x\":\((p.x - r.minX) / r.width),\"y\":\((p.y - r.minY) / r.height)}")
        fflush(stdout)
    case "wake":
        // 屏幕黑着的时候连上来什么也看不见：告诉系统「有人在用」，屏幕就亮了
        var id: IOPMAssertionID = 0
        IOPMAssertionDeclareUserActivity("Shark Pool" as CFString, kIOPMUserActiveLocal, &id)
    case "display":
        releaseAll()
        if let id = msg["id"] as? String, let value = UInt32(id) { display = value }
    default:
        guard AXIsProcessTrusted(), CGDisplayIsActive(display) != 0 else { return }
        switch k {
        case "move", "to":
            guard let p = here(),
                  let x = msg[k == "move" ? "dx" : "x"] as? Double,
                  let y = msg[k == "move" ? "dy" : "y"] as? Double, x.isFinite, y.isFinite else { return }
            let r = CGDisplayBounds(display)
            let tx = k == "move" ? p.x + x * r.width : r.minX + x * r.width
            let ty = k == "move" ? p.y + y * r.height : r.minY + y * r.height
            let point = CGPoint(x: min(max(tx, r.minX), r.maxX - 1), y: min(max(ty, r.minY), r.maxY - 1))
            spot = point; movedAt = Date()
            let type: CGEventType = held.isEmpty ? .mouseMoved : held.last == .left ? .leftMouseDragged : .rightMouseDragged
            CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: held.last ?? .left)?.post(tap: .cghidEventTap)
        case "down", "up", "click":
            guard let b = buttons[msg["b"] as? String ?? ""] else { return }
            let count = msg["n"] as? Int ?? 1
            guard (1...3).contains(count) else { return }
            if k != "up" { mouse(b, true, count) }
            if k != "down" { mouse(b, false, count) }
        case "scroll":
            guard let x = msg["dx"] as? Double, let y = msg["dy"] as? Double,
                  abs(x) <= 1, abs(y) <= 1 else { return }
            // 和鼠标一样是占屏幕的比例；不到一个像素的攒着，慢慢滑才不会没反应
            let r = CGDisplayBounds(display)
            rest.x += x * r.width; rest.y += y * r.height
            let sx = rest.x.rounded(.towardZero), sy = rest.y.rounded(.towardZero)
            rest.x -= sx; rest.y -= sy
            if sx == 0 && sy == 0 { return }
            CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2,
                    wheel1: Int32(sy), wheel2: Int32(sx), wheel3: 0)?.post(tap: .cghidEventTap)
        case "text":
            if let s = msg["s"] as? String, s.utf16.count <= 2000 { typeText(s) }
        case "key":
            guard let key = msg["key"] as? String else { return }
            var flags = CGEventFlags()
            for mod in msg["mods"] as? [String] ?? [] {
                guard let flag = modifiers[mod] else { return }
                flags.insert(flag)
            }
            if let code = codes[key] { stroke(code, flags) }
            else if key.unicodeScalars.count == 1, let index = Array(shifted).firstIndex(of: Character(key)) {
                stroke(physical[index], flags.union(.maskShift))
            } else if key.unicodeScalars.count == 1 { stroke(0, flags, Array(key.utf16)) }
        default: break
        }
    }
}

while let line = readLine() {
    if let msg = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? Message { handle(msg) }
}
releaseAll()

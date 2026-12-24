import AppKit
import ApplicationServices

typealias JSON = [String: Any]
guard AXIsProcessTrusted() && CGPreflightScreenCaptureAccess() else {
    print("SKIP: AX or screen capture unavailable")
    exit(77)
}

final class QuietWindow: NSWindow {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

let app = NSApplication.shared
guard app.setActivationPolicy(.accessory), let screen = NSScreen.screens.first else { exit(1) }
let r = screen.visibleFrame
let win = QuietWindow(contentRect: CGRect(x: r.minX + 60, y: r.minY + 60, width: 510, height: 310),
                      styleMask: [.titled, .resizable, .closable], backing: .buffered, defer: false)
win.isReleasedWhenClosed = false
win.title = "Shoal fixture"
win.orderBack(nil)
let original = win.frame
let id = win.windowNumber
let child = Process(), input = Pipe(), output = Pipe()
child.executableURL = URL(fileURLWithPath: CommandLine.arguments[1])
child.arguments = [String(id)]
child.standardInput = input
child.standardOutput = output
child.standardError = FileHandle.nullDevice

func finish(_ ok: Bool) -> Never {
    input.fileHandleForWriting.closeFile()
    if child.isRunning { child.terminate() }
    win.close()
    print(ok ? "PASS: list fit watch back, exact frame restored" : "FAIL: fixture")
    exit(ok ? 0 : 1)
}
func send(_ n: Int, _ k: String, _ extra: JSON = [:]) {
    var msg = extra
    msg["k"] = k
    msg["n"] = n
    if k != "list" { msg["id"] = id }
    guard var data = try? JSONSerialization.data(withJSONObject: msg) else { finish(false) }
    data.append(10)
    input.fileHandleForWriting.write(data)
}
var start: JSON = [:], fit: JSON = [:], token = ""
func receive(_ m: JSON) {
    if m["event"] as? String == "changed" {
        guard m["id"] as? Int == id, let frame = m["rect"] as? JSON, NSDictionary(dictionary: frame).isEqual(to: fit) else { finish(false) }
        send(5, "back", ["token": token, "expected": fit, "rect": start])
        return
    }
    guard let result = m["ok"] as? JSON else { finish(false) }
    switch m["n"] as? Int {
    case 1:
        guard let list = result["list"] as? [JSON], list.count == 1, list[0]["id"] as? Int == id else { finish(false) }
        send(2, "inspect")
    case 2:
        guard let rect = result["rect"] as? JSON, let value = result["token"] as? String else { finish(false) }
        start = rect
        token = value
        send(3, "watch", ["token": token, "watch": 1])
    case 3:
        let h = min(620.0, r.height - 100)
        let target: JSON = ["x": r.minX + 75, "y": screen.frame.maxY - r.maxY + 30, "w": floor(h * 0.5), "h": h]
        send(4, "fit", ["expected": start, "rect": target, "token": token])
    case 4:
        guard let rect = result["rect"] as? JSON, !NSDictionary(dictionary: rect).isEqual(to: start) else { finish(false) }
        fit = rect
    case 5:
        guard let rect = result["rect"] as? JSON else { finish(false) }
        finish(NSDictionary(dictionary: rect).isEqual(to: start) && win.frame == original)
    default: finish(false)
    }
}

var buffer = Data()
output.fileHandleForReading.readabilityHandler = { handle in
    let chunk = handle.availableData
    DispatchQueue.main.async {
        if chunk.isEmpty { finish(false) }
        buffer.append(chunk)
        while let end = buffer.firstIndex(of: 10) {
            guard let msg = try? JSONSerialization.jsonObject(with: buffer[..<end]) as? JSON else { finish(false) }
            buffer.removeSubrange(...end)
            receive(msg)
        }
    }
}
try child.run()
DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { send(1, "list") }
DispatchQueue.main.asyncAfter(deadline: .now() + 12) { finish(false) }
RunLoop.main.run()

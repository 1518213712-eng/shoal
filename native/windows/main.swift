import AppKit
import ApplicationServices
import ScreenCaptureKit

func emit(_ json: JSON) {
    if var data = try? JSONSerialization.data(withJSONObject: json) {
        data.append(10)
        FileHandle.standardOutput.write(data)
    }
}

func list() throws -> [JSON] {
    guard AXIsProcessTrusted() else { throw Problem.permission }
    let screens = Display.all(), rows = Row.all().filter(\.visible)
    var cache: [pid_t: [AXUIElement]] = [:], result: [JSON] = []
    for row in rows {
        let pid = row.app.processIdentifier
        if cache[pid] == nil { cache[pid] = (try? elements(row.app)) ?? [] }
        guard let w = try? Window(row, cache[pid] ?? [], rows),
              let rect = try? w.geometry(),
              let screen = screens.max(by: { $0.area(rect) < $1.area(rect) }), screen.area(rect) > 0 else { continue }
        var item: JSON = ["id": row.id, "app": row.app.localizedName ?? "", "display": screen.id,
                          "title": attribute(w.element, kAXTitleAttribute) ?? row.title, "w": rect.width, "h": rect.height]
        if result.isEmpty && row.app.isActive { item["front"] = true }
        result.append(item)
    }
    return result
}

@available(macOS 14.0, *)
func thumb(_ window: Window, _ done: @escaping (JSON) -> Void) {
    guard CGPreflightScreenCaptureAccess() else { return done([:]) }
    SCShareableContent.getExcludingDesktopWindows(true, onScreenWindowsOnly: true) { list, _ in
        guard let sc = list?.windows.first(where: {
            $0.windowID == window.row.id && $0.owningApplication?.processID == window.row.app.processIdentifier
        }), !sc.frame.isEmpty else { return done([:]) }
        let config = SCStreamConfiguration()
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        let scale = 320 / max(sc.frame.width, sc.frame.height)
        config.width = max(1, Int((sc.frame.width * scale).rounded()))
        config.height = max(1, Int((sc.frame.height * scale).rounded()))
        SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: sc), configuration: config) { image, _ in
            guard let cg = image, let data = NSBitmapImageRep(cgImage: cg).representation(using: .jpeg, properties: [.compressionFactor: 0.72])
            else { return done([:]) }
            done(["image": data.base64EncodedString()])
        }
    }
}

var watching: (window: Window, rect: CGRect, seq: Int)?
func poll() {
    guard let current = watching else { return }
    let w = current.window
    var event: JSON = ["id": w.row.id, "watch": current.seq, "rect": current.rect.json]
    if w.minimized {
        event["event"] = "minimized"
    } else if let row = Row.all(w.row.id).first, row.token == w.row.token {
        if let frame = try? w.geometry(), row.visible {
            event["rect"] = frame.json
            guard frame != current.rect else { return }
            watching = (w, frame, current.seq)
            event["event"] = "changed"
            return emit(event)
        } else { event["event"] = "hidden" }
    } else { event["event"] = "closed" }
    watching = nil
    emit(event)
}

let images = DispatchGroup()
func handle(_ msg: JSON) {
    let n = msg["n"] as? Int ?? 0
    func reply(_ result: JSON) { emit(["n": n, "ok": result]) }
    do {
        guard let k = msg["k"] as? String else { throw Problem.invalid }
        if k == "list" { return reply(["list": try list()]) }
        if k == "unwatch" { watching = nil; return reply([:]) }
        guard let id = msg["id"] as? CGWindowID, id > 0 else { throw Problem.invalid }
        if k == "thumb" {
            guard #available(macOS 14.0, *), CGPreflightScreenCaptureAccess(), let w = try? resolve(id) else { return reply([:]) }
            images.enter()
            return thumb(w) { data in DispatchQueue.main.async { reply(data); images.leave() } }
        }
        let w = try resolve(id, token: msg["token"] as? String)
        let rect = try w.geometry()
        switch k {
        case "inspect":
            reply(["token": w.row.token, "rect": rect.json, "screens": Display.all().map(\.json), "full": w.full])
        case "focus":
            guard w.row.app.activate(options: []),
                  AXUIElementPerformAction(w.element, kAXRaiseAction as CFString) == .success else { throw Problem.failed }
            reply([:])
        case "fit", "back":
            guard let target = CGRect(msg["rect"]), let expected = CGRect(msg["expected"]),
                  msg["token"] as? String == w.row.token else { throw Problem.invalid }
            let actual = try w.place(target, expected: expected, fitting: k == "fit")
            reply(["rect": actual.json])
        case "watch":
            guard let seq = msg["watch"] as? Int else { throw Problem.invalid }
            watching = (w, rect, seq)
            reply(["rect": rect.json])
        default: throw Problem.invalid
        }
    } catch let problem as Problem { emit(["n": n, "error": problem.rawValue]) }
    catch { emit(["n": n, "error": "failed"]) }
}

if CommandLine.arguments.contains("--count") {
    if AXIsProcessTrusted() { emit(["standard": (try? list().count) ?? 0]) }
    else { emit(["candidates": Row.all().filter(\.visible).count]) }
    exit(0)
}

if CommandLine.arguments.contains("--test-match") {
    let exact = try selectIndex(12, numbers: [11, 12], same: [0, 1], reverse: 2)
    let unique = try selectIndex(12, numbers: [nil], same: [0], reverse: 1)
    precondition(exact == 1 && unique == 0)
    for (numbers, same, count) in [([nil, nil] as [CGWindowID?], [0, 1], 2), ([nil], [0], 2), ([], [], 0), ([11], [0], 1)] {
        precondition((try? selectIndex(12, numbers: numbers, same: same, reverse: count)) == nil)
    }
    print("match: 6 passed")
    exit(0)
}

// AX 通知并非每个应用都发。只轮询当前这一个元素，主线程串行处理，避免把自己的布局中间态上报。
Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { _ in poll() }
DispatchQueue.global().async {
    while let line = readLine() {
        let msg = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? JSON ?? [:]
        DispatchQueue.main.sync { handle(msg) }
    }
    images.notify(queue: .main) { exit(0) }
}
RunLoop.main.run()

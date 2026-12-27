// 假的输入助手：画面是编的（3024×1964 密排小字），发送走真的 Frames，不碰录屏和权限。
// 用法：feed <目录> <宽> <高>。目录里的 want 写 scroll 或 still；停下那一刻记进 log，原图存成 page.gray。
import AppKit
import CoreVideo

typealias Message = [String: Any]
let args = CommandLine.arguments, dir = args[1] + "/", W = Int(args[2])!, H = Int(args[3])!
signal(SIGPIPE, SIG_IGN)
func say(_ s: String) { print(s); fflush(stdout) }
let log = { () -> FileHandle in FileManager.default.createFile(atPath: dir + "log", contents: nil); return FileHandle(forWritingAtPath: dir + "log")! }()
func note(_ s: String) { log.write(Data("\(s) \(Date().timeIntervalSince1970 * 1000)\n".utf8)) }

func empty(_ w: Int, _ h: Int) -> CVPixelBuffer {
    var b: CVPixelBuffer?
    CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:], kCVPixelBufferMetalCompatibilityKey: true] as CFDictionary, &b)
    return b!
}
func draw(_ b: CVPixelBuffer, _ shift: Int, _ mark: Bool) {
    CVPixelBufferLockBaseAddress(b, []); defer { CVPixelBufferUnlockBaseAddress(b, []) }
    let c = CGContext(data: CVPixelBufferGetBaseAddress(b), width: W, height: H, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(b), space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    c.setFillColor(CGColor(gray: 0.98, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: W, height: H))
    c.setFillColor(CGColor(gray: 0.91, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: W / 6, height: H))
    NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
    let words = "让每条鲨鱼各干各的，画面停下来就补一张原图。 const edge = Math.max(w, h); return frames.filter(f => f.epoch === now); 0123456789 总控派活，手机遥控电脑 The quick brown fox jumps over the lazy dog. "
    let inks = [NSColor(white: 0.13, alpha: 1), NSColor(red: 0.1, green: 0.3, blue: 0.65, alpha: 1), NSColor(red: 0.55, green: 0.2, blue: 0.25, alpha: 1)]
    var y = H + shift - 40, i = 0
    while y > -40 {
        let from = words.index(words.startIndex, offsetBy: i * 17 % words.count), line = String(words[from...]) + words + words
        let at: [NSAttributedString.Key: Any] = [.font: i % 2 == 0 ? NSFont.systemFont(ofSize: 24) : NSFont.monospacedSystemFont(ofSize: 22, weight: .regular), .foregroundColor: inks[i % 3]]
        (String(line.prefix(22)) as NSString).draw(at: NSPoint(x: 24, y: y), withAttributes: at)
        (String(line.prefix(i % 5 == 0 ? 60 : 150)) as NSString).draw(in: NSRect(x: W / 6 + 30, y: y, width: W * 5 / 6 - 60, height: 34), withAttributes: at)
        y -= 40; i += 1
    }
    NSGraphicsContext.current = nil
    c.setFillColor(mark ? CGColor(red: 0, green: 0, blue: 0, alpha: 1) : CGColor(gray: 1, alpha: 1))
    c.fill(CGRect(x: W - 200, y: H - 200, width: 200, height: 200))
}
// 预先画好几张来回放：量处理器占用时不把画测试图的开销算进去。
let pages = (0..<8).map { i in let b = empty(W, H); draw(b, i * 12, false); return b }
let marked = { () -> CVPixelBuffer in let b = empty(W, H); draw(b, 0, true); return b }()
do {
    let b = empty(W, H); draw(b, 0, false)
    CVPixelBufferLockBaseAddress(b, .readOnly)
    let p = CVPixelBufferGetBaseAddress(b)!.assumingMemoryBound(to: UInt8.self), row = CVPixelBufferGetBytesPerRow(b)
    var gray = Data(count: W * H)
    gray.withUnsafeMutableBytes { g in for y in 0..<H { for x in 0..<W { let q = p + y * row + x * 4; g[y * W + x] = UInt8((Int(q[2]) * 299 + Int(q[1]) * 587 + Int(q[0]) * 114 + 500) / 1000) } } }
    try! gray.write(to: URL(fileURLWithPath: dir + "page.gray"))
}

var frames: Frames?, mark = false, scrolling = false, ticks = 0, n = 0, epoch = 0
func handle(_ m: Message) {
    switch m["k"] as? String {
    case "status": say("{\"k\":\"status\",\"keys\":true,\"input\":true,\"screen\":true}")
    case "display":
        frames?.end()
        epoch = m["epoch"] as? Int ?? 0
        guard epoch > 0 else { return }
        frames = Frames(UInt32(epoch), m["quality"] as? String ?? "sharp", m["still"] as? Int ?? 1920) { try? FileHandle(fileDescriptor: 3, closeOnDealloc: false).write(contentsOf: $0) }
        note("start"); show(mark ? marked : pages[0])
    case "stopFrames": frames?.end(); frames = nil
    case "fit": if let q = m["quality"] as? String, let s = m["still"] as? Int { note("fit"); frames?.fit(q, s) }
    case "pace": if let e = m["edge"] as? Int { note("pace\(e)"); frames?.pace(e, m["gap"] as? Int ?? 0) }
    case "click": mark.toggle(); note("click\(mark ? 1 : 0)"); show(mark ? marked : pages[0])
    default: break
    }
}
func show(_ b: CVPixelBuffer) { if let f = frames { f.queue.async { f.take(b) } } }
DispatchQueue.global().async {
    while let l = readLine() { if let m = try? JSONSerialization.jsonObject(with: Data(l.utf8)) as? Message { DispatchQueue.main.async { handle(m) } } }
    exit(0)
}
let timer = DispatchSource.makeTimerSource(flags: .strict, queue: .main)
timer.schedule(deadline: .now(), repeating: 1.0 / 60, leeway: .microseconds(200))
timer.setEventHandler {
    let want = (try? String(contentsOfFile: dir + "want", encoding: .utf8)) == "scroll"
    if want { n += 1; let k = n % 14; show(pages[k < 8 ? k : 14 - k]) }
    else if scrolling { mark = false; note("still"); show(pages[0]) }
    scrolling = want
    ticks += 1
    if ticks % 6 == 0 {
        var u = rusage(); getrusage(RUSAGE_SELF, &u)
        let ms = Double(u.ru_utime.tv_sec + u.ru_stime.tv_sec) * 1000 + Double(u.ru_utime.tv_usec + u.ru_stime.tv_usec) / 1000
        try? "\(ms)".write(toFile: dir + "feed.cpu", atomically: false, encoding: .utf8)
    }
}
timer.resume()
say("{\"k\":\"mac\",\"dark\":false,\"locked\":false}")
note("ready")
RunLoop.main.run()

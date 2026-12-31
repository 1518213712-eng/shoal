import AppKit

@main
enum Tests {
    static let zh = Glance.Labels(brand: "群游", work: "正在做", ask: "等你处理", open: "打开群游",
                                  pending: "查看待确认", new: "新对话", remove: "移除小组件", idle: "空闲")
    static let en = Glance.Labels(brand: "Shoal", work: "In progress", ask: "Needs you", open: "Open Shoal",
                                  pending: "Review what needs you", new: "New chat", remove: "Remove Widget", idle: "Idle")

    static func main() throws {
        let env = ProcessInfo.processInfo.environment
        guard let dir = env["SHARK_HOME"], dir == env["HOME"], dir.contains("/glance-test.") else { fatalError("请用 build.sh test") }
        let idle = Glance(work: 0, ask: 0, lang: .zh, dark: false, labels: zh)
        let busy = Glance(work: 12, ask: 3, lang: .en, dark: true, labels: en)
        let data = try JSONEncoder().encode(idle) + Data([10])
        let second = try JSONEncoder().encode(busy) + Data([13,10])
        if CommandLine.arguments.last == "eof" {
            var reader = Input()
            precondition(reader.next() == busy)
            _ = reader.next()
            fatalError("管道断开后没有退出")
        }
        if CommandLine.arguments.last == "pipe" {
            // 使用真正的输入管道，只模拟 AppKit 的显示事件，不创建窗口。
            let input = Pipe()
            precondition(dup2(input.fileHandleForReading.fileDescriptor, STDIN_FILENO) == STDIN_FILENO)
            var reader = Input(), panel = Presentation()
            try input.fileHandleForWriting.write(contentsOf: data)
            precondition(reader.next() == idle)
            panel.didDisplay(visible: true, hasScreen: true, canRespond: true)
            precondition(!panel.ready)
            panel.didOrder()
            panel.didDisplay(visible: false, hasScreen: true, canRespond: true)
            panel.didDisplay(visible: true, hasScreen: false, canRespond: true)
            panel.didDisplay(visible: true, hasScreen: true, canRespond: false)
            precondition(!panel.ready)
            panel.didDisplay(visible: true, hasScreen: true, canRespond: true)
            precondition(panel.ready)
            for update in [second, second, data] {
                try input.fileHandleForWriting.write(contentsOf: update)
                precondition(reader.next() == (update == data ? idle : busy))
                panel.didDisplay(visible: true, hasScreen: true, canRespond: true)
            }
            var interrupted = Presentation()
            interrupted.didOrder()
            try input.fileHandleForWriting.close()
            interrupted.didDisplay(visible: true, hasScreen: true, canRespond: true)
            precondition(!interrupted.ready)
            send(.pending)
            send(.open)
            send(.new)
            send(.remove)
            fatalError("移除后没有退出")
        }
        try (Data(repeating: 32, count: Lines.limit + 1) + data + second).write(to: URL(fileURLWithPath: dir + "/input"))
        var lines = Lines()
        func feed(_ data: Data) -> Glance? {
            data.withUnsafeBytes { lines.read($0.bindMemory(to: UInt8.self)) }
        }
        for b in data.dropLast() { precondition(feed(Data([b])) == nil) }
        precondition(feed(Data([10])) == idle)
        precondition(feed(data + second + Data("bad\n".utf8)) == busy)
        precondition(feed(Data(repeating: 32, count: Lines.limit + 1)) == nil)
        precondition(feed(second) == nil && feed(data) == idle)
        precondition(feed(Data([255, 10])) == nil && feed(Data("{}\n".utf8)) == nil)
        let json = String(decoding: data, as: UTF8.self)
        let custom = json.replacingOccurrences(of: "空闲", with: "Idle")
        precondition(feed(Data(custom.utf8))?.idle == en.idle)
        for bad in [json.replacingOccurrences(of: "\"idle\"", with: "\"other\""),
                    json.replacingOccurrences(of: "\"空闲\"", with: "false"),
                    json.replacingOccurrences(of: "空闲", with: " ")] {
            precondition(feed(Data(bad.utf8)) == nil)
        }
        for (a,b) in [("\"zh\"", "\"de\""), ("群游", " "), ("群游", "群\\n游"), (":0", ":-1"), (":0", ":1.5"), (":0", ":true"), ("false", "1")] {
            precondition(feed(Data(json.replacingOccurrences(of: a, with: b).utf8)) == nil)
        }
        precondition(idle.right == .open && busy.right == .pending && idle.idle == "空闲" && busy.idle == nil)
        precondition(Glance.count(999) == "999" && Glance.count(1000) == "999+")
        precondition(Action.allCases.map(\.line) == ["pending","open","new","remove"].map { "{\"action\":\"\($0)\"}\n" })
        for a in Part.allCases {
            for b in Part.allCases where a != b { precondition(!a.rect.intersects(b.rect)) }
            precondition(!a.label(busy).isEmpty)
        }
        print("协议、分包、粘包、超长行恢复、四个动作与点击区域通过")

        let a = CGRect(x: -1440, y: -300, width: 1440, height: 860)
        let b = CGRect(x: 0, y: 60, width: 1280, height: 760)
        let p = CGPoint(x: -1200, y: 30)
        precondition(Position.fit(p, screens: [a,b]) == p)
        precondition(Position.fit(p, screens: [b]) == CGPoint(x: 0, y: 60))
        precondition(Position.fit(CGPoint(x: 1230, y: 900), screens: [b]) == CGPoint(x: 972, y: 656))
        let saved = Position(home: dir)
        saved.save(p)
        Position(home: nil).save(.zero)
        precondition(saved.load() == p && Position(home: nil).load() == nil)
        print("跨屏、缩小分辨率、位置存取与缺省目录通过")

        for lang in [Glance.Language.zh, .en] {
            for dark in [false, true] {
                for ask in [0, 2] {
                    let name = "\(lang.rawValue)-\(dark ? "dark" : "light")-\(ask == 0 ? "idle" : "pending")"
                    let g = Glance(work: ask == 0 ? 0 : 7, ask: ask, lang: lang, dark: dark, labels: lang == .zh ? zh : en)
                    try preview(g, name, dir)
                }
            }
        }
        try preview(Glance(work: 1000, ask: 1999, lang: .en, dark: false, labels: en), "large", dir)
        try preview(Glance(work: 1, ask: 0, lang: .zh, dark: true, labels: zh), "working", dir)
        print("2x PNG 预览 × 10", dir)
    }

    static func preview(_ g: Glance, _ name: String, _ dir: String) throws {
        let w = Int(cardSize.width)*2, h = Int(cardSize.height)*2
        let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h,
                                     bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                     colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        let ctx = NSGraphicsContext(bitmapImageRep: image)!.cgContext
        NSGraphicsContext.saveGraphicsState()
        ctx.translateBy(x: 0, y: CGFloat(h))
        ctx.scaleBy(x: 2, y: -2)
        NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
        Face(g: g).draw()
        NSGraphicsContext.restoreGraphicsState()
        precondition(image.colorAt(x: 0, y: 0)!.alphaComponent == 0)
        precondition(image.colorAt(x: w/2, y: h/2)!.alphaComponent == 1)
        let png = image.representation(using: .png, properties: [:])!
        try png.write(to: URL(fileURLWithPath: dir).appendingPathComponent(name + ".png"))
    }
}

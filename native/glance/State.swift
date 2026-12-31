import CoreGraphics
import Foundation

struct Glance: Codable, Equatable {
    enum Language: String, Codable { case zh, en }
    struct Labels: Codable, Equatable {
        let brand, work, ask, open, pending, new, remove, idle: String
    }
    let work, ask: Int
    let lang: Language
    let dark: Bool
    let labels: Labels

    var idle: String? { work == 0 && ask == 0 ? labels.idle : nil }
    var right: Action { ask > 0 ? .pending : .open }
    static func count(_ n: Int) -> String { n > 999 ? "999+" : String(n) }

    var valid: Bool {
        let l = labels
        return work >= 0 && ask >= 0 && [l.brand, l.work, l.ask, l.open, l.pending, l.new, l.remove, l.idle].allSatisfy {
            !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            $0.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil
        }
    }
}

enum Action: String, CaseIterable {
    case pending, open, new, remove
    var line: String { "{\"action\":\"\(rawValue)\"}\n" }
}

// 不按读到的分包解码，超长行一直跳过到下个换行，不能把尾部误当成新状态。
struct Lines {
    static let limit = 16 * 1024
    private var bytes = Data()
    private var skipping = false
    private let decoder = JSONDecoder()

    mutating func read(_ chunk: UnsafeBufferPointer<UInt8>) -> Glance? {
        var latest: Glance?
        for byte in chunk {
            if byte == 10 {
                if !skipping, !bytes.isEmpty, !bytes.contains(0), String(data: bytes, encoding: .utf8) != nil,
                   let item = try? decoder.decode(Glance.self, from: bytes), item.valid {
                    latest = item
                }
                skipping = false
                bytes.removeAll(keepingCapacity: true)
            } else if bytes.count == Self.limit {
                skipping = true
            } else if !skipping {
                bytes.append(byte)
            }
        }
        return latest
    }
}

let cardSize = CGSize(width: 308, height: 164)

struct Position {
    private let url: URL?

    init(home: String?) {
        // 不回退到用户主目录或系统偏好设置。
        url = home.flatMap { $0.hasPrefix("/") ? URL(fileURLWithPath: $0, isDirectory: true)
            .appendingPathComponent("glance-position.json") : nil }
    }

    func load() -> CGPoint? {
        guard let url else { return nil }
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        var st = stat()
        guard fstat(fd, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG, st.st_size < 1024,
              let data = try? FileHandle(fileDescriptor: fd, closeOnDealloc: false).read(upToCount: 1024),
              let point = try? JSONDecoder().decode(CGPoint.self, from: data),
              point.x.isFinite, point.y.isFinite else { return nil }
        return point
    }

    func save(_ point: CGPoint) {
        guard let url, let data = try? JSONEncoder().encode(point) else { return }
        try? data.write(to: url, options: .atomic)
    }

    // 各屏分别夹取再选移动距离最短的，避免落在不同高度屏幕之间的空隙。
    static func fit(_ point: CGPoint, screens: [CGRect]) -> CGPoint {
        func distance(_ p: CGPoint) -> CGFloat { hypot(point.x - p.x, point.y - p.y) }
        return screens.map { rect in
            CGPoint(x: max(rect.minX, min(point.x, rect.maxX - cardSize.width)),
                    y: max(rect.minY, min(point.y, rect.maxY - cardSize.height)))
        }.min { distance($0) < distance($1) } ?? point
    }
}

struct Presentation {
    private var ordered = false
    private(set) var ready = false

    mutating func didOrder() { ordered = true }

    mutating func didDisplay(visible: Bool, hasScreen: Bool, canRespond: Bool) {
        guard ordered, !ready, visible, hasScreen, canRespond else { return }
        // 启动时父进程可能已关掉管道，后台读线程还没来得及退出。只在回执前检查一次。
        var input = pollfd(fd: STDIN_FILENO, events: Int16(POLLIN), revents: 0)
        guard poll(&input, 1, 0) >= 0, input.revents & Int16(POLLHUP | POLLERR | POLLNVAL) == 0 else { return }
        ready = true
        writeLine("{\"ready\":true}\n")
    }
}

func send(_ action: Action) {
    writeLine(action.line)
    if action == .remove { Darwin._exit(0) }
}

// 不经 stdio 缓冲。父进程不再读时直接结束，不把错误写到协议里。
private func writeLine(_ line: String) {
    let bytes = Array(line.utf8)
    let n = bytes.withUnsafeBytes { buffer in
        var written: Int
        repeat { written = Darwin.write(STDOUT_FILENO, buffer.baseAddress, buffer.count) }
        while written < 0 && errno == EINTR
        return written
    }
    if n != bytes.count { Darwin._exit(0) }
}

struct Input {
    var lines = Lines()
    var bytes = [UInt8](repeating: 0, count: 8192)
    mutating func next() -> Glance {
        while true {
            let n = bytes.withUnsafeMutableBytes { Darwin.read(STDIN_FILENO, $0.baseAddress, $0.count) }
            if n < 0 && errno == EINTR { continue }
            // 父管道断开时即使正在拖动或菜单尚未收起，也不等主线程。
            guard n > 0 else { Darwin._exit(0) }
            let state = autoreleasepool {
                bytes.withUnsafeBufferPointer { lines.read(UnsafeBufferPointer(rebasing: $0.prefix(n))) }
            }
            if let state { return state }
        }
    }
}

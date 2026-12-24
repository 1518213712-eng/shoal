import AppKit
import ApplicationServices

typealias JSON = [String: Any]
enum Problem: String, Error {
    case invalid, permission, gone, hidden, ambiguous, standard, full, fixed, changed, failed
}

extension CGRect {
    var json: JSON { ["x": minX, "y": minY, "w": width, "h": height] }
    init?(_ value: Any?) {
        guard let r = value as? JSON, let x = r["x"] as? Double, let y = r["y"] as? Double,
              let w = r["w"] as? Double, let h = r["h"] as? Double,
              abs(x) <= 1e6, abs(y) <= 1e6, w > 0, h > 0, w <= 1e5, h <= 1e5 else { return nil }
        self.init(x: x, y: y, width: w, height: h)
    }
}

struct Display {
    let id: String, frame: CGRect, work: CGRect, scale: CGFloat
    static func all() -> [Display] {
        let screens = NSScreen.screens
        guard let top = screens.first?.frame.maxY else { return [] }
        // AppKit 原点在主屏左下，AX 和 Quartz 在主屏左上。三者都用点。
        func flip(_ r: CGRect) -> CGRect {
            CGRect(x: r.minX, y: top - r.maxY, width: r.width, height: r.height)
        }
        return screens.compactMap { s in
            guard let n = s.deviceDescription[.init("NSScreenNumber")] as? NSNumber else { return nil }
            return Display(id: n.stringValue, frame: flip(s.frame), work: flip(s.visibleFrame), scale: s.backingScaleFactor)
        }
    }
    var json: JSON { ["id": id, "frame": frame.json, "work": work.json, "scale": scale] }
    func area(_ rect: CGRect) -> CGFloat {
        let overlap = frame.intersection(rect)
        return overlap.isNull ? 0 : overlap.width * overlap.height
    }
}

struct Row {
    let id: CGWindowID, app: NSRunningApplication, title: String, rect: CGRect, visible: Bool
    let token: String
    init?(_ d: JSON) {
        guard d[kCGWindowLayer as String] as? Int == 0,
              let number = d[kCGWindowNumber as String] as? CGWindowID,
              let pid = d[kCGWindowOwnerPID as String] as? pid_t,
              let owner = NSRunningApplication(processIdentifier: pid), let launch = owner.launchDate,
              !["com.apple.dock", "com.apple.finder.desktop", "com.apple.systemuiserver", "com.apple.controlcenter"].contains(owner.bundleIdentifier ?? ""),
              let bounds = d[kCGWindowBounds as String] as? NSDictionary,
              let frame = CGRect(dictionaryRepresentation: bounds), !frame.isEmpty else { return nil }
        #if WINDOW_FIXTURE
        // 测试版只接受父进程自己报出的窗口号。父进程是不会激活的附件应用。
        guard pid == getppid(), number == UInt32(CommandLine.arguments.last ?? "") else { return nil }
        #else
        guard owner.activationPolicy == .regular else { return nil }
        #endif
        token = "\(pid):\(launch.timeIntervalSince1970.bitPattern):\(number)"
        id = number
        app = owner
        rect = frame
        visible = d[kCGWindowIsOnscreen as String] as? Bool == true && (d[kCGWindowAlpha as String] as? Double ?? 1) > 0
        title = d[kCGWindowName as String] as? String ?? ""
    }
    static func all(_ id: CGWindowID = 0) -> [Row] {
        let options: CGWindowListOption = id == 0 ? [.optionOnScreenOnly, .excludeDesktopElements] : .optionIncludingWindow
        let list = CGWindowListCopyWindowInfo(options, id) as? [JSON] ?? []
        return list.compactMap(Row.init)
    }
}

func attribute<T>(_ window: AXUIElement, _ key: String) -> T? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(window, key as CFString, &value) == .success else { return nil }
    return value as? T
}

func axRect(_ el: AXUIElement) -> CGRect? {
    guard let p: AXValue = attribute(el, kAXPositionAttribute),
          let s: AXValue = attribute(el, kAXSizeAttribute) else { return nil }
    var point = CGPoint.zero, size = CGSize.zero
    guard AXValueGetValue(p, .cgPoint, &point), AXValueGetValue(s, .cgSize, &size),
          size.width > 0, size.height > 0 else { return nil }
    return CGRect(origin: point, size: size)
}

// 无公开的 AX → CG 窗口号接口。私有符号可能消失；此时只接受双向唯一的严格匹配。
private typealias NumberOf = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
private let numberOf = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "_AXUIElementGetWindow")
    .map { unsafeBitCast($0, to: NumberOf.self) }

func selectIndex(_ id: CGWindowID, numbers: [CGWindowID?], same: [Int], reverse: Int) throws -> Int {
    let exact = numbers.indices.filter { numbers[$0] == id }
    if exact.count == 1 { return exact[0] }
    guard exact.isEmpty, reverse == 1, same.count == 1, numbers[same[0]] == nil else { throw Problem.ambiguous }
    return same[0]
}

func elements(_ app: NSRunningApplication) throws -> [AXUIElement] {
    guard AXIsProcessTrusted() else { throw Problem.permission }
    let root = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(root, 0.4)
    guard let items: [AXUIElement] = attribute(root, kAXWindowsAttribute) else { throw Problem.standard }
    return items
}

struct Window {
    let row: Row, element: AXUIElement
    init(_ row: Row, _ items: [AXUIElement], _ rows: [Row]) throws {
        guard !items.isEmpty else { throw Problem.standard }
        let numbers = items.map { el -> CGWindowID? in
            var n: CGWindowID = 0
            return numberOf?(el, &n) == .success && n != 0 ? n : nil
        }
        var same: [Int] = [], reverse = 0
        if numberOf == nil, !row.title.isEmpty {
            same = items.indices.filter {
                (attribute(items[$0], kAXTitleAttribute) as String?) == row.title && axRect(items[$0]) == row.rect
            }
            reverse = rows.filter { $0.app.processIdentifier == row.app.processIdentifier && $0.title == row.title && $0.rect == row.rect }.count
        }
        let index = try selectIndex(row.id, numbers: numbers, same: same, reverse: reverse)
        let el = items[index]
        guard (attribute(el, kAXRoleAttribute) as String?) == kAXWindowRole,
              (attribute(el, kAXSubroleAttribute) as String?) == kAXStandardWindowSubrole else { throw Problem.standard }
        guard row.visible, (attribute(el, kAXMinimizedAttribute) as Bool?) == false else { throw Problem.hidden }
        self.row = row
        element = el
    }
    var full: Bool {
        if let flag: Bool = attribute(element, "AXFullScreen") { return flag }
        return Display.all().contains { $0.frame == row.rect }
    }
    var minimized: Bool { attribute(element, kAXMinimizedAttribute) ?? false }
    func geometry() throws -> CGRect {
        guard let r = axRect(element) else { throw Problem.failed }
        return r
    }
    func check(_ expected: CGRect) throws {
        guard !full else { throw Problem.full }
        guard !minimized else { throw Problem.hidden }
        guard try geometry() == expected else { throw Problem.changed }
        for key in [kAXSizeAttribute, kAXPositionAttribute] {
            var writable = DarwinBoolean(false)
            guard AXUIElementIsAttributeSettable(element, key as CFString, &writable) == .success, writable.boolValue else { throw Problem.fixed }
        }
    }
    func place(_ target: CGRect, expected: CGRect, fitting: Bool) throws -> CGRect {
        try check(expected)
        var point = target.origin, size = target.size
        func put(_ attr: String, _ value: AXValue?) throws {
            guard let v = value, AXUIElementSetAttributeValue(element, attr as CFString, v) == .success else { throw Problem.failed }
        }
        // 应用可限制最小宽度。缩放后读回实际值，不把期望的宽高冒充结果。
        try put(kAXSizeAttribute, AXValueCreate(.cgSize, &size))
        let resized = try geometry()
        if fitting && resized.width > target.width {
            point.x = floor(target.midX - resized.width / 2)
        }
        do {
            try put(kAXPositionAttribute, AXValueCreate(.cgPoint, &point))
        } catch {
            // 只撤销自己刚改过的大小。如果用户已经动过，不能用旧尺寸覆盖。
            if (try? geometry()) == resized {
                var old = expected.size
                try? put(kAXSizeAttribute, AXValueCreate(.cgSize, &old))
            }
            throw error
        }
        if !fitting, try geometry().size != target.size {
            try put(kAXSizeAttribute, AXValueCreate(.cgSize, &size))
        }
        return try geometry()
    }
}

func resolve(_ id: CGWindowID, token: String? = nil) throws -> Window {
    guard AXIsProcessTrusted() else { throw Problem.permission }
    guard let row = Row.all(id).first(where: { $0.id == id }), token == nil || token == row.token else { throw Problem.gone }
    guard row.visible else { throw Problem.hidden }
    let items = try elements(row.app)
    return try Window(row, items, numberOf == nil ? Row.all() : [row])
}

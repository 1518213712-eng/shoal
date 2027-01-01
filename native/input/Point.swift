import AppKit
import ApplicationServices
import QuartzCore

func bounds() -> CGRect { dry ? simulated : CGDisplayBounds(display) }

func clamp(_ p: CGPoint, _ r: CGRect) -> CGPoint {
    CGPoint(x: min(max(p.x, r.minX), r.maxX-1), y: min(max(p.y, r.minY), r.maxY-1))
}
func position(_ x: CGFloat, _ y: CGFloat, in r: CGRect) -> CGPoint {
    clamp(CGPoint(x:r.minX+x*r.width, y:r.minY+y*r.height), r)
}
func relative(_ p: CGPoint, in r: CGRect) -> CGPoint? {
    guard r.contains(p) else { return nil }
    return CGPoint(x:(p.x-r.minX)/r.width, y:(p.y-r.minY)/r.height)
}
func emit(_ record: Message) {
    guard dry, let data = try? JSONSerialization.data(withJSONObject: record) else { return }
    print(String(decoding: data, as: UTF8.self))
    fflush(stdout)
}

func place(_ p: CGPoint) {
    spot = clamp(p, bounds())
    movedAt = Date()
    let flags = (held.last.flatMap { mouseFlags[$0] } ?? []).union(heldModifiers)
    if dry { return emit(["flags":flags.rawValue,"event":held.isEmpty ? "move":"drag","x":spot.x,"y":spot.y,"seq":seq]) }
    let type: CGEventType = held.isEmpty ? .mouseMoved : held.last == .left ? .leftMouseDragged : .rightMouseDragged
    let event = CGEvent(mouseEventSource:nil, mouseType:type, mouseCursorPosition:spot, mouseButton:held.last ?? .left)
    event?.flags = flags
    event?.post(tap:.cghidEventTap)
}

func shape() -> String {
    guard !dry, let c = NSCursor.currentSystem else { return "arrow" }
    let image = c.image.tiffRepresentation
    for (candidate, name) in [(NSCursor.iBeam,"text"),(.pointingHand,"hand"),(.openHand,"hand"),(.closedHand,"hand")] {
        if c == candidate || (c.hotSpot == candidate.hotSpot && image != nil && image == candidate.image.tiffRepresentation) { return name }
    }
    return "arrow"
}

// 候选按离边界的距离排。命中、并列、已在别的控件上时不改落点。
func nearest(_ p: CGPoint, _ rects: [CGRect]) -> CGPoint {
    let hits = rects.filter { !$0.isEmpty }.map { rect -> (CGFloat, CGPoint) in
        let q = clamp(p, rect)
        let distance = rect.contains(p) ? 0 : hypot(q.x-p.x, q.y-p.y)
        return (distance, clamp(p, rect.insetBy(dx:min(2,rect.width/4), dy:min(2,rect.height/4))))
    }.sorted { $0.0 < $1.0 }
    guard let first = hits.first, first.0 > 0, first.0 <= 8,
          hits.count < 2 || hits[1].0 > first.0 * 1.6 + 2 else { return p }
    return first.1
}

private func controls(_ p: CGPoint, until deadline: DispatchTime) -> [CGRect] {
    let system = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(system, 0.006)
    var rects = [CGRect]()
    var seen = Set<AXUIElement>()
    for (dx,dy) in [(0,0),(-8,0),(8,0),(0,8),(0,-8),(-6,-6),(6,-6),(-6,6),(6,6),(-12,0),(12,0),(0,12),(0,-12)] {
        if DispatchTime.now() >= deadline { return [] }
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(system,Float(p.x)+Float(dx),Float(p.y)+Float(dy),&hit) == .success else { continue }
        for _ in 0..<3 {
            guard let el = hit, seen.insert(el).inserted else { break }
            var actions: CFArray?
            if AXUIElementCopyActionNames(el,&actions) == .success, (actions as? [String])?.contains(kAXPressAction) == true {
                var a: CFTypeRef?, b: CFTypeRef?, origin = CGPoint.zero, size = CGSize.zero
                guard AXUIElementCopyAttributeValue(el,kAXPositionAttribute as CFString,&a) == .success,
                      AXUIElementCopyAttributeValue(el,kAXSizeAttribute as CFString,&b) == .success,
                      let a = a, let b = b, CFGetTypeID(a) == AXValueGetTypeID(), CFGetTypeID(b) == AXValueGetTypeID(),
                      AXValueGetValue(a as! AXValue,.cgPoint,&origin), AXValueGetValue(b as! AXValue,.cgSize,&size) else { return [] }
                rects.append(CGRect(origin: origin, size: size))
                break
            }
            var parent: CFTypeRef?
            guard AXUIElementCopyAttributeValue(el,kAXParentAttribute as CFString,&parent) == .success,
                  let parent = parent, CFGetTypeID(parent) == AXUIElementGetTypeID() else { break }
            hit = (parent as! AXUIElement)
        }
    }
    return rects
}

private let available = DispatchSemaphore(value: 1)
private final class Result { var value: CGPoint? }
func target(_ p: CGPoint, _ msg: Message) -> CGPoint {
    guard msg["snap"] as? Bool == true, available.wait(timeout:.now()) == .success else { return p }
    // 给主线程调度和发事件留出余量。
    let visible = bounds()
    let deadline = DispatchTime.now() + .milliseconds(23)
    let done = DispatchSemaphore(value:0), result = Result()
    DispatchQueue.global(qos:.userInteractive).async {
        defer { available.signal(); done.signal() }
        let candidates: [CGRect]
        if dry {
            if let ms = msg["delay"] as? Int { usleep(useconds_t(ms*1000)) }
            candidates = ((msg["rects"] as? [[Double]]) ?? []).filter { $0.count == 4 }.map { CGRect(x:$0[0],y:$0[1],width:$0[2],height:$0[3]) }
        } else { candidates = controls(p,until:deadline) }
        result.value = nearest(p, candidates.map { $0.intersection(visible) })
    }
    return done.wait(timeout:deadline) == .success ? result.value ?? p : p
}

private var clock: DispatchSourceTimer?
private var scrolling = false
private var stopLink: (() -> Void)?
private final class Pulse: NSObject {
    let run: () -> Void
    init(_ run: @escaping () -> Void) { self.run = run }
    @objc func tick() { run() }
}

// 可变刷新率屏幕的 display mode 常报 0 Hz。优先跟所选屏幕的垂直同步，打印模式只用定时器。
private func startClock(_ hz: Double, tick: @escaping () -> Void) {
    if #available(macOS 14.0, *), !dry,
       let screen = NSScreen.screens.first(where: { $0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? UInt32 == display }) {
        let link = screen.displayLink(target:Pulse(tick), selector:#selector(Pulse.tick))
        link.add(to:.main,forMode:.common)
        stopLink = { link.invalidate() }
        return
    }
    let timer = DispatchSource.makeTimerSource(flags:.strict,queue:.main)
    timer.schedule(deadline:.now()+1/hz,repeating:1/hz,leeway:.microseconds(100))
    timer.setEventHandler(handler:tick)
    clock = timer
    timer.resume()
}
private func wheel(_ x: Double, _ y: Double, phase: Int64 = 0, momentum: Int64 = 0) {
    rest.x += x; rest.y += y
    let sx = rest.x.rounded(.towardZero), sy = rest.y.rounded(.towardZero)
    rest.x -= sx; rest.y -= sy
    if sx == 0 && sy == 0 && phase == 0 && momentum == 0 { return }
    if dry { return emit(["event":"wheel","dx":sx,"dy":sy,"phase":phase,"momentum":momentum,"ms":ProcessInfo.processInfo.systemUptime*1000]) }
    guard let e = CGEvent(scrollWheelEvent2Source:nil,units:.pixel,wheelCount:2,wheel1:Int32(sy),wheel2:Int32(sx),wheel3:0) else { return }
    e.setIntegerValueField(.scrollWheelEventIsContinuous, value:1)
    e.setIntegerValueField(.scrollWheelEventScrollPhase, value:phase)
    e.setIntegerValueField(.scrollWheelEventMomentumPhase, value:momentum)
    e.post(tap:.cghidEventTap)
}
func cancelWheel() {
    if scrolling { wheel(0,0,phase:8); scrolling = false }
    if clock != nil || stopLink != nil {
        stopLink?()
        stopLink = nil
        clock?.cancel(); clock = nil
        wheel(0,0,momentum:3)
    }
    rest = .zero
}
func scroll(_ msg: Message, _ x: Double, _ y: Double) {
    let r = bounds()
    switch msg["phase"] as? String {
    case "cancel": cancelWheel()
    case "begin", "change":
        if msg["phase"] as? String == "begin" { cancelWheel() }
        wheel(x*r.width,y*r.height,phase:scrolling ? 2 : 1)
        scrolling = true
    case "end":
        guard scrolling else { return }
        scrolling = false
        wheel(0,0,phase:4)
        var vx = (msg["vx"] as? Double ?? 0)*r.width, vy = (msg["vy"] as? Double ?? 0)*r.height
        guard hypot(vx,vy) > 55 else { return }
        let refresh = dry ? simulatedHz : CGDisplayCopyDisplayMode(display)?.refreshRate ?? 0
        let hz = refresh >= 24 && refresh <= 240 ? refresh : 60
        var last = ProcessInfo.processInfo.systemUptime
        var first = true
        let end = last + 2
        startClock(hz) {
            let now = ProcessInfo.processInfo.systemUptime
            let dt = min(0.04,now-last)
            if dt < 0.003 { return }
            if hypot(vx,vy) < 12 || now > end { return cancelWheel() }
            last = now
            let damping = exp(-6.5*dt)
            let distance = (1-damping)/6.5
            wheel(vx*distance,vy*distance,momentum:first ? 1 : 2)
            first = false
            vx *= damping; vy *= damping
        }
    default: wheel(x*r.width,y*r.height)
    }
}

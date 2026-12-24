// 手指到输入消息的换算。规则和数字照 phone/src/gesture.ts，一个字都不要凭感觉改：两边手感要一样。
// 只管算，不碰界面；时间从外面来，测试能一步一步走。
import CoreGraphics
import Foundation

enum ControlMode: String { case trackpad, direct }
enum TapKind { case left, right, drag }

struct Finger: Equatable { let id: Int; var at: CGPoint }

@MainActor final class GestureEngine {
    struct Hooks {
        var input: (InputMsg) -> Void = { _ in }
        var moved: () -> Void = {}
        var zoom: (CGFloat) -> Void = { _ in }
        var dragging: (Bool) -> Void = { _ in }
        /** 认出来是点、按住还是右键，画在手指底下。坐标是整个控制区里的。 */
        var tap: (CGPoint, TapKind) -> Void = { _, _ in }
        /** 按住认出来了、点下去了：震一下。 */
        var feel: (TapKind, _ held: Bool) -> Void = { _, _ in }
        /** 触控板模式里估出来的鼠标位置，空的是收起来。 */
        var pointer: (CGPoint?) -> Void = { _ in }
        var activity: () -> Void = {}
    }
    private enum State { case idle, pending, move, drag, held, scroll, two, cooldown }
    private enum Area { case stage, pad }
    private enum TwoKind { case slide, pinch }

    static let maxZoom: CGFloat = 4
    static let holdMs = 350.0
    private let moveSlop: CGFloat = 7, directSlop: CGFloat = 10
    private let doubleMs = 320.0, doublePx: CGFloat = 34, twoTapMs = 350.0
    private let pinchStart: CGFloat = 18, slideStart: CGFloat = 10
    /** 捏到差不多原大就收回到整屏。 */
    private let zoomSnap: CGFloat = 1.1

    var hooks = Hooks()
    var pointing = false
    var endInput: (_ cancel:Bool,_ settle:Bool) -> Void = { _,_ in }
    private var fine: (x:CGFloat,y:CGFloat,dt:Double,ticket:Ticket)?
    private func discardFine() { fine?.ticket.cancel(); fine = nil }
    private let clock: Clock
    private(set) var mode = ControlMode.trackpad

    /** 电脑画面占哪块、触控板占哪块（控制区里的坐标）。横屏触控板两块重叠，算触控板。 */
    private(set) var stage = CGRect(x: 0, y: 0, width: 390, height: 244)
    private var pad = CGRect.null
    private(set) var screen = CGSize(width: 1280, height: 800)
    private(set) var base = CGSize(width: 390, height: 244)
    private(set) var zoom: CGFloat = 1
    private var pan = CGPoint.zero
    private var typing = false, lent = false

    private var cursor = CGPoint(x: 0.5, y: 0.5), reported = CGPoint(x: -1, y: -1), localT = -1e9
    private var state = State.idle, area = Area.stage
    private var homes: [Int: Area] = [:]
    private var hold: Ticket?, pointerTimer: Ticket?, moveTimer: Ticket?, scrollTimer: Ticket?
    private var oneId = -1, start = CGPoint.zero, last = CGPoint.zero, lastT = 0.0
    private var moveDue = CGPoint.zero, moveSent = -1e9, scrollDue = CGPoint.zero
    private var tapT = -1e9, tapAt = CGPoint.zero, tapCount = 1
    private var twoT = 0.0, twoDist0: CGFloat = 0, twoDist: CGFloat = 0, twoMid0 = CGPoint.zero, twoMid = CGPoint.zero
    private var twoKind: TwoKind?, twoPlaced = false

    init(clock: Clock) { self.clock = clock }

    // MARK: 摆放

    func setMode(_ m: ControlMode) {
        guard m != mode else { return }
        interrupt()
        mode = m
    }
    func setScreen(_ size: CGSize) {
        guard size.width > 0, size.height > 0, size != screen else { return }
        screen = size
        fit()
    }
    func layout(stage: CGRect, pad: CGRect) {
        guard stage.width > 0, stage.height > 0, stage != self.stage || pad != self.pad else { return }
        self.stage = stage; self.pad = pad
        fit()
    }
    private func fit() {
        let ratio = screen.width / screen.height
        base = ratio > stage.width / stage.height ? CGSize(width: stage.width, height: stage.width / ratio) : CGSize(width: stage.height * ratio, height: stage.height)
        // 键盘升起来要一会儿，高度还在变：借来的放大跟着重算
        if typing, lent || zoom <= 1.02 { zoom = 1; fitTyping(); hooks.zoom(zoom) }
        clampPan()
        hooks.moved()
    }
    /** 画面现在摆在控制区的哪儿。 */
    var surface: CGRect {
        let o = origin
        return CGRect(x: stage.minX + o.x, y: stage.minY + o.y, width: base.width * zoom, height: base.height * zoom)
    }
    private var origin: CGPoint {
        CGPoint(x: (stage.width - base.width * zoom) / 2 + pan.x, y: (stage.height - base.height * zoom) / 2 + pan.y)
    }
    private func clampPan() {
        let x = max(0, (base.width * zoom - stage.width) / 2), y = max(0, (base.height * zoom - stage.height) / 2)
        pan = CGPoint(x: min(x, max(-x, pan.x)), y: min(y, max(-y, pan.y)))
    }
    func resetZoom() {
        lent = false; zoom = 1; pan = .zero
        hooks.moved(); hooks.zoom(zoom)
    }
    /** 键盘弹出来，画面只剩一窄条：放大到占满宽度，停在鼠标那里。收起键盘就还原。 */
    func setTyping(_ on: Bool) {
        guard on != typing else { return }
        typing = on
        fitTyping()
    }
    private func fitTyping() {
        if typing {
            let z = min(Self.maxZoom, max(1, stage.width / base.width))
            // 竖着的时候整个屏幕还看得见，自己放大过的也不动
            guard z >= 1.25, zoom <= 1.02 else { return }
            zoom = z; lent = true
            pan = CGPoint(x: 0, y: (0.5 - cursor.y) * base.height * z)
            clampPan()
            hooks.moved(); hooks.zoom(zoom)
        } else if lent { resetZoom() }
    }
    /** 电脑报来鼠标的真位置。手上没在操作时，放大着的画面跟过去。 */
    func syncCursor(_ x: Double, _ y: Double) {
        let moved = abs(x - reported.x) > 1e-4 || abs(y - reported.y) > 1e-4
        reported = CGPoint(x: x, y: y)
        if state == .move || state == .drag || clock.now - localT < 400 { return }
        cursor = reported
        if moved, state == .idle || state == .cooldown { followCursor() }
    }

    // MARK: 手指

    /** all 是现在按着的全部手指。 */
    func began(_ all: [Finger]) {
        for f in all where homes[f.id] == nil { homes[f.id] = pad.contains(f.at) ? .pad : .stage }
        homes = homes.filter { h in all.contains { $0.id == h.key } }
        let areas = Set(all.compactMap { homes[$0.id] })
        // 跨区域或第三指打断后，余下的手指不能再拼成一次点击
        guard areas.count == 1, all.count <= 2, let here = areas.first else {
            interrupt()
            state = .cooldown
            return
        }
        area = here
        hooks.activity()
        if all.count == 1 {
            let p = local(all[0].at)
            hold?.cancel()
            // 触控板模式下画面只用来看；触屏模式下黑边不是电脑屏幕，都不响应
            if area == .stage, mode == .trackpad || !onScreen(p) { state = .cooldown; return }
            state = .pending
            oneId = all[0].id
            start = p; last = p
            lastT = clock.now
            // 按住以后接着滑是拖拽，原地松手是右键，到底是哪个要等下一步
            hold = clock.after(Self.holdMs) { [weak self] in
                guard let self, self.state == .pending else { return }
                self.state = .held
                self.hooks.feel(.drag, true)
                self.hooks.tap(self.global(self.start), .drag)
            }
            return
        }
        hold?.cancel()
        discardFine()
        if pointing { endInput(true,false) }
        if state == .drag { flushMove(); hooks.input(.up(.left)); hooks.dragging(false) }
        let (a, b) = (local(all[0].at), local(all[1].at))
        state = .two
        twoT = clock.now
        twoDist0 = dist(a, b); twoDist = twoDist0
        twoMid0 = mid(a, b); twoMid = twoMid0
        twoKind = nil; twoPlaced = false
    }

    func moved(_ all: [Finger]) {
        if state == .two { if all.count == 2 { twoMoved(local(all[0].at), local(all[1].at)) }; return }
        guard [.pending, .move, .drag, .held, .scroll].contains(state), all.count == 1, all[0].id == oneId else { return }
        let now = clock.now, p = local(all[0].at)
        let dx = p.x - last.x, dy = p.y - last.y, dt = max(4, min(50, now - lastT))

        let crossing = state == .pending
        if crossing {
            guard dist(p, start) > (mode == .trackpad ? moveSlop : directSlop) else { return }
            hold?.cancel()
            if mode == .trackpad { state = .move } else {
                // 触屏模式：单指滑动就是滚轮，滚的是手指按着的那个窗口
                state = .scroll
                place(start)
            }
        }
        if state == .held {
            guard dist(p, start) > moveSlop else { return }
            if mode == .direct { place(start) }
            hooks.input(.down(.left))
            hooks.dragging(true)
            state = .drag
        }
        last = p; lastT = now

        if state == .scroll {
            localT = now
            // 除以放大倍数：内容正好跟着手指走
            return queueScroll(dx / (base.width * zoom), dy / (base.height * zoom))
        }
        if mode == .direct { return place(p) }

        if let f = fine { discardFine(); track(f.x,f.y,f.dt) }
        if pointing && !crossing && state == .move && hypot(dx,dy) <= 2.5 {
            fine = (dx,dy,dt,clock.after(32) { [weak self] in self?.fine = nil; self?.track(dx,dy,dt) })
            return
        }
        let excess = pointing && crossing ? max(0,1-moveSlop/hypot(dx,dy)) : 1
        track(dx*excess,dy*excess,dt)
    }
    private func track(_ dx:CGFloat,_ dy:CGFloat,_ dt:Double) {
        // 慢滑精确、快滑走得远。整块屏幕缩在手机宽度里，慢滑一比一走小按钮会一滑就过；放大以后已经够细，不再压
        let speed = hypot(dx, dy) / dt
        let slow = min(0.85, 0.32 * zoom), gain = slow + (3 - slow) * min(1, pow(speed / 1.3, 1.25))
        let mx = min(0.5, max(-0.5, dx * gain / (base.width * zoom))), my = min(0.5, max(-0.5, dy * gain / (base.height * zoom)))
        localT = clock.now
        cursor = CGPoint(x: min(1, max(0, cursor.x + mx)), y: min(1, max(0, cursor.y + my)))
        followCursor()
        if pointing { hooks.input(.move(dx:mx,dy:my)) }
        else { showPointer(); queueMove(mx, my) }
    }

    private func twoMoved(_ a: CGPoint, _ b: CGPoint) {
        let d = dist(a, b), m = mid(a, b)
        if twoKind == nil {
            // 比一比是一起走得多还是分开得多，定下来以后这一次就不再变
            let apart = abs(d - twoDist0), along = dist(m, twoMid0)
            if apart >= pinchStart, apart > along * 1.5 { twoKind = .pinch } else if along >= slideStart { twoKind = .slide }
        }
        let dx = m.x - twoMid.x, dy = m.y - twoMid.y
        if twoKind == .pinch, twoDist > 10 {
            let old = zoom, next = min(Self.maxZoom, max(1, old * d / twoDist))
            if abs(next - old) > 0.001 {
                // 在触控板上捏合：手指不在画面上，以鼠标所在的地方为中心放大
                let o = origin, at = area == .pad ? CGPoint(x: o.x + cursor.x * base.width * old, y: o.y + cursor.y * base.height * old) : m
                let nx = (at.x - o.x) / (base.width * old), ny = (at.y - o.y) / (base.height * old)
                zoom = next; lent = false
                pan = CGPoint(x: at.x - nx * base.width * next - (stage.width - base.width * next) / 2, y: at.y - ny * base.height * next - (stage.height - base.height * next) / 2)
                clampPan()
                hooks.moved(); hooks.zoom(zoom)
            }
        }
        if let kind = twoKind {
            if area == .pad {
                // 触控板上：画面跟着鼠标走，双指只管滚动
                if kind == .slide { queueScroll(dx / (base.width * zoom), dy / (base.height * zoom)) }
            } else if zoom > 1.02 {
                let old = pan
                pan = CGPoint(x: pan.x + dx, y: pan.y + dy)
                clampPan()
                hooks.moved()
                // 先平移画面，到边后剩余的位移转为滚动
                let rx = dx - (pan.x - old.x), ry = dy - (pan.y - old.y)
                if kind == .slide, abs(rx) > 0.5 || abs(ry) > 0.5 { scrollUnder(m, rx, ry) }
            } else if kind == .slide { scrollUnder(m, dx, dy) }
        }
        twoDist = d; twoMid = m
    }
    /** 滚的是手指底下那个窗口。触控板模式下画面只用来看，不滚。 */
    private func scrollUnder(_ m: CGPoint, _ dx: CGFloat, _ dy: CGFloat) {
        guard mode == .direct, twoPlaced || onScreen(m) else { return }
        if !twoPlaced { twoPlaced = true; place(m) }
        queueScroll(dx / (base.width * zoom), dy / (base.height * zoom))
    }

    /** left 是抬起之后还按着的。 */
    func ended(_ left: [Finger]) {
        discardFine()
        if pointing { endInput(false,state == .move) }
        homes = homes.filter { h in left.contains { $0.id == h.key } }
        let now = clock.now
        if state == .two {
            if twoKind == .pinch, zoom > 1, zoom < zoomSnap { resetZoom() }
            if left.isEmpty {
                flushScroll()
                let lands = mode == .direct ? area == .pad || onScreen(twoMid) : area == .pad
                if lands, twoKind == nil, now - twoT < twoTapMs {
                    hooks.feel(.right, false)
                    hooks.tap(global(twoMid), .right)
                    if mode == .direct { place(twoMid) }
                    hooks.input(.click(.right, n: 1))
                }
                state = .idle
            } else if twoKind != nil {
                // 一根先抬起、没移动过的话，另一根马上也会抬，保留右键判定
                flushScroll()
                state = .cooldown
            }
            return
        }
        guard left.isEmpty else { return }
        hold?.cancel()
        switch state {
        case .pending:
            let again = now - tapT <= doubleMs && dist(start, tapAt) <= doublePx
            tapCount = again ? min(3, tapCount + 1) : 1
            tapT = now
            // 连点时手指总会偏一点：都算在第一下的位置，双击才不会点到旁边去
            if !again { tapAt = start }
            hooks.feel(.left, false)
            hooks.tap(global(mode == .direct ? tapAt : start), .left)
            if mode == .direct { place(tapAt) }
            hooks.input(.click(.left, n: tapCount))
        case .held:
            hooks.tap(global(start), .right)
            if mode == .direct { place(start) }
            hooks.input(.click(.right, n: 1))
        case .drag:
            flushMove()
            hooks.input(.up(.left))
            hooks.dragging(false)
        default:
            flushMove(); flushScroll()
        }
        state = .idle
    }

    /** 切屏、打开进度、来电话：排队的移动丢掉，只补发必要的松手。 */
    func interrupt() {
        discardFine()
        if pointing { endInput(true,false) }
        tapT = -1e9
        moveDue = .zero; scrollDue = .zero
        hold?.cancel(); moveTimer?.cancel(); scrollTimer?.cancel()
        moveTimer = nil; scrollTimer = nil
        if state == .drag { hooks.input(.up(.left)); hooks.dragging(false) }
        state = .idle
        pointerTimer?.cancel()
        hooks.pointer(nil)
    }

    // MARK: 零件

    private func local(_ p: CGPoint) -> CGPoint { let r = area == .pad ? pad : stage; return CGPoint(x: p.x - r.minX, y: p.y - r.minY) }
    private func global(_ p: CGPoint) -> CGPoint { let r = area == .pad ? pad : stage; return CGPoint(x: p.x + r.minX, y: p.y + r.minY) }
    private func dist(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }
    private func mid(_ a: CGPoint, _ b: CGPoint) -> CGPoint { CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2) }
    private func onScreen(_ p: CGPoint) -> Bool {
        let o = origin
        return p.x >= o.x && p.y >= o.y && p.x <= o.x + base.width * zoom && p.y <= o.y + base.height * zoom
    }
    private func place(_ p: CGPoint) {
        let o = origin
        cursor = CGPoint(x: min(1, max(0, (p.x - o.x) / (base.width * zoom))), y: min(1, max(0, (p.y - o.y) / (base.height * zoom))))
        localT = clock.now
        hooks.input(.to(x: cursor.x, y: cursor.y))
    }
    /** 画面传回来要时间，画面里的鼠标总慢半拍；先在估出来的位置画个圈。 */
    private func showPointer() {
        let s = surface
        hooks.pointer(CGPoint(x: s.minX + cursor.x * s.width, y: s.minY + cursor.y * s.height))
        pointerTimer?.cancel()
        pointerTimer = clock.after(450) { [weak self] in self?.hooks.pointer(nil) }
    }
    private func followCursor() {
        guard zoom > 1.02 else { return }
        let o = origin, c = CGPoint(x: o.x + cursor.x * base.width * zoom, y: o.y + cursor.y * base.height * zoom)
        let px = min(56, stage.width * 0.14), py = min(56, stage.height * 0.14), old = pan
        if c.x < px { pan.x += px - c.x } else if c.x > stage.width - px { pan.x -= c.x - (stage.width - px) }
        if c.y < py { pan.y += py - c.y } else if c.y > stage.height - py { pan.y -= c.y - (stage.height - py) }
        if pan != old { clampPan(); hooks.moved() }
    }
    private func queueMove(_ dx: CGFloat, _ dy: CGFloat) {
        moveDue.x += dx; moveDue.y += dy
        let gone = clock.now - moveSent
        if gone >= 8 { flushMove() } else if moveTimer == nil {
            moveTimer = clock.after(8 - gone) { [weak self] in self?.moveTimer = nil; self?.flushMove() }
        }
    }
    private func flushMove() {
        moveTimer?.cancel(); moveTimer = nil
        guard abs(moveDue.x) >= 1e-6 || abs(moveDue.y) >= 1e-6 else { return }
        let m = InputMsg.move(dx: min(1, max(-1, moveDue.x)), dy: min(1, max(-1, moveDue.y)))
        moveDue = .zero
        moveSent = clock.now
        hooks.input(m)
    }
    private func queueScroll(_ dx: CGFloat, _ dy: CGFloat) {
        if pointing { hooks.input(.scroll(dx:min(1,max(-1,dx)),dy:min(1,max(-1,dy)))); return }
        scrollDue.x += dx; scrollDue.y += dy
        if scrollTimer == nil { scrollTimer = clock.after(16) { [weak self] in self?.scrollTimer = nil; self?.flushScroll() } }
    }
    private func flushScroll() {
        scrollTimer?.cancel(); scrollTimer = nil
        guard abs(scrollDue.x) >= 1e-5 || abs(scrollDue.y) >= 1e-5 else { return }
        let m = InputMsg.scroll(dx: min(1, max(-1, scrollDue.x)), dy: min(1, max(-1, scrollDue.y)))
        scrollDue = .zero
        hooks.input(m)
    }
}

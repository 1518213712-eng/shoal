import Foundation

enum PointerShape: String, Codable { case arrow, hand, text }
struct CursorReport: Decodable {
    let x, y: Double, seq, epoch: Int, shape: PointerShape
}
struct PointInput: Encodable {
    enum Kind: String, Encodable { case point, drag, settle, down, up, click, scroll }
    enum Phase: String, Encodable { case begin, change, end, cancel }
    let k: Kind, x, y: Double, epoch, seq: Int
    var after: Int?, b: MouseButton?, n: Int?, snap: Bool?, phase: Phase?, dx, dy, vx, vy: Double?
    var moving: Bool { k == .point || k == .drag }
}

@MainActor final class PointerSession {
    let clock: Clock
    var draw: (CGPoint?, PointerShape) -> Void = { _,_ in }
    private(set) var epoch = 0, seq = 0, at = CGPoint(x:0.5,y:0.5)
    private var limit = CGPoint(x:1,y:1), shape = PointerShape.arrow
    private var local = false, drag = false, after = 0, lastScroll: Double?, vx = 0.0, vy = 0.0
    private var correction: Ticket?
    var direct = false, snap = true
    init(_ clock: Clock) { self.clock = clock }
    func begin(_ value: Int = 0, local: Bool = false, display: Display? = nil) {
        if value == epoch && value != 0 { return }
        correction?.cancel(); correction = nil
        epoch = value; self.local = local; seq = 0; after = 0; drag = false
        shape = .arrow; at = CGPoint(x:0.5,y:0.5)
        limit = display.map { CGPoint(x:1-1/$0.w,y:1-1/$0.h) } ?? CGPoint(x:1,y:1)
        lastScroll = nil; vx = 0; vy = 0; draw(nil,shape)
    }
    func report(_ r: CursorReport) {
        guard epoch > 0, epoch == r.epoch, (0...seq).contains(r.seq), (0...1).contains(r.x), (0...1).contains(r.y) else { return }
        shape = r.shape
        if r.seq < seq { if local { draw(at,shape) }; return }
        correction?.cancel(); correction = nil
        let start = at, d = hypot(r.x-start.x,r.y-start.y)
        func step(_ i: Int) {
            if i > 0 {
                at = CGPoint(x:start.x+(r.x-start.x)*Double(i)/5,y:start.y+(r.y-start.y)*Double(i)/5)
                draw(local ? at : nil,shape)
            }
            if i < 5 { correction = clock.after(1000/60) { step(i+1) } } else { correction = nil }
        }
        step(d < 0.0001 || d > 0.025 || seq == 0 || !local ? 5 : 0)
    }
    private func make(_ kind: PointInput.Kind) -> PointInput {
        correction?.cancel(); correction = nil
        seq += 1
        var m = PointInput(k:kind,x:at.x,y:at.y,epoch:epoch,seq:seq)
        if m.moving { m.after = after } else { after = seq }
        return m
    }
    func encode(_ e: InputMsg) -> PointInput? {
        guard epoch > 0 else { return nil }
        switch e {
        case .key, .text, .press: return nil
        case let .move(dx,dy): return position(at.x+dx,at.y+dy)
        case let .to(x,y): return position(x,y)
        case let .click(b,n):
            var m = make(.click); m.b = b; m.n = n; m.snap = direct && snap
            return m
        case let .down(b): drag = true; var m = make(.down); m.b = b; return m
        case let .up(b): drag = false; var m = make(.up); m.b = b; return m
        case let .scroll(dx,dy):
            let now = clock.now, dt = lastScroll.map { min(80,max(8,now-$0)) } ?? 20
            vx = min(8,max(-8,0.4*vx+0.6*dx*1000/dt))
            vy = min(8,max(-8,0.4*vy+0.6*dy*1000/dt))
            var m = make(.scroll); m.phase = lastScroll == nil ? .begin : .change
            m.dx = dx; m.dy = dy; m.vx = vx; m.vy = vy; lastScroll = now
            return m
        }
    }
    private func position(_ x:Double,_ y:Double) -> PointInput {
        at = CGPoint(x:min(limit.x,max(0,x)),y:min(limit.y,max(0,y)))
        if local { draw(at,shape) }
        return make(drag ? .drag : .point)
    }
    func end(cancel: Bool, settle: Bool) -> PointInput? {
        guard epoch > 0 else { return nil }
        guard let lastScroll else { return settle && !cancel ? make(.settle) : nil }
        let fling = !cancel && clock.now-lastScroll < 65
        var m = make(.scroll); m.phase = cancel ? .cancel : .end
        m.dx = 0; m.dy = 0; m.vx = fling ? vx : 0; m.vy = fling ? vy : 0
        self.lastScroll = nil; vx = 0; vy = 0
        return m
    }
}

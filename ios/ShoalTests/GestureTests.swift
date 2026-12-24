import XCTest
@testable import Shoal

@MainActor final class GestureTests: XCTestCase {
    private var clock: FakeClock!, g: GestureEngine!, out: [InputMsg] = []
    private let stage = CGRect(x: 0, y: 100, width: 400, height: 250), pad = CGRect(x: 0, y: 350, width: 400, height: 300)
    override func setUp() async throws { clock = FakeClock(); g = GestureEngine(clock: clock); out = []; g.setScreen(CGSize(width: 1600, height: 1000)); g.layout(stage: stage, pad: pad); g.hooks.input = { [weak self] in self?.out.append($0) } }
    private func f(_ id: Int, _ x: CGFloat, _ y: CGFloat) -> Finger { Finger(id: id, at: CGPoint(x: x, y: y)) }
    private func tap(_ x: CGFloat, _ y: CGFloat) { g.began([f(1, x, y)]); clock.pass(60); g.ended([]) }
    private func slide(_ from: CGPoint, _ to: CGPoint, steps: Int = 10, ms: Double = 16) {
        for i in 1...steps { clock.pass(ms); let t = CGFloat(i) / CGFloat(steps); g.moved([f(1, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)]) }
    }
    private func direct() { g.setMode(.direct); g.layout(stage: CGRect(x: 0, y: 100, width: 400, height: 500), pad: .null) }
    private var moved: CGPoint { out.reduce(.zero) { if case let .move(dx, dy) = $1 { CGPoint(x: $0.x + dx, y: $0.y + dy) } else { $0 } } }
    private var scrolled: CGPoint { out.reduce(.zero) { if case let .scroll(dx, dy) = $1 { CGPoint(x: $0.x + dx, y: $0.y + dy) } else { $0 } } }

    func testPadTapDoubleTriple() {
        tap(200, 500); XCTAssertEqual(out, [.click(.left, n: 1)])
        clock.pass(100); tap(204, 503); clock.pass(100); tap(200, 500); XCTAssertEqual(out, [.click(.left, n: 1), .click(.left, n: 2), .click(.left, n: 3)])
        clock.pass(900); tap(200, 500); XCTAssertEqual(out.last, .click(.left, n: 1))
    }
    func testPadSlideMovesAndFastGoesFurther() {
        g.began([f(1, 100, 450)]); slide(CGPoint(x: 100, y: 450), CGPoint(x: 200, y: 450), steps: 50); g.ended([]); let slow = moved.x
        out = []; g.began([f(1, 100, 450)]); slide(CGPoint(x: 100, y: 450), CGPoint(x: 200, y: 450), steps: 5); g.ended([]); let fast = moved.x
        XCTAssertGreaterThan(slow, 0.02); XCTAssertGreaterThan(fast, slow * 2); XCTAssertEqual(moved.y, 0, accuracy: 0.001)
        XCTAssertFalse(out.contains { if case .click = $0 { true } else { false } })
    }
    func testHoldThenSlideDragsHoldAloneRightClicks() {
        g.began([f(1, 200, 500)]); clock.pass(400); slide(CGPoint(x: 200, y: 500), CGPoint(x: 260, y: 500)); g.ended([])
        XCTAssertEqual(out.first, .down(.left)); XCTAssertEqual(out.last, .up(.left)); XCTAssertGreaterThan(moved.x, 0)
        out = []; clock.pass(900); g.began([f(1, 200, 500)]); clock.pass(400); g.ended([]); XCTAssertEqual(out, [.click(.right, n: 1)])
    }
    func testTwoFingerTapScrollAndNoClickAfter() {
        g.began([f(1, 180, 500)]); g.began([f(1, 180, 500), f(2, 220, 500)]); clock.pass(80); g.ended([f(2, 220, 500)]); g.ended([]); XCTAssertEqual(out, [.click(.right, n: 1)])
        out = []; g.began([f(1, 180, 500), f(2, 220, 500)])
        for i in 1...10 { clock.pass(16); let y = 500 - CGFloat(i) * 5; g.moved([f(1, 180, y), f(2, 220, y)]) }
        g.ended([f(1, 180, 450)]); g.ended([]); clock.pass(50)
        XCTAssertEqual(scrolled.y, -50 / 250, accuracy: 0.03); XCTAssertFalse(out.contains { if case .click = $0 { true } else { false } })
    }
    func testPinchZoomsPadFollowsPointerAndSnapsBack() {
        g.syncCursor(0.9, 0.9)
        g.began([f(1, 190, 500), f(2, 210, 500)])
        for i in 1...10 { clock.pass(16); g.moved([f(1, 190 - CGFloat(i) * 3, 500), f(2, 210 + CGFloat(i) * 3, 500)]) }
        g.ended([]); XCTAssertGreaterThan(g.zoom, 2); XCTAssertLessThanOrEqual(g.zoom, GestureEngine.maxZoom); XCTAssertTrue(out.isEmpty)
        let s = g.surface; XCTAssertTrue(stage.contains(CGPoint(x: s.minX + 0.9 * s.width, y: s.minY + 0.9 * s.height)), "放大以后鼠标还在眼前")
        XCTAssertLessThanOrEqual(s.minX, stage.minX + 0.5); XCTAssertGreaterThanOrEqual(s.maxX, stage.maxX - 0.5)
        g.resetZoom(); XCTAssertEqual(g.zoom, 1); XCTAssertEqual(g.surface, CGRect(x: 0, y: 100, width: 400, height: 250))
    }
    func testPictureIsLookOnlyInTrackpadMode() { tap(200, 200); g.began([f(1, 100, 200)]); slide(CGPoint(x: 100, y: 200), CGPoint(x: 200, y: 200)); g.ended([]); XCTAssertTrue(out.isEmpty) }
    func testFingersAcrossAreasOrThreeFingersNeverClick() {
        g.began([f(1, 200, 200)]); g.began([f(1, 200, 200), f(2, 200, 500)]); g.ended([f(2, 200, 500)]); g.ended([])
        g.began([f(3, 100, 500), f(4, 150, 500), f(5, 200, 500)]); g.ended([f(5, 200, 500)]); g.ended([]); XCTAssertTrue(out.isEmpty)
        tap(200, 500); XCTAssertEqual(out.count, 1, "都抬起来以后恢复正常")
    }
    func testInterruptedDragLetsGoOnce() {
        g.began([f(1, 200, 500)]); clock.pass(400); slide(CGPoint(x: 200, y: 500), CGPoint(x: 230, y: 500)); g.interrupt(); g.ended([]); clock.pass(500)
        XCTAssertEqual(out.filter { $0 == .up(.left) }.count, 1); XCTAssertFalse(out.contains { if case .click = $0 { true } else { false } })
    }

    func testTouchTapLandsWhereItPoints() {
        direct(); // 400×250 居中在 400×500 里：画面从 y=225 到 475
        tap(100, 225 + 125); XCTAssertEqual(out, [.to(x: 0.25, y: 0.5), .click(.left, n: 1)])
        out = []; tap(100, 150); XCTAssertTrue(out.isEmpty, "黑边不是电脑屏幕")
    }
    func testTouchDoubleTapStaysOnTheFirstSpot() { direct(); tap(100, 350); clock.pass(80); tap(108, 356); XCTAssertEqual(Array(out.suffix(2)), [.to(x: 0.25, y: 0.5), .click(.left, n: 2)]) }
    func testTouchSlideScrollsUnderTheFinger() {
        direct(); g.began([f(1, 200, 400)]); slide(CGPoint(x: 200, y: 400), CGPoint(x: 200, y: 340)); g.ended([]); clock.pass(50)
        XCTAssertEqual(out.first, .to(x: 0.5, y: 0.7)); XCTAssertEqual(scrolled.y, -60 / 250, accuracy: 0.03)
    }
    func testTouchHoldDragsFromTheStart() {
        direct(); g.began([f(1, 100, 350)]); clock.pass(400); slide(CGPoint(x: 100, y: 350), CGPoint(x: 300, y: 350)); g.ended([])
        XCTAssertEqual(Array(out.prefix(2)), [.to(x: 0.25, y: 0.5), .down(.left)]); XCTAssertEqual(Array(out.suffix(2)), [.to(x: 0.75, y: 0.5), .up(.left)])
    }
    func testTouchZoomedTapsStillLand() {
        direct(); g.began([f(1, 190, 350), f(2, 210, 350)]); for i in 1...8 { clock.pass(16); g.moved([f(1, 190 - CGFloat(i) * 5, 350), f(2, 210 + CGFloat(i) * 5, 350)]) }; g.ended([])
        out = []; clock.pass(900); let s = g.surface; tap(300, 300)
        guard case let .to(x, y)? = out.first else { return XCTFail() }
        XCTAssertEqual(x, (300 - s.minX) / s.width, accuracy: 1e-6); XCTAssertEqual(y, (300 - s.minY) / s.height, accuracy: 1e-6)
    }
    func testKeyboardFillsANarrowStageAndGivesItBack() {
        g.setMode(.direct); g.layout(stage: CGRect(x: 0, y: 0, width: 700, height: 400), pad: .null); g.setTyping(true); g.layout(stage: CGRect(x: 0, y: 0, width: 700, height: 160), pad: .null)
        XCTAssertGreaterThan(g.zoom, 2); g.setTyping(false); XCTAssertEqual(g.zoom, 1)
    }
    func testEverythingStaysInRange() {
        g.began([f(1, 5, 360)]); for i in 0..<40 { clock.pass(8); g.moved([f(1, i % 2 == 0 ? 395 : 5, i % 3 == 0 ? 640 : 355)]) }; g.ended([])
        for m in out { if case let .move(dx, dy) = m { XCTAssertTrue((-1...1).contains(dx) && (-1...1).contains(dy)) } }
    }
}

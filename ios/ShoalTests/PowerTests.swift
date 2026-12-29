import SwiftUI
import XCTest
@testable import Shoal

@MainActor final class PowerTests: XCTestCase {
    func testLockOnlyWhileWatchingLiveFrames() {
        for bits in 0..<16 {
            let keep = PowerPolicy.preventLock(active: bits & 1 != 0, screen: bits & 2 != 0,
                                               live: bits & 4 != 0, frozen: bits & 8 != 0)
            XCTAssertEqual(keep, bits == 7)
        }
    }

    func testWaterRestsAndTransitions() {
        func fps(_ idle: Double, transition: Bool = false, active: Bool = true, still: Bool = false) -> Int {
            SeaMotion.fps(active: active, still: still, idle: idle, transition: transition, maximum: 120, fish: true)
        }
        XCTAssertEqual(fps(0), 120)
        XCTAssertEqual(fps(10, transition: true), 120)
        XCTAssertTrue((1...30).contains(fps(4.9)))
        XCTAssertEqual(fps(5), 0)
        XCTAssertEqual(fps(0, transition: true, active: false), 0)
        XCTAssertEqual(fps(0, transition: true, still: true), 0)
    }

    @Observable final class Stand {
        var x = 0.0
        var shown = true
        var grow = 0.0
    }
    struct Pool: View {
        let stand: Stand, lamp: Light, calm: Bool
        var body: some View {
            ZStack(alignment: .topLeading) {
                Sea(top: 50, shift: 0, faces: [])
                Color.clear.frame(width: 120, height: 80 + stand.grow).pane().opacity(stand.shown ? 1 : 0)
                    .geometryGroup().offset(x: stand.x, y: 200)
            }.environment(\.lamp, lamp).environment(\._accessibilityReduceMotion, calm)
                .environment(\.scenePhase, .active)
        }
    }
    /** 水停着时玻璃动了，最后画着的就是它停下的地方，之后一帧也不多画。 */
    func testRestingWaterFollowsGlass() async throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        for calm in [true, false] {
            let stand = Stand(), lamp = Light()
            lamp.touched = CACurrentMediaTime() - 60
            let window = UIWindow(windowScene: scene)
            window.windowLevel = .alert + 2
            window.rootViewController = UIHostingController(rootView: Pool(stand: stand, lamp: lamp, calm: calm))
            window.isHidden = false
            defer { window.isHidden = true }
            func settle() async throws {
                try await Task.sleep(for: .milliseconds(300))
                for _ in 0..<60 where lamp.basin?.chasing != false { try await Task.sleep(for: .milliseconds(50)) }
            }
            try await settle()
            let sea = try XCTUnwrap(lamp.basin), marker = try XCTUnwrap(lamp.panes.allObjects.first)
            func check(_ what: String, _ box: SIMD4<Float>?) async throws {
                try await settle()
                XCTAssertTrue(sea.isPaused); XCTAssertFalse(sea.chasing)
                XCTAssertEqual(sea.glass.drawn, sea.glass.real, what)
                XCTAssertEqual(sea.glass.drawn.count, box == nil ? 1 : 3, what)
                if let box { XCTAssertEqual(sea.glass.drawn[1], box, what) }
                let old = sea.draws
                try await Task.sleep(for: .milliseconds(400))
                XCTAssertEqual(sea.draws, old, what + "以后还在画")
            }
            try await check("刚摆好", .init(60, 240, 60, 40))
            var old = sea.draws
            withAnimation(calm ? nil : .spring(response: 0.35, dampingFraction: 0.86)) { stand.x = 150 }
            try await check("只挪位置", .init(210, 240, 60, 40))
            XCTAssertLessThan(sea.draws - old, 150)
            stand.grow = 40
            try await check("变高", .init(210, 260, 60, 60))
            withAnimation(.easeOut(duration: 0.16)) { stand.shown = false }
            try await check("淡出", nil)
            stand.shown = true
            try await check("淡入", .init(210, 260, 60, 60))
            // 只动外层的合成层，玻璃框一次排版也没有。
            old = sea.draws
            let outer = try XCTUnwrap(marker.superview?.superview)
            UIView.animate(withDuration: 0.3) { outer.transform = .init(translationX: 0, y: 90) }
            try await settle()
            XCTAssertGreaterThan(sea.draws, old); XCTAssertEqual(sea.glass.drawn, sea.glass.real)
            XCTAssertNotEqual(sea.glass.drawn[1].y, 260)
        }
    }

    func testHeartbeatFollowsPage() {
        let clock = FakeClock(), mac = FakeMac()
        let client = RemoteClient(vault: Vault(MemoryStore()), clock: clock, dial: mac.dial, makePeer: { _ in nil })
        mac.can = ["desk"]
        client.connect(PairLink(origin: "https://a.example.com", secret: Array(repeating: 9, count: 16)))
        mac.ok(mac.wire)
        let wire = mac.wire
        func reply() { wire.say(["t": "pong", "at": 1]) }
        func count() -> Int { wire.types().filter { $0 == "ping" }.count }
        for _ in 0..<3 {
            reply()
            let old = count()
            clock.pass(14_999); XCTAssertEqual(count(), old)
            clock.pass(1); XCTAssertEqual(count(), old + 1)
            XCTAssertTrue(mac.wire === wire)
        }
        client.eyes(true)
        reply()
        let old = count()
        clock.pass(3000); XCTAssertEqual(count(), old + 1)
        clock.pass(9000); XCTAssertFalse(mac.wire === wire)
    }

    func testDirectRetryKeepsQuickAttempts() {
        var retry = DirectRetry()
        for t in [1000.0,4000,12000,32000] { XCTAssertTrue(retry.accept(at: t)) }
        for t in [92000.0,272000,872000,1472000] {
            XCTAssertFalse(retry.accept(at: t - 1))
            XCTAssertTrue(retry.accept(at: t))
        }
        retry = DirectRetry()
        XCTAssertTrue(retry.accept(at: 1472001))
    }

    func testBackgroundGrace() {
        XCTAssertTrue(PowerPolicy.listening(elapsed: 299999, working: false, waiting: false))
        XCTAssertFalse(PowerPolicy.listening(elapsed: 300000, working: false, waiting: false))
        XCTAssertTrue(PowerPolicy.listening(elapsed: 900000, working: true, waiting: false))
        XCTAssertTrue(PowerPolicy.listening(elapsed: 900000, working: false, waiting: true))
        XCTAssertTrue(PowerPolicy.listening(elapsed: 900000, working: false, waiting: false, limited: false))
    }
}

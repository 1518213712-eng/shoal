import SwiftUI
import XCTest
@testable import Shoal

/** 手感：计时怎么写、搜索什么时候说没有、手指按在菜单上算什么。 */
@MainActor final class TouchTests: XCTestCase {
    func testClockPastAnHour() {
        XCTAssertEqual(stamp(0), "00:00")
        XCTAssertEqual(stamp(65_000), "01:05")
        XCTAssertEqual(stamp(3_599_999), "59:59")
        XCTAssertEqual(stamp(3_600_000), "1:00:00")
        XCTAssertEqual(stamp(7_503_000), "2:05:03")
        XCTAssertEqual(stamp(100 * 3_600_000), "100:00:00")
        // 两台设备的钟对不上时会算出负数，还没有时间时是无穷
        XCTAssertEqual(stamp(-5_000), "00:00")
        XCTAssertFalse(stamp(.infinity).isEmpty)
    }

    /** 系统来问的就是这两个值：底边的手势先归谁，横条藏不藏。 */
    func testOnlyTheScreenPageHoldsTheBottomEdge() async throws {
        let m = AppModel(demo: Demo(.touch, water: "abyss"))
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene), host = UIHostingController(rootView: Root(m: m))
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        func holds(_ want: Bool, _ what: String, line: UInt = #line) async {
            for _ in 0..<40 where host.preferredScreenEdgesDeferringSystemGestures.contains(.bottom) != want { await rest(50) }
            XCTAssertEqual(host.preferredScreenEdgesDeferringSystemGestures.contains(.bottom), want, what, line: line)
            XCTAssertEqual(host.prefersHomeIndicatorAutoHidden, want, what, line: line)
        }
        for _ in 0..<40 where !m.up { await rest(50) }
        let p = try XCTUnwrap(m.pocket)
        XCTAssertEqual(p.page, 1)
        await holds(true, "电脑屏幕")
        p.page = 0
        await holds(false, "对话")
        p.page = -1
        await holds(false, "侧栏")
        p.page = 1
        await holds(true, "回到电脑屏幕")
        m.panel = .settings
        await holds(false, "设置")
        m.panel = nil
        await holds(true, "关掉设置")
        p.page = 0
        p.planning = true
        await holds(false, "分工")
    }

    // MARK: 菜单

    func testTapOpensOnLift() {
        var p = Touch(at: .zero)
        XCTAssertEqual(p.move(to: .init(x: 3, y: 2)), .none)
        XCTAssertEqual(p.lift(at: .init(x: 3, y: 2)), .open)
        XCTAssertEqual(p.lift(at: .zero), .none, "一次按压只算一回")
    }
    func testSlidingFirstIsScrolling() {
        for end in [CGPoint(x: -9, y: 0), .init(x: 9, y: 0), .init(x: 0, y: 9)] {
            var p = Touch(at: .zero)
            XCTAssertEqual(p.move(to: .init(x: 8, y: 0)), .none, "没超过 8 点还不算")
            XCTAssertEqual(p.move(to: end), .scroll)
            XCTAssertEqual(p.wait(), .none, "已经在滚，按够时间也不开")
            XCTAssertEqual(p.move(to: .zero), .none)
            XCTAssertEqual(p.lift(at: .zero), .none)
        }
        var quick = Touch(at: .zero)
        XCTAssertEqual(quick.lift(at: .init(x: 40, y: 0)), .scroll, "一下甩开，中间没报位置")
    }
    func testHoldThenSlidePicks() {
        XCTAssertEqual(Touch.hold, 0.2)
        var p = Touch(at: .zero)
        XCTAssertEqual(p.wait(), .open)
        XCTAssertEqual(p.move(to: .init(x: 0, y: -10)), .none, "手抖不算选")
        XCTAssertEqual(p.move(to: .init(x: 0, y: -60)), .slide)
        XCTAssertEqual(p.lift(at: .init(x: 0, y: -60)), .pick)
    }
    func testHoldThenLiftKeepsMenu() {
        var p = Touch(at: .zero)
        XCTAssertEqual(p.wait(), .open)
        XCTAssertEqual(p.wait(), .none)
        XCTAssertEqual(p.lift(at: .init(x: 2, y: 2)), .none)
    }

    // MARK: 搜索

    private func hit(_ id: String) -> SearchResults.Hit {
        try! JSONDecoder().decode(SearchResults.self, from: Data(#"{"hits":[{"talk":"\#(id)","item":"i","text":"字","who":"codex","at":1}],"more":false,"talks":1}"#.utf8)).hits[0]
    }
    private func rest(_ ms: Int = 90) async { try? await Task.sleep(for: .milliseconds(ms)) }

    func testSearchWaitsForAPause() async {
        let f = Finder(pause: .milliseconds(40))
        var asked = [String]()
        for q in ["天", "天气", "天气卡"] { f.query = q; f.look { q, answer in asked.append(q); answer([]) } }
        XCTAssertEqual(asked, [], "字还在打，先不问")
        XCTAssertEqual(f.note(found: false), .searching, "还没问就不能说没有")
        await rest()
        XCTAssertEqual(asked, ["天气卡"])
        XCTAssertEqual(f.note(found: false), .nothing)
        XCTAssertNil(f.note(found: true))
    }
    func testOldResultsStayWhileWaiting() async {
        let f = Finder(pause: .milliseconds(20))
        f.query = "天"; f.look { _, answer in answer([self.hit("a")]) }
        await rest()
        XCTAssertEqual(f.hits.map(\.talk), ["a"])
        var late: ((Finder.Hits?) -> Void)?
        f.query = "天气"; f.look { _, answer in late = answer }
        await rest()
        XCTAssertTrue(f.pending)
        XCTAssertEqual(f.hits.map(\.talk), ["a"], "等的时候旧结果不清")
        // 上一个词这时才答，不能盖掉后面的
        let stale = late
        f.query = "天气卡"; f.look { _, answer in late = answer }
        await rest()
        stale?([hit("old")])
        XCTAssertTrue(f.pending)
        XCTAssertEqual(f.hits.map(\.talk), ["a"])
        late?([hit("b")])
        XCTAssertFalse(f.pending)
        XCTAssertEqual(f.hits.map(\.talk), ["b"])
    }
    func testClearingStopsTheSearch() async {
        let f = Finder(pause: .milliseconds(20))
        var asked = 0
        f.query = "天"; f.look { _, _ in asked += 1 }
        f.query = "  "; f.look { _, _ in asked += 1 }
        await rest()
        XCTAssertEqual(asked, 0)
        XCTAssertFalse(f.pending)
    }
    func testFailureIsNotNothing() async {
        let f = Finder(pause: .milliseconds(20))
        f.query = "天"; f.look { _, answer in answer(nil) }
        await rest()
        XCTAssertEqual(f.note(found: false), .failed)
        // 同一个词再按一次搜索就重试
        f.look(now: true) { _, answer in answer([self.hit("a")]) }
        await rest()
        XCTAssertFalse(f.failed)
        XCTAssertEqual(f.hits.count, 1)
    }
}

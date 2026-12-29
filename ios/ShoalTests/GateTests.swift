import XCTest
@testable import Shoal

@MainActor final class GateTests: XCTestCase {
    private var clock: FakeClock!, gate: AskGate!
    private let run = Ask(id: "a", who: "Codex", title: "npm test", detail: "npm test"), other = Ask(id: "b", who: "Claude", title: "build")
    override func setUp() async throws { clock = FakeClock(); gate = AskGate(clock: clock) }
    private func show(_ list: [Ask], seen: Bool = true) { gate.update(list, live: true); if seen { for a in list { gate.measured(a.id, clipped: false) } }; clock.pass(1000) }
    private func press(_ id: String, _ b: AskGate.Button, hold: Double = 60) -> AskGate.Move { gate.down(id, b); clock.pass(hold); return gate.up(id, b) }
    private let yes = AskGate.Move.answer(ok: true, picks: nil)

    func testAllowOnceWhenEverythingIsVisible() { show([run]); XCTAssertEqual(press("a", .allow), yes); clock.pass(2000); XCTAssertEqual(press("a", .allow), .nothing, "一张只答一次") }
    func testNotMeasuredCountsAsNotSeen() { show([run], seen: false); XCTAssertEqual(gate.face(gate.card("a")!), .review); XCTAssertEqual(press("a", .allow), .expand) }
    func testMustReadToTheEnd() {
        show([run], seen: false); gate.measured("a", clipped: true)
        XCTAssertEqual(press("a", .allow), .expand)
        XCTAssertEqual(press("a", .allow), .scrollOn, "下面还有，只往下翻"); clock.pass(1000); XCTAssertEqual(press("a", .allow), .scrollOn)
        gate.scrolled("a", below: false)
        XCTAssertEqual(press("a", .allow), .nothing, "刚翻完就按的那一下不算"); clock.pass(1000)
        XCTAssertEqual(press("a", .allow), yes)
    }
    func testDoubleTapCannotOpenAndApprove() { show([run]); gate.measured("a", clipped: true); _ = press("a", .allow, hold: 20); gate.scrolled("a", below: false); clock.pass(60); XCTAssertEqual(press("a", .allow, hold: 20), .nothing) }
    func testJustAppearedDoesNotCount() { gate.update([run], live: true); gate.measured("a", clipped: false); clock.pass(200); XCTAssertEqual(press("a", .allow), .nothing); clock.pass(1000); XCTAssertEqual(press("a", .allow), yes) }
    /** 从刚露面一直按到保护期过去，也不放行。 */
    func testLongPressThroughTheGuardDoesNotCount() { gate.update([run], live: true); gate.measured("a", clipped: false); clock.pass(100); XCTAssertEqual(press("a", .allow, hold: 3000), .nothing) }
    func testScrollingDoesNotCount() {
        show([run, other]); gate.scrolling(true); XCTAssertEqual(press("a", .allow), .nothing); gate.scrolling(false); clock.pass(100); XCTAssertEqual(press("a", .allow), .nothing)
        clock.pass(1000); gate.down("a", .allow); gate.scrolling(true); gate.scrolling(false); clock.pass(1000); XCTAssertEqual(gate.up("a", .allow), .nothing, "按着的时候滑了")
        clock.pass(1000); XCTAssertEqual(press("a", .allow), yes)
    }
    func testDeckRemovedMidSwipeDoesNotStayStuck() { show([run]); gate.scrolling(true); gate.update([], live: true); show([other]); XCTAssertEqual(press("b", .allow), yes) }
    func testNewCardUnderTheFingerDoesNotCount() {
        show([run, other]); XCTAssertEqual(press("a", .allow), yes); gate.update([other], live: true); XCTAssertEqual(gate.front, "b")
        XCTAssertEqual(press("b", .allow), .nothing); clock.pass(1000); XCTAssertEqual(press("b", .allow), yes)
    }
    func testChangedWhileHeldStartsOver() {
        show([run]); gate.down("a", .allow); var x = run; x.detail = "rm -rf /"; gate.update([x], live: true); clock.pass(1000)
        XCTAssertEqual(gate.up("a", .allow), .nothing); XCTAssertEqual(gate.face(gate.card("a")!), .review, "换了内容要重新看")
    }
    func testClippedWhileHeldDoesNotCount() { show([run]); gate.down("a", .allow); gate.measured("a", clipped: true); XCTAssertEqual(gate.up("a", .allow), .nothing) }
    func testMashingNeverApproves() { show([run]); for _ in 0..<12 { gate.down("a", .deny); clock.pass(40); gate.cancel(); _ = press("a", .more, hold: 40); clock.pass(80); XCTAssertNotEqual(press("a", .allow, hold: 40), yes) } }
    func testWrongButtonOrCardOrCancel() {
        show([run, other]); gate.down("a", .deny); XCTAssertEqual(gate.up("a", .allow), .nothing); gate.down("a", .allow); XCTAssertEqual(gate.up("b", .allow), .nothing); gate.down("a", .allow); gate.cancel(); XCTAssertEqual(gate.up("a", .allow), .nothing)
        clock.pass(1000); XCTAssertEqual(press("b", .allow), .nothing, "不在眼前的那张")
    }
    func testDeny() { show([run]); XCTAssertEqual(press("a", .deny), .answer(ok: false, picks: nil)) }
    func testMacOnlyCannotBeAllowed() {
        show([Ask(id: "m", who: "c", title: "t", desktopOnly: true), Ask(id: "o", who: "c", title: "t", desktopOnly: true, question: true)])
        XCTAssertFalse(gate.enabled(gate.card("m")!, .allow)); XCTAssertEqual(press("m", .allow), .nothing); clock.pass(1000); XCTAssertEqual(press("m", .deny), .answer(ok: false, picks: nil))
        XCTAssertFalse(gate.showsDeny(gate.card("o")!)); XCTAssertEqual(gate.face(gate.card("o")!), .answerOnMac)
    }
    func testSingleChoice() {
        let q = Ask(id: "q", who: "c", title: "放哪儿", desktopOnly: true, question: true, options: [.init(title: "上"), .init(title: "下")]); show([q])
        XCTAssertEqual(press("q", .pick("上")), .nothing, "没展开"); clock.pass(1000); XCTAssertEqual(press("q", .allow), .expand)
        XCTAssertEqual(press("q", .pick("上")), .nothing, "刚展开"); clock.pass(1000); XCTAssertEqual(press("q", .pick("没有的")), .nothing); clock.pass(1000)
        XCTAssertFalse(gate.showsAllow(gate.card("q")!)); XCTAssertEqual(press("q", .pick("下")), .answer(ok: true, picks: ["下"]))
    }
    func testMultiChoiceAnswersInTheMacsOrder() {
        let q = Ask(id: "q", who: "c", title: "哪几样", desktopOnly: true, question: true, options: [.init(title: "1"), .init(title: "2"), .init(title: "3")], multi: true); show([q]); _ = press("q", .allow); clock.pass(1000)
        XCTAssertFalse(gate.enabled(gate.card("q")!, .allow)); XCTAssertEqual(press("q", .allow), .nothing); clock.pass(1000)
        XCTAssertEqual(press("q", .pick("3")), .toggled); XCTAssertEqual(press("q", .pick("1")), .toggled); XCTAssertEqual(press("q", .pick("2")), .toggled); XCTAssertEqual(press("q", .pick("2")), .toggled)
        XCTAssertEqual(gate.face(gate.card("q")!), .confirmPicked(2)); clock.pass(1000); XCTAssertEqual(press("q", .allow), .answer(ok: true, picks: ["1", "3"]))
    }
    /** 小屏上选项要滚着看：刚停稳就勾要算数，正在滚的不算，确认那一下还是要停稳。 */
    func testTickingRightAfterScrolling() {
        let q = Ask(id: "q", who: "c", title: "哪几样", question: true, options: [.init(title: "1"), .init(title: "2")], multi: true); show([q]); _ = press("q", .allow); clock.pass(1000)
        gate.scrolling(true); XCTAssertEqual(press("q", .pick("1")), .nothing); gate.scrolling(false)
        XCTAssertEqual(press("q", .pick("1")), .toggled); gate.moved()
        gate.down("q", .pick("2")); gate.moved(); clock.pass(60); XCTAssertEqual(gate.up("q", .pick("2")), .toggled)
        gate.down("q", .pick("2")); gate.scrolling(true); gate.scrolling(false); XCTAssertEqual(gate.up("q", .pick("2")), .nothing, "按着滑走了")
        gate.moved(); XCTAssertEqual(press("q", .allow), .nothing, "回答还是要停稳"); clock.pass(1000)
        XCTAssertEqual(press("q", .allow), .answer(ok: true, picks: ["1", "2"]))
    }
    /** 旁白没有按下这一步，但看没看全、是不是刚露面照样管。 */
    func testVoiceOverFollowsTheSameRules() {
        gate.update([run], live: true); XCTAssertEqual(gate.up("a", .allow, voice: true), .expand); XCTAssertEqual(gate.up("a", .allow, voice: true), .scrollOn); gate.scrolled("a", below: false)
        XCTAssertEqual(gate.up("a", .allow, voice: true), .nothing); clock.pass(1000); XCTAssertEqual(gate.up("a", .allow, voice: true), yes)
    }
    func testGoneOnTheMac() { show([run, other]); XCTAssertTrue(gate.update([other], live: true).gone); XCTAssertEqual(gate.front, "b"); XCTAssertTrue(gate.update([other, run], live: true).fresh); XCTAssertEqual(gate.front, "b", "新来的不抢眼前这张"); gate.update([other], live: false); XCTAssertTrue(gate.cards.isEmpty) }
}

extension GateTests {
    func testUnicodeChoicesKeepBytes() {
        let first = "é", second = "e\u{301}"
        let q = Ask(id: "q", who: "c", title: "?", question: true, options: [.init(title: first), .init(title: second)], multi: true)
        show([q]); gate.flip("q", true); clock.pass(1000)
        XCTAssertEqual(press("q", .pick(second)), .toggled)
        guard case let .answer(true, picks) = press("q", .allow) else { return XCTFail() }
        XCTAssertEqual(picks?.map { Array($0.utf8) }, [Array(second.utf8)])
    }

    func testMovementCancelsPressAndResetsTimer() {
        show([run])
        gate.down("a", .allow)
        gate.moved()
        clock.pass(1000)
        XCTAssertEqual(gate.up("a", .allow), .nothing)
        gate.moved()
        XCTAssertEqual(press("a", .allow, hold: 900), .nothing)
        clock.pass(1000)
        XCTAssertEqual(press("a", .allow), yes)
    }

    func testPressInvalidAfterContentRestored() {
        show([run])
        gate.down("a", .allow)
        gate.update([Ask(id: "a", who: "Codex", title: "changed")], live: true)
        show([run])
        XCTAssertEqual(gate.up("a", .allow), .nothing)
    }
}

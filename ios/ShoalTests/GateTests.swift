import XCTest
@testable import Shoal

@MainActor final class GateTests: XCTestCase {
    private var clock: FakeClock!, gate: AskGate!
    private let run = Ask(id: "a", who: "Codex", title: "npm test", detail: "npm test"), other = Ask(id: "b", who: "Claude", title: "build")
    override func setUp() async throws { clock = FakeClock(); gate = AskGate(clock: clock) }
    private func show(_ list: [Ask], seen: Bool = true) { gate.update(list, live: true); if seen { for a in list { gate.measured(a.id, clipped: false) } }; clock.pass(1000) }
    private func press(_ id: String, _ b: AskGate.Button, hold: Double = 60) -> AskGate.Move { gate.down(id, b); clock.pass(hold)
        let move = gate.up(id,b)
        if case let .answer(ok,_) = move { gate.card(id)?.delivery.record(ok,at:clock.now,sent:true) }
        return move
    }
    private let yes = AskGate.Move.answer(ok: true, picks: nil)

    func testAllowOnceWhenEverythingIsVisible() { show([run]); XCTAssertEqual(press("a", .allow), yes); clock.pass(2000); XCTAssertEqual(press("a", .allow), .nothing, "一张只答一次") }
    func testUnmeasuredCanApprove() { show([run],seen:false); XCTAssertEqual(press("a",.allow),yes) }
    func testLongCommandOneTap() {
        show([run],seen:false)
        gate.measured("a",clipped:true)
        XCTAssertEqual(press("a",.allow),yes)
    }
    func testRememberExpansionOnlyInThisTalk() {
        var a = run, b = other
        a.talk = "one"; b.talk = "two"
        show([a,b]); gate.flip("a",true)
        XCTAssertFalse(gate.prefersExpanded(b))
        b.talk = "one"
        gate.update([b],live:true); gate.measured("b",clipped:true)
        XCTAssertEqual(gate.card("b")?.open,true)
        gate.flip("b",false); XCTAssertFalse(gate.prefersExpanded(a))
    }
    func testDoubleTapCannotOpenAndApprove() { show([run]); gate.measured("a", clipped: true); _ = press("a", .more, hold: 20); gate.scrolled("a", below: false); clock.pass(60); XCTAssertEqual(press("a", .allow, hold: 20), .nothing) }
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
        XCTAssertEqual(gate.up("a", .allow), .nothing); XCTAssertEqual(gate.face(gate.card("a")!), .allow, "换内容只取消旧手势")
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
    /** 旁白没有按下这一步，刚露面照样不算。 */
    func testVoiceOverFollowsTheSameRules() {
        gate.update([run], live: true)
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

extension GateTests {
    func testApprovalSequence() {
        for i in 0..<20 {
            let id="a"+String(i)
            let a=Ask(id:id,who:"Codex",title:String(repeating:"x",count:60)+String(i),talk:"one")
            gate.update([a],live:true)
            gate.measured(id,clipped:false)
            clock.pass(180)
            XCTAssertEqual(press(id,.allow,hold:30),.nothing)
            gate.update([a,other],live:true)
            gate.reveal()
            clock.pass(190)
            XCTAssertEqual(press(id,.allow,hold:30),yes)
            XCTAssertEqual(gate.card(id)?.number,i+1)
            if i>0 { XCTAssertTrue(gate.card(id)?.preview.hasPrefix("…")==true) }
            clock.pass(4570)
        }
    }
    func testScopeCannotFollowNewCard() {
        var a=run
        a.area="Weather"
        show([a,other])
        gate.down("a",.keep("talk"))
        gate.update([other],live:true)
        clock.pass(500)
        XCTAssertEqual(gate.up("b",.keep("talk")),.nothing)
        XCTAssertEqual(press("b",.keep("always")),.nothing)
    }
    func testDroppedAnswer() {
        show([run])
        XCTAssertEqual(press("a",.allow),yes)
        let sent=gate.card("a")!.sentAt
        clock.pass(3000)
        gate.timeout("a",sentAt:sent)
        XCTAssertTrue(gate.card("a")!.failed)
        XCTAssertEqual(press("a",.allow),yes)
        gate.timeout("a",sentAt:sent)
        XCTAssertEqual(press("a",.allow),.nothing)
    }
}

extension GateTests {
    func testScopeFollowsConversation() {
        let m=AppModel(demo:Demo(.asks,water:"abyss"))
        let p=Pocket(m)
        m.approvalTalk=p.approvalID
        XCTAssertEqual(m.gate.cards.map(\.ask.talk),["t1"])
        let ask=m.snap.asks.first { $0.talk=="t2" }!
        p.approve(ask)
        XCTAssertEqual(p.approvalID,"t2")
        XCTAssertEqual(m.gate.front,ask.id)
        for page in [1,-1] {
            p.page=page
            m.approvalTalk=p.approvalID
            XCTAssertTrue(m.gate.cards.isEmpty)
        }
    }
}

extension GateTests {
    func testTargetWithTask() {
        let target = "天气小站（工作/天气）"
        let a = Ask(id:"a", who:"Codex", title:"build", task:"打包", area:target)
        XCTAssertTrue(a.heading?.contains(target) == true)
    }

    func testPreviewKeepsAllLines() {
        let prefix = String(repeating:"echo hello\n", count:18)
        for id in ["a","b"] {
            gate.update([Ask(id:id, who:"Codex", title:prefix+id)],live:true)
            XCTAssertEqual(gate.card(id)?.preview, prefix+id)
        }
    }
}

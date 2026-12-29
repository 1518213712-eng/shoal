import SwiftUI
import XCTest
@testable import Shoal

@MainActor final class StepsTests: XCTestCase {
    private var old = ""
    override func setUp() async throws { old = Language.shared.code; Language.shared.code = "zh" }
    override func tearDown() async throws { Language.shared.code = old }

    private func step(_ id: String, _ verb: DeskStep.Verb, _ what: String = "a.ts", ok: Bool? = true, out: String? = nil) -> DeskStep {
        DeskStep(id: id, at: 1, verb: verb, what: what, ok: ok, out: out)
    }
    private func talk(_ state: DeskTalk.State, jobs: [Work] = [], since: Double = 100) -> DeskTalk {
        DeskTalk(id: "t", project: "p", title: "T", face: "claude", boss: "Claude", who: "claude", perm: .ask, state: state, since: since, jobs: jobs)
    }
    private func work(_ state: TalkState = .work, hold: DeskTalk.Wait? = nil, why: Reason? = nil, trail: Work.Trail? = nil) -> Work {
        Work(id: "j", who: "codex", face: "openai", name: "Codex", title: "X", state: state, trail: trail, why: why, hold: hold)
    }

    func testSummaryOrderIconAndFailures() {
        var list = [step("1", .tool), step("2", .web), step("3", .search), step("4", .run, ok: false), step("5", .run), step("6", .think, "")]
        list += (0..<5).map { step("e\($0)", .edit, ok: $0 != 0) } + (0..<3).map { step("r\($0)", .read) }
        let all = StepSummary(list)
        XCTAssertEqual(all.text, "思考 · 读 3 个文件 · 改 5 个文件 · 运行 2 条命令 · 搜索 1 次 · 查网页 1 次 · 调用 1 个工具")
        XCTAssertEqual(all.icon, "edit")
        XCTAssertEqual(all.failed, 2)
        XCTAssertEqual(counted("{n} 步失败", all.failed), "2 步失败")
        // 一样多：读排在前面；思考再多一样时也让给动手的。
        XCTAssertEqual(StepSummary([step("1", .run), step("2", .read)]).icon, "file")
        XCTAssertEqual(StepSummary([step("1", .think), step("2", .tool)]).icon, "gear")
        XCTAssertEqual(StepSummary([step("1", .think), step("2", .think), step("3", .run)]).icon, "more")
        XCTAssertEqual(StepSummary([step("1", .search)]), StepSummary([step("2", .search)]))
        Language.shared.code = "en"
        XCTAssertEqual(counted("{n} 步失败", 1), "1 step failed")
        XCTAssertEqual(StepSummary([step("1", .edit), step("2", .read), step("3", .edit)]).text, "Read 1 file · Edited 2 files")
    }
    func testLines() {
        XCTAssertEqual([DeskStep.Verb.read, .edit, .run, .search, .web, .think, .tool].map(\.title), ["读取", "修改", "运行", "搜索", "查询", "思考", "调用"])
        XCTAssertEqual(step("1", .read, "src/a.ts").line, "读取 src/a.ts")
        XCTAssertEqual(step("1", .edit, "首页").line, "修改首页")
        XCTAssertEqual(step("1", .think, "").line, "思考")
        XCTAssertEqual(step("1", .run, ok: nil).outcome, "正在做")
        XCTAssertEqual(step("1", .run, ok: false).outcome, "此步骤失败")
    }
    func testFolds() {
        let folds = Folds()
        let good = step("g", .run, out: "ok"), bad = step("b", .run, ok: false, out: "ERROR"), quiet = step("q", .read), mute = step("m", .run, ok: false)
        XCTAssertFalse(folds.isOpen("group"))
        XCTAssertFalse(folds.isOpen(good))
        XCTAssertTrue(folds.isOpen(bad))
        // 没有输出的点不开，失败了也一样。
        XCTAssertNil(quiet.output); XCTAssertFalse(folds.isOpen(quiet)); XCTAssertFalse(folds.isOpen(mute))
        XCTAssertNil(step("t", .think, "", out: "想一想").output)
        XCTAssertEqual(step("t", .think, "", out: " 想一想\n").thought, "想一想")
        XCTAssertNil(step("t", .think, "", out: " \n").thought)
        folds.toggle(good); folds.toggle(bad)
        XCTAssertTrue(folds.isOpen(good)); XCTAssertFalse(folds.isOpen(bad))
        XCTAssertTrue(folds.moving)
        // 推送换了这一步的内容，人展开的还开着。
        var next = good; next.out = "ok\nok"
        XCTAssertTrue(folds.isOpen(next))
        // 跑着的时候没动过，失败了就自己开。
        var running = step("r", .run, ok: nil, out: "…")
        XCTAssertFalse(folds.isOpen(running))
        running.ok = false
        XCTAssertTrue(folds.isOpen(running))
        XCTAssertFalse(Output.long("一行")); XCTAssertTrue(Output.long(String(repeating: "x", count: 4000)))
        XCTAssertTrue(Output.long(String(repeating: "x\n", count: 14))); XCTAssertFalse(Output.long(String(repeating: "x\n", count: 12)))
    }
    func testLiveShowsLastFour() {
        let list = (0..<8).map { step(String($0), .read, ok: $0 == 7 ? nil : true) }
        XCTAssertEqual(LiveSteps.shown(list, all: false).map(\.id), ["4", "5", "6", "7"])
        XCTAssertEqual(LiveSteps.shown(list, all: true).count, 8)
        XCTAssertEqual(LiveSteps.shown(Array(list.prefix(3)), all: false).count, 3)
        XCTAssertEqual(counted("前面还有 {n} 步", list.count - 4), "前面还有 4 步")
        let items = [DeskItem(id: "a", at: 50, t: .steps, list: list), DeskItem(id: "b", at: 120, t: .steps, list: list), DeskItem(id: "c", at: 130, t: .say, text: "x")]
        XCTAssertEqual(Flow(items, talk: talk(.work), members: []).active, "b")
        XCTAssertEqual(Flow(items, talk: talk(.ask), members: []).active, "b")
        XCTAssertNil(Flow(items, talk: talk(.done), members: []).active)
        XCTAssertNil(Flow(items, talk: talk(.hold), members: []).active)
        XCTAssertNil(Flow(items, talk: talk(.work, since: 125), members: []).active)
        // 看一件活时看这件活自己，总控还在忙不算。
        XCTAssertNil(Flow(items, talk: talk(.work), members: [], job: work(.done)).active)
        XCTAssertEqual(Flow(items, talk: talk(.done), members: [], job: work(.work)).active, "b")
    }
    /** 来一步，只有那一组要重画；那一组里也只有变了的那一行。 */
    func testStepPushTouchesOneRow() throws {
        let p = Pocket(AppModel(store: MemoryStore(), available: { false }))
        let list = [step("1", .read), step("2", .run, ok: nil)]
        var recent = Recent(desk: nil, thread: "t", items: [
            DeskItem(id: "me", at: 101, t: .me, text: "x"), DeskItem(id: "old", at: 102, t: .steps, list: [step("0", .edit)]),
            DeskItem(id: "say", at: 103, t: .say, text: "y"), DeskItem(id: "now", at: 104, t: .steps, list: list)])
        func rows(_ job: Work, _ now: String) -> [Message] {
            var t = talk(.work, jobs: [job]); t.now = now; t.used = now.count
            let flow = Flow(recent.items, talk: t, members: [])
            return flow.items.map { Message(p: p, item: $0, flow: flow) }
        }
        let before = rows(work(), "读取 a")
        let push = try JSONDecoder().decode(DeskPush.self, from: Data(encode(
            ["t": "step", "thread": "t", "id": "now", "step": ["id": "2", "at": 1, "verb": "run", "what": "a.ts", "ok": true]])))
        recent.apply(push)
        var job = work(); job.now = "运行 b"
        let after = rows(job, "运行 a.ts")
        XCTAssertEqual(zip(before, after).filter { $0 != $1 }.map { $0.1.item.id }, ["now"])
        let folds = Folds(), next = try XCTUnwrap(recent.items.last?.list)
        XCTAssertEqual(zip(list, next).map { StepRow(step: $0, folds: folds) == StepRow(step: $1, folds: folds) }, [true, false])
    }

    func testMoveOnlyWhileHeldAndOnce() throws {
        let model = AppModel(store: MemoryStore(), available: { false }), p = Pocket(model), link = model.client.desk
        var calls = [JSON]()
        link.send = { data in
            let m = try! JSONSerialization.jsonObject(with: data) as! JSON
            if m["do"] as? String == "talk.move" { calls.append(m) }
            return true
        }
        link.start([.desk], language: "zh")
        let held = work(hold: .init(until: 5))
        XCTAssertFalse(p.canMove(held))
        model.snap.can = [.desk]
        XCTAssertTrue(p.canMove(held)); XCTAssertTrue(p.canMove(work(hold: .init())))
        for other in [work(), work(.ask), work(.done), work(.cut, why: .quota), work(.unknown, hold: .init())] {
            XCTAssertFalse(p.canMove(other))
            p.move(other, in: "t")
        }
        XCTAssertTrue(calls.isEmpty)
        p.move(held, in: "t"); p.move(held, in: "t")
        XCTAssertEqual(calls.count, 1)
        XCTAssertEqual(calls[0]["arg"] as? [String: String], ["talk": "t", "job": "j"])
        XCTAssertTrue(p.moving.contains("j"))
        link.receive(Data(encode(["t": "back", "n": calls[0]["n"]!, "ok": false, "error": "没有别的成员"])))
        XCTAssertFalse(p.moving.contains("j")); XCTAssertEqual(p.failure, "没有别的成员")
        p.move(held, in: "t")
        XCTAssertEqual(calls.count, 2)
        link.receive(Data(encode(["t": "back", "n": calls[1]["n"]!, "ok": true, "data": [:] as JSON])))
        XCTAssertTrue(p.moving.isEmpty)
        // 额度恢复了：对话里那份先变，按钮跟着没了，航迹还在。
        let trail = Work.Trail(every: 1, n: "9", k: 1, at: 1)
        let now = work(hold: .init(), trail: trail).fresh(in: talk(.work, jobs: [work()]))
        XCTAssertFalse(p.canMove(now)); XCTAssertEqual(now.trail, trail)
        XCTAssertTrue(p.canMove(held.fresh(in: nil)))
    }
    /** 老版电脑不说原因、不说在等额度。 */
    func testOldComputerJobs() throws {
        func decode(_ state: String) throws -> Work {
            try JSONDecoder().decode(Work.self, from: Data(encode(["id": "j", "who": "a", "face": "claude", "name": "A", "title": "X", "state": state])))
        }
        XCTAssertEqual(try decode("cut").status, "断了")
        XCTAssertTrue(try decode("work").running)
        XCTAssertNil(try decode("future").status)
        XCTAssertEqual(work(.cut, why: .you).status, "已手动停止")
        XCTAssertEqual(work(hold: .init()).status, "等待额度恢复")
    }

    func testGoneFileOffersNothing() {
        XCTAssertTrue(FileReader.gone("文件已经不在了"))
        XCTAssertTrue(FileReader.gone("This file is no longer there."))
        for text in [nil, "这种文件手机上看不了，可以存到手机", "This file can’t be previewed here. You can save it instead.", "无法读取文件"] {
            XCTAssertFalse(FileReader.gone(text))
        }
    }
    func testPrompts() {
        let model = AppModel(demo: Demo(.compose, water: "abyss"), store: MemoryStore(), available: { false }), p = Pocket(model)
        XCTAssertEqual(p.prompt, "补充要求，或调整方向…")
        p.select("t4")
        XCTAssertEqual(p.prompt, "接着说…")
        p.select("t6")
        XCTAssertEqual(p.talk?.state, .cut); XCTAssertEqual(p.prompt, "接着说…")
        p.select(nil)
        XCTAssertEqual(p.prompt, "向 Claude 描述你的任务")
        p.demo?.desk?.members = []
        XCTAssertEqual(p.prompt, "说点什么")
        let long = "补充要求，或调整方向…"
        XCTAssertEqual(Composer.prompt(long, room: 0, .large), long)
        XCTAssertEqual(Composer.prompt(long, room: 260, .large), long)
        XCTAssertEqual(Composer.prompt(long, room: 120, .large), "说点什么")
        XCTAssertEqual(Composer.prompt(long, room: 260, .accessibility5), "说点什么")
        Language.shared.code = "en"
        XCTAssertEqual(p.prompt, "Message")
        XCTAssertEqual(Composer.prompt("Add a detail or change direction…", room: 120, .large), "Message")
    }
    func testNothingFound() {
        let p = Pocket(AppModel(store: MemoryStore(), available: { false }))
        p.hit = .init(talk: "t", item: "x", at: 1, who: "a", text: "b")
        p.lost()
        XCTAssertNil(p.hit); XCTAssertEqual(p.failure, "没翻到那一条，可能太靠前了")
        XCTAssertEqual(Recent(items: [DeskItem(id: "a", at: 1, t: .say)]).find("x"), .absent)
    }

    // MARK: 一直在动的小记号

    private func onScreen(_ v: Beating) throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let w = UIWindow(windowScene: scene)
        w.rootViewController = UIViewController()
        v.frame = CGRect(x: 40, y: 200, width: 22, height: 22)
        w.rootViewController!.view.addSubview(v)
        w.isHidden = false
        w.layoutIfNeeded()
        return w
    }
    func testBreathMatchesDesktopAndNeverJumps() async throws {
        let v = BreathView(), l = v.picture.layer
        v.show("face-claude", white: false)
        v.set(true)
        XCTAssertFalse(v.moving, "不在屏幕上不动")
        let w = try onScreen(v)
        XCTAssertTrue(v.moving)
        let a = try XCTUnwrap(l.animation(forKey: "opacity") as? CAKeyframeAnimation), b = try XCTUnwrap(l.animation(forKey: "transform.scale") as? CAKeyframeAnimation)
        XCTAssertEqual(a.values as? [Double], [1, 0.55, 1])
        XCTAssertEqual(b.values as? [Double], [1, 0.92, 1])
        XCTAssertEqual(a.duration, 1.6)
        XCTAssertEqual(a.repeatCount, .infinity)
        XCTAssertFalse(a.isRemovedOnCompletion, "切到后台再回来还在动")
        try await Task.sleep(for: .milliseconds(700))
        let dim = try XCTUnwrap(l.presentation()).opacity
        XCTAssertLessThan(dim, 0.8)
        v.set(false)
        XCTAssertNil(l.animation(forKey: "opacity"))
        let back = try XCTUnwrap(l.animation(forKey: "opacity.rest") as? CABasicAnimation)
        XCTAssertEqual(try XCTUnwrap(back.fromValue as? Double), Double(dim), accuracy: 0.08, "停在哪儿就从哪儿回来")
        // 还没回到原样又忙起来：等它走完再起步
        v.set(true)
        let again = try XCTUnwrap(l.animation(forKey: "opacity"))
        XCTAssertGreaterThan(again.beginTime, l.convertTime(CACurrentMediaTime(), from: nil))
        v.removeFromSuperview()
        XCTAssertFalse(v.moving)
        XCTAssertNil(l.animation(forKey: "opacity"))
        w.isHidden = true
    }
    func testMarksKeepDesktopRhythm() throws {
        XCTAssertFalse(Beating.allowed(true, saving: true), "低电量模式不动")
        XCTAssertTrue(Beating.allowed(true, saving: false))
        XCTAssertEqual([nil, 0, 1, 2, 3].map { BreathView.delay($0) }, [0, 0.8, 1.15, 1.5, 0.25])
        for (kind, every, count) in [(Mote.Kind.work, 1.4, 3), (.spin, 1.2, 2), (.march, 1.2, 6), (.think, 1.2, 3), (.cell, 1.2, 1), (.caret, 1, 1)] {
            let v = StencilView(kind), w = try onScreen(v)
            func all() -> [CAKeyframeAnimation] {
                func walk(_ l: CALayer) -> [CAKeyframeAnimation] { (l.animationKeys() ?? []).compactMap { l.animation(forKey: $0) as? CAKeyframeAnimation } + (l.sublayers ?? []).flatMap(walk) }
                return walk(v.layer)
            }
            XCTAssertEqual(v.parts.count, count)
            XCTAssertTrue(all().isEmpty, "没在做的不动")
            v.set(true)
            XCTAssertFalse(all().isEmpty)
            XCTAssertTrue(all().allSatisfy { $0.duration == every && $0.keyTimes?.last == 1 && $0.values?.count == ($0.calculationMode == .discrete ? $0.keyTimes!.count - 1 : $0.keyTimes!.count) }, "\(kind)")
            v.set(false)
            XCTAssertTrue(all().isEmpty)
            w.isHidden = true
        }
    }
    func testHomeSharkFilmLoops() throws {
        XCTAssertEqual(SwimView.count, 152)
        XCTAssertEqual(SwimView.beats, 8)
        let first = try XCTUnwrap(SwimView.frame(0, 78, 50, 0x4186f5)), end = try XCTUnwrap(SwimView.frame(SwimView.count, 78, 50, 0x4186f5)), half = try XCTUnwrap(SwimView.frame(SwimView.count / 2, 78, 50, 0x4186f5))
        XCTAssertEqual(first.dataProvider?.data, end.dataProvider?.data, "游完一圈接回头一张")
        XCTAssertNotEqual(first.dataProvider?.data, half.dataProvider?.data)
    }
}

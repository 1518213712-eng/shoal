// 项目总览、选模型和分工。
import CryptoKit
import XCTest
@testable import Shoal

/** 一台假电脑：记下手机发来的每一句，回执由测试自己给，好停在「还没回来」那一刻看。 */
@MainActor private final class Mac {
    let m = AppModel(store: MemoryStore(), available: { false })
    lazy var p = Pocket(m)
    private(set) var calls = [JSON]()
    var talks: [String: JSON] = [:], order = ["a", "b", "c"], lanes: [JSON]?
    static let models: [JSON] = [
        ["id": "big", "name": "Big", "efforts": ["low", "medium", "high", "max"]],
        ["id": "mid", "name": "Mid", "efforts": ["low", "medium"]],
        ["id": "top", "name": "Top", "efforts": ["high", "max"]],
        ["id": "bare", "name": "Bare"],
    ]
    static let table: [JSON] = [
        ["id": "code", "name": "写代码", "hint": "改功能", "team": [["who": "claude", "model": "big", "effort": "high"], ["who": "openai"]]],
        ["id": "look", "name": "查资料", "team": [["who": "openai"]]],
    ]
    init(lanes: [JSON]? = Mac.table) {
        self.lanes = lanes
        for (id, project) in [("a", "p"), ("b", "q"), ("c", "p")] { talks[id] = Mac.row(id, project) }
        m.client.desk.send = { [weak self] data in
            if let call = try? JSONSerialization.jsonObject(with: data) as? JSON { self?.calls.append(call) }
            return true
        }
        m.client.desk.start([.desk, .files], language: "zh")
        back(desk)
    }
    static func row(_ id: String, _ project: String, _ more: JSON = [:]) -> JSON {
        var row: JSON = ["id": id, "project": project, "title": "对话 " + id, "face": "claude", "boss": "Claude", "who": "claude", "model": "big",
                         "effort": "high", "perm": "edits", "mode": "split", "state": "done", "since": 1000, "jobs": []]
        for (key, value) in more { row[key] = value }
        return row
    }
    var desk: JSON {
        var desk: JSON = ["sendId": true, "mac": ["name": "test", "os": "mac", "app": "test"], "lang": "zh", "night": false,
            "projects": [["id": "p", "name": "甲", "boss": "claude"], ["id": "q", "name": "乙", "boss": "openai"], ["id": "r", "name": "空的", "boss": "claude"]],
            "talks": order.compactMap { talks[$0] },
            "members": [["id": "claude", "name": "Claude", "face": "claude", "ready": true, "lead": true, "models": Mac.models],
                        ["id": "openai", "name": "Codex", "face": "openai", "ready": true, "lead": true, "models": Mac.models]]]
        desk["lanes"] = lanes
        return desk
    }
    func back(_ data: JSON = [:], to op: String? = nil, error: String? = nil) {
        guard let call = calls.last(where: { op == nil || $0["do"] as? String == op }) else { return XCTFail("没有这一句 \(op ?? "")") }
        var reply: JSON = ["t": "back", "n": call["n"]!, "ok": error == nil]
        if let error { reply["error"] = error } else { reply["data"] = data }
        m.client.desk.receive(Data(encode(reply)))
    }
    func page(_ id: String) { back(["items": [["id": "m" + id, "t": "say", "at": 1, "text": "正文 " + id]], "more": false], to: "desk.thread") }
    /** 电脑上那段变了，推过来，再照界面的办法跟上。 */
    func push(_ id: String, _ more: JSON) {
        let old = p.facing
        for (key, value) in more { talks[id]?[key] = value is NSNull ? nil : value }
        m.client.desk.receive(Data(encode(["t": "push", "p": ["t": "talk", "talk": talks[id]!]])))
        if old.spot == p.facing.spot, old.choice != p.facing.choice { p.follow(p.facing.choice) }
    }
    func last(_ op: String) -> JSON? { calls.last { $0["do"] as? String == op }?["arg"] as? JSON }
    func count(_ op: String) -> Int { calls.filter { $0["do"] as? String == op }.count }
    func model(_ id: String) -> Desktop.Member.Model { p.leader!.models.first { $0.id == id }! }
}

@MainActor final class OverviewTests: XCTestCase {
    // MARK: 总览

    func testWaitingCountMatchesWidget() throws {
        let mac = Mac(), m = mac.m
        let old = Language.shared.code
        defer { Language.shared.code = old }
        Language.shared.code = "zh"
        m.snap.phase = .live
        let busy = Ask(id:"a",who:"x",title:"build",talk:"a",busy:true)
        var next = Ask(id:"b",who:"x",title:"where",talk:"b",question:true,notice:"second")
        m.snap.asks = [busy,next]
        XCTAssertEqual(approvalCount(m.snap.asks),"1 条等你回答")
        let question = try XCTUnwrap(m.glance?.glance)
        XCTAssertEqual(question.ask,1)
        XCTAssertEqual(question.talk,"b")
        XCTAssertEqual(question.notice,"second")
        XCTAssertEqual(question.waiting(en:false),"条等你回答")
        next.question = false
        m.snap.asks = [busy,next]
        XCTAssertEqual(approvalCount(m.snap.asks),"1 条等你确认")
        XCTAssertEqual(m.glance?.glance.waiting(en:false),"条等你确认")
        next.busy = true
        m.snap.asks = [busy,next]
        XCTAssertEqual(approvalCount(m.snap.asks),"2 条正在处理")
        XCTAssertEqual(m.glance?.glance.ask,2)
        XCTAssertEqual(m.glance?.glance.waiting(en:false),"条正在处理")
    }

    func testProjectOpensOverviewNotAChat() throws {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        p.page = -1
        let asked = mac.count("desk.thread")
        p.open(project: "q")
        XCTAssertTrue(p.home); XCTAssertEqual(p.page, 0); XCTAssertNil(p.talk); XCTAssertEqual(p.currentProject?.id, "q")
        XCTAssertEqual(mac.count("desk.thread"), asked, "看总览不去取哪一段对话")
        // 底下那只输入框就是在这个项目里新开一段。
        p.draft = "做一件事"
        p.send(Light())
        let sent = try XCTUnwrap(mac.last("talk.send"))
        XCTAssertEqual(sent["to"] as? String, "new"); XCTAssertEqual(sent["project"] as? String, "q"); XCTAssertNil(sent["talk"])
        XCTAssertEqual(sent["boss"] as? String, "openai"); XCTAssertEqual(sent["mode"] as? String, "split"); XCTAssertNil(sent["lanes"])
        mac.back(["talk": "new1"], to: "talk.send")
        XCTAssertFalse(p.home); XCTAssertEqual(mac.last("desk.thread")?["id"] as? String, "new1"); XCTAssertEqual(p.draft, "")
        XCTAssertFalse(p.canSend, "新的那段还没到，这时再发会又开一段")
        p.select("b")
        XCTAssertFalse(p.home); XCTAssertEqual(p.talk?.id, "b")
        p.open(project: p.currentProject!.id)
        XCTAssertTrue(p.home); XCTAssertEqual(p.currentProject?.id, "q")
    }

    // MARK: 发送

    func testFailedSendKeepsTheWordsAndTheID() throws {
        let mac = Mac(), p = mac.p
        p.open(project: "r"); p.draft = "写点什么"; p.paths = ["a.txt"]
        p.send(Light())
        // 点下去气泡就在，人已经在新对话那一页看着它。
        XCTAssertFalse(p.home); XCTAssertTrue(p.fresh); XCTAssertEqual(p.draft, ""); XCTAssertEqual(p.paths, [])
        XCTAssertEqual(p.outgoing.map(\.text), ["写点什么"]); XCTAssertEqual(p.outgoing[0].stage, .going); XCTAssertTrue(p.sending)
        let sid = try XCTUnwrap(mac.last("talk.send")?["sid"] as? String)
        mac.back(to: "talk.send", error: "操作失败，请重试")
        XCTAssertEqual(p.outgoing.map(\.stage), [.failed]); XCTAssertEqual(p.failure, "", "不弹框"); XCTAssertFalse(p.sending)
        p.open(project: "r"); XCTAssertEqual(p.outgoing.count, 1, "回到总览也看得见"); p.select(nil)
        // 重发还是那个编号，电脑收过就不会再收一遍。
        p.resend(p.outgoing[0].id, Light()); p.resend(p.outgoing[0].id, Light())
        XCTAssertEqual(mac.count("talk.send"), 2, "正在发的不会再发一次")
        XCTAssertEqual(mac.last("talk.send")?["sid"] as? String, sid); XCTAssertEqual(mac.last("talk.send")?["text"] as? String, "写点什么")
        XCTAssertEqual(mac.last("talk.send")?["files"] as? [String], ["a.txt"])
        mac.back(to: "talk.send", error: "x")
        // 放回输入框，原样再发也还是它；改过字就是新的一句。
        p.draft = "后写的"; p.reclaim(p.outgoing[0].id)
        XCTAssertEqual(p.draft, "写点什么\n后写的"); XCTAssertEqual(p.paths, ["a.txt"]); XCTAssertEqual(p.outgoing, [])
        p.draft = "写点什么"; p.send(Light()); XCTAssertEqual(mac.last("talk.send")?["sid"] as? String, sid)
        mac.back(to: "talk.send", error: "x"); p.reclaim(p.outgoing[0].id)
        p.draft = "换了一句"; p.send(Light()); XCTAssertNotEqual(mac.last("talk.send")?["sid"] as? String, sid)
    }

    func testSentWordsGiveWayToTheRealOnes() throws {
        let mac = Mac(), p = mac.p, link = mac.m.client.desk
        mac.page("a"); p.settle()
        func said(_ id: String, _ text: String, _ sid: String? = nil, files: [String]? = nil) {
            var item: JSON = ["id": id, "t": "me", "at": 5, "text": text]
            item["sid"] = sid; item["files"] = files
            link.receive(Data(encode(["t": "push", "p": ["t": "item", "thread": "a", "item": item]])))
            p.tidy()
        }
        func sid() throws -> String { try XCTUnwrap(mac.last("talk.send")?["sid"] as? String) }
        said("old", "继续", "x-0123456789abcdef")
        p.draft = "继续"; p.send(Light())
        XCTAssertEqual(p.outgoing.count, 1, "以前说过一样的话，不算这一句到了")
        said("other", "继续", "y-0123456789abcdef"); XCTAssertEqual(p.outgoing.count, 1, "电脑上另发的一句一样的，也不算")
        // 推送比回话先到，不摆两个。
        said("new", "继续", try sid()); XCTAssertEqual(p.outgoing, [])
        mac.back(["talk": "a"], to: "talk.send"); p.tidy(); XCTAssertEqual(p.outbox, [])
        // 没等到回话、其实电脑收到了：对话里有它，就不再说没发出。
        p.draft = "继续"; p.send(Light()); let late = try sid(); mac.back(to: "talk.send", error: "x"); XCTAssertEqual(p.outgoing.count, 1)
        said("late", "继续", late); XCTAssertEqual(p.outbox, [])
        // 那个编号用过了。再说一样的话还拿它去发，会被电脑当成重发丢掉。
        p.draft = "继续"; p.send(Light()); XCTAssertNotEqual(try sid(), late); mac.back(["talk": "a"], to: "talk.send")
        said("last", "继续", try sid()); XCTAssertEqual(p.outbox, [])
    }

    /** 没发出的只有附件，或者字一样附件不一样：电脑上另发了一句，它不能跟着没了。 */
    func testUnsentIsNotMistakenForAnotherMessage() throws {
        for (text, other) in [("", "1-0123456789abcdef"), ("看看这个", "2-0123456789abcdef"), ("", nil), ("看看这个", nil)] as [(String, String?)] {
            let mac = Mac(), p = mac.p, link = mac.m.client.desk
            mac.page("a"); p.settle()
            func said(_ id: String, _ sid: String?) {
                var item: JSON = ["id": id, "t": "me", "at": 5, "text": text, "files": ["电脑上的.png"]]
                item["sid"] = sid
                link.receive(Data(encode(["t": "push", "p": ["t": "item", "thread": "a", "item": item]])))
                p.tidy()
            }
            p.draft = text; p.paths = ["手机上的.png"]; p.send(Light())
            let mine = try XCTUnwrap(mac.last("talk.send")?["sid"] as? String)
            mac.back(to: "talk.send", error: "x")
            said("theirs", other)
            XCTAssertEqual(p.outgoing.map(\.stage), [.failed]); XCTAssertEqual(p.outgoing.first?.files, ["手机上的.png"])
            // 重发还是那个编号，电脑收过也不会做两遍。
            p.resend(mine, Light()); XCTAssertEqual(mac.last("talk.send")?["sid"] as? String, mine)
            mac.back(["talk": "a"], to: "talk.send")
            // 老电脑不给编号：它回话说收到了的，后面有新来的一句就收掉。
            if other == nil { p.tidy(); XCTAssertEqual(p.outbox, []) }
            else { p.tidy(); XCTAssertEqual(p.outbox.count, 1); said("mine", mine); XCTAssertEqual(p.outbox, []) }
        }
    }

    // MARK: 附件

    private func picture() throws -> (url: URL, sum: String) {
        let data = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 40)).pngData { UIColor.red.setFill(); $0.fill(CGRect(x: 0, y: 0, width: 40, height: 40)) }
        let url = try staging("a.png")
        try data.write(to: url)
        return (url, SHA256.hash(data: data).hex)
    }
    /** 选的时候在哪一段，传完就放在哪一段，中间去了别处也一样。 */
    func testPicksStayWithTheirChat() async throws {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        func uploaded(_ n: Int, _ sum: String) async throws {
            for _ in 0..<100 where mac.count("desk.put") < n { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(mac.count("desk.put"), n)
            mac.back(["path": "/up/\(n).png", "sum": sum], to: "desk.put")
            for _ in 0..<100 where !mac.m.client.shelf.jobs.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        }
        let one = try picture()
        await p.attach(loading: [{ p.select("c"); mac.page("c"); return one.url }], for: p.choose())
        XCTAssertEqual(p.attaching.count, 0, "这一段里没有正在传的")
        try await uploaded(1, one.sum)
        XCTAssertEqual(p.talk?.id, "c"); XCTAssertEqual(p.paths, []); XCTAssertFalse(FileManager.default.fileExists(atPath: one.url.path))
        p.select("a"); mac.page("a"); XCTAssertEqual(p.paths, ["/up/1.png"]); XCTAssertNotNil(p.pictures["/up/1.png"])
        // 新开的一段发出去以后换了编号，归它的附件跟着过去。
        p.open(project: "r"); p.draft = "先说一句"; p.send(Light())
        let two = try picture()
        await p.attach(loading: [{ mac.back(["talk": "b"], to: "talk.send"); mac.page("b"); return two.url }], for: p.choose())
        XCTAssertEqual(p.attaching.count, 1)
        try await uploaded(2, two.sum)
        XCTAssertEqual(p.talk?.id, "b"); XCTAssertEqual(p.paths, ["/up/2.png"])
    }

    func testStopIsIgnoredRightAfterSending() async throws {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle(); p.draft = "x"; p.send(Light()); mac.back(["talk": "a"], to: "talk.send")
        mac.push("a", ["state": "work"])
        p.send(Light()); XCTAssertEqual(mac.count("talk.stop"), 0, "连点的那一下不算")
        try await Task.sleep(for: .seconds(Pocket.calm + 0.1))
        p.send(Light()); XCTAssertEqual(mac.count("talk.stop"), 1)
    }

    func testUnsentSurvivesTheAppBeingClosed() throws {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle(); p.draft = "在路上"; p.send(Light())
        let sid = try XCTUnwrap(mac.last("talk.send")?["sid"] as? String)
        let saved = try JSONDecoder().decode(Place.self, from: JSONEncoder().encode(p.place)), next = Pocket(mac.m)
        next.restore(saved)
        XCTAssertEqual(next.outgoing.map(\.stage), [.failed]); XCTAssertEqual(next.draft, "")
        next.resend(next.outgoing[0].id, Light()); XCTAssertEqual(mac.last("talk.send")?["sid"] as? String, sid)
        // 断着线点的当场就说没发出，不用等。
        mac.back(["talk": "a"], to: "talk.send"); mac.m.client.desk.disconnect()
        next.draft = "断着"; next.send(Light()); XCTAssertEqual(next.outgoing.last?.stage, .failed)
        // 隔一会儿再重发，权限和分工照那段现在的，不拨回去。
        mac.m.client.desk.start([.desk], language: "zh"); mac.talks["a"] = Mac.row("a", "p", ["perm": "plan", "mode": "solo"])
        mac.back(mac.desk, to: "desk.open"); mac.page("a")
        next.resend(next.outgoing.last!.id, Light())
        XCTAssertEqual(mac.last("talk.send")?["perm"] as? String, "plan"); XCTAssertEqual(mac.last("talk.send")?["mode"] as? String, "solo")
    }

    func testDraftFollowsToANewChat() {
        let mac = Mac(), p = mac.p
        mac.page("b"); p.select("b"); mac.page("b"); p.draft = "写了一半"; p.paths = ["a.txt"]
        p.renew()
        XCTAssertNil(p.talk); XCTAssertEqual(p.currentProject?.id, "q", "还在刚才那段的项目里"); XCTAssertEqual(p.draft, "写了一半"); XCTAssertEqual(p.paths, ["a.txt"])
        p.pick(leader: p.desk!.members[0]); p.divide(false)
        p.move(to: "r")
        XCTAssertEqual(p.currentProject?.id, "r"); XCTAssertEqual(p.draft, "写了一半"); XCTAssertEqual(p.leader?.id, "claude"); XCTAssertFalse(p.divided, "挑好的都带着"); XCTAssertFalse(p.home)
        p.send(Light()); XCTAssertEqual(mac.last("talk.send")?["project"] as? String, "r")
        // 等的时候又写的，跟着到新的那段里去。
        p.draft = "再补一句"; mac.back(["talk": "new1"], to: "talk.send")
        XCTAssertEqual(p.draft, "再补一句"); XCTAssertEqual(p.currentProject?.id, "r"); XCTAssertEqual(p.outgoing.map(\.stage), [.sent])
        p.select("b"); XCTAssertEqual(p.draft, "", "字已经带走了，不留两份")
    }

    func testArchiveCanBeUndone() {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        p.actions(p.talk).first { $0.name == T("归档") }!.run()
        XCTAssertNil(p.archived); mac.back(to: "talk.set"); XCTAssertEqual(p.archived, "a"); XCTAssertNil(p.talk)
        p.unarchive(); XCTAssertNil(p.archived)
        XCTAssertTrue(mac.last("talk.set")?["gone"] is NSNull); XCTAssertEqual(mac.last("talk.set")?["id"] as? String, "a")
        mac.back(to: "talk.set"); XCTAssertEqual(p.talk?.id, "a", "刚才开着的，撤销以后也回来")
    }

    func testOverviewSurvivesLeavingTheApp() throws {
        let mac = Mac(), p = mac.p
        p.open(project: "q"); p.draft = "写到一半"
        let saved = try JSONDecoder().decode(Place.self, from: JSONEncoder().encode(p.place))
        let next = Pocket(mac.m)
        next.restore(saved)
        XCTAssertTrue(next.home); XCTAssertEqual(next.currentProject?.id, "q"); XCTAssertEqual(next.draft, "写到一半")
        next.settle()
        XCTAssertEqual(next.draft, "写到一半")
        // 还没发第一句就调好的分工、选好的单独，重开也在。
        var plan = try XCTUnwrap(p.plan); plan.set([DeskSlot(who: "claude")], in: "look")
        p.apply(plan) { _ in }; p.divide(false)
        next.restore(try JSONDecoder().decode(Place.self, from: JSONEncoder().encode(p.place)))
        XCTAssertFalse(next.divided); XCTAssertEqual(next.plan?.lanes, plan.lanes); XCTAssertEqual(next.plan?.adjusted, true)
        // 上一版存的没有这一项，照旧回到对话。
        let old = try JSONDecoder().decode(Place.self, from: Data(#"{"page":0,"fresh":false,"drafts":{"a":"旧的"},"files":{}}"#.utf8))
        mac.page("a")
        next.restore(old)
        XCTAssertFalse(next.home); XCTAssertEqual(next.talk?.id, "a"); XCTAssertEqual(next.draft, "旧的")
        // 上一版新对话的草稿没写是哪个项目的，也不能丢。
        next.restore(Place(project: "q", fresh: true, drafts: ["": "没发的"]))
        XCTAssertEqual(next.draft, "没发的")
    }

    func testDigest() throws {
        let mac = Mac()
        let job: JSON = ["id": "j", "who": "openai", "face": "openai", "name": "Codex", "title": "活", "state": "ask"]
        for i in 0..<10 { mac.talks["r\(i)"] = Mac.row("r\(i)", "p", ["since": 10 + i]); mac.order.append("r\(i)") }
        mac.talks["a"] = Mac.row("a", "p", ["state": "ask"])
        mac.talks["c"] = Mac.row("c", "p", ["state": "work", "since": 5])
        mac.talks["w"] = Mac.row("w", "p", ["state": "work", "since": 9, "jobs": [job]])
        mac.talks["x"] = Mac.row("x", "p", ["gone": "archived"])
        mac.order += ["w", "x"]
        var raw = mac.desk
        var members = raw["members"] as! [JSON]
        members[0]["wins"] = [["name": "5h", "left": 40], ["name": "week", "left": 12]]
        raw["members"] = members
        let desk = try JSONDecoder().decode(Desktop.self, from: Data(encode(raw)))
        let digest = Digest("p", in: desk)
        XCTAssertEqual(digest.asking.map(\.id), ["a", "w"], "派出去的活在等人，也算在等你")
        XCTAssertEqual(digest.working.map(\.id), ["c"])
        XCTAssertEqual(digest.recent.map(\.id), (0..<10).reversed().map { "r\($0)" }, "归档的不算，新的在前")
        XCTAssertEqual(digest.total, 13)
        XCTAssertEqual(digest.members.map(\.id), ["claude"], "没有额度数据的不列"); XCTAssertEqual(digest.members[0].remaining, 12)
        let own = Language.shared.code
        defer { Language.shared.code = own }
        Language.shared.code = "zh"
        XCTAssertEqual(digest.summary, "13 段对话 · 1 段在做 · 2 段等你")
        XCTAssertEqual(Digest("q", in: desk).summary, "1 段对话", "是零的不写")
        XCTAssertEqual(Digest("r", in: desk).summary, "")
        Language.shared.code = "en"
        XCTAssertEqual(digest.summary, "13 chats · 1 working · 2 waiting for you")
    }

    // MARK: 选模型

    func testEffortRule() {
        XCTAssertEqual(Effort.fit(.high, in: [.low, .medium, .high]), .high, "支持就保留")
        XCTAssertEqual(Effort.fit(.max, in: [.low, .medium, .high]), .high, "取不高于原来的最近一档")
        XCTAssertEqual(Effort.fit(.high, in: [.max, .low, .medium]), .medium, "清单没按高低排也一样")
        XCTAssertEqual(Effort.fit(.low, in: [.high, .max]), .high, "再没有才取第一档")
        XCTAssertEqual(Effort.fit(.xhigh, in: nil), .xhigh); XCTAssertEqual(Effort.fit(.ultra, in: []), .medium)
        // Ultra 和 Persistent 只有人点了才用。
        XCTAssertEqual(Effort.fit(.persistent, in: [.low, .high, .ultra]), .high, "不自己落到 Ultra")
        XCTAssertEqual(Effort.fit(.ultra, in: [.low, .high, .persistent]), .high)
        XCTAssertEqual(Effort.fit(.low, in: [.ultra, .high]), .high, "清单头一个是 Ultra 也不取它")
        XCTAssertEqual(Effort.fit(.high, in: [.ultra]), .high); XCTAssertEqual(Effort.fit(.persistent, in: [.ultra]), .medium)
        for one in [Effort.ultra, .persistent] { XCTAssertEqual(Effort.fit(one, in: [.low, one]), one, "原来就选着、新模型也有的留着") }
    }

    func testModelChangeKeepsEffort() throws {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        XCTAssertEqual(p.intensity, .high)
        p.effort = .max
        p.pick(model: mac.model("top")); XCTAssertEqual(p.intensity, .max)
        p.pick(model: mac.model("mid")); XCTAssertEqual(p.intensity, .medium)
        p.pick(model: mac.model("top")); XCTAssertEqual(p.intensity, .high)
        p.pick(model: mac.model("bare")); XCTAssertEqual(p.intensity, .high)
        // 显示什么就发什么。
        p.pick(model: mac.model("mid")); p.draft = "x"
        p.send(Light())
        let sent = try XCTUnwrap(mac.last("talk.send"))
        XCTAssertEqual(sent["model"] as? String, p.selectedModel?.id); XCTAssertEqual(sent["effort"] as? String, p.intensity.rawValue)
        XCTAssertEqual(sent["model"] as? String, "mid"); XCTAssertEqual(sent["effort"] as? String, "medium")
        // 新对话从电脑上的起步档开始，不是最低档；换总控也按同一条规矩。
        p.select(nil)
        XCTAssertEqual(p.leader?.id, "claude"); XCTAssertEqual(p.intensity, .high)
        p.pick(leader: p.desk!.members[1])
        XCTAssertEqual(p.leader?.id, "openai"); XCTAssertEqual(p.selectedModel?.id, "big"); XCTAssertEqual(p.intensity, .high)
    }

    func testLeadIsFixedInAnExistingChat() {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        p.pick(leader: p.desk!.members[1])
        XCTAssertEqual(p.talk?.id, "a", "不会不声不响跳到新的一段"); XCTAssertEqual(p.leader?.id, "claude")
        p.boss = "openai"
        XCTAssertEqual(p.leader?.id, "claude")
    }

    func testChoicesStayWithTheirChat() throws {
        let mac = Mac(), p = mac.p
        mac.talks["b"] = Mac.row("b", "q", ["model": "mid", "effort": "low", "perm": "ask", "mode": "solo"])
        mac.m.client.desk.open("zh"); mac.back(mac.desk, to: "desk.open")
        mac.page("a"); p.settle()
        p.pick(model: mac.model("top")); p.effort = .max; p.fast = true; p.permission = .plan; p.draft = "给甲的"; p.paths = ["a.txt"]
        p.select("b")
        // 正文还没回来，选的、写的、发的就已经都是这一段的了。
        XCTAssertEqual(p.talk?.id, "b"); XCTAssertFalse(p.landed); XCTAssertEqual(p.recent.thread, "a")
        XCTAssertEqual(p.modelID, "mid"); XCTAssertEqual(p.intensity, .low); XCTAssertFalse(p.quick); XCTAssertEqual(p.mode, .ask); XCTAssertFalse(p.divided)
        XCTAssertEqual(p.draft, ""); XCTAssertEqual(p.paths, [])
        p.draft = "给乙的"
        XCTAssertFalse(p.canSend); p.send(Light()); XCTAssertEqual(mac.count("talk.send"), 0, "正文没到，不发"); XCTAssertEqual(p.draft, "给乙的")
        mac.page("b"); p.send(Light())
        let sent = try XCTUnwrap(mac.last("talk.send"))
        XCTAssertEqual(sent["talk"] as? String, "b"); XCTAssertEqual(sent["project"] as? String, "q"); XCTAssertEqual(sent["model"] as? String, "mid")
        XCTAssertEqual(sent["effort"] as? String, "low"); XCTAssertEqual(sent["perm"] as? String, "ask"); XCTAssertEqual(sent["mode"] as? String, "solo")
        XCTAssertNotEqual(sent["fast"] as? Bool, true)
        // 没等回执就走开，那边的草稿清掉，这边的不动。
        p.select("a")
        XCTAssertEqual(p.draft, "给甲的"); XCTAssertEqual(p.paths, ["a.txt"]); XCTAssertEqual(p.modelID, "big"); XCTAssertEqual(p.mode, .edits)
        mac.back(["talk": "b"], to: "talk.send")
        XCTAssertEqual(p.draft, "给甲的"); XCTAssertEqual(p.talk?.id, "a")
        p.select("b"); XCTAssertEqual(p.draft, "")
        // 新开的一段还在原来那个项目里，草稿也各归各的。
        p.select(nil); XCTAssertEqual(p.currentProject?.id, "q"); p.draft = "乙里新开的"
        p.open(project: "p"); XCTAssertEqual(p.draft, "")
        p.open(project: "q"); XCTAssertEqual(p.draft, "乙里新开的")
    }

    func testThreadThatCannotBeFetched() {
        let mac = Mac(), p = mac.p, link = mac.m.client.desk
        mac.page("a"); p.settle()
        p.select("b"); mac.back(to: "desk.thread", error: "操作失败，请重试")
        XCTAssertEqual(p.talk?.id, "b", "那段还在，就停在这儿说没打开"); XCTAssertTrue(link.stalled); XCTAssertFalse(p.canSend)
        link.page("b"); XCTAssertFalse(link.stalled); mac.page("b"); XCTAssertTrue(p.landed); XCTAssertTrue(p.canSend)
        // 真没了的，才回到原来那段。
        p.select("a"); mac.page("a"); p.settle(); p.select("none"); mac.back(to: "desk.thread", error: "操作失败，请重试")
        XCTAssertEqual(p.talk?.id, "a"); p.settle()
        // 断着线点的，接上了接着去，中间不把字写给上一段。
        link.disconnect(); p.select("b")
        XCTAssertEqual(p.talk?.id, "b"); XCTAssertTrue(link.stalled); XCTAssertFalse(p.landed)
        link.start([.desk], language: "zh"); mac.back(mac.desk, to: "desk.open")
        XCTAssertEqual(mac.last("desk.thread")?["id"] as? String, "b")
        mac.page("b"); XCTAssertTrue(p.landed); XCTAssertEqual(p.recent.items.map(\.id), ["mb"])
    }

    func testFollowsTheMac() throws {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        mac.push("a", ["model": "mid", "effort": "low", "fast": true])
        XCTAssertEqual(p.modelID, "mid"); XCTAssertEqual(p.intensity, .low); XCTAssertTrue(p.quick)
        // 电脑上开着的快速和 ultracode，发一句话不能把它们关了。
        mac.push("a", ["ultracode": true]); p.draft = "x"; p.send(Light())
        XCTAssertEqual(mac.last("talk.send")?["fast"] as? Bool, true); XCTAssertEqual(mac.last("talk.send")?["ultracode"] as? Bool, true)
        mac.back(["talk": "a"], to: "talk.send")
        // 挑了没发，电脑上又改了：照电脑的。
        p.pick(model: mac.model("top")); XCTAssertFalse(p.quick)
        mac.push("a", ["model": "big", "effort": "medium", "fast": NSNull(), "ultracode": NSNull()])
        XCTAssertEqual(p.modelID, "big"); XCTAssertEqual(p.intensity, .medium)
        // 正在做的时候发，电脑等这一句真送到才换。这期间显示刚挑的，别的推送不冲掉。
        mac.push("a", ["state": "work"])
        p.pick(model: mac.model("top")); p.draft = "y"; p.send(Light()); mac.back(["talk": "a"], to: "talk.send")
        XCTAssertEqual(p.modelID, "top")
        mac.push("a", ["now": "正在改"]); XCTAssertEqual(p.modelID, "top")
        // 排队时又挑了一次，前一句送到了也留着后挑的。
        p.pick(model: mac.model("mid"))
        mac.push("a", ["model": "top", "effort": "high"]); XCTAssertEqual(p.modelID, "mid")
        p.draft = "z"; p.send(Light()); mac.back(["talk": "a"], to: "talk.send")
        mac.push("a", ["model": "mid", "effort": "medium"]); XCTAssertEqual(p.modelID, "mid")
        // 都交到以后电脑上再改，手机跟着变。
        mac.push("a", ["model": "big", "effort": "max"]); XCTAssertEqual(p.modelID, "big"); XCTAssertEqual(p.intensity, .max)
    }

    func testPermissionOnlyNarrows() {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        p.permission = .edits
        mac.push("a", ["perm": "ask"]); XCTAssertEqual(p.mode, .ask, "电脑上收紧了，先前挑的宽的不算")
        p.permission = .plan; XCTAssertEqual(p.mode, .plan)
        mac.push("a", ["perm": "bypass"]); XCTAssertEqual(p.mode, .plan)
    }

    func testResumeUsesThePickedModel() {
        let mac = Mac(), p = mac.p
        mac.push("a", ["state": "cut"]); mac.page("a"); p.settle()
        p.pick(model: mac.model("mid")); p.resume(p.talk!)
        XCTAssertEqual(mac.last("talk.plan")?["model"] as? String, "mid"); XCTAssertEqual(mac.last("talk.plan")?["effort"] as? String, "medium")
        XCTAssertEqual(mac.count("talk.resume"), 0, "先交选择，收下了再接着做")
        mac.back(to: "talk.plan"); XCTAssertEqual(mac.last("talk.resume")?["talk"] as? String, "a")
    }

    // MARK: 分工

    private func team(_ who: String, _ model: String? = nil, _ effort: Effort? = nil) -> [DeskSlot] { [DeskSlot(who: who, model: model, effort: effort)] }

    func testLaneSourceAndDefaultChanges() throws {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        let initial = Mac.table
        var changed = initial
        changed[0]["team"] = [["who": "openai", "model": "top"]]
        func check(_ badge: Bool, line: UInt = #line) throws {
            let plan = try XCTUnwrap(p.plan, line: line)
            XCTAssertEqual(plan.adjusted, badge, line: line)
            XCTAssertEqual(plan.moved(plan.lanes[0]), badge, line: line)
            XCTAssertFalse(plan.moved(plan.lanes[1]), line: line)
        }
        mac.push("a", ["lanes": initial, "stock": true])
        try check(false)
        mac.m.client.desk.receive(Data(encode(["t": "push", "p": ["t": "desk", "lanes": changed]])))
        try check(false)
        var plan = try XCTUnwrap(p.plan)
        XCTAssertTrue(plan.canReset)
        plan.reset()
        XCTAssertEqual(plan.wire, .some(nil))
        mac.push("a", ["stock": NSNull()])
        try check(true)
        mac.push("a", ["lanes": changed, "stock": true])
        try check(false)
        mac.push("a", ["lanes": initial, "stock": NSNull()])
        try check(true)
        mac.push("a", ["lanes": changed])
        try check(false)
    }

    func testLanePlan() throws {
        let desk = try JSONDecoder().decode(Desktop.self, from: Data(encode(Mac().desk)))
        let table = try XCTUnwrap(desk.lanes)
        XCTAssertEqual(table[0].team[1], DeskSlot(who: "openai"), "没写就是由总控决定")
        var plan = LanePlan(table: table, mine: nil)
        XCTAssertFalse(plan.adjusted); XCTAssertFalse(plan.changed); XCTAssertNil(plan.wire)
        plan.set(team("claude", "mid", .low), in: "look")
        XCTAssertTrue(plan.adjusted); XCTAssertTrue(plan.changed)
        XCTAssertEqual(plan.wire, .some([LanePick(id: "look", team: team("claude", "mid", .low))]), "只交动过的那一类")
        plan.set([], in: "look"); XCTAssertEqual(plan.lanes[1].team.count, 1, "至少留一位")
        plan.set(Array(repeating: DeskSlot(who: "openai"), count: 7), in: "look"); XCTAssertEqual(plan.lanes[1].team.count, 1, "最多六位")
        plan.reset(); XCTAssertFalse(plan.adjusted); XCTAssertFalse(plan.changed); XCTAssertNil(plan.wire)
        // 已经调过的：恢复默认要点了应用才交，交的是空。
        var mine = table
        mine[0].team = team("openai")
        plan = LanePlan(table: table, mine: mine)
        XCTAssertTrue(plan.adjusted); XCTAssertFalse(plan.changed)
        plan.reset(); XCTAssertFalse(plan.adjusted); XCTAssertTrue(plan.changed); XCTAssertEqual(plan.wire, .some(nil))
        // 恢复以后又改，就是改过的。
        plan.set(team("claude"), in: "look"); XCTAssertTrue(plan.adjusted); XCTAssertEqual(plan.wire??.map(\.id), ["code", "look"])
        // 改到一半电脑上也动了：自己动过的留着，其余跟着走。
        plan = LanePlan(table: table, mine: nil)
        plan.set(team("claude"), in: "look")
        var moved = table
        moved[0].team = team("openai", "top"); moved[1].team = team("openai", "mid")
        plan.follow(table: table, mine: moved)
        XCTAssertEqual(plan.lanes.map(\.team), [team("openai", "top"), team("claude")]); XCTAssertEqual(plan.wire??.map(\.id), ["look"])
        // 不写模型和写明头一个是同一格，添加和换模型都不给排两遍。
        let claude = desk.members[0]
        XCTAssertFalse(LanePlan.free(claude, nil, in: team("claude"))); XCTAssertTrue(LanePlan.free(claude, nil, in: team("claude"), except: 0))
        XCTAssertFalse(LanePlan.free(claude, "big", in: team("claude"))); XCTAssertFalse(LanePlan.free(claude, nil, in: team("claude", "big")))
        XCTAssertTrue(LanePlan.free(claude, "mid", in: team("claude"))); XCTAssertTrue(LanePlan.free(claude, nil, in: team("openai")))
        XCTAssertEqual(LanePlan.models(claude, at: 1, in: team("claude") + team("claude", "mid")), ["mid", "top", "bare"])
        XCTAssertEqual(LanePlan.models(claude, at: 1, in: team("claude", "big") + team("claude", "mid")), ["mid", "top", "bare"])
        XCTAssertEqual(LanePlan.models(claude, at: 0, in: team("claude") + team("claude", "mid")), [nil, "big", "top", "bare"])
    }

    func testLanesInAnExistingChat() throws {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        var plan = try XCTUnwrap(p.plan), done: Bool?
        plan.set(team("openai", "mid", .low), in: "look")
        p.apply(plan) { done = $0 }
        let arg = try XCTUnwrap(mac.last("talk.plan"))
        XCTAssertEqual(Set(arg.keys), ["talk", "lanes"])
        XCTAssertEqual(arg["lanes"] as? NSArray, [["id": "look", "team": [["who": "openai", "model": "mid", "effort": "low"]]]] as NSArray, "只有成员、模型和强度，不带名字和说明")
        XCTAssertNil(done, "电脑收下才算")
        mac.back(to: "talk.plan", error: "操作失败，请重试"); XCTAssertEqual(done, false); XCTAssertFalse(p.failure.isEmpty)
        p.apply(plan) { done = $0 }; mac.back(to: "talk.plan"); XCTAssertEqual(done, true)
        var lanes = Mac.table
        lanes[1]["team"] = [["who": "openai", "model": "mid", "effort": "low"]]
        mac.push("a", ["lanes": lanes]); XCTAssertEqual(p.plan?.adjusted, true)
        p.select("c"); XCTAssertEqual(p.plan?.adjusted, false, "只影响那一段")
        // 电脑上改了分工表，没调过的跟着变，调过的不动。
        var table = Mac.table
        table[0]["team"] = [["who": "openai", "model": "top"]]
        mac.m.client.desk.receive(Data(encode(["t": "push", "p": ["t": "desk", "lanes": table]])))
        XCTAssertEqual(p.plan?.lanes[0].team, team("openai", "top")); XCTAssertEqual(p.plan?.adjusted, false)
        p.select("a"); plan = p.plan!; plan.reset()
        p.apply(plan) { done = $0 }
        XCTAssertTrue(mac.last("talk.plan")?["lanes"] is NSNull, "恢复默认交的是空")
        XCTAssertEqual(mac.count("talk.send"), 0); XCTAssertEqual(p.talk?.id, "a")
    }

    func testSwitchingAnExistingChat() throws {
        let mac = Mac(), p = mac.p
        var mine = Mac.table
        mine[1]["team"] = [["who": "openai", "model": "mid", "effort": "low"]]
        mac.talks["a"] = Mac.row("a", "p", ["lanes": mine]); mac.m.client.desk.open("zh"); mac.back(mac.desk, to: "desk.open"); mac.page("a"); p.settle()
        XCTAssertTrue(p.divided); XCTAssertEqual(p.plan?.adjusted, true)
        // 两个方向都当场存，只交 mode，不另开一段。
        p.divide(false)
        XCTAssertFalse(p.divided, "点了马上变"); XCTAssertEqual(mac.last("talk.plan") as NSDictionary?, ["talk": "a", "mode": "solo"])
        mac.back(to: "talk.plan"); XCTAssertFalse(p.divided, "推送还没到也不闪回去"); XCTAssertEqual(p.talk?.id, "a")
        mac.push("a", ["mode": "solo"])
        // 去别的对话再回来，再切回来，调过的都在。
        p.select("c"); mac.page("c"); XCTAssertTrue(p.divided); XCTAssertEqual(p.plan?.adjusted, false)
        p.select("a"); mac.page("a"); XCTAssertFalse(p.divided); XCTAssertEqual(p.plan?.adjusted, true)
        p.divide(true); mac.back(to: "talk.plan"); mac.push("a", ["mode": "split"])
        XCTAssertTrue(p.divided); XCTAssertEqual(p.plan?.lanes[1].team, team("openai", "mid", .low)); XCTAssertEqual(mac.count("talk.send"), 0)
        // 没存上：拨回去，说一声，能再点。
        p.divide(false); mac.back(to: "talk.plan", error: "操作失败，请重试")
        XCTAssertTrue(p.divided); XCTAssertTrue(p.unsaved); XCTAssertEqual(p.failure, "", "写在原位，不弹框")
        p.select("c"); XCTAssertFalse(p.unsaved); mac.page("c"); p.select("a"); mac.page("a")
        p.divide(false); XCTAssertFalse(p.unsaved); mac.back(to: "talk.plan"); XCTAssertFalse(p.divided)
        // 等回话时又点了一次，照最后那次。
        mac.push("a", ["mode": "solo"]); let n = mac.count("talk.plan")
        p.divide(true); p.divide(false); XCTAssertEqual(mac.count("talk.plan"), n + 1); mac.back(to: "talk.plan")
        XCTAssertEqual(mac.count("talk.plan"), n + 2); XCTAssertEqual(mac.last("talk.plan")?["mode"] as? String, "solo"); mac.back(to: "talk.plan"); XCTAssertFalse(p.divided)
        // 电脑上改了，手机跟着变。断着线点的当场拨回去。
        mac.push("a", ["mode": "split"]); XCTAssertTrue(p.divided)
        mac.m.client.desk.disconnect(); p.divide(false); XCTAssertTrue(p.divided); XCTAssertTrue(p.unsaved)
    }

    func testThoseWhoCannotLeadStaySolo() {
        let mac = Mac(), p = mac.p
        var desk = mac.desk, members = desk["members"] as! [JSON]
        members.append(["id": "glm", "name": "GLM", "face": "glm", "ready": true, "models": Mac.models])
        desk["members"] = members; desk["talks"] = [Mac.row("a", "p", ["who": "glm", "mode": "solo"])]
        mac.m.client.desk.open("zh"); mac.back(desk, to: "desk.open"); mac.page("a"); p.settle()
        XCTAssertFalse(p.leads); p.divide(true); XCTAssertFalse(p.divided); XCTAssertEqual(mac.count("talk.plan"), 0)
        p.select(nil); XCTAssertTrue(p.leads)
    }

    /** 交上去的过得了电脑端真在用的那道校验，名字和说明还是电脑自己的。 */
    func testTheRealMacAcceptsWhatWeSend() throws {
        let mac = Mac(), p = mac.p
        mac.page("a"); p.settle()
        func real() throws -> JSON {
            var call = try XCTUnwrap(mac.calls.last { $0["do"] as? String == "talk.plan" })
            XCTAssertEqual(try ask(["op": "check", "what": "phone", "value": call])["ok"] as? Bool, true)
            call["n"] = 1
            return try ask(["op": "lanes", "table": Mac.table, "msg": call])
        }
        var plan = try XCTUnwrap(p.plan)
        plan.set(team("claude", "mid", .low) + team("claude") + team("openai", "big"), in: "look")
        p.apply(plan) { _ in }
        var back = try real()
        XCTAssertEqual(back["ok"] as? Bool, true)
        let lanes = try XCTUnwrap((back["got"] as? JSON)?["lanes"] as? [JSON])
        XCTAssertEqual(lanes.map { $0["name"] as? String }, ["写代码", "查资料"]); XCTAssertEqual((lanes[1]["team"] as? [JSON])?.count, 3)
        XCTAssertEqual(lanes[0]["team"] as? NSArray, Mac.table[0]["team"] as? NSArray, "没动的那类照旧")
        // 换单独和分工，两边说的是同一种话。
        for next in [false, true] {
            p.divide(next); back = try real()
            XCTAssertEqual(back["ok"] as? Bool, true); XCTAssertEqual((back["got"] as? JSON)?["mode"] as? String, next ? "split" : "solo")
            mac.back(to: "talk.plan")
        }
        // 同一格写成两样，电脑也认得出是重的。
        plan.set(team("claude") + team("claude", "big"), in: "look")
        p.apply(plan) { _ in }; XCTAssertEqual(try real()["ok"] as? Bool, false)
        // 电脑不认识的模型，整个不收。
        plan.set(team("claude", "top"), in: "look")
        p.apply(plan) { _ in }
        back = try real()
        XCTAssertEqual(back["ok"] as? Bool, false); XCTAssertNil(back["got"])
    }

    func testLanesInANewChat() throws {
        let mac = Mac(), p = mac.p
        p.open(project: "p")
        var plan = try XCTUnwrap(p.plan)
        plan.set(team("claude"), in: "look")
        p.apply(plan) { XCTAssertTrue($0) }
        XCTAssertEqual(mac.count("talk.plan"), 0, "还没有这段对话，先记着"); XCTAssertEqual(p.plan?.adjusted, true)
        p.draft = "x"; p.send(Light())
        XCTAssertEqual(mac.last("talk.send")?["lanes"] as? NSArray, [["id": "look", "team": [["who": "claude"]]]] as NSArray)
        mac.back(to: "talk.send", error: "x")
        p.divide(false); XCTAssertEqual(p.plan?.adjusted, true, "切一下不能把调过的丢了"); p.draft = "y"; p.send(Light())
        XCTAssertEqual(mac.last("talk.send")?["mode"] as? String, "solo"); XCTAssertEqual(mac.last("talk.send")?["lanes"] as? NSArray, [["id": "look", "team": [["who": "claude"]]]] as NSArray, "单独做也交给电脑存着")
        // 新开时调过、又选了单独：电脑存着，重开 App 以后切到分工还是调过的那份。
        var mine = Mac.table; mine[1]["team"] = [["who": "claude"]]
        mac.back(["talk": "c"], to: "talk.send"); mac.push("c", ["mode": "solo", "lanes": mine]); mac.page("c")
        XCTAssertFalse(p.divided); XCTAssertEqual(p.plan?.adjusted, true)
        let next = Pocket(mac.m); next.restore(try JSONDecoder().decode(Place.self, from: JSONEncoder().encode(p.place)))
        next.divide(true); XCTAssertEqual(mac.last("talk.plan") as NSDictionary?, ["talk": "c", "mode": "split"])
        mac.back(to: "talk.plan"); XCTAssertTrue(p.divided); XCTAssertEqual(next.plan?.adjusted, true); XCTAssertEqual(next.plan?.changed, false)
        p.open(project: "q"); XCTAssertEqual(p.plan?.adjusted, false); XCTAssertTrue(p.divided)
    }

    func testOldMacHasNoPanel() {
        let mac = Mac(lanes: nil), p = mac.p
        mac.page("a"); p.settle()
        XCTAssertNil(p.plan)
        p.fast = true
        mac.push("a", ["model": "mid", "effort": "low"]); XCTAssertEqual(p.modelID, "mid"); XCTAssertTrue(p.quick, "老电脑不说快速，别替人关了")
        p.select(nil); XCTAssertNil(p.plan); p.divide(false); XCTAssertFalse(p.divided)
    }
    /** 0.3.4 的电脑多收到一样不认识的就整句不收：分工和单独不去换，说清楚要更新，发话照常。 */
    func testOldMacNeverGetsWhatItDoesNotKnow() throws {
        let mac = Mac(lanes: nil), p = mac.p
        mac.page("a"); p.settle()
        let rows = p.divisions()
        XCTAssertEqual(rows.count, 1); XCTAssertEqual(rows[0].live?(), T("换分工和单独要先更新电脑上的群游"))
        p.divide(false); XCTAssertTrue(p.divided); XCTAssertFalse(p.unsaved); XCTAssertEqual(mac.count("talk.plan"), 0)
        let known: Set = ["sid", "project", "to", "talk", "mode", "boss", "model", "effort", "perm", "text", "files", "fast", "ultracode", "aside"]
        p.draft = "接着说"; p.send(Light())
        var sent = try XCTUnwrap(mac.last("talk.send"))
        XCTAssertTrue(known.isSuperset(of: sent.keys)); XCTAssertEqual(sent["mode"] as? String, "split", "和那段现在的不一样，旧电脑也不收")
        mac.back(["talk": "a"], to: "talk.send")
        // 新开一段还能选，调不了成员。
        p.select(nil)
        XCTAssertEqual(p.divisions().count, 3); XCTAssertEqual(p.divisions()[2].live?(), T("调成员要先更新电脑上的群游"))
        p.divisions()[1].run(); p.draft = "新的"; p.send(Light())
        sent = try XCTUnwrap(mac.last("talk.send"))
        XCTAssertTrue(known.isSuperset(of: sent.keys)); XCTAssertEqual(sent["mode"] as? String, "solo"); XCTAssertEqual(sent["to"] as? String, "new")
        // 没发出的那句里带着分工，这时电脑换回了旧版：重发时不带。
        let new = Mac(), q = new.p
        q.open(project: "p"); var plan = try XCTUnwrap(q.plan); plan.set(team("claude"), in: "look"); q.apply(plan) { _ in }
        q.draft = "带着分工"; q.send(Light()); XCTAssertNotNil(new.last("talk.send")?["lanes"]); new.back(to: "talk.send", error: "x")
        new.lanes = nil; new.m.client.desk.open("zh"); new.back(new.desk, to: "desk.open")
        q.resend(q.outgoing[0].id, Light()); XCTAssertTrue(known.isSuperset(of: try XCTUnwrap(new.last("talk.send")).keys))
    }
    /** 归档只是收起来：在做的、等你点头的，后台还得听着。 */
    func testArchivedWorkStillCounts() throws {
        let mac = Mac()
        func desk(_ more: JSON) throws -> Desktop {
            mac.talks["c"] = Mac.row("c", "p", more)
            return try JSONDecoder().decode(Desktop.self, from: Data(encode(mac.desk)))
        }
        func job(_ state: String) -> [JSON] { [["id": "j", "who": "openai", "face": "openai", "name": "Codex", "title": "活", "state": state]] }
        for gone in [[:], ["gone": "archived"]] as [JSON] {
            func look(_ more: JSON) throws -> [Bool] { let d = try desk(more.merging(gone) { $1 }); return [d.working, d.asking] }
            XCTAssertEqual(try look([:]), [false, false]); XCTAssertEqual(try look(["state": "work"]), [true, false]); XCTAssertEqual(try look(["state": "ask"]), [false, true])
            XCTAssertEqual(try look(["jobs": job("work")]), [true, false]); XCTAssertEqual(try look(["jobs": job("ask")]), [false, true])
        }
    }
}

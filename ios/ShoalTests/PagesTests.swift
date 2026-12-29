// 子页怎么一层层退、改动怎么拆行、换电脑串不串内容。电脑那头是假的，握手和加密是真的。
import SwiftUI
import XCTest
@testable import Shoal

@MainActor final class PagesTests: XCTestCase {
    // MARK: 返回

    private func work(_ id: String) throws -> Work {
        try JSONDecoder().decode(Work.self, from: Data(#"{"id":"\#(id)","who":"codex","face":"codex","name":"Codex","title":"活 \#(id)","state":"done","thread":"th-\#(id)"}"#.utf8))
    }
    /** 照界面的办法跟：眼前换了就记一下，要退就退到露出来的那层。 */
    private func follow(_ p: Pocket, _ trail: inout Trail) { trail.see(p.layer, in: p.listing) }

    func testBackGoesOneLayerAtATime() throws {
        let p = Pocket(AppModel(store: MemoryStore(), available: { false })), a = try work("a"), b = try work("b"), known = ["a": a, "b": b]
        p.list = .work
        var trail = Trail(p.layer, in: p.listing)
        XCTAssertEqual(trail.layers, [.work]); XCTAssertNil(trail.below)
        p.job = a; follow(p, &trail)
        p.openFile("src/a.ts"); follow(p, &trail)
        XCTAssertEqual(trail.layers, [.work, .job("a"), .file("src/a.ts", preview: true)])
        p.retreat(to: trail.below, known); follow(p, &trail)
        XCTAssertEqual(p.job?.id, "a"); XCTAssertNil(p.file); XCTAssertEqual(trail.layers, [.work, .job("a")])
        p.retreat(to: trail.below, known); follow(p, &trail)
        XCTAssertNil(p.job); XCTAssertEqual(p.list, .work); XCTAssertEqual(trail.layers, [.work])
        // 退回清单再点下一件，不用从头来。
        p.job = b; follow(p, &trail)
        XCTAssertEqual(trail.layers, [.work, .job("b")])
        p.retreat(to: trail.below, known); follow(p, &trail)
        p.retreat(to: trail.below, known); follow(p, &trail)
        XCTAssertNil(p.layer); XCTAssertNil(p.list); XCTAssertTrue(trail.layers.isEmpty)
    }
    func testFilesGoBackToTheList() {
        let p = Pocket(AppModel(store: MemoryStore(), available: { false }))
        p.list = .files
        var trail = Trail(p.layer, in: p.listing)
        p.file = "a.ts"; follow(p, &trail)
        XCTAssertEqual(trail.layers, [.files, .file("a.ts", preview: false)])
        p.retreat(to: trail.below, [:]); follow(p, &trail)
        XCTAssertEqual(p.list, .files); XCTAssertEqual(trail.layers, [.files])
    }
    func testOpenedStraightFromTheChatClosesInOneStep() throws {
        let p = Pocket(AppModel(store: MemoryStore(), available: { false })), a = try work("a")
        p.job = a
        var trail = Trail(p.layer, in: p.listing)
        XCTAssertEqual(trail.layers, [.job("a")]); XCTAssertNil(trail.below)
        p.openFile("a.ts"); follow(p, &trail)
        XCTAssertEqual(trail.below, .job("a"))
        // 从别处直接换了一样，不能接在后面，不然会退回不相干的地方。
        p.file = nil; p.rename = nil; p.selection = "一段字"; follow(p, &trail)
        XCTAssertEqual(trail.layers, [.words])
        p.selection = nil; p.list = .files; follow(p, &trail)
        XCTAssertEqual(trail.layers, [.files])
        // 看着清单里的文件时，清单整个换掉了。
        p.file = "a.ts"; follow(p, &trail)
        p.file = nil; p.list = .work; p.job = a; follow(p, &trail)
        XCTAssertEqual(trail.layers, [.work, .job("a")])
    }
    func testEdgeSwipeNeedsDistanceOrSpeed() {
        typealias Stack = Layers<Int, EmptyView>
        XCTAssertFalse(Stack.leaves(40, 0, 390)); XCTAssertTrue(Stack.leaves(150, 0, 390)); XCTAssertTrue(Stack.leaves(60, 900, 390))
        XCTAssertFalse(Stack.leaves(150, -900, 390), "往回甩就是不退了"); XCTAssertFalse(Stack.leaves(0, 5000, 390))
    }

    // MARK: 改动

    func testDiffKeepsSigns() {
        let rows = CodeLine.parse("--- a/x.ts\r\n+++ b/x.ts\r\n@@ -1,3 +1,3 @@\r\n same\r\n-old\r\n+new\r\n\\ No newline at end of file\r\n", diff: true)
        XCTAssertEqual(rows.map(\.kind), [.spot, .spot, .spot, .same, .cut, .add, .spot])
        XCTAssertEqual(rows.map(\.text), ["--- a/x.ts", "+++ b/x.ts", "@@ -1,3 +1,3 @@", "same", "old", "new", "\\ No newline at end of file"])
    }
    /** 删掉的注释长得像文件头，加的那行也可能以加号开头。 */
    func testDiffLookalikes() {
        let apart = CodeLine.parse("@@ -1 +1 @@\n--- 旧的说明\n 中间\n+++i\n-\n+\n\tx", diff: true)
        XCTAssertEqual(apart.map(\.kind), [.spot, .cut, .same, .add, .cut, .add, .same])
        XCTAssertEqual(apart.map(\.text), ["@@ -1 +1 @@", "-- 旧的说明", "中间", "++i", "", "", "    x"])
    }
    func testOriginalIsLeftAlone() {
        let rows = CodeLine.parse("+ a\n- b\n @@", diff: false)
        XCTAssertTrue(rows.allSatisfy { $0.kind == .same }); XCTAssertEqual(rows.map(\.text), ["+ a", "- b", " @@"])
        XCTAssertEqual(CodeLine.parse("", diff: false).count, 1)
    }
    func testVeryLongLineIsFolded() {
        let long = String(repeating: "x", count: 950), rows = CodeLine.parse("+" + long + "\n+汉字" + String(repeating: "字", count: 150), diff: true)
        XCTAssertEqual(rows.prefix(5).map(\.text).joined(), long)
        XCTAssertEqual(rows.map(\.more), [false, true, true, true, true, false, true]); XCTAssertTrue(rows.allSatisfy { $0.kind == .add && $0.width <= CodeLine.most })
    }
    /** 几千行的改动只造看得见的那些，不然点开就卡。 */
    func testLongDiffBuildsOnlyWhatShows() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let text = (0..<4000).map { ($0 % 3 == 0 ? "+" : $0 % 3 == 1 ? "-" : " ") + "const row\($0) = \($0)" }.joined(separator: "\n")
        CodeLines.built = 0
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: PageBody(title: "week.tsx", done: {}) { CodeLines(text: text, diff: true, zoom: .constant(1)) })
        window.makeKeyAndVisible()
        RunLoop.main.run(until: .now + 1.5)
        window.isHidden = true
        print("改动：4000 行造了 \(CodeLines.built) 行")
        XCTAssertGreaterThan(CodeLines.built, 5); XCTAssertLessThan(CodeLines.built, 600)
    }

    // MARK: 换电脑

    @MainActor private final class Pair {
        let a = FakeMac(), b = FakeMac(), store = MemoryStore()
        let one = "https://a.example.com", two = "https://b.example.com"
        private(set) var m: AppModel!
        init(remembered: Bool = true) {
            let vault = Vault(store)
            for (mac, origin, name, id) in [(b, two, "乙电脑", "db"), (a, one, "甲电脑", "da")] {
                mac.can = ["desk"]
                let key = DeviceKey(id: id, key: B64.encode([UInt8](repeating: id == "da" ? 5 : 6, count: 32)))
                mac.devices[id] = key.secret
                if remembered || origin == two { vault.remember(Mac(origin: origin, name: name, device: key, added: .now, capabilities: mac.can)) }
            }
            m = AppModel(store: store, available: { false }, dial: { [a, b, one] in $0 == one ? a.dial($0) : b.dial($0) })
        }
        /** 电脑把整张桌面和正文都给了。 */
        @MainActor func fill(_ mac: FakeMac, _ talks: [String]) {
            let rows: [JSON] = talks.map { ["id": $0, "project": "p", "title": "对话 " + $0, "face": "claude", "boss": "Claude", "who": "claude", "model": "big", "effort": "high", "perm": "edits", "mode": "solo", "state": "done", "since": 1000, "jobs": []] }
            answer(mac, "desk.open", ["mac": ["name": "test", "os": "mac", "app": "test"], "lang": "zh", "night": false, "talks": rows,
                "projects": [["id": "p", "name": "项目", "boss": "claude"]],
                "members": [["id": "claude", "name": "Claude", "face": "claude", "ready": true, "lead": true, "models": [["id": "big", "name": "Big"]]]]])
            page(mac)
        }
        @MainActor func page(_ mac: FakeMac) {
            guard let id = (last(mac, "desk.thread")?["arg"] as? JSON)?["id"] as? String else { return XCTFail("没去取哪一段") }
            answer(mac, "desk.thread", ["items": [["id": "m-" + id, "t": "say", "at": 1, "text": "正文 " + id]], "more": false])
        }
        @MainActor func last(_ mac: FakeMac, _ op: String) -> JSON? { mac.wire.got.last { $0["do"] as? String == op } }
        private func answer(_ mac: FakeMac, _ op: String, _ data: JSON) {
            guard let call = last(mac, op) else { return XCTFail("没有这一句 " + op) }
            mac.wire.say(["t": "back", "n": call["n"]!, "ok": true, "data": data])
        }
    }

    func testSwappingKeepsEachMacsOwnDraftsAndPlace() throws {
        let two = Pair(), m = two.m!
        m.open(try XCTUnwrap(m.macs.first { $0.origin == two.one }))
        two.fill(two.a, ["t1", "t2"])
        let first = try XCTUnwrap(m.pocket)
        first.select("t2"); two.page(two.a)
        first.draft = "只给甲看的话"; first.paths = ["/甲/图.png"]; first.job = nil
        m.panel = .computer

        m.swap(try XCTUnwrap(m.macs.first { $0.origin == two.two }))
        XCTAssertNil(m.panel); XCTAssertNil(m.swapping, "已经连上，不再提换没换成")
        XCTAssertEqual(m.snap.origin, two.two); XCTAssertTrue(two.a.wire.types().contains("bye"))
        let second = try XCTUnwrap(m.pocket)
        XCTAssertFalse(second === first)
        XCTAssertNil(second.desk, "乙的桌面没到之前，什么都不能露"); XCTAssertNil(second.talk); XCTAssertEqual(second.draft, ""); XCTAssertEqual(second.paths, [])
        XCTAssertFalse(second.canSend)
        // 两台里有编号一样的对话，草稿也不能串。
        two.fill(two.b, ["t2", "t9"]); second.settle()
        XCTAssertEqual(second.talk?.id, "t2"); XCTAssertEqual(second.draft, ""); XCTAssertEqual(second.recent.items.map(\.id), ["m-t2"])
        XCTAssertFalse(second.place.drafts.values.contains("只给甲看的话"))
        second.select("t9"); two.page(two.b); second.draft = "乙的话"

        m.swap(try XCTUnwrap(m.macs.first { $0.origin == two.one }))
        let again = try XCTUnwrap(m.pocket)
        XCTAssertEqual(again.draft, "只给甲看的话"); XCTAssertEqual(again.paths, ["/甲/图.png"])
        two.fill(two.a, ["t1", "t2"]); again.settle()
        XCTAssertEqual(again.talk?.id, "t2", "回来还是刚才那段"); XCTAssertEqual(again.recent.items.map(\.id), ["m-t2"])
        XCTAssertEqual(again.draft, "只给甲看的话"); XCTAssertFalse(again.place.drafts.values.contains("乙的话"))

        m.swap(try XCTUnwrap(m.macs.first { $0.origin == two.two }))
        XCTAssertEqual(m.pocket?.draft, "乙的话")
        XCTAssertEqual(Vault(two.store).macs.count, 2, "换来换去不新建也不删配对")
    }
    /** 迟到的回执不能落到另一台头上。 */
    func testLateRepliesDoNotLandOnTheOtherMac() throws {
        let two = Pair(), m = two.m!
        m.open(try XCTUnwrap(m.macs.first { $0.origin == two.one })); two.fill(two.a, ["t1"])
        let p = try XCTUnwrap(m.pocket), old = two.a.wire
        p.settle()
        p.draft = "发一句"; p.send(Light())
        let sent = try XCTUnwrap(two.last(two.a, "talk.send"))
        m.swap(try XCTUnwrap(m.macs.first { $0.origin == two.two })); two.fill(two.b, ["t5"])
        old.say(["t": "back", "n": sent["n"]!, "ok": true, "data": ["talk": "t1"]])
        XCTAssertEqual(m.pocket?.talk?.id, "t5"); XCTAssertEqual(m.pocket?.draft, ""); XCTAssertEqual(m.pocket?.outbox, [])
        m.swap(try XCTUnwrap(m.macs.first { $0.origin == two.one }))
        XCTAssertEqual(m.pocket?.outbox.map(\.text), ["发一句"], "没等到回话，字要还在")
    }
    func testFailedSwapCanGoBack() throws {
        let two = Pair(), m = two.m!
        m.open(try XCTUnwrap(m.macs.first { $0.origin == two.one })); two.fill(two.a, ["t1"]); m.pocket?.settle()
        m.pocket?.draft = "写到一半"
        two.b.reachable = false
        m.swap(try XCTUnwrap(m.macs.first { $0.origin == two.two }))
        XCTAssertTrue(m.up, "连不上也不能掉回首页"); XCTAssertEqual(m.swapping?.from, two.one)
        XCTAssertEqual(m.hush?.button, phrase("回到 {name}", ["name": "Mac"])); XCTAssertEqual(m.pocket?.draft, "")
        m.hushed()
        XCTAssertEqual(m.snap.origin, two.one); XCTAssertTrue(m.live); XCTAssertNil(m.swapping); XCTAssertEqual(m.pocket?.draft, "写到一半")
    }
    /** 原来那台只连这一次，不在记住的里面，也要回得去。 */
    func testCanGoBackToAnUnrememberedMac() throws {
        let two = Pair(remembered: false), m = two.m!, psk = try XCTUnwrap(two.a.psk)
        m.client.connect(PairLink(origin: two.one, secret: psk)); two.a.ok(two.a.wire); two.fill(two.a, ["t1"])
        XCTAssertTrue(m.live); XCTAssertFalse(m.snap.usingDevice); m.pocket?.settle()
        m.pocket?.draft = "写到一半"
        two.b.reachable = false
        let other = try XCTUnwrap(m.macs.first { $0.origin == two.two })
        m.swap(other)
        XCTAssertEqual(m.parting?.origin, two.two, "换走就回不来，先问"); XCTAssertEqual(m.snap.origin, two.one); XCTAssertTrue(m.live)
        m.swap(other, sure: true); XCTAssertNil(m.parting); XCTAssertEqual(m.snap.origin, two.two)
        XCTAssertFalse(two.a.wire.types().contains("bye"), "说了再见它就不认了，回不来")
        // 这时应用被收走，再打开还是回原来那台。
        XCTAssertEqual(Vault(two.store).session?.origin, two.one)
        XCTAssertEqual(m.hush?.button, phrase("回到 {name}", ["name": "Mac"])); m.hushed()
        XCTAssertEqual(m.snap.origin, two.one); XCTAssertTrue(m.live); XCTAssertEqual(m.pocket?.draft, "写到一半")
        XCTAssertEqual(m.macs.map(\.origin), [two.two], "回来不等于记住")
        // 新的那台连稳了，旧口令就不留了。
        two.b.reachable = true; m.swap(other, sure: true)
        XCTAssertTrue(m.live); XCTAssertNil(m.swapping); XCTAssertNil(Vault(two.store).session)
    }
    /** 人自己点了断开，当场就让电脑不再认。 */
    func testLeavingStillRevokes() throws {
        let two = Pair(remembered: false), m = two.m!, psk = try XCTUnwrap(two.a.psk)
        m.client.connect(PairLink(origin: two.one, secret: psk)); two.a.ok(two.a.wire); two.fill(two.a, ["t1"])
        m.leave()
        XCTAssertEqual(two.a.wire.types().last, "bye"); XCTAssertNil(Vault(two.store).session); XCTAssertEqual(m.snap.phase, .idle)
    }
    /** 接不回去的不说「回到」，说清要重新配对。 */
    func testNoWayBackSaysPairAgain() throws {
        // 换的工夫电脑那边不认了：点了才知道。
        var two = Pair(remembered: false), m = two.m!
        m.client.connect(PairLink(origin: two.one, secret: try XCTUnwrap(two.a.psk))); two.a.ok(two.a.wire); two.fill(two.a, ["t1"])
        two.b.reachable = false; m.swap(try XCTUnwrap(m.macs.first), sure: true)
        two.a.token = "别的"; m.swapBack()
        XCTAssertEqual(m.snap.phase, .used); XCTAssertNil(m.swapping)
        XCTAssertEqual(m.status, Status(title: T("要重新配对"), desc: T("电脑不认这台设备了，重新配对一次就好"), action: .pair))
        // 手里已经没有它的钥匙：不给「回到」。
        two = Pair(); m = two.m!
        let one = try XCTUnwrap(m.macs.first { $0.origin == two.one })
        m.open(one); two.fill(two.a, ["t1"]); two.b.reachable = false
        m.swap(try XCTUnwrap(m.macs.first { $0.origin == two.two })); XCTAssertTrue(m.returnable)
        m.forget(one); XCTAssertFalse(m.returnable); XCTAssertNil(m.hush?.button)
        m.snap.slow = true
        XCTAssertEqual(m.hush?.button, T("重新配对")); XCTAssertEqual(m.hush?.back, false)
        XCTAssertEqual(m.hush?.text, phrase("还没连上 {name}，回 {back} 要重新配对", ["name": "乙电脑", "back": "Mac"]))
        m.hushed(); XCTAssertEqual(m.snap.phase, .pair); XCTAssertEqual(m.snap.origin, two.one); XCTAssertNil(m.swapping)
        // 只连这一次的口令，过了十二小时也算接不回去。
        let old = Session(origin: two.one, secret: B64.encode([UInt8](repeating: 9, count: 16)), token: "t", at: .now)
        XCTAssertTrue(old.usable()); XCTAssertFalse(old.usable(.now.addingTimeInterval(Session.lasts + 1)))
    }
    /** 给甲选的附件，不管等到哪一步换了电脑，都不会传给乙，临时文件也收掉。 */
    func testPicksNeverReachTheOtherMac() async throws {
        let two = Pair(), m = two.m!, shelf = m.client.shelf
        two.a.can = ["desk", "files", "tray"]; two.b.can = two.a.can
        let one = try XCTUnwrap(m.macs.first { $0.origin == two.one }), other = try XCTUnwrap(m.macs.first { $0.origin == two.two })
        func cross() { m.swap(other); two.fill(two.b, ["t1"]); m.pocket?.settle() }
        for step in ["正从相册里取", "正在做小图", "选的是文件", "已经在排队", "放进中转站"] {
            if m.snap.origin == two.two { m.swap(one) } else { m.open(one) }
            two.fill(two.a, ["t1"])
            let p = try XCTUnwrap(m.pocket); p.settle()
            let url = try staging("a.png")
            try UIGraphicsImageRenderer(size: CGSize(width: 40, height: 40)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 40, height: 40)) }.write(to: url)
            let pick = p.choose(), kept = step == "选的是文件"
            switch step {
            case "正从相册里取":
                await p.attach(loading: [{ cross(); return url }, { XCTFail("换了就不用再取下一张"); return nil }], for: pick)
            case "正在做小图", "选的是文件":
                let going = Task { await p.attach(url, temporary: !kept, for: pick) }
                await Task.yield()
                XCTAssertTrue(shelf.jobs.isEmpty, "还没排进去"); cross()
                await going.value
            case "已经在排队":
                await p.attach(url, temporary: true, for: pick)
                XCTAssertEqual(shelf.jobs.count, 1); cross()
            default:
                let owner = m.client.desk.owner
                cross(); shelf.put(url, temporary: true, owner: owner)
            }
            try await Task.sleep(for: .milliseconds(150))
            XCTAssertTrue(shelf.jobs.isEmpty, step); XCTAssertEqual(m.pocket?.paths, [], step); XCTAssertEqual(p.paths, [], step)
            XCTAssertFalse(two.b.wires.flatMap(\.got).contains { ($0["do"] as? String)?.hasPrefix("desk.put") == true }, step)
            XCTAssertEqual(FileManager.default.fileExists(atPath: url.path), kept, step)
            if kept { unstage(url) }
        }
    }

    // MARK: 小事

    func testVolumeKeepsTheBoardOpen() {
        let m = AppModel(demo: Demo(.live, water: "abyss"), store: MemoryStore(), available: { false }), board = Shortcuts()
        for item in board.items(m.snap) {
            m.panel = .shortcuts
            board.run(item, m)
            XCTAssertEqual(m.panel, item.media == nil ? nil : .shortcuts, item.name)
        }
        XCTAssertEqual(board.items(m.snap).filter { $0.media != nil }.count, 6)
    }
    func testNearbyOnlySaysWhatItKnows() {
        final class Finder: Discovery {
            var denied = false, done: (([Beacon]) -> Void)?
            func find(_ ids: Set<String>?, done: @escaping ([Beacon]) -> Void) { self.done = done }
            func stop() {}
        }
        let finder = Finder(), list = NearbyList(finder), key = DeviceKey(id: "d", key: "k")
        var mac = Mac(origin: "https://a.example.com", name: "Mac", device: key, added: .now)
        mac.near = "x"
        XCTAssertEqual(list.note(mac), "点按连接", "还没找过，不能说不在")
        list.scan([mac]); finder.denied = true; finder.done?([])
        XCTAssertEqual(list.note(mac), "点按连接", "不让找，也不能说不在")
        finder.denied = false; finder.done?([])
        XCTAssertEqual(list.note(mac), "不在同一个 Wi‑Fi，点按连接")
        mac.asleep = true
        XCTAssertEqual(list.note(mac), "它睡着了")
    }
}

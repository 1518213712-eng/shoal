// 回来不重连、配对码、后台等提醒、剪贴板先后、中转站、解锁。电脑那头是假的，握手和加密是真的。
import AVFoundation
import XCTest
@testable import Shoal

@MainActor final class PairTests: XCTestCase {
    private func raw(_ s: String) -> [UInt8] { B64.decode(s)! }
    private func key(_ s: String) -> Ephemeral { Ephemeral(try! .init(rawRepresentation: raw(s))) }
    /** docs/pocket.md 第十四节 4 的那组数。 */
    func testVector() throws {
        let phone = PairCode.Half(key("AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA"), n: raw("QUJDREVGR0hJSktMTU5PUA"))
        let mac = PairCode.Half(key("ZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5_gIGCg4Q"), n: raw("paanqKmqq6ytrq-wsbKztA"))
        XCTAssertEqual(B64.encode(phone.e.publicKey), "B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9_AsrhtHHw")
        XCTAssertEqual(B64.encode(mac.e.publicKey), "VxR2nRFr92Q2rnS8eT0sMK0ZA8WaxSc4BcfiaYtBDDY")
        XCTAssertEqual(PairCode.commit(phone), "kxDmhrowdfGJ1ActM_h2I4Zpq5OlitFab3WY_ZZsA44")
        for made in [try XCTUnwrap(PairCode.settle(.phone, phone, e: mac.e.publicKey, n: mac.n)), try XCTUnwrap(PairCode.settle(.mac, mac, e: phone.e.publicKey, n: phone.n))] {
            XCTAssertEqual(made.code, "122315")
            XCTAssertEqual(B64.encode(made.key), "sANPrI9c4OONI2peFbLctHHl23W5_WOpi_NwD2705Yk")
        }
        XCTAssertNil(PairCode.settle(.phone, phone, e: [1, 2], n: mac.n))
    }
    func testAddresses() {
        func get(_ s: String) -> String? { try? PairLink.address(s, typed: true).get() }
        XCTAssertEqual(get("mac.example.com"), "https://mac.example.com")
        XCTAssertEqual(get(" https://mac.example.com/ "), "https://mac.example.com")
        XCTAssertEqual(get("192.168.1.8:4790"), "http://192.168.1.8:4790")
        XCTAssertNil(get("http://8.8.8.8")); XCTAssertNil(get("hello world")); XCTAssertNil(get(""))
    }
}

@MainActor final class ReturnTests: XCTestCase {
    private var clock: FakeClock!, mac: FakeMac!, vault: Vault!, client: RemoteClient!, snaps: [Snapshot] = [], notes: [DeskCall] = [], readies = 0
    private let origin = "https://a.example.com", key = DeviceKey(id: "dev", key: B64.encode([UInt8](repeating: 5, count: 32)))
    private var phase: Phase { client.snap.phase }
    override func setUp() async throws {
        clock = FakeClock(); mac = FakeMac(); mac.can = ["desk", "notify", "tray", "power", "unlock"]; vault = Vault(MemoryStore()); snaps = []; notes = []; readies = 0
        mac.devices["dev"] = key.secret
        vault.remember(Mac(origin: origin, name: "Mac", device: key, added: .now, capabilities: mac.can))
        client = make()
    }
    private func make() -> RemoteClient {
        let c = RemoteClient(vault: vault, clock: clock, dial: { [mac] in mac!.dial($0) }, makePeer: { _ in nil })
        c.hooks.state = { [weak self] in self?.snaps.append($0) }
        c.hooks.note = { [weak self] in self?.notes.append($0) }
        c.hooks.ready = { [weak self] in self?.readies += 1 }
        return c
    }
    private var pong: JSON { ["t": "pong", "at": Date().timeIntervalSince1970 * 1000] }

    // MARK: 不换页

    /** 不管怎么断，只要没收到 no，held 一直是真的：界面就靠它不换页。 */
    func testEveryDropStaysHeldAndQuietForThreeSeconds() {
        client.connect(vault.macs[0]); XCTAssertEqual(phase, .live)
        snaps = []
        for _ in 0..<10 {
            mac.wire.drop(); clock.pass(500)
            client.background(); mac.wire.drop(); clock.pass(30_000); client.foreground(); clock.pass(500)
            XCTAssertEqual(phase, .live)
        }
        XCTAssertTrue(snaps.allSatisfy { $0.held && !$0.slow && $0.origin == origin }); XCTAssertTrue(Set(snaps.map(\.phase)).isSubset(of: [.live, .reconnecting, .connecting]))
        mac.reachable = false; mac.wire.drop(); clock.pass(2900); XCTAssertFalse(client.snap.slow)
        clock.pass(200); XCTAssertTrue(client.snap.slow)
        mac.reachable = true; clock.pass(10_000); XCTAssertEqual(phase, .live); XCTAssertFalse(client.snap.slow)
    }
    func testKilledAppGoesStraightBackToTheLastMac() {
        client.connect(vault.macs[0]); XCTAssertEqual(vault.last, origin)
        mac.reachable = false; client = make(); snaps = []
        XCTAssertTrue(client.resume())
        XCTAssertTrue(snaps.allSatisfy { $0.held && $0.phase == .reconnecting }); XCTAssertEqual(client.snap.mac, "Mac")
        mac.reachable = true; clock.pass(12_000); XCTAssertEqual(phase, .live)
        client.disconnect(); XCTAssertNil(vault.last)
        client = make(); XCTAssertFalse(client.resume(), "人自己断开的，下次从首页开始")
    }
    func testOnlyAPersonClosingEndsThePage() {
        client.connect(vault.macs[0]); mac.wire.say(["t": "no", "why": "closed"])
        XCTAssertEqual(phase, .closed); XCTAssertFalse(client.snap.held); XCTAssertNil(vault.last)
    }
    func testBusyWaitsWithoutLeaving() {
        client.connect(vault.macs[0]); mac.wire.say(["t": "no", "why": "busy"])
        XCTAssertEqual(phase, .busy); XCTAssertTrue(client.snap.held)
        clock.pass(4000); XCTAssertEqual(phase, .live)
    }
    func testMovedKeepsThePageAndDoesNotFight() {
        client.connect(vault.macs[0]); mac.wire.say(["t": "no", "why": "moved"]); mac.wire.drop(); let n = mac.wires.count
        clock.pass(60_000); XCTAssertEqual(phase, .moved); XCTAssertTrue(client.snap.held); XCTAssertEqual(mac.wires.count, n)
        client.reconnectNow(); XCTAssertEqual(phase, .live)
    }
    /** 只看对话时不让电脑点亮屏幕。 */
    func testChatOnlyNeverAsksForThePicture() {
        client.connect(vault.macs[0]); clock.pass(20_000); mac.wire.say(pong)
        XCTAssertFalse(mac.wires.flatMap { $0.types() }.contains("relay")); XCTAssertEqual(mac.wire.last("eyes")?["on"] as? Bool, false)
        client.eyes(true); XCTAssertEqual(mac.wire.last("eyes")?["on"] as? Bool, true)
        clock.pass(2600); XCTAssertTrue(mac.wire.types().contains("relay"))
    }
    func testMacScreenPush() {
        client.connect(vault.macs[0])
        mac.wire.say(["t": "push", "p": ["t": "mac", "dark": true, "locked": true]])
        XCTAssertEqual(client.snap.macScreen, MacScreen(dark: true, locked: true)); XCTAssertEqual(phase, .live)
        mac.wire.say(["t": "push", "p": ["t": "mac", "picture": "lost"]]); XCTAssertEqual(client.snap.macScreen, MacScreen(lost: true))
        mac.wire.say(["t": "push", "p": ["t": "mac"]]); XCTAssertEqual(client.snap.macScreen, MacScreen())
    }

    // MARK: 后台等提醒

    func testTellKeepsTheSocketAndClimbsTheLadder() {
        client.notifying = true
        client.connect(vault.macs[0]); XCTAssertTrue(mac.wire.got.contains { $0["do"] as? String == "notify.app" })
        client.background(tell: true); XCTAssertEqual(mac.wire.last("rest")?["tell"] as? Bool, true)
        mac.wire.say(["t": "push", "p": ["t": "note", "id": "n1", "kind": "done", "title": "做完了", "talk": "a"]])
        XCTAssertEqual(notes.first?.talk, "a")
        mac.reachable = false; let n = mac.wires.count; mac.wire.drop()
        var at = [Double](); let start = clock.now
        for _ in 0..<200 { let was = mac.wires.count; clock.pass(1000); if mac.wires.count > was { at.append((clock.now - start) / 1000) } }
        XCTAssertGreaterThan(mac.wires.count, n)
        // 每回没连上要等满 10 秒才算，再隔 5、15、60 秒
        XCTAssertEqual(Array(at.prefix(4)), [2, 17, 42, 112])
        mac.reachable = true; clock.pass(61_000)
        XCTAssertEqual(phase, .live); XCTAssertEqual(mac.wire.last("rest")?["tell"] as? Bool, true); XCTAssertFalse(mac.wire.types().contains("look"))
        XCTAssertEqual(readies, 1, "后台接上不碰剪贴板"); client.foreground(); XCTAssertEqual(readies, 2)
    }
    func testLetGoSendsRestAndStopsRetryingUntilForeground() {
        client.connect(vault.macs[0])
        let wire = mac.wire
        client.background(tell: true)
        client.stopListening()
        XCTAssertEqual(wire.types().suffix(2), ["rest", "rest"])
        XCTAssertNil(wire.last("rest")?["tell"])
        XCTAssertFalse(wire.isOpen)
        clock.pass(600_000)
        XCTAssertEqual(mac.wires.count, 1)
        client.foreground()
        XCTAssertEqual(mac.wires.count, 2)
        XCTAssertEqual(phase, .live)
    }

    func testWithoutTellNothingRunsInBackground() {
        client.connect(vault.macs[0]); client.background(); XCTAssertEqual(mac.wire.last("rest")?["tell"] as? Bool ?? false, false)
        let n = mac.wires.count; mac.wire.drop(); clock.pass(300_000); XCTAssertEqual(mac.wires.count, n)
    }
    func testDeadSocketInBackgroundIsFound() {
        client.connect(vault.macs[0]); client.background(tell: true); let n = mac.wires.count
        mac.wire.alive = false; clock.pass(RemoteClient.watchEvery + 2100)
        XCTAssertEqual(mac.wires.count, n + 1); XCTAssertEqual(phase, .live)
    }

    // MARK: 配对码

    func testPairByAddress() {
        vault.forget(origin); client.pair(origin)
        let code = client.snap.pair.code
        XCTAssertEqual(code?.count, 6); XCTAssertEqual(code, mac.wire.code)
        mac.wire.type("000000x"); XCTAssertEqual(phase, .pair)
        // 去电脑前输码，手机切到后台又回来，还是这个码
        client.background(); clock.pass(20_000); mac.wire.type(code); client.foreground()
        mac.ok(mac.wire, keep: DeviceKey(id: "new", key: key.key))
        XCTAssertEqual(phase, .live); XCTAssertTrue(client.snap.usingDevice); XCTAssertEqual(vault.last, origin); XCTAssertEqual(mac.wires.count, 1)
        mac.wire.drop(); clock.pass(500); XCTAssertEqual(phase, .live); XCTAssertEqual(mac.wire.frame["d"] as? String, "new")
    }
    func testPairReasonsAndNewCode() {
        vault.forget(origin); mac.refuse = "off"; client.pair(origin); XCTAssertEqual(client.snap.pair.why, .off); XCTAssertNil(client.snap.pair.code)
        mac.refuse = "busy"; clock.pass(7000); XCTAssertEqual(client.snap.pair.why, .busy)
        mac.refuse = nil; clock.pass(7000); let first = client.snap.pair.code; XCTAssertNotNil(first); XCTAssertNil(client.snap.pair.why)
        clock.pass(PairCode.lasts + 10); XCTAssertNotNil(client.snap.pair.code); XCTAssertEqual(client.snap.pair.code, mac.wire.code)
        mac.reachable = false; mac.wire.drop(); clock.pass(12_000); XCTAssertEqual(client.snap.pair.why, .net)
        client.disconnect(); let n = mac.wires.count; clock.pass(60_000); XCTAssertEqual(mac.wires.count, n); XCTAssertEqual(phase, .idle)
    }

    // MARK: 停在哪儿

    func testPlaceAndFrameSurviveARelaunch() throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString), cache = RecentCache(folder: file), secret = [UInt8](repeating: 3, count: 32)
        defer { cache.erase() }
        let place = Place(page: 1, panel: "shelf", fresh: false, anchor: "m9", drafts: ["a": "写到一半"])
        try cache.save(Recent(desk: nil, place: place, thread: "a", items: (0..<120).map { .init(id: "m\($0)", at: Double($0), t: .say, text: "x") }), origin: "a", secret: secret)
        let back = try XCTUnwrap(cache.load(origin: "a", secret: secret))
        XCTAssertEqual(back.place, place); XCTAssertTrue(back.items.contains { $0.id == "m9" }, "停在前面读的，那一条也得在")
        cache.save(frame: Data([1, 2, 3]), origin: "a", secret: secret)
        XCTAssertEqual(cache.frame(origin: "a", secret: secret), Data([1, 2, 3])); XCTAssertNil(cache.frame(origin: "b", secret: secret))
        cache.erase(); XCTAssertNil(cache.load(origin: "a", secret: secret)); XCTAssertNil(cache.frame(origin: "a", secret: secret))
    }
    /** 换走以后应用被收走，每台没发的草稿都还在；移除哪台清哪台，太多了丢最久的。 */
    func testEveryMacKeepsItsOwnDraft() throws {
        let cache = RecentCache(folder: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)), secret = [UInt8](repeating: 3, count: 32)
        defer { cache.erase() }
        func save(_ mac: String) throws { try cache.save(Recent(place: Place(drafts: ["t": "给" + mac])), origin: mac, secret: secret); cache.save(frame: Data(mac.utf8), origin: mac, secret: secret) }
        func draft(_ mac: String) -> String? { cache.load(origin: mac, secret: secret)?.place?.drafts["t"] }
        try save("甲"); try save("乙")
        XCTAssertEqual(draft("甲"), "给甲"); XCTAssertEqual(draft("乙"), "给乙"); XCTAssertEqual(cache.frame(origin: "甲", secret: secret), Data("甲".utf8))
        cache.erase("甲"); XCTAssertNil(draft("甲")); XCTAssertNil(cache.frame(origin: "甲", secret: secret)); XCTAssertEqual(draft("乙"), "给乙")
        for i in 0..<RecentCache.most {
            try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: Double(i) - 100)], ofItemAtPath: cache.file(i == 0 ? "乙" : "\(i - 1)").path)
            try save("\(i)")
        }
        XCTAssertNil(draft("乙"), "超过上限先丢最久没用的"); XCTAssertNil(cache.frame(origin: "乙", secret: secret)); XCTAssertEqual(draft("0"), "给0")
        // 升级前只有一份，是谁的谁接着用。
        let old = cache.folder.appendingPathExtension("bin")
        try FileManager.default.moveItem(at: cache.file("3"), to: old)
        XCTAssertNil(draft("别的")); XCTAssertEqual(draft("3"), "给3"); try save("5"); XCTAssertEqual(draft("3"), "给3")
        try save("3"); XCTAssertFalse(FileManager.default.fileExists(atPath: old.path)); XCTAssertEqual(draft("3"), "给3")
    }
    func testModelKeepsThePageUntilThePersonLeaves() {
        let m = AppModel(store: MemoryStore(), available: { true })
        var s = Snapshot(can: [.desk], phase: .live, origin: origin, usingDevice: true, held: true)
        m.changed(s)
        let p = m.pocket; XCTAssertTrue(m.up); p?.draft = "写到一半"; m.panel = .shelf
        for phase in [Phase.reconnecting, .connecting, .busy, .away, .moved, .wait, .live] { s.phase = phase; m.changed(s); XCTAssertTrue(m.up, phase.rawValue); XCTAssertTrue(m.pocket === p) }
        XCTAssertNil(m.hush); s.phase = .reconnecting; m.changed(s); XCTAssertNil(m.hush); s.slow = true; m.changed(s); XCTAssertEqual(m.hush?.text, T("正在接上"))
        XCTAssertEqual(m.panel, .shelf); XCTAssertEqual(m.pocket?.draft, "写到一半")
        s.held = false; s.phase = .closed; m.changed(s); XCTAssertFalse(m.up)
        m.changed(Snapshot()); XCTAssertNil(m.pocket)
    }
    /** 电脑把手机移除了、重新配对：从对话开始，上次开着的那一页不自己冒出来。 */
    func testPairingAgainClosesWhatWasOpen() {
        let m = AppModel(store: MemoryStore(), available: { true })
        for (open, after) in [(.shelf, nil), (.computer, nil), (.notice, nil), (.settings, .settings)] as [(Panel, Panel?)] {
            m.changed(Snapshot(can: [.desk], phase: .live, origin: origin, usingDevice: true, held: true)); m.panel = open
            m.changed(Snapshot(phase: .pair, origin: origin, forgotten: true)); XCTAssertNil(m.pocket); XCTAssertEqual(m.panel, after, open.rawValue)
            m.changed(Snapshot(can: [.desk], phase: .live, origin: origin, held: true)); XCTAssertNotNil(m.pocket); XCTAssertEqual(m.panel, after, open.rawValue)
            m.changed(Snapshot()); m.panel = nil
        }
    }
    func testSplashOnlyForANewMac() {
        let m = AppModel(store: MemoryStore(), available: { true })
        m.changed(Snapshot(phase: .reconnecting, origin: origin, held: true)); XCTAssertFalse(m.newcomer)
        m.changed(Snapshot()); m.changed(Snapshot(phase: .pair, origin: origin)); XCTAssertTrue(m.newcomer)
    }
}

@MainActor private final class FakeBoard: Clipboard {
    var count = 1, holds: Copied?, reads = 0, writes: [Copied] = []
    func read() async -> Copied? { reads += 1; return holds }
    func write(_ what: Copied) { writes.append(what); holds = what; count += 1 }
    func copy(_ s: String) { holds = .text(s); count += 1 }
}
@MainActor final class ClipTests: XCTestCase {
    private var link: DeskLink!, shelf: Shelf!, board: FakeBoard!, clip: ClipSync!, box: UserDefaults!, stamp: String?, now: JSON = [:], put: [String] = [], added: [String] = [], serial = 100, online = true
    override func setUp() async throws {
        box = UserDefaults(suiteName: "clip-test"); box.removePersistentDomain(forName: "clip-test")
        link = DeskLink(clock: FakeClock()); shelf = Shelf(link); board = FakeBoard(); clip = ClipSync(link, shelf, board, box: box)
        stamp = "c0"; put = []; added = []; online = true
        now = ["stamp": "c0", "ago": 600_000, "text": "旧的"]
        clip.stamp = { [weak self] in self?.stamp }; clip.remember = { [weak self] in self?.stamp = $0 }
        link.send = { [weak self] data in
            guard let self, online, let m = try? JSONSerialization.jsonObject(with: data) as? JSON, let n = m["n"] as? Int else { return false }
            let arg = m["arg"] as? JSON ?? [:]
            var reply: JSON = [:]
            switch m["do"] as? String {
            case "clip.now": reply = now
            case "clip.put": put.append(arg["text"] as? String ?? "?"); serial += 1; reply = ["stamp": "p\(serial)"]
            case "tray.add": added.append(arg["text"] as? String ?? "?"); reply = ["id": "t\(added.count)"]
            default: break
            }
            DispatchQueue.main.async { self.link.receive(Data(encode(["t": "back", "n": n, "ok": true, "data": reply]))) }
            return true
        }
        link.arm([.tray, .files])
        clip.sync(); await clip.idle()
        XCTAssertEqual(board.reads, 0, "头一次用只记下编号，以前复制的不碰")
    }
    private func round() async { clip.sync(); await clip.idle() }
    func testPhoneNewer() async {
        board.copy("手机上的"); await round()
        XCTAssertEqual(put, ["手机上的"]); XCTAssertEqual(stamp, "p101"); XCTAssertTrue(board.writes.isEmpty)
        now["stamp"] = "p101"; await round(); XCTAssertEqual(board.reads, 1, "同一份只读一次"); XCTAssertEqual(put.count, 1)
    }
    func testMacNewer() async {
        now = ["stamp": "c1", "ago": 600_000, "text": "电脑上的"]; await round()
        XCTAssertEqual(board.writes, [.text("电脑上的")]); await round()
        XCTAssertEqual(board.writes.count, 1); XCTAssertEqual(board.reads, 0, "自己写的不倒回去"); XCTAssertTrue(put.isEmpty)
    }
    func testBothNewUsesTheMinuteRuleAndLosesNothing() async {
        board.copy("手机一"); now = ["stamp": "c1", "ago": 30_000, "text": "电脑一"]; await round()
        XCTAssertEqual(board.writes, [.text("电脑一")]); XCTAssertEqual(added, ["手机一"]); XCTAssertTrue(put.isEmpty)
        board.copy("手机二"); now = ["stamp": "c2", "ago": 90_000, "text": "电脑二"]; await round()
        XCTAssertEqual(put, ["手机二"]); XCTAssertEqual(added, ["手机一", "电脑二"]); XCTAssertEqual(board.writes.count, 1)
        board.copy("手机三"); now = ["stamp": "c3", "text": "说不准多久"]; await round(); XCTAssertEqual(put.last, "手机三")
    }
    func testRefusedPasteIsNotAskedAgain() async {
        board.count += 1; board.holds = nil; await round(); await round()
        XCTAssertEqual(board.reads, 1); XCTAssertTrue(put.isEmpty)
    }
    func testPushesWriteOnceAndKeepUnsentPhoneCopy() async {
        clip.pushed(Clip(stamp: "c5", text: "推来的")); await clip.idle(); clip.pushed(Clip(stamp: "c5", text: "推来的")); clip.copied(); await clip.idle()
        XCTAssertEqual(board.writes, [.text("推来的")]); XCTAssertTrue(put.isEmpty)
        clip.pushed(Clip(stamp: "c6", none: "secret")); await clip.idle(); XCTAssertEqual(board.writes.count, 1); XCTAssertEqual(stamp, "c6")
    }
    func testOfflineNeverReadsAndUnsentIsSentLater() async {
        link.disconnect(); board.copy("断着时复制的"); clip.copied(); await round(); XCTAssertEqual(board.reads, 0)
        link.arm([.tray, .files]); await round(); XCTAssertEqual(put, ["断着时复制的"])
        clip.on = false; board.copy("关了"); await round(); XCTAssertEqual(board.reads, 1)
    }
    func testLargeTextIsLeftAlone() async {
        board.copy(String(repeating: "x", count: ClipSync.text + 1)); await round(); XCTAssertTrue(put.isEmpty); await round(); XCTAssertEqual(board.reads, 1)
    }

    // MARK: 中转站

    private func item(_ id: String, _ at: Double, from: String? = "mac") -> TrayItem { TrayItem(id: id, kind: .file, name: id, size: 10, at: at, from: .init(id: from, name: "x", kind: nil)) }
    func testNewsCountsOthersOnceSeenIsGone() async throws {
        var saved: Double?
        shelf.remember = { saved = $0 }; shelf.begin(seen: 5, me: "dev"); shelf.loaded = true
        shelf.arrived(item("a", 4)); shelf.arrived(item("b", 9)); shelf.arrived(item("c", 8)); shelf.arrived(item("d", 10, from: "dev"))
        XCTAssertEqual(shelf.items.map(\.id), ["d", "b", "c", "a"]); XCTAssertEqual(shelf.badge, "2")
        shelf.watching = true; XCTAssertEqual(shelf.badge, ""); XCTAssertEqual(saved, 10)
        shelf.watching = false; shelf.arrived(item("e", 12)); XCTAssertEqual(shelf.news, 1); shelf.gone("e"); XCTAssertEqual(shelf.news, 0)
        try await shelf.put("一段字"); XCTAssertEqual(added, ["一段字"])
    }
}

@MainActor final class UnlockTests: XCTestCase {
    private var link: DeskLink!, passes: MemoryPass!, unlock: Unlock!, asked: [String] = [], answer = ""
    override func setUp() async throws {
        link = DeskLink(clock: FakeClock()); passes = MemoryPass(); unlock = Unlock(link, passes, face: { true }); asked = []; answer = ""
        link.send = { [weak self] data in
            guard let self, let m = try? JSONSerialization.jsonObject(with: data) as? JSON, let n = m["n"] as? Int else { return false }
            asked.append((m["arg"] as? JSON)?["pass"] as? String ?? "")
            let bad = answer
            DispatchQueue.main.async { self.link.receive(Data(encode(bad.isEmpty ? ["t": "back", "n": n, "ok": true, "data": [:]] : ["t": "back", "n": n, "ok": false, "error": bad]))) }
            return true
        }
        link.arm([.unlock, .power])
    }
    private func settle() async { for _ in 0..<40 { try? await Task.sleep(for: .milliseconds(10)); if !unlock.busy { break } }; try? await Task.sleep(for: .milliseconds(20)) }
    func testFirstTimeAsksThenRemembersPerMac() async {
        unlock.start("a", remembered: true); XCTAssertTrue(unlock.open && unlock.canKeep)
        unlock.pass = "pw"; unlock.submit(); XCTAssertEqual(unlock.pass, "", "发出去就不留在框里"); await settle()
        XCTAssertFalse(unlock.open); XCTAssertEqual(asked, ["pw"]); XCTAssertTrue(passes.has("a")); XCTAssertFalse(passes.has("b"))
        unlock.start("a", remembered: true); await settle(); XCTAssertEqual(asked, ["pw", "pw"]); XCTAssertFalse(unlock.open)
        unlock.start("b", remembered: true); XCTAssertTrue(unlock.open)
    }
    func testWrongPasswordForgetsTheSavedOne() async {
        for text in ["密码不对", "密码不对。", "Wrong password", "Wrong password."] {
            passes.save("a", "old"); answer = text; unlock.start("a", remembered: true); await settle()
            XCTAssertFalse(passes.has("a"), text); XCTAssertTrue(unlock.open); XCTAssertEqual(unlock.why, text); unlock.close()
        }
        passes.save("a", "old"); answer = "连错 5 次，10 分钟后再试"; unlock.start("a", remembered: true); await settle()
        XCTAssertTrue(passes.has("a"), "不是密码的错，存着的留着"); XCTAssertEqual(unlock.why, answer)
    }
    func testOneTimeMacIsNotKept() async {
        unlock.start("a", remembered: false); XCTAssertFalse(unlock.canKeep); unlock.pass = "pw"; unlock.submit(); await settle(); XCTAssertFalse(passes.has("a"))
        unlock.start("a", remembered: false); unlock.pass = "半截"; unlock.conceal(); XCTAssertEqual(unlock.pass, "")
    }
    func testForgettingTheMacDropsItsPassword() {
        let vault = Vault(MemoryStore(), passes: passes), key = DeviceKey(id: "d", key: B64.encode([UInt8](repeating: 5, count: 32)))
        for o in ["https://a.com", "https://b.com"] { vault.remember(Mac(origin: o, name: o, device: key, added: .now)); passes.save(o, "x") }
        vault.forget("https://a.com"); XCTAssertFalse(passes.has("https://a.com")); XCTAssertTrue(passes.has("https://b.com"))
        _ = vault.erase(); XCTAssertTrue(passes.saved.isEmpty)
    }
}

@MainActor private final class FakeBell: Bell {
    var state: Bool?, grant = true, rang: [String] = []
    func allowed() async -> Bool? { state }
    func ask() async -> Bool { state = grant; return grant }
    func ring(_ call: DeskCall, _ origin: String) { rang.append(call.id) }
}
@MainActor final class NoticeTests: XCTestCase {
    func testSwitchPermissionAndOncePerID() async throws {
        let box = UserDefaults(suiteName: "notice-test")!; box.removePersistentDomain(forName: "notice-test")
        let bell = FakeBell(), link = DeskLink(clock: FakeClock()), n = Notice(bell, box: box)
        var changes = [Bool]()
        n.changed = { changes.append($0) }
        func settle() async { for _ in 0..<50 where n.busy { try? await Task.sleep(for: .milliseconds(5)) } }
        n.arrived(DeskCall(id: "0", kind: "done", title: "x"), "a"); XCTAssertTrue(bell.rang.isEmpty, "没开就不弹")
        bell.grant = false; n.turn(true, link); await settle(); XCTAssertFalse(n.on); XCTAssertTrue(n.denied)
        bell.grant = true; n.turn(true, link); await settle(); XCTAssertTrue(n.working); XCTAssertEqual(changes, [true])
        for id in ["1", "1", "2", "1"] { n.arrived(DeskCall(id: id, kind: "done", title: "x"), "a") }
        XCTAssertEqual(bell.rang, ["1", "2"])
        let again = Notice(bell, box: box); again.arrived(DeskCall(id: "2", kind: "done", title: "x"), "a"); XCTAssertEqual(bell.rang.count, 2, "重开以后也只弹一次")
        bell.state = false; await n.check(); XCTAssertFalse(n.working); XCTAssertEqual(changes.last, false)
        bell.state = true; await n.check(); XCTAssertTrue(n.working)
        n.turn(false, link); await settle(); XCTAssertFalse(n.on)
    }
    /** 真的放起来：静音那段是合法的音频，关掉就停。 */
    func testSilentAudioPlaysAndStops() {
        let alive = KeepAlive(); alive.start(); XCTAssertTrue(alive.playing)
        NotificationCenter.default.post(name: AVAudioSession.mediaServicesWereResetNotification, object: nil); XCTAssertTrue(alive.playing)
        alive.stop(); XCTAssertFalse(alive.playing || alive.on)
    }
}

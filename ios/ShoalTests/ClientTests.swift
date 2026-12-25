import XCTest
@testable import Shoal

@MainActor final class ClientTests: XCTestCase {
    private var clock: FakeClock!, mac: FakeMac!, store: MemoryStore!, vault: Vault!, client: RemoteClient!, peers: [FakePeer] = [], phases: [Phase] = [], swaps = 0, acks: [() -> Void] = []
    private let link = PairLink(origin: "https://a.example.com", secret: [UInt8](repeating: 9, count: 16))
    private let key = DeviceKey(id: "dev", key: B64.encode([UInt8](repeating: 5, count: 32)))

    override func setUp() async throws { clock = FakeClock(); mac = FakeMac(); store = MemoryStore(); vault = Vault(store); peers = []; phases = []; swaps = 0; acks = []; client = make() }
    private func make() -> RemoteClient {
        let c = RemoteClient(vault: vault, clock: clock, dial: { [mac] in mac!.dial($0) }, makePeer: { [weak self] _ in let p = FakePeer(); self?.peers.append(p); return p })
        c.hooks.state = { [weak self] s in if self?.phases.last != s.phase { self?.phases.append(s.phase) } }
        c.hooks.swap = { [weak self] in self?.swaps += 1 }
        c.hooks.jpeg = { [weak self] _, ack in self?.acks.append(ack) }
        return c
    }
    private func live() { client.connect(link); mac.ok(mac.wire) }
    private func remembered() { live_(keep: key) }
    private func live_(keep: DeviceKey) { client.connect(link); mac.ok(mac.wire, keep: keep) }
    private var phase: Phase { client.snap.phase }

    // MARK: 连上、等允许

    func testScanWaitAllow() {
        client.connect(link)
        XCTAssertEqual(phase, .wait); XCTAssertEqual(mac.wire.hello["name"] as? String, "iPhone"); XCTAssertNil(mac.wire.hello["token"]); XCTAssertEqual(mac.wire.types(), ["ping"])
        clock.pass(60_000)
        XCTAssertEqual(phase, .wait, "等人点允许最多一分钟，这期间电脑什么都不说")
        mac.ok(mac.wire)
        XCTAssertEqual(phase, .live); XCTAssertEqual(client.snap.mac, "Mac"); XCTAssertEqual(client.snap.water, "reef"); XCTAssertEqual(mac.wires.count, 1)
        XCTAssertEqual(vault.session?.token, "tok"); XCTAssertTrue(vault.macs.isEmpty)
    }
    /** 等电脑点允许时切出去再回来，不会自己断开重来：一断，那张码就作废了。 */
    func testLeavingWhileWaitingKeepsTheSocket() {
        client.connect(link)
        client.background(); clock.pass(5000); client.foreground(); client.networkChanged()
        clock.pass(10_000)
        XCTAssertEqual(phase, .wait); XCTAssertEqual(mac.wires.count, 1); XCTAssertEqual(mac.wire.probed, 2)
        mac.ok(mac.wire); XCTAssertEqual(phase, .live)
    }
    func testWaitSocketFoundDeadReconnects() {
        client.connect(link); mac.wire.alive = false
        client.background(); client.foreground(); clock.pass(1)
        XCTAssertEqual(mac.wires.count, 2)
    }
    func testEveryRefusalStops() {
        for (why, want) in [("denied", Phase.denied), ("used", .used), ("expired", .expired), ("closed", .closed)] {
            client = make(); client.connect(link); let n = mac.wires.count
            mac.wire.say(["t": "no", "why": why])
            XCTAssertEqual(phase, want); clock.pass(60_000); XCTAssertEqual(mac.wires.count, n, why)
        }
    }

    // MARK: 口令和钥匙的先后

    func testNewCodeWinsOverRememberedMacAndProvesItself() {
        vault.remember(Mac(origin: link.origin, name: "旧", device: key, added: .now))
        client.connect(link)
        XCTAssertNil(mac.wire.frame["d"]); XCTAssertEqual(mac.wire.hello["was"] as? String, "dev"); XCTAssertNotNil(mac.wire.frame["previous"])
        XCTAssertFalse(client.snap.usingDevice)
    }
    /** 坏码不能悄悄换成记住的钥匙去连。 */
    func testBadCodeNeverFallsBackToTheRememberedKey() {
        vault.remember(Mac(origin: link.origin, name: "Mac", device: key, added: .now)); mac.devices["dev"] = key.secret
        client.connect(PairLink(origin: link.origin, secret: [UInt8](repeating: 1, count: 16)))
        clock.pass(20_000)
        XCTAssertEqual(phase, .badSecret); XCTAssertTrue(mac.wires.allSatisfy { $0.frame["d"] == nil }); XCTAssertEqual(vault.macs.count, 1)
    }
    func testRememberedMacConnectsWithoutACode() {
        vault.remember(Mac(origin: link.origin, name: "Mac", device: key, added: .now)); mac.devices["dev"] = key.secret
        client.connect(vault.macs[0])
        XCTAssertEqual(phase, .live); XCTAssertTrue(client.snap.usingDevice); XCTAssertEqual(mac.wire.frame["d"] as? String, "dev"); XCTAssertNotNil(vault.macs[0].seen); XCTAssertEqual(vault.macs[0].water, "reef")
    }
    /** 刚选了「记住」，头一回断线就用记住的钥匙接回来，不靠已经作废的二维码。 */
    func testFirstDropAfterRememberUsesTheNewKey() {
        remembered()
        XCTAssertEqual(vault.macs.first?.device, key); XCTAssertNil(vault.session); XCTAssertTrue(client.snap.usingDevice)
        mac.wire.drop()
        XCTAssertEqual(phase, .reconnecting)
        clock.pass(500)
        XCTAssertEqual(phase, .live); XCTAssertEqual(mac.wire.frame["d"] as? String, "dev")
    }
    func testRememberThatCannotBeSavedSaysSo() {
        final class Broken: SecretStore { func read(_ key: String) -> Data? { nil }; func write(_ key: String, _ value: Data?) -> Bool { false } }
        vault = Vault(Broken()); client = make(); remembered()
        XCTAssertTrue(client.snap.unsaved); XCTAssertEqual(phase, .live)
        mac.wire.drop(); clock.pass(500); XCTAssertEqual(phase, .live, "这一次照样能接上")
    }
    func testShortKeyIsNotSaved() {
        client.connect(link); mac.ok(mac.wire, keep: DeviceKey(id: "dev", key: "AAAA"))
        XCTAssertTrue(vault.macs.isEmpty); XCTAssertEqual(phase, .live)
    }
    /** 电脑不认了：直接给配对码，不用重新扫。 */
    func testForgottenRemovesTheKeyAndShowsACode() {
        vault.remember(Mac(origin: link.origin, name: "Mac", device: key, added: .now)); vault.passes.save(link.origin, "x")
        client.connect(vault.macs[0])
        XCTAssertEqual(phase, .pair); XCTAssertTrue(client.snap.forgotten); XCTAssertTrue(vault.macs.isEmpty); XCTAssertFalse(vault.passes.has(link.origin))
        XCTAssertEqual(client.snap.pair.code, mac.wire.code); XCTAssertNotNil(client.snap.pair.code)
        mac.wire.type(client.snap.pair.code); mac.ok(mac.wire, keep: DeviceKey(id: "new", key: key.key))
        XCTAssertEqual(phase, .live); XCTAssertEqual(vault.macs.map(\.device.id), ["new"]); XCTAssertFalse(client.snap.forgotten)
    }
    /** 迟到的「不认识」只删它那一把，刚换上的新钥匙留着。 */
    func testLateForgottenKeepsANewerKey() {
        let old = Mac(origin: link.origin, name: "Mac", device: DeviceKey(id: "gone", key: key.key), added: .now)
        mac.reachable = false
        vault.remember(old); client.connect(old); vault.remember(Mac(origin: link.origin, name: "Mac", device: key, added: .now))
        mac.wire.isOpen = true; mac.wire.onOpen()
        XCTAssertEqual(phase, .pair); XCTAssertEqual(vault.macs.first?.device, key)
    }
    func testSeveralMacsAreKeptApart() {
        for (i, o) in ["https://a.com", "https://b.com", "http://192.168.1.2:9000"].enumerated() { vault.remember(Mac(origin: o, name: "\(i)", device: DeviceKey(id: "\(i)", key: key.key), added: .now)) }
        vault.update("https://b.com") { $0.name = "新名" }; vault.forget("https://a.com")
        XCTAssertEqual(vault.macs.map(\.name), ["2", "新名"]); XCTAssertEqual(Vault(store).macs.count, 2)
    }

    // MARK: 断线重连

    func testDropWithATokenComesStraightBack() {
        live(); mac.wire.drop(); clock.pass(500)
        XCTAssertEqual(phase, .live); XCTAssertEqual(mac.wire.hello["token"] as? String, "tok"); XCTAssertEqual(phases, [.connecting, .wait, .live, .reconnecting, .live])
    }
    /** 那头好像不认这次的口令了：页面不动，说一声，给一条重新配对的路。分不清是网络还是口令，接着试。 */
    func testRepeatedRejectsAfterLiveSayStaleAndKeepThePage() {
        live(); let good = mac.psk; mac.psk = [UInt8](repeating: 1, count: 16); mac.wire.drop()
        clock.pass(30_000)
        XCTAssertEqual(phase, .reconnecting); XCTAssertTrue(client.snap.stale && client.snap.held && client.snap.slow); XCTAssertNotNil(vault.session)
        mac.psk = good; clock.pass(12_000)
        XCTAssertEqual(phase, .live); XCTAssertFalse(client.snap.stale || client.snap.slow)
    }
    func testUnreachableKeepsTryingWithBackoffAndSaysStuck() {
        live(); mac.reachable = false; mac.wire.drop()
        clock.pass(120_000)
        XCTAssertEqual(phase, .reconnecting); XCTAssertTrue(client.snap.stuck)
        let n = mac.wires.count; XCTAssertLessThan(n, 20)
        mac.reachable = true; client.reconnectNow()
        XCTAssertEqual(phase, .live); XCTAssertFalse(client.snap.stuck)
    }
    func testRememberedMacOffIsAwayNotForgotten() {
        vault.remember(Mac(origin: link.origin, name: "Mac", device: key, added: .now)); mac.devices["dev"] = key.secret; mac.reachable = false
        client.connect(vault.macs[0]); clock.pass(90_000)
        XCTAssertEqual(phase, .reconnecting); XCTAssertTrue(client.snap.held); XCTAssertEqual(vault.macs.count, 1)
        mac.reachable = true; clock.pass(25_000); XCTAssertEqual(phase, .live)
    }
    func testSilentLinkIsNoticed() {
        live(); let w = mac.wire
        clock.pass(8000); XCTAssertEqual(phase, .live)
        clock.pass(6000)
        XCTAssertFalse(mac.wire === w); XCTAssertEqual(phase, .live)
    }
    /** 另一处接管了这条连接：停下，不和它抢。 */
    func testTakenOverStopsReconnecting() {
        remembered(); mac.wire.say(["t": "no", "why": "closed"]); mac.wire.drop(); clock.pass(60_000)
        XCTAssertEqual(phase, .closed); XCTAssertEqual(mac.wires.count, 1); XCTAssertEqual(vault.macs.count, 1)
        client.restart(); XCTAssertEqual(phase, .live)
    }
    func testDisconnectSaysByeAndStays() {
        live(); let w = mac.wire; client.disconnect(); clock.pass(60_000)
        XCTAssertEqual(w.types().last, "bye"); XCTAssertEqual(phase, .idle); XCTAssertEqual(mac.wires.count, 1); XCTAssertNil(vault.session)
    }
    func testAppKilledResumesWithinTwelveHours() {
        live(); client = make()
        XCTAssertTrue(client.resume()); XCTAssertEqual(phase, .live)
        client = make(); XCTAssertFalse(client.resume(now: .now.addingTimeInterval(12 * 3600 + 1))); XCTAssertNil(vault.session)
        client.connect(link); client = make(); XCTAssertFalse(client.resume(), "还没被允许过的不能接着用")
    }

    // MARK: 后台、换网络

    func testBackgroundRestsAndReturnsWithNewLook() {
        mac.asks = [["id": "a", "who": "Codex", "title": "npm test"]]
        live(); XCTAssertEqual(client.snap.asks.count, 1)
        client.background()
        XCTAssertEqual(mac.wire.types().last, "rest"); XCTAssertTrue(client.snap.asks.isEmpty, "看不见的时候不留旧卡片")
        mac.wire.say(["t": "asks", "list": [["id": "b", "who": "Codex", "title": "new"]]]); XCTAssertTrue(client.snap.asks.isEmpty)
        clock.pass(5000); client.foreground()
        XCTAssertEqual(mac.wire.types().last, "look"); XCTAssertEqual(mac.wires.count, 1); XCTAssertEqual(swaps, 1)
        mac.wire.say(["t": "asks", "list": [["id": "b", "who": "Codex", "title": "new"]]]); XCTAssertEqual(client.snap.asks.first?.title, "new")
        clock.pass(1000); XCTAssertEqual(mac.wires.count, 1)
    }
    /** 睡多久都先问一声：套接字还活着就直接用，没回音才在后面换一条。 */
    func testLongSleepUsesALiveSocketAndReplacesADeadOne() {
        live(); client.background(); clock.pass(600_000); client.foreground()
        mac.wire.say(["t": "pong", "at": Date().timeIntervalSince1970 * 1000]); clock.pass(2500)
        XCTAssertEqual(mac.wires.count, 1); XCTAssertEqual(phase, .live)
        client.background(); clock.pass(600_000); client.foreground(); clock.pass(2500)
        XCTAssertEqual(mac.wires.count, 2); XCTAssertEqual(phase, .live); XCTAssertFalse(phases.contains(.closed))
    }
    func testDiedWhileAsleepComesBackWithoutLeavingTheScreen() {
        live(); client.background(); mac.wire.drop(); clock.pass(3000)
        XCTAssertEqual(mac.wires.count, 1, "睡着不重连"); phases = []
        client.foreground(); clock.pass(1)
        XCTAssertEqual(phase, .live); XCTAssertFalse(phases.contains(.connecting)); XCTAssertGreaterThan(swaps, 0)
    }
    func testNetworkChangeProbesThenReplacesADeadSocket() {
        live(); client.networkChanged(); XCTAssertEqual(mac.wire.types().last, "ping")
        mac.wire.say(["t": "pong", "at": Date().timeIntervalSince1970 * 1000]); clock.pass(2500); XCTAssertEqual(mac.wires.count, 1, "有回音就不动")
        client.networkChanged(); clock.pass(2400); XCTAssertEqual(mac.wires.count, 2); XCTAssertEqual(phase, .live)
    }
    func testNetworkChangeRetriesAWaitingBackoffNow() {
        live(); mac.reachable = false; mac.wire.drop(); clock.pass(40_000); mac.reachable = true
        // 正停在两次重试之间
        clock.pass(11_000)
        if phase != .live { client.networkChanged() }
        XCTAssertEqual(phase, .live)
    }

    // MARK: 直连和中转

    func testRelayAfterTwoAndAHalfSecondsThenBackToDirect() {
        live(); mac.wire.say(["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]])
        XCTAssertEqual((mac.wire.last("rtc")?["sdp"] as? JSON)?["type"] as? String, "answer")
        clock.pass(2400); XCTAssertNil(mac.wire.last("relay"))
        clock.pass(200); XCTAssertNotNil(mac.wire.last("relay"))
        mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay"]); mac.wire.jpeg(); mac.wire.jpeg()
        XCTAssertEqual(client.snap.link, .relay); acks[0](); acks[1](); XCTAssertEqual(mac.wire.last("ack")?["n"] as? Int, 2)
        peers[0].up(); XCTAssertEqual(peers[0].sent, ["shoal:frame-ready"], "真看见画面才说")
        mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "direct"]); XCTAssertEqual(client.snap.link, .direct)
        client.input(.click(.left, n: 1)); XCTAssertEqual(peers[0].sent.count, 2); XCTAssertNil(mac.wire.last("input"))
        peers[0].channelOpen = false; client.input(.click(.left, n: 1)); XCTAssertNil(mac.wire.last("input"))
    }
    func testDirectInTimeNeverAsksForRelay() {
        live(); mac.wire.say(["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]]); peers[0].up(); clock.pass(3000); XCTAssertNil(mac.wire.last("relay"))
    }
    func testDirectFailingFallsBack() {
        live(); mac.wire.say(["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]]); peers[0].up(); mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "direct"])
        peers[0].onHealth(.shaky); clock.pass(300); peers[0].onHealth(.up); clock.pass(600); XCTAssertNotNil(mac.wire.last("relay"), "断开就先停操作并请求中转")
        peers[0].onHealth(.shaky); clock.pass(700); XCTAssertNotNil(mac.wire.last("relay"))
    }
    func testLateMessagesFromAnOldPeerAreIgnored() {
        live(); let offer: JSON = ["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]]
        mac.wire.say(offer); mac.wire.say(offer); XCTAssertTrue(peers[0].closed)
        let n = mac.wire.got.count; peers[0].onAnswer("晚到"); peers[0].onHealth(.failed); XCTAssertEqual(mac.wire.got.count, n)
    }
    func testSwitchingDisplayAndQuality() {
        live(); client.show(display: "2"); XCTAssertEqual(mac.wire.last("look")?["display"] as? String, "2")
        client.use(.smooth); XCTAssertEqual(mac.wire.last("look")?["quality"] as? String, "smooth")
        mac.wire.drop(); clock.pass(500); XCTAssertEqual(mac.wire.last("look")?["quality"] as? String, "smooth", "重连以后画质还是手机上选的那个")
    }

    // MARK: 待确认

    func testAnswerRules() {
        mac.asks = [["id": "q", "who": "c", "title": "放哪儿", "question": true, "desktopOnly": true, "options": [["title": "上面"], ["title": "下面"]]], ["id": "own", "who": "c", "title": "自己写", "question": true, "desktopOnly": true], ["id": "long", "who": "c", "title": "太长", "desktopOnly": true], ["id": "run", "who": "c", "title": "npm test"]]
        live()
        client.answer("q", ok: true); client.answer("q", ok: true, picks: []); client.answer("own", ok: true); client.answer("long", ok: true); client.answer("没有", ok: true)
        XCTAssertNil(mac.wire.last("answer"))
        client.answer("q", ok: true, picks: ["下面"]); XCTAssertEqual(mac.wire.last("answer")?["picks"] as? [String], ["下面"])
        // 旧列表还在路上：刚答的不能再冒出来
        mac.wire.say(["t": "asks", "list": mac.asks]); XCTAssertFalse(client.snap.asks.contains { $0.id == "q" })
        client.answer("q", ok: true, picks: ["上面"]); client.answer("run", ok: true)
        let sent = mac.wire.got.filter { $0["t"] as? String == "answer" }
        XCTAssertEqual(sent.map { $0["id"] as? String }, ["q", "run"]); XCTAssertNil(sent[1]["picks"])
    }
    /** 电脑没收这次回答，把还等着的换个编号重新给：要能再冒出来。 */
    func testRefusedAnswerComesBack() {
        mac.asks = [["id": "a", "who": "c", "title": "npm test"]]; live()
        client.answer("a", ok: true); XCTAssertTrue(client.snap.asks.isEmpty)
        mac.wire.say(["t": "asks", "list": [["id": "a2", "who": "c", "title": "npm test", "desktopOnly": true]]])
        XCTAssertEqual(client.snap.asks.map(\.id), ["a2"])
    }
    func testAnswersNeedALiveLink() {
        mac.asks = [["id": "a", "who": "c", "title": "x"]]; live(); let w = mac.wire
        client.background(); client.answer("a", ok: true); XCTAssertNil(w.last("answer"))
    }
    func testWatchSurvivesReconnect() {
        live(); client.watch("t1"); mac.wire.drop(); clock.pass(500)
        XCTAssertEqual(mac.wire.last("watch")?["talk"] as? String, "t1")
        client.watch(nil); XCTAssertTrue(mac.wire.last("watch")?["talk"] is NSNull)
    }
}

extension ClientTests {
    func testLockedWithoutPasscode() {
        let settings = Settings(), old = settings.lock
        defer { settings.lock = old }
        settings.lock = true
        let model = AppModel(store: MemoryStore(), available: { false })
        XCTAssertTrue(model.locked)
        model.scene(.background)
        model.scene(.active)
        XCTAssertTrue(model.locked)
    }

    func testLockErasesBeforeOpening() {
        let settings = Settings(), old = settings.lock
        defer { settings.lock = old }
        settings.lock = true
        let model = AppModel(store: store, available: { false })
        vault.remember(Mac(origin: link.origin, name: "Mac", device: key, added: .now))
        vault.session = Session(origin: link.origin, secret: B64.encode(link.secret), token: "test", at: .now)
        model.eraseAndUnlock()
        XCTAssertTrue(store.values.isEmpty)
        XCTAssertFalse(model.locked || model.settings.lock)
        model.setLock(true)
        XCTAssertFalse(model.settings.lock)
    }

    func testFailedEraseStaysLocked() {
        final class Broken: SecretStore {
            func read(_ key: String) -> Data? { nil }
            func write(_ key: String, _ value: Data?) -> Bool { false }
        }
        let settings = Settings(), old = settings.lock
        defer { settings.lock = old }
        settings.lock = true
        let model = AppModel(store: Broken(), available: { false })
        model.eraseAndUnlock()
        XCTAssertTrue(model.locked && model.settings.lock && model.removalFailed)
    }

    func testPanelReappearanceCancelsPress() {
        let m = AppModel(store: MemoryStore())
        let ask = Ask(id: "a", who: "Codex", title: "build")
        m.gate.update([ask], live: true)
        m.gate.measured("a", clipped: false)
        Thread.sleep(forTimeInterval: 0.5)
        m.gate.down("a", .allow)
        m.panel = .settings
        m.panel = nil
        XCTAssertEqual(m.gate.up("a", .allow), .nothing)
    }

    func testInactiveCoversPairing() {
        let model = AppModel(store: MemoryStore())
        model.panel = .paste
        model.scene(.inactive)
        XCTAssertTrue(model.curtain)
        model.scene(.active)
        XCTAssertFalse(model.curtain)
    }

    func testRemovedMacCannotRedial() {
        remembered()
        let saved = vault.macs[0]
        mac.wire.drop()
        XCTAssertTrue(client.forget(saved.origin))
        XCTAssertTrue(vault.macs.isEmpty)
        XCTAssertEqual(clock.waiting, 0)
        client.networkChanged()
        client.background(); client.foreground()
        client.restart(); client.connect(saved)
        clock.pass(60_000)
        XCTAssertEqual(mac.wires.count, 1)
        XCTAssertTrue(client.stopped)
    }

    func testDirectLossStopsInput() {
        live()
        mac.wire.say(["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]])
        peers[0].up()
        mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "direct"])
        let sent = peers[0].sent.count, count = swaps
        peers[0].onHealth(.shaky)
        client.input(.click(.left, n: 1))
        XCTAssertGreaterThan(swaps, count)
        XCTAssertEqual(peers[0].sent.count, sent)
        XCTAssertNil(mac.wire.last("input"))
        XCTAssertTrue(client.snap.frozen)
        mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay"])
        mac.wire.jpeg()
        client.input(.click(.left, n: 1))
        XCTAssertNil(mac.wire.last("input"))
        client.relayDisplayed()
        client.input(.click(.left, n: 1))
        XCTAssertNotNil(mac.wire.last("input"))
    }

    func testIdleDirectIsNotFrozen() {
        live()
        mac.wire.say(["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]])
        peers[0].up()
        mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "direct"])
        for _ in 1...6 {
            mac.wire.say(["t": "pong", "at": 1])
            clock.pass(3000)
        }
        XCTAssertFalse(client.snap.frozen)
        XCTAssertNil(mac.wire.last("relay"))
        peers[0].onHealth(.failed)
        XCTAssertTrue(client.snap.frozen)
        XCTAssertNotNil(mac.wire.last("relay"))
    }

    func testSwitchRejectsOldFrames() {
        live()
        let old: JSON = ["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay"]
        mac.wire.say(old)
        client.show(display: "2")
        mac.wire.jpeg(); mac.wire.say(old); mac.wire.jpeg()
        XCTAssertEqual(client.snap.display, "2")
        XCTAssertTrue(acks.isEmpty)
        mac.wire.say(["t": "look", "display": "2", "w": 1440, "h": 900, "link": "relay"])
        mac.wire.jpeg()
        XCTAssertEqual(acks.count, 1)
    }
}

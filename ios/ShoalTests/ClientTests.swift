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
    func testOrderedTypingAcrossShortLoss() throws {
        live(); mac.wire.say(["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]])
        let p = peers[0]
        p.up(); mac.wire.say(["t":"look","display":"1","w":1440,"h":900,"link":"direct","order":7])
        p.onPulse("shoal:pulse")
        p.onHealth(.shaky); client.input(.text("a"))
        clock.pass(100); p.onHealth(.up); client.input(.text("b"))
        let first = try XCTUnwrap(mac.wire.last("input"))
        let last = try XCTUnwrap(JSONSerialization.jsonObject(with: Data((p.sent.last ?? "").utf8)) as? JSON)
        // 中转晚到时，直连先带回未确认的第一段，再交第二段。
        let texts = p.sent.compactMap { line -> String? in
            guard let m = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? JSON else { return nil }
            return (m["e"] as? JSON)?["s"] as? String
        }
        XCTAssertEqual(texts, ["a", "b"])
        XCTAssertEqual(first["id"] as? Int, 1)
        XCTAssertEqual(last["id"] as? Int, 2)
        XCTAssertEqual(first["epoch"] as? Int, 7)
        XCTAssertEqual(last["epoch"] as? Int, 7)
        mac.wire.say(["t":"applied","epoch":7,"id":2])
        clock.pass(1500)
        XCTAssertEqual(mac.wire.got.filter { $0["t"] as? String == "input" }.count, 1)
    }
    func testPulseAndPendingInput() {
        live(); mac.wire.say(["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]])
        let p = peers[0]
        p.up(); mac.wire.say(["t":"look","display":"1","w":1440,"h":900,"link":"direct"])
        p.onPulse("shoal:pulse")
        for _ in 0..<3 {
            clock.pass(1000); XCTAssertNil(mac.wire.last("relay"))
            p.onPulse(p.motions.last ?? "")
        }
        client.input(.click(.left, n: 1)); p.onPulse("shoal:ack:1")
        client.input(.text("a")); clock.pass(1500)
        XCTAssertNotNil(mac.wire.last("relay")); XCTAssertFalse(p.closed)
        XCTAssertEqual(mac.wire.got.compactMap { $0["id"] as? Int }, [2])
    }
    func testPulseParksOnRelayAndRestartsOnDirect() {
        live()
        let offer: JSON = ["t": "rtc", "sdp": ["type":"offer", "sdp":"v=0"]]
        mac.wire.say(offer)
        let p = peers[0]
        p.up(); p.onPulse("shoal:pulse")
        mac.wire.say(["t":"look","display":"1","w":1440,"h":900,"link":"direct"])
        clock.pass(1500)
        XCTAssertNotNil(mac.wire.last("relay"))
        mac.wire.say(["t":"look","display":"1","w":1440,"h":900,"link":"relay"])
        mac.wire.jpeg(); client.relayDisplayed()
        let count = p.motions.count
        clock.pass(1000)
        XCTAssertEqual(p.motions.count, count)
        p.up()
        mac.wire.say(["t":"look","display":"1","w":1440,"h":900,"link":"direct"])
        clock.pass(150)
        XCTAssertGreaterThan(p.motions.count, count)
    }

    func testLongRelaySkipsOffersUntilNetworkChanges() {
        live()
        mac.wire.say(["t":"look","display":"1","w":1440,"h":900,"link":"relay"])
        let offer: JSON = ["t":"rtc","sdp":["type":"offer","sdp":"v=0"]]
        for _ in 0..<6 { mac.wire.say(offer) }
        XCTAssertEqual(peers.count, 4)
        client.networkChanged()
        XCTAssertNotNil(mac.wire.last("retry"))
        mac.wire.say(offer)
        XCTAssertEqual(peers.count, 5)
    }

    func testDirectFailingFallsBack() {
        live(); mac.wire.say(["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]]); peers[0].up(); mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "direct"])
        peers[0].onHealth(.shaky); clock.pass(200); peers[0].onHealth(.up); clock.pass(600)
        XCTAssertNil(mac.wire.last("relay"), "抖一下自己好了，不换路"); XCTAssertEqual(client.snap.link, .direct); XCTAssertFalse(peers[0].closed)
        peers[0].onHealth(.shaky); clock.pass(400); XCTAssertNotNil(mac.wire.last("relay")); XCTAssertFalse(peers[0].closed, "先要中转，直连那条留着")
    }
    /** 抖了一秒：中转顶着，直连自己好了，看见真画面就切回来。 */
    func testShakyDirectHealsOnTheSamePeer() {
        live(); mac.wire.say(["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]]); peers[0].up()
        let look: (String) -> JSON = { ["t": "look", "display": "1", "w": 1440, "h": 900, "link": $0] }
        mac.wire.say(look("direct"))
        peers[0].onHealth(.shaky)
        let sent = peers[0].sent.count
        client.input(.click(.left, n: 1)); XCTAssertEqual(peers[0].sent.count, sent); XCTAssertNotNil(mac.wire.last("input"), "断着的通道里会攒着，改走另一条")
        clock.pass(400); mac.wire.say(look("relay")); mac.wire.jpeg(); client.relayDisplayed()
        XCTAssertEqual(client.snap.link, .relay); XCTAssertFalse(client.snap.frozen)
        clock.pass(600); peers[0].onHealth(.up); XCTAssertEqual(client.snap.link, .relay, "连上了还不算，要看见画面")
        peers[0].onFrame(); XCTAssertEqual(peers[0].sent.last, "shoal:frame-ready")
        mac.wire.say(look("direct")); XCTAssertEqual(client.snap.link, .direct); XCTAssertFalse(client.snap.frozen); XCTAssertEqual(peers.count, 1)
        client.input(.click(.left, n: 1)); XCTAssertTrue(peers[0].sent.last!.contains("click"))
    }
    /** 真断了：走着中转，电脑重新发起，眼前的画面和操作都不停，新的一路出了画面再切。 */
    func testMacRedialsWhileRelayingAndComesBackToDirect() {
        live(); let offer: JSON = ["t": "rtc", "sdp": ["type": "offer", "sdp": "v=0"]]
        let look: (String) -> JSON = { ["t": "look", "display": "1", "w": 1440, "h": 900, "link": $0] }
        mac.wire.say(offer); peers[0].up(); mac.wire.say(look("direct"))
        peers[0].onHealth(.failed); XCTAssertTrue(peers[0].closed)
        mac.wire.say(look("relay")); mac.wire.jpeg(); client.relayDisplayed()
        let count = swaps
        mac.wire.say(offer); XCTAssertEqual(peers.count, 2); XCTAssertEqual(swaps, count); XCTAssertFalse(client.snap.frozen); XCTAssertEqual(client.snap.link, .relay)
        client.input(.click(.left, n: 1)); XCTAssertNotNil(mac.wire.last("input"))
        peers[1].up(); mac.wire.say(look("direct")); XCTAssertEqual(client.snap.link, .direct); XCTAssertFalse(client.snap.frozen)
    }
    /** 切成小块的图：每块都说收到，拼齐了才画；新的一张来了，没收完的不要。 */
    func testParcels() {
        live(); XCTAssertEqual(mac.wire.last("able")?["parts"] as? Bool, true)
        mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay"])
        let head: (Int, Int, Int) -> [UInt8] = { [$0, $1, $2].flatMap { v in (0..<4).map { UInt8(v >> (24 - $0 * 8) & 255) } } }
        mac.wire.parcel(head(1, 0, 5) + [1, 2, 3]); XCTAssertEqual(mac.wire.last("got")?["at"] as? Int, 3); XCTAssertEqual(acks.count, 0)
        mac.wire.parcel(head(2, 0, 4) + [9, 8]); mac.wire.parcel(head(1, 3, 5) + [4, 5]); XCTAssertEqual(acks.count, 0, "旧的那张不再收")
        mac.wire.parcel(head(2, 2, 4) + [7, 6]); XCTAssertEqual(acks.count, 1); acks[0](); XCTAssertEqual(mac.wire.last("ack")?["n"] as? Int, 2)
        mac.wire.parcel(head(3, 0, 99_000_000) + [1]); mac.wire.parcel([1, 2]); XCTAssertEqual(acks.count, 1)
    }
    func testDirectCancelsPartialParcelAndSwitchCancelsTyping() {
        live()
        let look: (String) -> JSON = { ["t":"look","display":"1","w":1440,"h":900,"link":$0,"order":4] }
        mac.wire.say(look("relay"))
        mac.wire.parcel([0,0,0,1, 0,0,0,0, 0,0,0,2, 7])
        mac.wire.say(["t":"rtc","sdp":["type":"offer","sdp":"v=0"]])
        peers[0].up()
        mac.wire.say(look("direct"))
        mac.wire.parcel([0,0,0,1, 0,0,0,1, 0,0,0,2, 8])
        XCTAssertEqual(mac.wire.last("got")?["at"] as? Int, 1)
        XCTAssertEqual(client.snap.link, .direct)
        XCTAssertTrue(acks.isEmpty)
        client.input(.text("a"))
        client.show(display: "2")
        clock.pass(3000)
        XCTAssertNil(mac.wire.last("input"))
    }
    func testRouteAndNetworkChange() {
        live(); mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay"])
        mac.wire.say(["t": "route", "route": ["link": "relay", "why": "failed", "same": true], "near": true])
        XCTAssertEqual(client.snap.route, Route(link: .relay, why: .failed, near: true))
        client.networkChanged(); XCTAssertNotNil(mac.wire.last("retry"))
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
        // 旧列表仍在路上，卡还在，但不能再发一次
        mac.wire.say(["t": "asks", "list": mac.asks]); XCTAssertTrue(client.snap.asks.contains { $0.id == "q" })
        client.answer("q", ok: true, picks: ["上面"]); client.answer("run", ok: true)
        let sent = mac.wire.got.filter { $0["t"] as? String == "answer" }
        XCTAssertEqual(sent.map { $0["id"] as? String }, ["q", "run"]); XCTAssertNil(sent[1]["picks"])
    }
    /** 电脑没收这次回答，把还等着的换个编号重新给：要能再冒出来。 */
    func testRefusedAnswerComesBack() {
        mac.asks = [["id": "a", "who": "c", "title": "npm test"]]; live()
        client.answer("a", ok: true); XCTAssertEqual(client.snap.asks.first?.id,"a")
        mac.wire.say(["t": "asks", "list": [["id": "a2", "who": "c", "title": "npm test", "desktopOnly": true]]])
        XCTAssertEqual(client.snap.asks.map(\.id), ["a2"])
    }
    func testAnswersNeedALiveLink() {
        mac.asks = [["id": "a", "who": "c", "title": "x"]]; live(); let w = mac.wire
        client.background(); XCTAssertFalse(client.answer("a", ok: true)); XCTAssertNil(w.last("answer"))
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
        peers[0].onHealth(.failed)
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

    func testUnplugWaitsForDisplayedFrame() {
        live()
        mac.wire.say(["t":"look","display":"1","w":1440,"h":900,"link":"relay","order":3])
        mac.wire.jpeg(); client.relayDisplayed()
        mac.wire.say(["t":"displays","list":[["id":"2","name":"B","w":1920,"h":1080]],"display":"2"])
        XCTAssertTrue(client.snap.frozen)
        mac.wire.say(["t":"look","display":"2","w":1920,"h":1080,"link":"relay","order":4])
        client.input(.click(.left, n:1))
        mac.wire.jpeg()
        client.input(.text("x"))
        XCTAssertNil(mac.wire.last("input"))
        XCTAssertTrue(client.snap.frozen)
        client.relayDisplayed()
        XCTAssertFalse(client.snap.frozen)
        client.input(.text("x"))
        XCTAssertEqual(mac.wire.last("input")?["epoch"] as? Int, 4)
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

extension ClientTests {
    func testApprovalRetryAndOldServer() {
        mac.asks = [["id":"old","who":"Codex","title":"build"],["id":"new","who":"Codex","title":"build","area":"Weather"]]
        live()
        client.answer("old",ok:true,keep:"always")
        client.answer("new",ok:false,keep:"talk")
        XCTAssertNil(mac.wire.last("answer"))
        client.answer("new",ok:true,keep:"talk")
        XCTAssertEqual(mac.wire.last("answer")?["keep"] as? String,"talk")
        clock.pass(2999)
        client.answer("new",ok:true)
        XCTAssertEqual(mac.wire.got.filter { $0["t"] as? String == "answer" }.count,1)
        clock.pass(1)
        client.answer("new",ok:true)
        client.answer("old",ok:false)
        let sent=mac.wire.got.filter { $0["t"] as? String == "answer" }
        XCTAssertEqual(sent.count,3)
        XCTAssertNil(sent.last?["keep"])
        XCTAssertEqual(sent.last?["ok"] as? Bool,false)
    }
}

extension ClientTests {
    func testTwentyApprovalsWithoutRetry() {
        live()
        let gate = client.gate
        let other = ["id":"z","talk":"two","who":"Codex","title":"other"]
        var received = [String]()
        for i in 0..<20 {
            let id = "a\(i)"
            let row = ["id":id,"talk":"one","who":"Codex","title":String(repeating:"x",count:60)+id,"detail":String(repeating:"echo local sample\n",count:100)]
            func refresh(_ rows:[[String:String]]) {
                mac.wire.say(["t":"asks","list":rows])
                gate.update(client.snap.asks.filter { $0.talk == "one" },live:true)
            }
            refresh([row,other])
            gate.measured(id,clipped:true)
            clock.pass(400)
            refresh([other,row])
            gate.down(id,.allow)
            XCTAssertEqual(gate.up(id,.allow),.answer(ok:true,picks:nil))
            client.answer(id,ok:true)
            XCTAssertTrue(client.snap.asks.contains { $0.id == id })
            // 第十条回执晚到，仍只发一次。
            if i == 9 { clock.pass(1500) }
            let packets = mac.wire.got.filter { $0["t"] as? String == "answer" && $0["id"] as? String == id }
            XCTAssertEqual(packets.count,1)
            clock.pass(300)
            received.append(mac.wire.last("answer")?["id"] as? String ?? "")
            clock.pass(300)
            refresh([other])
            XCTAssertTrue(gate.cards.isEmpty)
            clock.pass(i == 9 ? 2500 : 4000)
        }
        XCTAssertEqual(received,(0..<20).map { "a\($0)" })
        XCTAssertEqual(mac.wire.got.filter { $0["t"] as? String == "answer" }.count,20)
    }
}

extension ClientTests {
    func testChangeApprovalAfterResume() {
        mac.asks = [["id":"a","who":"Codex","title":"build","talk":"one"]]
        live()
        let wire = mac.wire
        XCTAssertTrue(client.answer("a", ok:true))
        client.background()
        clock.pass(300)
        client.foreground()
        wire.say(["t":"asks","list":mac.asks])
        clock.pass(400)
        client.answer("a", ok:false)
        clock.pass(1000)
        XCTAssertTrue(client.answer("a", ok:true))
        clock.pass(1700)
        XCTAssertEqual(wire.got.filter { $0["t"] as? String == "answer" }.compactMap { $0["ok"] as? Bool }, [true,false,true])
    }
}

extension ClientTests {
    func testPendingApprovalAcrossPages() throws {
        mac.asks = [["id":"a","who":"Codex","title":"build","talk":"one","area":"Weather"]]
        live()
        let gate = client.gate
        let rows = client.snap.asks
        gate.update(rows,live:true)
        clock.pass(400)
        XCTAssertEqual(gate.up("a",.keep("talk"),voice:true),.answer(ok:true,picks:nil))
        XCTAssertTrue(client.answer("a",ok:true,keep:gate.card("a")?.keep))
        let delivery = try XCTUnwrap(gate.card("a")?.delivery)
        let start = delivery.sentAt
        gate.update([],live:true)
        gate.update(rows,live:true)
        XCTAssertTrue(gate.card("a")?.delivery === delivery)
        XCTAssertTrue(delivery.answered)
        client.background()
        gate.update([],live:false)
        XCTAssertTrue(delivery.answered)
        client.foreground()
        mac.wire.say(["t":"asks","list":mac.asks])
        gate.update(client.snap.asks,live:true)
        XCTAssertTrue(gate.card("a")?.delivery === delivery)
        XCTAssertTrue(delivery.failed)
        clock.pass(400)
        XCTAssertEqual(gate.up("a",.deny,voice:true),.answer(ok:false,picks:nil))
        XCTAssertTrue(client.answer("a",ok:false,keep:gate.card("a")?.keep))
        gate.timeout("a",sentAt:start)
        XCTAssertTrue(delivery.answered)
        XCTAssertFalse(delivery.allowed)
        XCTAssertNil(mac.wire.last("answer")?["keep"])
    }
}

extension ClientTests {
    func testSavingApprovalBlocksChanges() throws {
        mac.asks = [["id":"a","who":"Codex","title":"build","talk":"one","area":"Weather"]]
        live()
        let gate = client.gate
        gate.update(client.snap.asks,live:true)
        gate.flip("a",true)
        let card = try XCTUnwrap(gate.card("a"))
        XCTAssertTrue(client.answer("a",ok:true,keep:"always"))
        let sentAt = card.sentAt
        func refresh(_ busy:Bool) {
            var list = mac.asks
            if busy { list[0]["busy"] = true }
            mac.wire.say(["t":"asks","list":list])
            gate.update(client.snap.asks,live:true)
            clock.pass(400)
        }
        refresh(true)
        clock.pass(3001)
        gate.timeout("a",sentAt:sentAt)
        XCTAssertFalse(card.delivery.failed)
        XCTAssertEqual(gate.up("a",.deny,voice:true),.nothing)
        XCTAssertFalse(client.answer("a",ok:false))
        client.background()
        client.foreground()
        refresh(true)
        XCTAssertFalse(client.answer("a",ok:false))
        XCTAssertEqual(mac.wire.got.filter { $0["t"] as? String == "answer" }.count,1)
        refresh(false)
        let retry = try XCTUnwrap(gate.card("a"))
        XCTAssertTrue(retry.open)
        XCTAssertEqual(retry.number,card.number)
        XCTAssertEqual(retry.preview,card.preview)
        XCTAssertTrue(retry.failed)
        XCTAssertTrue(client.answer("a",ok:true,keep:"always"))
    }
}

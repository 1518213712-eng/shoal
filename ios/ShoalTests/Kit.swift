import XCTest
@testable import Shoal

/** 时间由测试说了算。 */
final class FakeClock: Clock {
    private final class Item: Ticket { let at: Double, n: Int, run: @MainActor () -> Void; var dead = false
        init(_ at: Double, _ n: Int, _ run: @escaping @MainActor () -> Void) { self.at = at; self.n = n; self.run = run }
        func cancel() { dead = true } }
    private(set) var now = 1_000_000.0
    private var items: [Item] = [], count = 0
    var waiting: Int { items.filter { !$0.dead }.count }
    func after(_ ms: Double, _ run: @escaping @MainActor () -> Void) -> Ticket {
        count += 1
        let i = Item(now + ms, count, run); items.append(i); return i
    }
    @MainActor func pass(_ ms: Double) {
        let end = now + ms
        while let i = items.filter({ !$0.dead && $0.at <= end }).min(by: { ($0.at, $0.n) < ($1.at, $1.n) }) {
            items.removeAll { $0 === i || $0.dead }
            now = max(now, i.at); i.run()
        }
        now = end
    }
}

/** 假的那头：真的握手、真的加密，电脑说什么由测试写。 */
@MainActor final class FakeWire: Wire {
    var onOpen: () -> Void = {}, onText: (String) -> Void = { _ in }, onData: ([UInt8]) -> Void = { _ in }, onClose: () -> Void = {}
    var isOpen = false, alive = true, probed = 0
    let origin: String, mac: FakeMac
    private var channel: Channel?
    private(set) var hello: JSON = [:], frame: JSON = [:], got: [JSON] = []
    init(_ origin: String, _ mac: FakeMac) { self.origin = origin; self.mac = mac }
    func open() { if mac.reachable { isOpen = true; onOpen() } }
    func probe(_ answer: @escaping (Bool) -> Void) { probed += 1; answer(alive) }
    func close() { isOpen = false }
    func drop() { isOpen = false; onClose() }
    /** 配对码那几步：先收承诺，亮出自己那一半，等人在电脑上输。 */
    private var half: PairCode.Half?, promise = "", key: [UInt8]?
    private(set) var code: String?
    private func pair(_ f: JSON) {
        if let no = mac.refuse { return onText(String(decoding: encode(["pair": 1, "no": no]), as: UTF8.self)) }
        if let c = f["c"] as? String {
            let mine = PairCode.Half()
            half = mine; promise = c
            return onText(String(decoding: encode(["pair": 1, "e": B64.encode(mine.e.publicKey), "n": B64.encode(mine.n)]), as: UTF8.self))
        }
        guard let mine = half, let e = (f["e"] as? String).flatMap(B64.decode), let n = (f["n"] as? String).flatMap(B64.decode), let made = PairCode.settle(.mac, mine, e: e, n: n) else { return XCTFail("配对") }
        code = made.code; key = made.key
    }
    func type(_ typed: String?) {
        guard isOpen, typed == code, code != nil else { return }
        mac.psk = key
        onText(#"{"pair":1,"ok":true}"#)
    }
    func send(_ text: String) {
        if let f = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? JSON, f["pair"] != nil { return pair(f) }
        guard let f = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? JSON, let h = try? JSONDecoder().decode(Hello.self, from: Data(text.utf8)) else { return }
        frame = f
        let id = f["d"] as? String
        let psk: [UInt8]?
        if let id { psk = mac.devices[id] } else { psk = mac.psk }
        guard let psk else { onText(#"{"no":"forgotten"}"#); return }
        guard let opened = h.open(psk, .phone) else { return drop() }
        hello = (try? JSONSerialization.jsonObject(with: Data(opened.json))) as? JSON ?? [:]
        let mine = Ephemeral()
        channel = Channel(.mac, psk: psk, mine: mine, theirs: opened.key)
        let back = Hello.seal(psk, .mac, mine, json: Array("{}".utf8))
        onText(String(decoding: try! JSONEncoder().encode(back), as: UTF8.self))
    }
    func send(_ bytes: [UInt8]) {
        guard isOpen, let f = channel?.open(bytes), let m = try? JSONSerialization.jsonObject(with: Data(f.body)) as? JSON else { return XCTFail("解不开手机发来的") }
        let first = got.isEmpty
        got.append(m)
        // 只连这一次的说了再见，电脑当场就不认它的口令了
        if m["t"] as? String == "bye", frame["d"] == nil { mac.token = "" }
        if first { mac.arrived(self, device: frame["d"] as? String) }
    }
    func say(_ m: JSON) { guard isOpen, let c = channel else { return }; onData(c.seal(FrameKind.json, encode(m))) }
    func jpeg(_ b: [UInt8] = [1]) { guard isOpen, let c = channel else { return }; onData(c.seal(FrameKind.jpeg, b)) }
    func parcel(_ b: [UInt8]) { guard isOpen, let c = channel else { return }; onData(c.seal(FrameKind.parcel, b)) }
    func types() -> [String] { got.compactMap { $0["t"] as? String } }
    func last(_ t: String) -> JSON? { got.last { $0["t"] as? String == t } }
}
@MainActor final class FakeMac {
    var psk: [UInt8]? = [UInt8](repeating: 9, count: 16), devices: [String: [UInt8]] = [:], reachable = true, wires: [FakeWire] = []
    /** 收到第一帧密文以后做什么。默认：记住的直接放行，扫码的等允许，带口令回来的直接放行。 */
    var token = "tok", water = "reef"
    var asks: [JSON] = [], can: [String] = []
    /** 不给配对码：off 没开门，busy 等的人太多。 */
    var refuse: String?
    var wire: FakeWire { wires.last! }
    func dial(_ origin: String) -> Wire { let w = FakeWire(origin, self); wires.append(w); return w }
    func arrived(_ w: FakeWire, device: String?) {
        let back = w.hello["token"] as? String
        if device != nil || back == token { ok(w) } else { w.say(back == nil ? ["t": "wait"] : ["t": "no", "why": "used"]) }
    }
    func ok(_ w: FakeWire, keep: DeviceKey? = nil) {
        var m: JSON = ["t": "ok", "token": token, "mac": "Mac", "displays": [["id": "1", "name": "A", "w": 1440, "h": 900], ["id": "2", "name": "B", "w": 1920, "h": 1080]], "display": "1", "ice": [], "water": water]
        if let keep { m["keep"] = ["id": keep.id, "key": keep.key]; devices[keep.id] = keep.secret; psk = nil }
        if !can.isEmpty { m["can"] = can }
        w.say(m)
        if !asks.isEmpty { w.say(["t": "asks", "list": asks]) }
    }
}
@MainActor final class FakePeer: Peer {
    var onPulse: (String) -> Void = { _ in }
    var onAnswer: (String) -> Void = { _ in }, onIce: (IceCandidate) -> Void = { _ in }, onFrame: () -> Void = {}, onChannel: (Bool) -> Void = { _ in }, onHealth: (PeerHealth) -> Void = { _ in }, onTrack: (AnyObject) -> Void = { _ in }
    var channelOpen = false, armed = 0, sent: [String] = [], closed = false, ices = 0
    func start(offer: String) { onAnswer("answer") }
    func add(_ ice: IceCandidate) { ices += 1 }
    func arm() { armed += 1 }
    var motions: [String] = []
    func motion(_ text: String) -> Bool { motions.append(text); return true }
    func send(_ text: String) -> Bool { guard channelOpen else { return false }; sent.append(text); return true }
    func close() { closed = true }
    func up() { channelOpen = true; onChannel(true); onHealth(.up); onFrame() }
}

/** 问对照端。没开就跳过，在 Xcode 里直接跑也不会红。 */
func ask(_ q: JSON) throws -> JSON {
    guard let base = ProcessInfo.processInfo.environment["SHOAL_ORACLE"], let url = URL(string: base) else { throw XCTSkip("没有对照端，用 ios/test.sh 跑") }
    var r = URLRequest(url: url); r.httpMethod = "POST"; r.httpBody = Data(encode(q))
    let wait = DispatchSemaphore(value: 0)
    var out: Data?
    URLSession.shared.dataTask(with: r) { d, _, _ in out = d; wait.signal() }.resume()
    XCTAssertEqual(wait.wait(timeout: .now() + 10), .success)
    return try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(out)) as? JSON)
}

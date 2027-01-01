// 和 shared/remote.ts、product/phone.ts 对应的消息。电脑那头对形状查得很严（多一个字段都不收），发出去的只写它认的。
import Foundation

typealias JSON = [String: Any]

private func dimension(_ n: Double) -> Bool { (1...65535).contains(n) && Int(exactly: n) != nil }
private func validTime(_ t: Double) -> Bool { (0...253402300799999).contains(t) && Int(exactly: t) != nil }

struct Display: Codable, Equatable, Identifiable {
    let id: String, name: String, w: Double, h: Double
    var valid: Bool { dimension(w) && dimension(h) }
}
struct IceServer: Codable, Equatable { let urls: String }
struct IceCandidate: Codable, Equatable {
    var candidate: String
    var sdpMid: String?
    var sdpMLineIndex: Int?
    var usernameFragment: String?
}
struct SessionDescription: Codable, Equatable { let type: String, sdp: String }
struct DeviceKey: Codable, Equatable {
    let id: String, key: String
    /** 钥匙长度不对的不收：存下来以后每次都连不上，比没存更糟。 */
    var secret: [UInt8]? {
        guard !id.isEmpty, let k = B64.decode(key), k.count == 32 else { return nil }
        return k
    }
}

enum Quality: String, Codable { case smooth, sharp, auto }
enum Link: String, Codable { case direct, relay }
enum Mod: String, Codable, CaseIterable { case cmd, alt, ctrl, shift }
enum MouseButton: String, Codable { case left, right }

/** 一下鼠标或键盘。坐标是 0–1，相对正在看的那块屏幕。 */
enum InputMsg: Equatable {
    case move(dx: Double, dy: Double)
    case to(x: Double, y: Double)
    case down(MouseButton), up(MouseButton)
    case click(MouseButton, n: Int)
    case scroll(dx: Double, dy: Double)
    case press(String, down: Bool)
    case text(String)
    case key(String, mods: [Mod] = [])

    var json: JSON {
        switch self {
        case let .move(dx, dy): ["k": "move", "dx": dx, "dy": dy]
        case let .to(x, y): ["k": "to", "x": x, "y": y]
        case let .down(b): ["k": "down", "b": b.rawValue]
        case let .up(b): ["k": "up", "b": b.rawValue]
        case let .click(b, n): ["k": "click", "b": b.rawValue, "n": n]
        case let .scroll(dx, dy): ["k": "scroll", "dx": dx, "dy": dy]
        case let .press(code, down): ["k": "press", "code": code, "down": down]
        case let .text(s): ["k": "text", "s": s]
        case let .key(key, mods): mods.isEmpty ? ["k": "key", "key": key] : ["k": "key", "key": key, "mods": mods.map(\.rawValue)]
        }
    }
}

/** 手机 → 电脑。 */
enum PhoneMsg {
    case answerSdp(String)
    case ice(IceCandidate)
    case relay
    case input(InputMsg)
    case ack(Int)
    /** 收得下切成小块的图，也想知道画面走的哪条路。老电脑不认识，当没听见。 */
    case able
    /** 第几张图收到第几个字节了。 */
    case got(Int, at: Int)
    /** 换了网络：走着中转的马上再试一次直连。 */
    case retry
    case look(display: String?, quality: Quality?)
    /** 这块屏幕现在要多细的画面。电脑报了 crisp 才能发，画面不断。 */
    case fit(px: Int?, quality: Quality)
    case answer(id: String, ok: Bool, picks: [String]?, keep: String? = nil)
    case eyes(Bool)
    case watch(String?)
    case ping(Int)
    /** tell：在后台也连着，有事要告诉我。 */
    case rest(tell: Bool), bye

    var json: JSON {
        switch self {
        case let .answerSdp(sdp): return ["t": "rtc", "sdp": ["type": "answer", "sdp": sdp]]
        case let .ice(c):
            var ice: JSON = ["candidate": c.candidate]
            if let m = c.sdpMid { ice["sdpMid"] = m }
            if let i = c.sdpMLineIndex { ice["sdpMLineIndex"] = i }
            if let u = c.usernameFragment { ice["usernameFragment"] = u }
            return ["t": "rtc", "ice": ice]
        case .relay: return ["t": "relay"]
        case let .input(e): return ["t": "input", "e": e.json]
        case let .ack(n): return ["t": "ack", "n": n]
        case .able: return ["t": "able", "parts": true]
        case let .got(n, at): return ["t": "got", "n": n, "at": at]
        case .retry: return ["t": "retry"]
        case let .look(display, quality):
            var m: JSON = ["t": "look"]
            if let display { m["display"] = display }
            if let quality { m["quality"] = quality.rawValue }
            return m
        case let .fit(px, quality):
            var m: JSON = ["t": "fit", "quality": quality.rawValue]
            if let px { m["px"] = px }
            return m
        case let .answer(id, ok, picks, keep):
            var m: JSON = ["t": "answer", "id": id, "ok": ok]
            if let picks { m["picks"] = picks }
            if let keep { m["keep"] = keep }
            return m
        case let .eyes(on): return ["t":"eyes","on":on]
        case let .watch(talk): return ["t": "watch", "talk": talk ?? NSNull()]
        case let .ping(at): return ["t": "ping", "at": at]
        case let .rest(tell): return tell ? ["t": "rest", "tell": true] : ["t": "rest"]
        case .bye: return ["t": "bye"]
        }
    }
    var bytes: [UInt8] { encode(json) }
}

func encode(_ json: JSON) -> [UInt8] {
    guard let d = try? JSONSerialization.data(withJSONObject: json, options: [.withoutEscapingSlashes]) else { return [] }
    return Array(d)
}

/** 待确认的一条。desktopOnly 的只能在电脑上批；有 options 的选择题手机上能答。 */
struct Ask: Codable, Equatable, Identifiable {
    struct Option: Codable, Equatable { let title: String; var why: String?; var best: Bool? }
    let id: String, who: String, title: String
    var detail: String?
    var talk: String?
    var desktopOnly: Bool?
    var project: String?
    var why: String?
    var question: Bool?
    var options: [Option]?
    var multi: Bool?
    struct Sender: Codable, Equatable { let name, face: String }
    var face: String?, by: Sender?, task: String?
    var area: String?, notice: String?
    var busy: Bool?
    // 标记变化要刷新界面，但不重排卡片。
    func sameContent(as other: Self) -> Bool {
        var copy = self
        copy.busy = other.busy
        return copy == other
    }
    var heading: String? { area ?? task ?? project }
    var sender: String? { task == nil ? nil : by?.name }

    // Swift 字符串相等会把不同的 Unicode 编码视为相同，审批须核对原文。
    static func == (a: Self, b: Self) -> Bool {
        let left = [a.id, a.who, a.title, a.detail, a.talk, a.project, a.why, a.face, a.by?.name, a.by?.face, a.task, a.area, a.notice]
        let right = [b.id, b.who, b.title, b.detail, b.talk, b.project, b.why, b.face, b.by?.name, b.by?.face, b.task, b.area, b.notice]
        guard a.busy == b.busy, left.map(bytes) == right.map(bytes), a.desktopOnly == b.desktopOnly,
              a.question == b.question, a.multi == b.multi, a.options?.count == b.options?.count else { return false }
        return zip(a.options ?? [], b.options ?? []).allSatisfy {
            bytes($0.title) == bytes($1.title) && bytes($0.why) == bytes($1.why) && $0.best == $1.best
        }
    }
    private static func bytes(_ s: String?) -> [UInt8]? { s.map { Array($0.utf8) } }

    var isQuestion: Bool { question == true }
    var isMulti: Bool { multi == true }
    var onMacOnly: Bool { desktopOnly == true }
}

enum TalkState: String, Codable { case work, ask, cut, done, unknown
    init(from decoder: Decoder) throws {
        self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
    }
}
struct Job: Codable, Equatable { let who: String, face: String, name: String, title: String; var state: TalkState; var result: String? }
struct Step: Codable, Equatable { let verb: String, what: String; var ok: Bool? }
/** 列表里的一段和它的详情共用一个样子：详情多出 steps、all、last。 */
struct Talk: Codable, Equatable, Identifiable {
    let id: String, project: String, title: String, face: String, boss: String
    var model: String?
    var state: TalkState
    var now: String?
    var valid: Bool { validTime(since) && (0...Int(Int32.max)).contains(more ?? 0) }
    var since: Double
    var jobs: [Job]
    var more: Int?
    var end: String?
    var steps: [Step]?
    var all: [Job]?
    var last: String?
}

/** 画面走的哪条路。why 是为什么在走中转；near 是在电脑上打开附近连接会更快。 */
struct Route: Codable, Equatable {
    enum Why: String, Codable { case slow, failed, lost }
    let link: Link
    var why: Why?
    var near = false
}

/** 电脑 → 手机。 */
enum MacMsg {
    struct Ok: Codable {
        let token: String, mac: String
        var macVersion: String?
        var press: Bool?
        var lang: String?
        let displays: [Display], display: String, ice: [IceServer]
        var keep: DeviceKey?
        var near: String?
        var water: String?
        var can: [String]?
    }
    enum No: String, Codable { case denied, used, expired, busy, closed, moved }

    case wait
    case ok(Ok)
    case displays([Display], display: String)
    case no(No)
    case offer(String)
    case ice(IceCandidate)
    case look(display: String, w: Double, h: Double, link: Link, order: Int?)
    case applied(epoch: Int, id: Int)
    case perms(screen: Bool, input: Bool)
    case route(Route)
    case asks([Ask])
    case board([Talk])
    case detail(Talk)
    case cursor(x: Double, y: Double)
    case pong(Double)

    /** 认不出来的（新版本多出来的、主屏幕配对码那种手机应用用不上的）返回空，不当成出错。 */
    static func parse(_ bytes: [UInt8]) -> MacMsg? {
        struct Any_: Codable {
            var t: String
            var order: Int?, epoch: Int?
            var list: Lossy?
            var display: String?, w: Double?, h: Double?, link: Link?
            var why: No?
            var sdp: SessionDescription?, ice: IceOrServers?
            var screen: Bool?, input: Bool?
            var talks: [Talk]?, talk: Talk?
            var x: Double?, y: Double?, at: Double?
        }
        let d = Data(bytes), coder = JSONDecoder()
        guard let m = try? coder.decode(Any_.self, from: d) else { return nil }
        switch m.t {
        case "wait": return .wait
        case "ok": return (try? coder.decode(Ok.self, from: d)).flatMap { $0.displays.allSatisfy(\.valid) ? .ok($0) : nil }
        case "displays":
            struct M: Codable { let list: [Display], display: String }
            return (try? coder.decode(M.self, from: d)).flatMap { $0.list.allSatisfy(\.valid) ? .displays($0.list, display: $0.display) : nil }
        case "asks":
            struct M: Codable { let list: [Ask] }
            return (try? coder.decode(M.self, from: d)).map { .asks($0.list) }
        case "no": return m.why.map(MacMsg.no)
        case "rtc":
            if let sdp = m.sdp { return sdp.type == "offer" ? .offer(sdp.sdp) : nil }
            if case let .candidate(c)? = m.ice, UInt16(exactly: c.sdpMLineIndex ?? 0) != nil { return .ice(c) }
            return nil
        case "look":
            guard let id = m.display, let w = m.w, let h = m.h, let link = m.link, dimension(w), dimension(h) else { return nil }
            return .look(display: id, w: w, h: h, link: link, order: m.order)
        case "applied":
            struct Receipt: Decodable { let id: Int }
            guard let epoch = m.epoch, epoch > 0, let ack = try? coder.decode(Receipt.self, from: d), ack.id > 0 else { return nil }
            return .applied(epoch: epoch, id: ack.id)
        case "route":
            struct M: Codable { struct R: Codable { let link: Link; var why: String? }; let route: R; var near: Bool? }
            return (try? coder.decode(M.self, from: d)).map { .route(Route(link: $0.route.link, why: $0.route.why.flatMap(Route.Why.init), near: $0.near == true)) }
        case "perms": return m.screen.flatMap { s in m.input.map { .perms(screen: s, input: $0) } }
        case "board": return m.talks.flatMap { $0.allSatisfy(\.valid) ? .board($0) : nil }
        case "detail": return m.talk.flatMap { $0.valid ? .detail($0) : nil }
        case "cursor":
            guard let x = m.x, let y = m.y, (0...1).contains(x), (0...1).contains(y) else { return nil }
            return .cursor(x: x, y: y)
        case "pong": return m.at.flatMap { validTime($0) ? .pong($0) : nil }
        default: return nil
        }
    }
    private struct Lossy: Codable { init(from decoder: Decoder) throws {}; func encode(to encoder: Encoder) throws {} }
    private enum IceOrServers: Codable {
        case candidate(IceCandidate), other
        init(from decoder: Decoder) throws { self = (try? IceCandidate(from: decoder)).map(Self.candidate) ?? .other }
        func encode(to encoder: Encoder) throws {}
    }
}

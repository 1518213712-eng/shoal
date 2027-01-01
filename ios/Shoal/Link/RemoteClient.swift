// 连电脑的全过程：配对、握手、等允许、画面走哪条路、断了怎么接回来。规则和 phone/src/client.ts 一样，
// 多出来的是手机应用才做得到的：换网络马上探一下、放到后台也连着等提醒、应用被系统收走以后还能接着用。
import Foundation

enum Phase: String {
    case idle, pair, connecting, wait, live, reconnecting, away, denied, used, expired, busy, closed, badSecret, moved
}
/** 屏幕上那 6 位数字。off 电脑没开门，busy 在等的太多，net 连不上；都会自己再试。 */
struct PairView: Equatable {
    enum Why { case off, busy, net }
    var code: String?, matched = false, why: Why?
}

struct Snapshot {
    var away: Departure?
    var lang: String?
    var can = Set<Capability>()
    var phase: Phase = .idle
    var origin = ""
    var usingDevice = false
    var pair = PairView()
    /** 电脑刚说不认这台手机了，正在重新配对。 */
    var forgotten = false
    /** 连上过，或者是记住的电脑：断了不换页，在后面自己接。 */
    var held = false
    /** 超过三秒还没接上，该说一声了。 */
    var slow = false
    /** 好几次一听就挂断，电脑多半不认这次的口令了。 */
    var stale = false
    var macScreen = MacScreen()
    /** 连着好几次没连上：光说「正在重连」不够。 */
    var localDenied = false
    var stuck = false
    var frozen = false
    /** 选了记住，但钥匙串没存进去。 */
    var unsaved = false
    var water: String?
    var macVersion: String?
    var press = false
    var mac = ""
    var displays: [Display] = []
    var display = ""
    var screen = CGSize.zero
    var link: Link?
    var route: Route?
    var rtt: Int?
    var screenAllowed = true, inputAllowed = true
    var asks: [Ask] = []
    var talks: [Talk] = []
    var detail: Talk?
    var quality = Quality.auto
}

// 采集窗主动发起协商。保留短断的头几次快试，长期走中转才跳过多余的整轮协商。
struct DirectRetry {
    private var tries = 0
    private var next = 0.0
    mutating func accept(at now: Double) -> Bool {
        guard now >= next else { return false }
        tries += 1
        if tries >= 4 {
            next = now + (tries == 4 ? 60_000 : tries == 5 ? 180_000 : 600_000)
        }
        return true
    }
}

@MainActor final class RemoteClient {
    var language = "en" { didSet { if language != oldValue { desk.open(language) } } }
    let desk: DeskLink, pointer: PointerSession
    private var preferredQuality = Quality.auto
    /** 整块画面的长边在这块屏幕上占多少物理像素，和上次告诉电脑的。 */
    private var span = 0, fitted: (px: Int, quality: Quality)?, fitTimer: Ticket?
    struct Hooks {
        var state: (Snapshot) -> Void = { _ in }
        /** 画面要换一路了：先把眼前这一帧留住。 */
        var swap: () -> Void = {}
        /** 切到后台，画面停了：留住最后一帧。 */
        var rest: () -> Void = {}
        /** 直连的画面轨道。空的是没有了。 */
        var track: (AnyObject?) -> Void = { _ in }
        var jpeg: ([UInt8], @escaping () -> Void) -> Void = { $1() }
        var cursor: (Double, Double) -> Void = { _, _ in }
        /** 在后台等到的一条提醒。 */
        var note: (DeskCall) -> Void = { _ in }
        /** 电脑的剪贴板换了一份。 */
        var clip: (Clip) -> Void = { _ in }
        /** 接上了，人正看着：该对的东西对一遍。 */
        var ready: () -> Void = {}
    }
    /** 这一次拿什么去连。 */
    private struct Target { let origin: String; var psk: [UInt8]; var device: DeviceKey?; var token: String? }

    static let directWait = 2500.0
    /** ICE 说断了，其实已经两三秒没收到东西。再等这么一下，没好就先让中转顶着，直连那条留着等它自己好。 */
    static let shakyWait = 300.0
    static let firstRetry = 450.0, maxRetry = 10_000.0
    static func pingEvery(watching: Bool) -> Double { watching ? 3000 : 15_000 }
    private var directRetry = DirectRetry()
    /**
     多久没动静算断、中转多久没图算画面停了。原画一张有几 MB，整张到齐之前这边一个字节都看不见，
     心跳的回音也排在它后面，所以会传原画的电脑多等一会儿。电脑按实测的网速挑大小，一张最多走 0.9 秒、4 MB，
     网突然变慢也就再多几秒。
     */
    static let quietFor = 9000.0, stallFor = 6600.0, largeQuietFor = 12_000.0, largeStallFor = 9000.0
    /** 电脑等人点「允许」最多 60 秒，这期间什么都不回，不能当断线。 */
    static let allowWait = 65_000.0
    /** 断线多久才说「正在接上」。多数一两秒就好，说早了反而晃眼。 */
    static let slowAfter = 3000.0
    /** 切走这么久以后，配对那条连接多半已经死了，码不能再信。 */
    static let pairAway = 30_000.0
    /** 在后台等提醒时断了，隔多久再接。 */
    static let ladder = [2000.0, 5000, 15_000, 60_000]
    /** 在后台多久看一眼连接还在不在。电脑那头每分钟也会问一次。 */
    static let watchEvery = 120_000.0
    static let rejectsAfterLive = 4, stuckAfter = 5

    let shelf: Shelf, wake = Wake()
    var hooks = Hooks()
    private(set) var snap = Snapshot()
    private let vault: Vault, clock: Clock
    private let dial: (String) -> Wire
    private let makePeer: ([IceServer]) -> Peer?

    var discovery: Discovery = Nearby()
    private var address = ""
    private var searched = false
    private var routeAttempt = 0
    private var target: Target?
    private var wire: Wire?, channel: Channel?
    private var handshaked = false, everHandshaked = false
    private var rejects = 0, misses = 0
    private(set) var stopped = true

    private var peer: Peer?, ice: [IceServer] = []
    /** 直连那条正断着：操作改走 WebSocket，不然攒在通道里，好了才一起冲过去。 */
    private var shaky = false, shakyTimer: Ticket?, directTrack: AnyObject?
    /** 正在收的那张切成小块的图。 */
    private var parcel: (n: Int, size: Int, data: [UInt8])?
    private var relayAsked = false, frameReady = false, signalled = false
    private var jpegSeq = 0, lastMessage = 0.0, lastPicture = 0.0
    /** 电脑这次采集只在画面变了时才发图（look 里带 local），又已经来过一张：之后没图是没变，不是停了。 */
    private var steady = false, pictured = false, changingDisplay = false

    private var relayTimer: Ticket?, pingTimer: Ticket?, retryTimer: Ticket?, deadline: Ticket?
    private var backoff = firstRetry
    private(set) var sleeping = false
    private var sleptAt = 0.0
    /** 开着「有事弹提醒」：每次接上都告诉电脑，提醒往这儿送。 */
    var notifying = false { didSet { if notifying, !oldValue { enlist() } } }
    /** 放到后台也连着。 */
    private var tell = false, rung = 0
    private var slowTimer: Ticket?, watchTimer: Ticket?
    /** 正在用配对码连的地址；以前记住过的那台是 replacing，配好了把旧的换掉。 */
    private var pairing: String?, replacing: Mac?
    /** 钥匙是刚配出来的，电脑还没回 ok：这时断了只能重新配。 */
    private var fresh = false
    /** 局域网里的地址说不认这台手机。换了别人的电脑也会这么说，别处都连不上才信。 */
    private var refused: String?
    lazy var gate = AskGate(clock:clock)
    private var watching: String?

    init(vault: Vault, clock: Clock, dial: @escaping (String) -> Wire, makePeer: @escaping ([IceServer]) -> Peer?) {
        desk = DeskLink(clock:clock, cache:vault.cache)
        shelf = Shelf(desk)
        pointer = PointerSession(clock)
        self.vault = vault; self.clock = clock; self.dial = dial; self.makePeer = makePeer
        desk.send = { [weak self] data in self?.write(Array(data)) ?? false }
        desk.changed = { [weak self] in self?.refreshDesk() }
        desk.side = { [weak self] in self?.aside($0) }
    }
    private func aside(_ p: SidePush) {
        switch p.t {
        case .mac: set { $0.macScreen = MacScreen(dark: p.dark == true, locked: p.locked == true, lost: p.picture == "lost") }
        case .tray: if let item = p.item { shelf.arrived(item) }
        case .trayGone: if let id = p.id { shelf.gone(id) }
        case .clip: if let clip = p.clip { hooks.clip(clip) }
        case .note:
            if let id = p.id, let title = p.title { hooks.note(DeskCall(id: id, kind: p.kind ?? "", title: title, body: p.body ?? "", talk: p.talk)) }
        }
    }

    private func refreshDesk() {
        if desk.away != snap.away, target?.device != nil {
            vault.update(snap.origin) { $0.asleep = desk.away == .sleep }
        }
        let current = desk.recent
        set { state in
            state.away = self.desk.away
            guard let d = current.desk else { return }
            state.lang = d.lang.rawValue
            state.water = Water.known(d.water) ?? state.water
            state.talks = d.talks.filter { $0.gone == nil }.map { row in
                Talk(id:row.id,project:row.project,title:row.title,face:row.face,boss:row.boss,model:row.model,
                     state:TalkState(rawValue:row.state.rawValue) ?? .work,now:row.now,since:row.since,
                     jobs:row.jobs.map { Job(who:$0.who,face:$0.face,name:$0.name,title:$0.title,state:$0.state) },
                     more:row.more,end:row.end)
            }
        }
    }

    // MARK: 从哪儿开始

    /** 刚扫的码。新扫的永远优先，哪怕这台电脑记住过。 */
    func connect(_ link: PairLink) {
        let secret = B64.encode(link.secret), old = vault.session
        let token = old?.origin == link.origin && old?.secret == secret ? old?.token : nil
        vault.session = Session(origin: link.origin, secret: secret, token: token, at: Date())
        begin(Target(origin: link.origin, psk: link.secret, device: nil, token: token), held: false)
    }
    func connect(_ mac: Mac) {
        guard vault.mac(mac.origin)?.device == mac.device, let psk = mac.device.secret else { return }
        begin(Target(origin: mac.origin, psk: psk, device: mac.device, token: nil), held: true)
    }
    /** 上次连着时应用被系统收走，或者被人划掉了：接着上次那台。 */
    func resume(now: Date = Date()) -> Bool {
        if let s = vault.session, s.token != nil, let psk = s.psk {
            if s.usable(now) {
                begin(Target(origin: s.origin, psk: psk, device: nil, token: s.token), held: true, mac: s.mac, can: s.can)
                return true
            }
            vault.session = nil
        }
        guard let mac = vault.last.flatMap(vault.mac), mac.device.secret != nil else { return false }
        connect(mac)
        return true
    }
    /** 结束以后再来一次：有记住的钥匙就用它。 */
    func restart() {
        if let mac = vault.mac(snap.origin) { connect(mac) } else if !snap.origin.isEmpty { pair(snap.origin) }
    }
    private func begin(_ t: Target, held: Bool, mac: String? = nil, can: [String]? = nil) {
        if snap.origin != t.origin { shelf.reset(); desk.owner = UUID() }
        clearTimers(); closePeer(); closeWire(); settled()
        pairing = nil; replacing = nil; fresh = false; refused = nil
        target = t
        stopped = false; sleeping = false
        handshaked = false; everHandshaked = false
        rejects = 0; misses = 0
        backoff = Self.firstRetry
        watching = nil
        gate.received([])
        let saved = vault.mac(t.origin), kept = Set((can ?? saved?.capabilities ?? []).compactMap(Capability.init(rawValue:)))
        snap = Snapshot(can: held ? kept : [], phase: held ? .reconnecting : .connecting, origin: t.origin, usingDevice: t.device != nil, held: held,
                        water: saved?.water, mac: mac ?? saved?.name ?? "", quality: preferredQuality)
        desk.restore(t.origin,t.psk)
        if desk.recent.desk != nil { refreshDesk() } else { hooks.state(snap) }
        if held { doubt() }
        open()
    }

    func reconnectNow() {
        if pairing != nil { return askCode() }
        guard target != nil, !stopped || snap.phase == .moved else { return }
        stopped = false
        if [.moved, .live].contains(snap.phase) { set { $0.phase = .reconnecting; $0.link = nil; $0.rtt = nil } }
        if snap.held { doubt() }
        backoff = Self.firstRetry
        open()
    }

    // MARK: 配对码

    /** 手里没有能用的钥匙：在这个地址上要一个配对码。人在电脑上输对了，就接着往下握手。 */
    func pair(_ origin: String, forgotten: Bool = false, replacing old: Mac? = nil) {
        if snap.origin != origin, old == nil { shelf.reset(); desk.owner = UUID() }
        clearTimers(); closePeer(); closeWire(); settled()
        desk.clear()
        target = nil; vault.session = nil
        stopped = false; everHandshaked = false
        rejects = 0; misses = 0
        backoff = Self.firstRetry
        watching = nil
        replacing = old
        refused = nil
        hooks.track(nil)
        // 重试时留着上一次的原因，免得每几秒闪一下
        let why = pairing == origin ? snap.pair.why : nil, saved = old ?? vault.mac(origin)
        pairing = origin
        snap = Snapshot(phase: .pair, origin: origin, pair: PairView(why: why), forgotten: forgotten, water: saved?.water, mac: saved?.name ?? "", quality: preferredQuality)
        hooks.state(snap)
        askCode()
    }
    /** 换一个码。 */
    func askCode() {
        guard let origin = pairing else { return }
        clearTimers(); closePeer(); closeWire()
        handshaked = false; fresh = false; channel = nil; stopped = false
        set { $0.phase = .pair; $0.pair = PairView(why: $0.pair.why) }
        guard !sleeping else { return }
        let wire = dial(origin), mine = PairCode.Half()
        var key: [UInt8]?
        self.wire = wire
        address = origin
        deadline = clock.after(10_000) { [weak self, weak wire] in
            guard let self, let wire, self.wire === wire else { return }
            self.codeAgain(.net)
        }
        wire.onOpen = { [weak wire] in wire?.send(String(decoding: encode(["pair": 1, "c": PairCode.commit(mine)]), as: UTF8.self)) }
        let said = { [weak self, weak wire] (data: Data) in
            guard let self, let wire, self.wire === wire else { return }
            guard let m = try? JSONDecoder().decode(PairCode.Down.self, from: data), m.pair == 1 else { return self.codeAgain(.net) }
            if let no = m.no { return self.codeAgain(no == .off ? .off : no == .busy ? .busy : nil) }
            if m.ok == true {
                guard let key else { return self.codeAgain(.net) }
                self.deadline?.cancel(); self.retryTimer?.cancel()
                self.fresh = true
                self.set { $0.pair.matched = true }
                let t = Target(origin: origin, psk: key, device: nil, token: nil)
                self.target = t
                self.arm(wire, 10_000)
                return self.shake(wire, t)
            }
            guard key == nil, let theirs = m.half, let made = PairCode.settle(.phone, mine, e: theirs.e, n: theirs.n) else { return self.codeAgain(.net) }
            key = made.key
            wire.send(String(decoding: encode(["pair": 1, "e": B64.encode(mine.e.publicKey), "n": B64.encode(mine.n)]), as: UTF8.self))
            self.backoff = Self.firstRetry
            self.deadline?.cancel()
            self.set { $0.pair = PairView(code: made.code) }
            self.retryTimer = self.clock.after(PairCode.lasts) { [weak self] in self?.askCode() }
        }
        wire.onText = { said(Data($0.utf8)) }
        wire.onData = { said(Data($0)) }
        wire.onClose = { [weak self, weak wire] in
            guard let self, let wire, self.wire === wire else { return }
            self.codeAgain(key == nil ? .net : nil)
        }
        wire.open()
    }
    /** 这个码作废了，或者没取到：过一会儿自己再来。电脑一分钟只收十次，不能连着要。 */
    private func codeAgain(_ why: PairView.Why?) {
        clearTimers(); closeWire()
        set { $0.pair = PairView(why: why) }
        let wait = why == .off || why == .busy ? 6000 : max(1000, backoff)
        backoff = min(Self.maxRetry, backoff * 2)
        retryTimer = clock.after(wait) { [weak self] in self?.askCode() }
    }

    // MARK: 说不说「正在接上」

    private func doubt() {
        guard slowTimer == nil, !snap.slow, !sleeping else { return }
        slowTimer = clock.after(Self.slowAfter) { [weak self] in
            self?.slowTimer = nil
            self?.set { $0.slow = true }
        }
    }
    private func settled() {
        slowTimer?.cancel(); slowTimer = nil
        if snap.slow || snap.stale { set { $0.slow = false; $0.stale = false } }
    }
    @discardableResult func forget(_ origin: String) -> Bool {
        if target?.origin == origin || snap.origin == origin { disconnect() }
        return vault.forget(origin)
    }

    /**
     只是这次不看了。记住的钥匙留着。
     hold 是去连另一台、没连上还要回来：只连这一次的电脑一听到再见就不认了，所以只当掉线，口令也留到新的那台连上（见 accepted）。
     */
    func disconnect(hold: Bool = false) {
        shelf.reset(); desk.owner = UUID()
        stopped = true
        pairing = nil; replacing = nil; fresh = false; refused = nil
        if hold, target?.device == nil, var s = vault.session, s.token != nil { s.at = Date(); vault.session = s }
        else { send(.bye) }
        clearTimers(); closePeer(); closeWire(); settled()
        if !hold { vault.session = nil }
        vault.last = nil
        desk.clear()
        target = nil; watching = nil; gate.received([]); ice = []
        hooks.track(nil)
        set { $0 = Snapshot(quality: $0.quality) }
    }

    // MARK: 人在用的时候

    func relayDisplayed() {
        if snap.frozen, snap.link == .relay, pictured {
            changingDisplay = false
            set { $0.frozen = false }
        }
    }

    func endInput(cancel: Bool, settle: Bool) {
        if let m = pointer.end(cancel:cancel,settle:settle), !sleeping { point(m) }
    }
    private var supportsPulse = false
    private var pulse: Ticket?, echo = 0.0, lastTick = 0.0
    private var inputEpoch = 0, relayed = 0, sentDirect = 0
    private var resend: Ticket?
    private var nextInput = 0, pendingInputs: [(Int, String)] = []

    private func hear(_ value: String) {
        if inputEpoch == 0, value.hasPrefix("shoal:ack:"), let id = Int(value.dropFirst(10)) {
            pendingInputs.removeAll { $0.0 == id }
        } else if value.hasPrefix("shoal:ping:"), let sent = Double(value.dropFirst(11)), sent <= clock.now {
            echo = max(echo, sent)
        } else if value == "shoal:pulse", !supportsPulse {
            supportsPulse = true
            startPulse()
        }
    }
    private func startPulse() {
        guard supportsPulse, pulse == nil, watched, !sleeping, snap.link == .direct, !relayAsked else { return }
        echo = clock.now; lastTick = echo
        probePeer()
    }
    private func probePeer() {
        pulse = clock.after(150) { [weak self] in
            guard let self, let peer = self.peer else { return }
            self.pulse = nil
            guard !self.sleeping, self.watched, self.snap.link == .direct, !self.relayAsked else { return }
            self.probePeer()
            let now = self.clock.now
            defer { self.lastTick = now }
            // 从后台或主线程卡顿中回来，先给排队的回音一点时间。
            guard now - self.lastTick <= 450 else {
                self.echo = now
                return
            }
            #if DEBUG && targetEnvironment(simulator)
            // 界面测试连续点按和打字可能比切路还慢，让模拟器在断线后的同一拍送出整组操作。
            if Trace.shared?.takeInput() == true {
                trace("input")
                self.input(.click(.left, n: 1))
                for down in [true, false] {
                    self.reliable(String(decoding: encode(["k":"raw","code":"ShiftLeft","down":down]), as: UTF8.self))
                }
                self.input(.text("abc"))
            }
            #endif
            if now - self.echo >= 1300 {
                self.shaky = true
                self.askRelay()
                return
            }
            let ping = "shoal:ping:\(Int(now))"
            if !peer.motion(ping) { _ = peer.send(ping) }
        }
    }
    private func endInputs() {
        resend?.cancel(); resend = nil
        inputEpoch = 0; relayed = 0; sentDirect = 0; nextInput = 0
        pendingInputs.removeAll()
        parcel = nil
    }
    private func flushInputs() {
        for (id, msg) in pendingInputs where id > relayed {
            guard write(Array(msg.utf8)) else { return }
            relayed = id
        }
        if inputEpoch == 0 { pendingInputs.removeAll() }
    }
    private func reliable(_ text: String) {
        let direct = snap.link == .direct && !shaky && !relayAsked
        guard inputEpoch > 0 || supportsPulse else {
            if direct, let peer, peer.channelOpen, peer.send(text) { return }
            _ = write(Array("{\"t\":\"input\",\"e\":\(text)}".utf8))
            return
        }
        nextInput += 1
        let epoch = inputEpoch > 0 ? ",\"epoch\":\(inputEpoch)" : ""
        let msg = "{\"t\":\"input\",\"id\":\(nextInput)\(epoch),\"e\":\(text)}"
        pendingInputs.append((nextInput, msg))
        guard direct, let peer, peer.channelOpen else { return flushInputs() }
        // 恢复直连时让还在中转路上的操作先走，缺号时不用等慢路。
        if inputEpoch > 0, relayed > sentDirect {
            for (id, old) in pendingInputs where id > sentDirect && id < nextInput {
                guard peer.send(old) else { return flushInputs() }
            }
        }
        guard peer.send(msg) else { return flushInputs() }
        sentDirect = nextInput
        if inputEpoch > 0, resend == nil {
            resend = clock.after(220) { [weak self] in
                self?.resend = nil
                self?.flushInputs()
            }
        }
    }
    private func point(_ m: PointInput) {
        guard let data = try? JSONEncoder().encode(m) else { return }
        let text = String(decoding:data,as:UTF8.self)
        if !m.moving { return reliable(text) }
        if snap.link == .direct, !shaky, !relayAsked, let peer, peer.motion(text) { return }
        _ = write(Array(("{\"t\":\"input\",\"e\":" + text + "}").utf8))
    }
    func input(_ e: InputMsg) {
        guard snap.phase == .live, !sleeping, !changingDisplay else { return }
        if case let .press(_, down) = e {
            guard snap.press, !down || (!snap.frozen && snap.link != nil && snap.inputAllowed) else { return }
            return reliable(String(decoding: encode(e.json), as: UTF8.self))
        }
        if snap.can.contains(.point) {
            if snap.frozen || snap.link == nil {
                if case .up = e, let m = pointer.encode(e) { point(m) }
                return
            }
            switch e {
            case .key, .text: break
            default:
                if let m = pointer.encode(e) { point(m) }
                return
            }
        }
        if snap.frozen || snap.link == nil {
            if case .up = e { reliable(String(decoding: encode(e.json), as: UTF8.self)) }
            return
        }
        if inputEpoch > 0 || supportsPulse { return reliable(String(decoding: encode(e.json), as: UTF8.self)) }
        if snap.link == .direct, !shaky {
            guard let peer, peer.channelOpen, peer.send(String(decoding: encode(e.json), as: UTF8.self)) else {
                directLost()
                if case .up = e { send(.input(e)) }
                return
            }
            return
        }
        send(.input(e))
    }
    func media(_ value: String) {
        guard snap.phase == .live, !sleeping, snap.can.contains(.desk), snap.inputAllowed else { return }
        reliable(String(decoding: encode(["k":"media","key":value]), as: UTF8.self))
    }
    func show(display id: String) {
        guard snap.phase == .live, id != snap.display else { return }
        resetCapture(changing: true)
        set { $0.display = id }
        send(.look(display: id, quality: spoken))
        armRelay()
        refit(anew: true)
    }

    // MARK: 清晰度

    private var crisp: Bool { snap.can.contains(.crisp) }
    /** 最早那版电脑只认得两档，多一个词就断开。它的「清晰」本来就是动起来降、停下来补。 */
    private var spoken: Quality { preferredQuality == .auto && !crisp && !snap.can.contains(.point) ? .sharp : preferredQuality }
    func use(_ quality: Quality) {
        guard preferredQuality != quality else { return }
        let before = spoken
        preferredQuality = quality
        set { $0.quality = quality }
        // 没接上、没在看的，接上或打开画面时会说
        guard snap.phase == .live, !sleeping, watched else { tuned = false; return }
        if crisp { return fit() }
        guard spoken != before else { return }
        resetCapture()
        armRelay()
        send(.look(display: snap.display.isEmpty ? nil : snap.display, quality: spoken))
    }
    /** 画面在屏幕上变大变小了。捏合时每一帧都会来。 */
    func shown(_ px: Int) {
        guard px != span else { return }
        span = px
        refit()
    }
    /** 停稳了再说一次。anew：电脑那头重新采集了，上次说的不算。 */
    private func refit(anew: Bool = false) {
        if anew { fitted = nil }
        fitTimer?.cancel(); fitTimer = nil
        // 页面刚打开、还没摆好时量不出来，量出来了会再到这儿
        guard crisp, span > 0, snap.phase == .live, !sleeping, watched else { return }
        fitTimer = clock.after(Clarity.settle) { [weak self] in self?.fit() }
    }
    private func fit() {
        fitTimer?.cancel(); fitTimer = nil
        guard crisp, snap.phase == .live, !sleeping, watched else { return }
        if let fitted, fitted.quality == preferredQuality, !Clarity.worth(span, after: fitted.px) { return }
        fitted = (span, preferredQuality)
        send(.fit(px: span > 0 ? span : nil, quality: preferredQuality))
        trace("fit \(span) \(preferredQuality.rawValue)")
    }
    @discardableResult
    func answer(_ id: String, ok: Bool, picks: [String]? = nil, keep: String? = nil) -> Bool {
        guard snap.phase == .live, !sleeping, connected, let ask = snap.asks.first(where: { $0.id == id }), ask.busy != true else { return false }
        if ok, ask.options != nil ? picks?.isEmpty != false : ask.onMacOnly { return false }
        if let keep, !ok || picks != nil || ask.area == nil || ask.isQuestion || !["talk","always"].contains(keep) { return false }
        let d = gate.delivery(ask)
        if d.answered, d.allowed == ok, clock.now - d.sentAt < 3000 { return false }
        let sent = write(PhoneMsg.answer(id:id,ok:ok,picks:picks,keep:keep).bytes)
        d.record(ok,at:clock.now,sent:sent)
        return sent
    }
    /** 人在不在看画面。没在看就不让电脑点亮屏幕。 */
    private var looking = false
    private var tuned = false
    private var watched: Bool { looking || !snap.can.contains(.desk) }
    func eyes(_ on: Bool) {
        let changed = on != looking
        looking = on
        guard snap.can.contains(.desk), snap.phase == .live, !sleeping else { return }
        if changed {
            directRetry = DirectRetry()
            if on { startPing() }
            else { closePeer(); schedulePing() }
        }
        if on { lastPicture = clock.now; armRelay() }
        else { relayTimer?.cancel(); endInputs() }
        if on { tune() }
        send(.eyes(on))
        refit(anew: on)
    }
    /** 清晰度是这部手机上选的，电脑新开一次采集不知道。从对话页起步的，等真看画面时再说。收得下 fit 的用 fit 说，不重开采集。 */
    private func tune() {
        guard !tuned, !crisp else { return }
        tuned = true
        if snap.can.contains(.point) || spoken != .sharp { send(.look(display: nil, quality: spoken)) }
    }

    func watch(_ talk: String?) {
        let next = talk?.isEmpty == false ? talk : nil, changed = watching != next
        watching = next
        if snap.detail != nil, snap.detail?.id != next { set { $0.detail = nil } }
        if changed, snap.phase == .live {
            send(.watch(next))
            if let next, snap.can.contains(.desk) { desk.page(next) }
        }
    }

    // MARK: 后台、前台、换网络

    /** 看不见了：让电脑先别截屏，连接和口令留着。 */
    func background(tell: Bool = false) {
        guard !sleeping else { return }
        sleeping = true
        self.tell = tell; rung = 0
        sleptAt = clock.now
        settled()
        // 人多半是去电脑前输码了：这条连接留着
        if pairing != nil && !fresh { return }
        clearTimers()
        if target?.device == nil, var s = vault.session, !stopped { s.at = Date(); vault.session = s }
        if connected, snap.phase == .live {
            gate.awaitRefresh()
            set { $0.asks = [] }
            endInputs()
            send(.rest(tell: tell))
            closePeer()
            hooks.rest()
            if tell { keepWatch() }
        } else if !handshaked, !fresh {
            closeWire()
            if vigilant { scheduleRetry() }
        }
    }
    func stopListening() {
        guard sleeping, tell else { return }
        tell = false
        clearTimers()
        send(.rest(tell: false))
        // 老电脑会保留第一次 rest 的 tell；发完再关，避免提醒被发给睡着的手机。
        closeWire()
    }
    /** 在后台也自己接回去。 */
    private var vigilant: Bool { sleeping && tell && target?.device != nil && !stopped }
    /** 后台那条连接断了没人告诉我们：隔一阵问一声。 */
    private func keepWatch() {
        watchTimer?.cancel()
        watchTimer = clock.after(Self.watchEvery) { [weak self] in self?.checkWatch() }
    }
    private func checkWatch() {
        guard vigilant, connected, let wire else { return }
        wire.probe { [weak self, weak wire] alive in
            guard let self, let wire, self.wire === wire, self.vigilant else { return }
            if alive { self.keepWatch() } else { self.lost(retryAt: nil) }
        }
    }
    private func enlist() {
        guard notifying, target?.device != nil, desk.can.contains(.notify) else { return }
        desk.request(Methods.app, Empty()) { _ in }
    }
    func foreground() {
        guard sleeping else { return }
        sleeping = false
        watchTimer?.cancel()
        if pairing != nil && !fresh {
            guard let wire, wire.isOpen else { return askCode() }
            // 电脑上可能刚输对，那句 ok 正在路上，等一下再换
            if clock.now - sleptAt > Self.pairAway {
                clock.after(800) { [weak self, weak wire] in
                    guard let self, let wire, self.wire === wire, self.pairing != nil, !self.fresh else { return }
                    self.askCode()
                }.keep()
            }
            return
        }
        // 在别处打开过，现在人回到这一台了
        if snap.phase == .moved, target != nil { return reconnectNow() }
        guard !stopped, target != nil else { return }
        if snap.held { doubt() }
        guard connected, let wire else {
            hooks.swap()
            return reconnectNow()
        }
        switch snap.phase {
        case .live:
            // 套接字还活着就直接用；死了，这一句等不到回音，悄悄重连
            resetCapture()
            startPing()
            send(.look(display: nil, quality: spoken))
            if watched { armRelay(); refit(anew: true) } else { eyes(false) }
            desk.start(snap.can,language:language)
            hooks.ready()
            arm(wire, quick)
        case .wait: probeWait(wire)
        default: send(.ping(wall)); arm(wire, quick)
        }
    }
    /** 换了网络（Wi‑Fi 切蜂窝、出了电梯）。旧连接看着还开着，其实多半不通了，马上问一声。 */
    func networkChanged() {
        directRetry = DirectRetry()
        if vigilant {
            if connected { return checkWatch() }
            if wire == nil { rung = 0; scheduleRetry() }
            return
        }
        guard !sleeping else { return }
        if pairing != nil && !fresh { if wire == nil { askCode() }; return }
        guard !stopped, target != nil else { return }
        guard connected, let wire else {
            // 正在握手的不打断；正在等着重试的马上试
            if self.wire == nil, snap.phase == .reconnecting || snap.phase == .away || snap.phase == .connecting { reconnectNow() }
            return
        }
        if snap.phase == .wait { return probeWait(wire) }
        send(.ping(wall))
        if snap.phase == .live, snap.link == .relay { send(.retry) }
        arm(wire, quick)
    }
    private var quick: Double { min(4800, max(1800, Double(snap.rtt ?? 0) * 4)) }
    /** 等允许时断开重来，这张码就作废了（电脑只认第一次握手）。所以先问清楚，确实断了才重连。 */
    private func probeWait(_ wire: Wire) {
        arm(wire, Self.allowWait)
        wire.probe { [weak self, weak wire] alive in
            guard let self, let wire, self.wire === wire, self.snap.phase == .wait, !alive else { return }
            self.lost(retryAt: 0)
        }
    }

    // MARK: 握手

    private var connected: Bool { handshaked && wire?.isOpen == true }
    private var wall: Int { Int(Date().timeIntervalSince1970 * 1000) }

    private func open() {
        searched = false
        let saved = target?.device == nil ? nil : vault.mac(snap.origin)
        if let lan = saved?.lan { return open(lan) }
        if saved?.near != nil {
            clearTimers(); closeWire(); closePeer()
            handshaked = false
            address = ""
            return nextAddress()
        }
        open(snap.origin)
    }

    private func nextAddress() {
        guard !stopped, !sleeping || vigilant, let mac = vault.mac(snap.origin), mac.device == target?.device else { return }
        if !searched, let id = mac.near {
            searched = true
            if snap.phase == .idle { set { $0.phase = .connecting } }
            let attempt = routeAttempt
            discovery.find([id]) { [weak self] found in
                guard let self, self.routeAttempt == attempt else { return }
                self.set { $0.localDenied = self.discovery.denied }
                if let beacon = found.first(where:{ $0.matches(id) && $0.address != self.address }) {
                    self.open(beacon.address)
                } else { self.nextAddress() }
            }
        } else if mac.origin.hasPrefix("https://"), address != mac.origin {
            open(mac.origin)
        } else if let refused, !mac.origin.hasPrefix("https://") {
            // 能连上的地址都说不认：直接给配对码。钥匙先留着，配好了再换掉
            pair(refused, forgotten: true, replacing: mac)
        } else { scheduleRetry() }
    }

    private func open(_ endpoint: String) {
        guard !stopped, !sleeping || vigilant, let t = target else { return }
        if let device = t.device, !snap.unsaved, vault.mac(t.origin)?.device != device { return disconnect() }
        clearTimers(); closeWire(); closePeer()
        handshaked = false; channel = nil
        relayAsked = false; jpegSeq = 0
        if ![.reconnecting, .away, .busy].contains(snap.phase) { set { $0.phase = .connecting; $0.link = nil; $0.rtt = nil } }

        address = endpoint
        let wire = dial(endpoint)
        self.wire = wire
        arm(wire, t.device != nil && endpoint.hasPrefix("http://") ? 3200 : 10_000)
        shake(wire, t)
        wire.open()
    }
    /** 平常的握手。刚配好对的走同一条已经开着的连接，别的等它打开。 */
    private func shake(_ wire: Wire, _ t: Target) {
        let mine = Ephemeral()
        var sentHello = false
        let greet = { [weak self, weak wire] in
            guard let self, let wire, self.wire === wire else { return }
            var body: JSON = ["name": "iPhone","kind":"app"]
            if t.device == nil, let token = t.token { body["token"] = token }
            // 这台电脑以前记住过这部手机：报上旧的设备号，再用旧钥匙证明真是自己的，电脑好把旧那条换掉
            let old = t.device == nil ? (self.replacing ?? self.vault.mac(t.origin))?.device : nil
            if let old { body["was"] = old.id }
            var frame = Self.json(Hello.seal(t.psk, .phone, mine, json: encode(body)))
            if let d = t.device { frame["d"] = d.id }
            else if let old, let key = old.secret { frame["previous"] = Self.json(Hello.seal(key, .phone, mine, json: Array("\"\(old.id)\"".utf8))) }
            sentHello = true
            wire.send(String(decoding: encode(frame), as: UTF8.self))
        }
        wire.onOpen = greet
        wire.onText = { [weak self, weak wire] text in
            guard let self, let wire, self.wire === wire, !self.handshaked else { return }
            self.helloBack(t, mine, Array(text.utf8))
        }
        wire.onData = { [weak self, weak wire] bytes in
            guard let self, let wire, self.wire === wire else { return }
            if !self.handshaked { return self.helloBack(t, mine, bytes) }
            guard let frame = self.channel?.open(bytes) else { self.closeWire(); return self.dropped(t, sentHello) }
            self.deadline?.cancel()
            self.lastMessage = self.clock.now
            if frame.kind == FrameKind.json { self.receive(frame.body) }
            else if frame.kind == FrameKind.parcel { self.piece(frame.body, from: wire) }
            else if frame.kind == FrameKind.jpeg { self.jpegSeq += 1; self.picture(frame.body, from: wire) }
        }
        wire.onClose = { [weak self, weak wire] in
            guard let self, let wire, self.wire === wire else { return }
            self.closeWire()
            self.dropped(t, sentHello)
        }
        if wire.isOpen { greet() }
    }
    private static func json(_ h: Hello) -> JSON { ["v": h.v, "e": h.e, "n": h.n, "b": h.b] }

    /** 那头断了，不是我们断的。 */
    private func dropped(_ t: Target, _ sentHello: Bool) {
        clearTimers(); closePeer()
        hooks.track(nil)
        if stopped { return }
        // 电脑还没认下就断了，这把钥匙只有这条连接认
        if fresh { return pairAgain() }
        if snap.away != nil, !snap.held { return finish(.away) }
        // 切到后台那一下断的不算没连上，回来会重连
        if sleeping, !vigilant { return }
        if snap.held { doubt() }
        if !handshaked { misses += 1 }
        if t.device == nil, sentHello, !handshaked {
            // 刚发完 Hello 就被踢断：口令解不开。连上过的多给几次，免得换网络时误判
            rejects += 1
            // 分不清是网络还是口令：页面不动，接着试，旁边给一条重新配对的路
            if snap.held { if rejects >= Self.rejectsAfterLive, !snap.stale { set { $0.stale = true } } }
            else if rejects >= (everHandshaked ? Self.rejectsAfterLive : 2) { return badSecret() }
        }
        // 记住的手机连不上，不判钥匙失效：电脑可能只是关着
        set { $0.phase = t.device != nil && !self.handshaked && !$0.held ? .away : .reconnecting; $0.link = nil; $0.rtt = nil }
        if t.device != nil && !handshaked { nextAddress() } else { scheduleRetry() }
    }

    private func helloBack(_ t: Target, _ mine: Ephemeral, _ bytes: [UInt8]) {
        struct Refused: Decodable { let no: String }
        let data = Data(bytes)
        if t.device != nil, (try? JSONDecoder().decode(Refused.self, from: data))?.no == "forgotten" {
            if address == t.origin, address.hasPrefix("https://") { return forgotten(t) }
            refused = address
        }
        guard let hello = try? JSONDecoder().decode(Hello.self, from: data), let opened = hello.open(t.psk, .mac),
              let channel = Channel(.phone, psk: t.psk, mine: mine, theirs: opened.key) else {
            if fresh { return pairAgain() }
            if t.device == nil {
                guard snap.held else { return badSecret() }
                set { $0.stale = true }
                return lost(retryAt: nil)
            }
            misses += 1
            closeWire()
            set { $0.phase = $0.held ? .reconnecting : .away; $0.link = nil; $0.rtt = nil }
            return nextAddress()
        }
        self.channel = channel
        handshaked = true; everHandshaked = true
        rejects = 0; misses = 0
        backoff = Self.firstRetry
        refused = nil
        // 电脑收到第一帧密文才算我们真有钥匙
        struct Flags: Decodable { var can: [String]? }
        let can = try? JSONDecoder().decode(Flags.self,from:Data(opened.json))
        if can?.can?.contains("point") == true { _ = write(encode(["t":"ping","at":wall,"point":true])) }
        else { send(.ping(wall)) }
        // 记住的手机不用等人点允许。抢在电脑回话前说清楚看不看画面，它就不会先把屏幕点亮
        if t.device != nil, snap.can.contains(.desk) {
            if sleeping { send(.rest(tell: tell)) } else if !looking { send(.eyes(false)) }
        }
    }

    private func forgotten(_ t: Target) {
        // 先收起来再删，不然收的时候又把内容写回去了
        desk.clear()
        vault.forget(t.origin, only: t.device)
        pair(t.origin, forgotten: true)
    }
    private func pairAgain() {
        guard let origin = pairing else { return finish(.badSecret) }
        pair(origin, forgotten: snap.forgotten, replacing: replacing)
    }
    private func badSecret() { finish(.badSecret) }
    private func finish(_ phase: Phase) {
        stopped = true
        clearTimers(); closePeer(); closeWire(); settled()
        hooks.track(nil)
        // 拿着以前给的口令回来却不认了，不是扫了一张旧码
        let lapsed = phase == .used && target?.token != nil
        // 只是换到别处看了：钥匙和内容都留着，人回到这一台就接回来
        if phase == .moved, snap.held { return set { $0.phase = phase; $0.link = nil; $0.rtt = nil; $0.asks = [] } }
        if target?.device == nil && target != nil { vault.session = nil }
        vault.last = nil
        watching = nil
        set { $0.phase = phase; $0.forgotten = lapsed; $0.held = false; $0.link = nil; $0.rtt = nil; $0.asks = []; $0.talks = []; $0.detail = nil }
    }

    // MARK: 电脑说的话

    private func receive(_ bytes: [UInt8]) {
        guard let msg = MacMsg.parse(bytes) else { desk.receive(Data(bytes)); return }
        if snap.can.contains(.point) {
            switch msg {
            case let .look(display,w,h,_,_):
                struct Meta: Decodable { let epoch: Int; var local: Bool? }
                guard !sleeping, snap.display == display, let meta = try? JSONDecoder().decode(Meta.self,from:Data(bytes)),
                      meta.epoch > 0, meta.epoch >= pointer.epoch else { return }
                steady = crisp && meta.local == true
                pointer.begin(meta.epoch,local:meta.local == true,display:Display(id: display, name: "", w: w, h: h))
            case .cursor:
                if let c = try? JSONDecoder().decode(CursorReport.self,from:Data(bytes)) { pointer.report(c) }
                return
            default: break
            }
        }
        handle(msg)
    }

    private func handle(_ m: MacMsg) {
        switch m {
        case .wait:
            fresh = false; pairing = nil
            set { $0.phase = .wait; $0.stuck = false }
            if let wire { arm(wire, Self.allowWait) }
        case let .ok(ok): accepted(ok)
        case let .displays(list, display):
            let d = list.first { $0.id == display } ?? list.first
            let old = snap.displays.first { $0.id == snap.display }
            if display != snap.display || d?.w != old?.w || d?.h != old?.h {
                resetCapture(changing: true)
                if !sleeping { armRelay(); refit(anew: true) }
            }
            set { $0.displays = list; $0.display = display; if let d { $0.screen = CGSize(width: d.w, height: d.h) } }
        case let .no(why):
            if fresh { return pairAgain() }
            if why == .busy {
                clearTimers(); closePeer(); closeWire()
                set { $0.phase = .busy; $0.link = nil; $0.rtt = nil }
                if snap.held { doubt() }
                // 有人正用着那台电脑：在后台就慢慢等，不去抢
                rung = Self.ladder.count
                backoff = max(3000, backoff)
                return scheduleRetry()
            }
            finish(Phase(rawValue: why.rawValue) ?? .closed)
        // 换屏时旧图还垫着，新屏仍要协商直连。等到真正显示才解除冻结。
        case let .offer(sdp):
            guard !sleeping, watched, !snap.frozen || changingDisplay else { return }
            if snap.link == .relay && !directRetry.accept(at: clock.now) {
                closePeer()
                return
            }
            offered(sdp)
        case let .ice(c): peer?.add(c)
        case let .applied(epoch, id):
            if epoch == inputEpoch, id <= nextInput { pendingInputs.removeAll { $0.0 <= id } }
        case let .look(display, w, h, link, order):
            guard !sleeping, snap.display == display else { return }
            if let order, order != inputEpoch {
                guard order > inputEpoch else { return }
                endInputs()
                inputEpoch = order
            }
            if link == .direct {
                // 说过「看见画面了」才算数。中转的头一张还没到、直连先好了，也照样切回来
                guard signalled else { return }
                parcel = nil
                directRetry = DirectRetry()
                shaky = false; echo = clock.now
                relayTimer?.cancel(); relayAsked = false; jpegSeq = 0
                changingDisplay = false
                if snap.frozen { set { $0.frozen = false } }
            } else {
                if snap.link == .direct {
                    sentDirect = 0
                    flushInputs()
                    guard shaky, peer != nil else { return directLost(alreadyRelaying: true) }
                    // 先用中转顶着，那条直连不拆：好了等见到真画面再切回来
                    set { $0.frozen = true }
                    hooks.swap()
                    if let directTrack { hooks.track(directTrack) }
                }
                relayTimer?.cancel(); relayAsked = true
                pictured = false; lastPicture = clock.now
            }
            set { $0.display = display; $0.screen = CGSize(width: w, height: h); $0.link = link }
            if link == .direct { startPulse() }
            trace(link == .direct ? "direct" : "relay")
        case let .route(route): set { $0.route = route }
        case let .perms(screen, input): set { $0.screenAllowed = screen; $0.inputAllowed = input }
        case let .asks(list):
            // 回答发出后可能还有旧列表在路上，等电脑把那一版移走再放行
            if !sleeping {
                gate.received(list)
                set { $0.asks = list }
            }
        case let .board(talks): if !sleeping && desk.recent.desk == nil { set { $0.talks = talks } }
        case let .detail(talk): if !sleeping && watching == talk.id { set { $0.detail = talk } }
        case let .cursor(x, y): hooks.cursor(x, y)
        case let .pong(at):
            guard let sent = Int(exactly: at), sent >= 0, sent <= wall else { return }
            let rtt = wall - sent
            if rtt != snap.rtt { set { $0.rtt = rtt } }
        }
    }

    private func accepted(_ ok: MacMsg.Ok) {
        directRetry = DirectRetry()
        if let id = ok.near, target?.device != nil, let saved = vault.mac(snap.origin)?.near, saved != id {
            handshaked = false
            closeWire()
            return nextAddress()
        }
        gate.awaitRefresh()
        fresh = false; pairing = nil
        settled()
        let origin = target?.origin ?? snap.origin, water = Water.known(ok.water)
        var unsaved = false
        if target?.device == nil {
            target?.token = ok.token
            if let psk = target?.psk { vault.session = Session(origin: origin, secret: B64.encode(psk), token: ok.token, at: Date(), mac: ok.mac, can: ok.can) }
        }
        if let keep = ok.keep, let key = keep.secret {
            let old = replacing ?? vault.mac(origin)
            if let old, old.origin != origin { vault.forget(old.origin, only: old.device) }
            unsaved = !vault.remember(Mac(origin: origin, name: ok.mac, device: keep, water: water ?? old?.water, added: old?.added ?? Date(), seen: Date()))
            // 立刻换成记住的钥匙：记住的手机一断开，电脑就把那张二维码作废了，再拿它重连永远接不上
            target?.device = keep
            target?.psk = key
            target?.token = nil
            vault.session = nil
            desk.rekey(origin, key)
        } else if target?.device != nil {
            // 换到这台连稳了，原来只连一次的那台不回了
            vault.session = nil
            vault.update(origin) { $0.seen = Date(); $0.name = ok.mac; if let water { $0.water = water } }
        }
        let capabilities = Set((ok.can ?? []).compactMap(Capability.init(rawValue:)))
        if target?.device != nil {
            vault.update(origin) {
                if let id = ok.near { $0.near = id }
                if address.hasPrefix("http://") { $0.local = address }
                $0.asleep = false
                $0.capabilities = ok.can
            }
        }
        replacing = nil
        if target?.device != nil, !unsaved { vault.last = origin }
        pointer.begin()
        ice = ok.ice
        relayAsked = false; jpegSeq = 0; tuned = false
        changingDisplay = false
        let active = ok.displays.first { $0.id == ok.display } ?? ok.displays.first
        set {
            $0.can = capabilities; $0.lang = ok.lang; $0.away = nil
            $0.quality = self.preferredQuality
            $0.phase = .live; $0.held = true; $0.forgotten = false; $0.pair = PairView()
            $0.stuck = false; $0.frozen = false; $0.unsaved = unsaved
            // 断线前那几条不算数了，等电脑重新给
            $0.asks = []
            if let water { $0.water = water }
            $0.usingDevice = self.target?.device != nil
            $0.macVersion = ok.macVersion
            $0.press = ok.press == true
            $0.mac = ok.mac; $0.displays = ok.displays; $0.display = ok.display; $0.link = nil; $0.route = nil
            if let active { $0.screen = CGSize(width: active.w, height: active.h) }
        }
        endInputs()
        send(.able)
        if sleeping {
            endInputs()
            send(.rest(tell: tell))
            rung = 0
            desk.arm(capabilities)
            enlist()
            if tell { keepWatch() }
            return
        }
        desk.start(capabilities,language:language)
        enlist()
        if let device = target?.device, capabilities.contains(.power) {
            desk.request(Methods.power,Empty()) { [weak self] reply in
                if let state = try? reply.get() {
                    self?.vault.update(origin) { if $0.device == device { $0.nets = state.nets.map(\.mac) } }
                    if let dark = state.dark { self?.set { $0.macScreen.dark = dark; $0.macScreen.locked = state.locked == true } }
                }
            }
        }
        startPing()
        if watched {
            armRelay()
            tune()
            refit(anew: true)
        } else { eyes(false) }
        if let watching { send(.watch(watching)) }
        hooks.ready()
    }

    /** 收一小块，马上说收到哪儿了。来了新的编号，没收完的那张就不要了。 */
    private func piece(_ body: [UInt8], from wire: Wire) {
        guard snap.link == .relay, body.count > 12 else { return }
        func number(_ i: Int) -> Int { body[i..<i + 4].reduce(0) { $0 << 8 | Int($1) } }
        let n = number(0), at = number(4), size = number(8)
        if at == 0 {
            parcel = (1...SocketWire.messageLimit).contains(size) ? (n, size, []) : nil
            parcel?.data.reserveCapacity(size)
        }
        guard let p = parcel, p.n == n, p.size == size, p.data.count == at, at + body.count - 12 <= size else { return }
        parcel?.data.append(contentsOf: body[12...])
        let got = at + body.count - 12
        send(.got(n, at: got))
        // 图在一块块地来，就不算停了
        lastPicture = clock.now
        guard got == size, let whole = parcel?.data else { return }
        parcel = nil
        jpegSeq = n
        picture(whole, from: wire)
    }

    private func picture(_ jpeg: [UInt8], from wire: Wire) {
        // 中转跨采集连续编号。只有当前屏幕的 look 之后，才允许接收无屏幕编号的 JPEG。
        // 已经发出的旧帧仍计入网关的累计序号，不能让下一屏的确认少一张。
        guard !sleeping, snap.phase == .live, snap.link == .relay else { return }
        lastPicture = clock.now; pictured = true
        let n = jpegSeq
        hooks.jpeg(jpeg) { [weak self, weak wire] in
            guard let self, let wire, wire === self.wire, self.snap.link == .relay, n <= self.jpegSeq else { return }
            self.send(.ack(n))
        }
    }

    // MARK: 直连

    private func resetCapture(keepInputs: Bool = false, changing: Bool = false) {
        directRetry = DirectRetry()
        if changing { changingDisplay = true }
        if !keepInputs { endInputs() }
        pointer.begin()
        pictured = false
        hooks.swap()
        closePeer()
        set { $0.link = nil; if changing { $0.frozen = true } }
    }

    private func directLost(alreadyRelaying: Bool = false) {
        guard snap.phase == .live, !sleeping else { return }
        if snap.link == .direct || (signalled && snap.link != .relay) {
            set { $0.frozen = true; $0.link = alreadyRelaying ? .relay : nil }
            hooks.swap()
        }
        flushInputs()
        closePeer()
        if alreadyRelaying { relayAsked = true } else { askRelay() }
    }

    private func offered(_ sdp: String) {
        // 中转正顶着：电脑在背后重试直连，眼前的画面和操作都不动，等新的一路真出了画面再切
        if snap.link == .relay { closePeer() } else { flushInputs(); resetCapture(keepInputs: true); armRelay() }
        guard let peer = makePeer(ice) else { return askRelay() }
        self.peer = peer
        let mine = { [weak self, weak peer] in peer != nil && self?.peer === peer }
        peer.onPulse = { [weak self] value in if mine() { self?.hear(value) } }
        peer.onAnswer = { [weak self] s in if mine() { self?.send(.answerSdp(s)) } }
        peer.onIce = { [weak self] c in if mine() { self?.send(.ice(c)) } }
        peer.onTrack = { [weak self] t in if mine() { self?.directTrack = t; self?.hooks.track(t) } }
        peer.onFrame = { [weak self] in
            guard mine(), let self else { return }
            self.frameReady = true
            self.confirmFrame()
        }
        peer.onChannel = { [weak self] open in
            guard mine(), let self else { return }
            if open { self.confirmFrame() } else { self.directLost() }
        }
        peer.onHealth = { [weak self] health in
            guard mine(), let self else { return }
            switch health {
            case .failed: self.directLost()
            case .shaky: self.wobble()
            case .up:
                self.shaky = false
                self.shakyTimer?.cancel(); self.shakyTimer = nil
                self.confirmFrame()
            }
        }
        peer.start(offer: sdp)
    }
    private func wobble() {
        guard !shaky else { return }
        shaky = true
        shakyTimer = clock.after(Self.shakyWait) { [weak self] in
            guard let self, self.shaky else { return }
            self.askRelay()
        }
    }
    /** 真看见画面、能发操作了，才告诉电脑可以切过来。 */
    private func confirmFrame() {
        guard !signalled, frameReady, let peer, peer.channelOpen else { return }
        signalled = peer.send("shoal:frame-ready")
    }
    private func armRelay() {
        relayTimer?.cancel()
        relayAsked = false; signalled = false; frameReady = false
        peer?.arm()
        relayTimer = clock.after(Self.directWait) { [weak self] in
            guard let self, !self.signalled else { return }
            self.askRelay()
        }
    }
    private func askRelay() {
        guard snap.phase == .live, !sleeping, !relayAsked, watched else { return }
        flushInputs()
        relayAsked = true
        lastPicture = clock.now; pictured = false
        relayTimer?.cancel()
        // 之后直连又通了，等下一帧真画面再切回去
        frameReady = false; signalled = false
        peer?.arm()
        send(.relay)
    }

    // MARK: 计时和收尾

    private func startPing() {
        lastPicture = clock.now; lastMessage = clock.now
        ping()
    }
    private func ping() {
        pingTimer?.cancel()
        guard connected, !sleeping else { return }
        let large = crisp && watched && preferredQuality != .smooth && (snap.link == .relay || relayAsked)
        if watched, clock.now - lastMessage > (large ? Self.largeQuietFor : Self.quietFor) { return lost(retryAt: 0) }
        if watched, !(steady && pictured), snap.screenAllowed, !snap.macScreen.dark, !snap.macScreen.lost, snap.link == .relay || relayAsked, clock.now - lastPicture > (large ? Self.largeStallFor : Self.stallFor) {
            // 连接在、图没有，只重开采集。老电脑静止时也定期补一帧
            lastPicture = clock.now
            resetCapture()
            send(.look(display: nil, quality: spoken))
            armRelay()
            refit(anew: true)
        }
        // 非画面页的间隔大于旧的静默上限，从发出探测才开始等回音。
        if !watched, let wire { arm(wire, Self.quietFor) }
        send(.ping(wall))
        schedulePing()
    }
    private func schedulePing() {
        pingTimer?.cancel()
        pingTimer = clock.after(Self.pingEvery(watching: watched)) { [weak self] in self?.ping() }
    }
    private func arm(_ wire: Wire, _ ms: Double) {
        deadline?.cancel()
        deadline = clock.after(ms) { [weak self, weak wire] in
            guard let self, let wire, self.wire === wire else { return }
            if !self.handshaked { self.misses += 1 }
            self.lost(retryAt: nil)
        }
    }
    /** 我们这边判定断了。retryAt 是 0 就马上重连。 */
    private func lost(retryAt: Double?) {
        guard !stopped, !sleeping || vigilant else { return }
        if fresh { return pairAgain() }
        if snap.away != nil, !snap.held { return finish(.away) }
        if snap.held { doubt() }
        let was = handshaked
        clearTimers(); closePeer(); closeWire()
        hooks.track(nil)
        set { $0.phase = self.target?.device != nil && !was && !$0.held ? .away : .reconnecting; $0.link = nil; $0.rtt = nil }
        if target?.device != nil && !was { nextAddress() } else { scheduleRetry(retryAt) }
    }
    private func scheduleRetry(_ at: Double? = nil) {
        if vigilant {
            // 省电：越连不上，隔得越久
            retryTimer?.cancel()
            retryTimer = clock.after(Self.ladder[min(rung, Self.ladder.count - 1)]) { [weak self] in self?.open() }
            rung += 1
            return
        }
        guard !stopped, !sleeping else { return }
        if misses >= Self.stuckAfter, !snap.stuck { set { $0.stuck = true } }
        let delay = at ?? backoff
        if at == nil { backoff = min(Self.maxRetry, backoff * 2) }
        retryTimer?.cancel()
        retryTimer = clock.after(delay) { [weak self] in self?.open() }
    }
    private func send(_ m: PhoneMsg) {
        if case .look = m { trace("look") }
        _ = write(m.bytes)
    }
    private func write(_ bytes: [UInt8]) -> Bool {
        guard let wire, wire.isOpen, let channel else { return false }
        wire.send(channel.seal(FrameKind.json, bytes))
        return true
    }
    private func closePeer() {
        pulse?.cancel(); pulse = nil; supportsPulse = false
        if inputEpoch == 0 { pendingInputs.removeAll() }
        sentDirect = 0
        frameReady = false; signalled = false; shaky = false
        shakyTimer?.cancel(); shakyTimer = nil
        directTrack = nil
        let old = peer
        peer = nil
        old?.close()
    }
    private func closeWire() {
        endInputs()
        routeAttempt += 1
        discovery.stop()
        desk.disconnect(); pointer.begin()
        deadline?.cancel()
        let old = wire
        wire = nil
        channel = nil
        old?.onOpen = {}; old?.onText = { _ in }; old?.onData = { _ in }; old?.onClose = {}
        old?.close()
    }
    private func clearTimers() {
        for t in [relayTimer, pingTimer, retryTimer, deadline, watchTimer, fitTimer, shakyTimer] { t?.cancel() }
        relayTimer = nil; pingTimer = nil; retryTimer = nil; deadline = nil; watchTimer = nil; fitTimer = nil; shakyTimer = nil
    }
    private func set(_ change: (inout Snapshot) -> Void) {
        change(&snap)
        hooks.state(snap)
    }
}
private extension Ticket { func keep() {} }

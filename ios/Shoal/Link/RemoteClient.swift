// 连电脑的全过程：握手、等允许、画面走哪条路、断了怎么接回来。规则和 phone/src/client.ts 一样，
// 多出来的是手机应用才做得到的：睡过头直接重连、换网络马上探一下、应用被系统收走以后还能接着用。
import Foundation

enum Phase: String {
    case idle, connecting, wait, live, reconnecting, away, forgotten, denied, used, expired, busy, closed, badSecret, moved
}

struct Snapshot {
    var away: Departure?
    var lang: String?
    var can = Set<Capability>()
    var phase: Phase = .idle
    var origin = ""
    var usingDevice = false
    /** 连着好几次没连上：光说「正在重连」不够。 */
    var localDenied = false
    var stuck = false
    var frozen = false
    /** 选了记住，但钥匙串没存进去。 */
    var unsaved = false
    var water: String?
    var mac = ""
    var displays: [Display] = []
    var display = ""
    var screen = CGSize.zero
    var link: Link?
    var rtt: Int?
    var screenAllowed = true, inputAllowed = true
    var asks: [Ask] = []
    var talks: [Talk] = []
    var detail: Talk?
    var quality = Quality.sharp
}

@MainActor final class RemoteClient {
    var language = "en" { didSet { if language != oldValue { desk.open(language) } } }
    let desk: DeskLink, pointer: PointerSession
    private var preferredQuality = Quality.sharp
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
    }
    /** 这一次拿什么去连。 */
    private struct Target { let origin: String; var psk: [UInt8]; var device: DeviceKey?; var token: String? }

    static let directWait = 2500.0
    static let firstRetry = 450.0, maxRetry = 10_000.0
    static let pingEvery = 3000.0
    /** 电脑等人点「允许」最多 60 秒，这期间什么都不回，不能当断线。 */
    static let allowWait = 65_000.0
    /** 后台待了这么久，电脑多半已经把旧连接收了（它 15 秒问一次、两次没人应就断）：不探了，直接重连。 */
    static let staleAfter = 20_000.0
    static let rejectsAfterLive = 4, stuckAfter = 5

    let transfer = Transfer(), wake = Wake()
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
    private var relayAsked = false, frameReady = false, signalled = false
    private var jpegSeq = 0, lastMessage = 0.0, lastPicture = 0.0

    private var relayTimer: Ticket?, pingTimer: Ticket?, retryTimer: Ticket?, deadline: Ticket?
    private var backoff = firstRetry
    private(set) var sleeping = false
    private var sleptAt = 0.0
    private var sentAnswers = Set<String>()
    private var watching: String?

    init(vault: Vault, clock: Clock, dial: @escaping (String) -> Wire, makePeer: @escaping ([IceServer]) -> Peer?) {
        desk = DeskLink(clock:clock, cache:vault.cache)
        pointer = PointerSession(clock)
        self.vault = vault; self.clock = clock; self.dial = dial; self.makePeer = makePeer
        desk.send = { [weak self] data in self?.write(Array(data)) ?? false }
        desk.changed = { [weak self] in self?.refreshDesk() }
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
    func lockCache() {
        desk.clear(locked:true)
        set { $0.talks = []; $0.detail = nil }
    }
    func unlockCache() {
        guard let target else { return }
        desk.restore(target.origin,target.psk)
        refreshDesk()
        if connected && snap.phase == .live { desk.start(snap.can,language:language) }
    }

    // MARK: 从哪儿开始

    /** 刚扫的码。新扫的永远优先，哪怕这台电脑记住过。 */
    func connect(_ link: PairLink) {
        let secret = B64.encode(link.secret), old = vault.session
        let token = old?.origin == link.origin && old?.secret == secret ? old?.token : nil
        vault.session = Session(origin: link.origin, secret: secret, token: token, at: Date())
        begin(Target(origin: link.origin, psk: link.secret, device: nil, token: token))
    }
    func connect(_ mac: Mac) {
        guard vault.mac(mac.origin)?.device == mac.device, let psk = mac.device.secret else { return }
        begin(Target(origin: mac.origin, psk: psk, device: mac.device, token: nil))
    }
    /** 上次扫码连着时应用被系统收走了。电脑只等十分钟。 */
    func resume(now: Date = Date()) -> Bool {
        guard let s = vault.session, s.token != nil, let psk = B64.decode(s.secret), psk.count == 16 else { return false }
        guard now.timeIntervalSince(s.at) < Session.lasts else { vault.session = nil; return false }
        begin(Target(origin: s.origin, psk: psk, device: nil, token: s.token))
        return true
    }
    /** 结束以后再来一次：有记住的钥匙就用它。 */
    func restart() {
        if let mac = vault.mac(snap.origin) { connect(mac) } else if var t = target { t.token = nil; begin(t) }
    }
    private func begin(_ t: Target) {
        transfer.reset(); desk.owner = UUID()
        clearTimers(); closePeer(); closeWire()
        looking = true
        target = t
        stopped = false; sleeping = false
        handshaked = false; everHandshaked = false
        rejects = 0; misses = 0
        backoff = Self.firstRetry
        watching = nil
        sentAnswers = []
        let quality = preferredQuality
        snap = Snapshot(origin: t.origin, usingDevice: t.device != nil, water: vault.mac(t.origin)?.water, mac: vault.mac(t.origin)?.name ?? "", quality: quality)
        desk.restore(t.origin,t.psk)
        if desk.recent.desk != nil { refreshDesk() }
        open()
    }

    func reconnectNow() {
        guard !stopped, target != nil else { return }
        backoff = Self.firstRetry
        open()
    }
    @discardableResult func forget(_ origin: String) -> Bool {
        if target?.origin == origin || snap.origin == origin { disconnect() }
        return vault.forget(origin)
    }

    /** 只是这次不看了。记住的钥匙留着。 */
    func disconnect() {
        transfer.reset(); desk.owner = UUID()
        stopped = true
        send(.bye)
        clearTimers(); closePeer(); closeWire()
        vault.session = nil
        desk.clear()
        target = nil; watching = nil; sentAnswers = []; ice = []
        hooks.track(nil)
        set { $0 = Snapshot(quality: $0.quality) }
    }

    // MARK: 人在用的时候

    func relayDisplayed() {
        if snap.frozen, snap.link == .relay { set { $0.frozen = false } }
    }

    func endInput(cancel: Bool, settle: Bool) {
        if let m = pointer.end(cancel:cancel,settle:settle), !sleeping { point(m) }
    }
    private func point(_ m: PointInput) {
        guard let data = try? JSONEncoder().encode(m) else { return }
        let text = String(decoding:data,as:UTF8.self)
        if snap.link == .direct, let peer, m.moving ? peer.motion(text) : peer.send(text) { return }
        _ = write(Array(("{\"t\":\"input\",\"e\":" + text + "}").utf8))
    }
    func input(_ e: InputMsg) {
        guard snap.phase == .live, !sleeping else { return }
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
            if case .up = e { send(.input(e)) }
            return
        }
        if snap.link == .direct {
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
        _ = write(encode(["t":"input","e":["k":"media","key":value]]))
    }
    func show(display id: String) {
        guard snap.phase == .live, id != snap.display else { return }
        resetCapture()
        set { $0.display = id }
        send(.look(display: id, quality: snap.quality))
        armRelay()
    }
    func use(_ quality: Quality) {
        preferredQuality = quality
        guard !snap.can.contains(.point), snap.quality != quality else { return }
        guard snap.phase == .live else { return set { $0.quality = quality } }
        resetCapture()
        set { $0.quality = quality }
        armRelay()
        send(.look(display: snap.display.isEmpty ? nil : snap.display, quality: quality))
    }
    func answer(_ id: String, ok: Bool, picks: [String]? = nil) {
        guard snap.phase == .live, !sleeping, connected, let ask = snap.asks.first(where: { $0.id == id }) else { return }
        if ok, ask.options != nil ? picks?.isEmpty != false : ask.onMacOnly { return }
        sentAnswers.insert(id)
        send(.answer(id: id, ok: ok, picks: picks))
        set { s in s.asks.removeAll { $0.id == id } }
    }
    private var looking = true
    func eyes(_ on: Bool) {
        guard snap.can.contains(.desk), snap.phase == .live else { return }
        looking = on
        if on { lastPicture = clock.now; armRelay() }
        else { relayTimer?.cancel() }
        send(.eyes(on))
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
    func background() {
        guard !sleeping else { return }
        sleeping = true
        sleptAt = clock.now
        clearTimers()
        if var s = vault.session, !stopped { s.at = Date(); vault.session = s }
        if connected, snap.phase == .live {
            set { $0.asks = [] }
            send(.rest)
            closePeer()
            hooks.rest()
        } else if !handshaked { closeWire() }
    }
    func foreground() {
        guard sleeping else { return }
        sleeping = false
        guard !stopped, target != nil else { return }
        guard connected, let wire else {
            // 正看着的时候断的：画面垫着，按「断了在重连」走，不退回连接页
            if snap.phase == .live { hooks.swap(); return lost(retryAt: 0) }
            return reconnectNow()
        }
        switch snap.phase {
        case .live:
            // 睡过头了，那头多半已经断了：不花时间探，直接接
            if clock.now - sleptAt > Self.staleAfter { hooks.swap(); return lost(retryAt: 0) }
            resetCapture()
            if desk.can.isEmpty && !snap.can.isEmpty { desk.start(snap.can,language:language) }
            startPing()
            armRelay()
            send(.look(display: nil, quality: snap.quality))
            if !looking { eyes(false) }
            arm(wire, quick)
        case .wait: probeWait(wire)
        default: send(.ping(wall)); arm(wire, quick)
        }
    }
    /** 换了网络（Wi‑Fi 切蜂窝、出了电梯）。旧连接看着还开着，其实多半不通了，马上问一声。 */
    func networkChanged() {
        guard !sleeping, !stopped, target != nil else { return }
        guard connected, let wire else {
            // 正在握手的不打断；正在等着重试的马上试
            if self.wire == nil, snap.phase == .reconnecting || snap.phase == .away || snap.phase == .connecting { reconnectNow() }
            return
        }
        if snap.phase == .wait { return probeWait(wire) }
        send(.ping(wall))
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
        guard !stopped, !sleeping, let mac = vault.mac(snap.origin), mac.device == target?.device else { return }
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
        } else { scheduleRetry() }
    }

    private func open(_ endpoint: String) {
        guard !stopped, !sleeping, let t = target else { return }
        if let device = t.device, !snap.unsaved, vault.mac(t.origin)?.device != device { return disconnect() }
        clearTimers(); closeWire(); closePeer()
        handshaked = false; channel = nil
        relayAsked = false; jpegSeq = 0
        if snap.phase != .reconnecting, snap.phase != .away { set { $0.phase = .connecting; $0.link = nil; $0.rtt = nil } }

        address = endpoint
        let wire = dial(endpoint), mine = Ephemeral()
        self.wire = wire
        var sentHello = false
        arm(wire, t.device != nil && endpoint.hasPrefix("http://") ? 3200 : 10_000)
        wire.onOpen = { [weak self, weak wire] in
            guard let self, let wire, self.wire === wire else { return }
            var body: JSON = ["name": "iPhone","kind":"app"]
            if t.device == nil, let token = t.token { body["token"] = token }
            // 这台电脑以前记住过这部手机：报上旧的设备号，再用旧钥匙证明真是自己的，电脑好把旧那条换掉
            let old = t.device == nil ? self.vault.mac(t.origin)?.device : nil
            if let old { body["was"] = old.id }
            var frame = Self.json(Hello.seal(t.psk, .phone, mine, json: encode(body)))
            if let d = t.device { frame["d"] = d.id }
            else if let old, let key = old.secret { frame["previous"] = Self.json(Hello.seal(key, .phone, mine, json: Array("\"\(old.id)\"".utf8))) }
            sentHello = true
            wire.send(String(decoding: encode(frame), as: UTF8.self))
        }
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
            else if frame.kind == FrameKind.jpeg { self.picture(frame.body, from: wire) }
        }
        wire.onClose = { [weak self, weak wire] in
            guard let self, let wire, self.wire === wire else { return }
            self.closeWire()
            self.dropped(t, sentHello)
        }
        wire.open()
    }
    private static func json(_ h: Hello) -> JSON { ["v": h.v, "e": h.e, "n": h.n, "b": h.b] }

    /** 那头断了，不是我们断的。 */
    private func dropped(_ t: Target, _ sentHello: Bool) {
        clearTimers(); closePeer()
        hooks.track(nil)
        if stopped { return }
        if snap.away != nil { return finish(.away) }
        // 切到后台那一下断的不算没连上，回来会重连
        if sleeping { return }
        if !handshaked { misses += 1 }
        if t.device == nil, sentHello, !handshaked {
            // 刚发完 Hello 就被踢断：口令解不开。连上过的多给几次，免得换网络时误判
            rejects += 1
            if rejects >= (everHandshaked ? Self.rejectsAfterLive : 2) { return badSecret() }
        }
        // 记住的手机连不上，不判钥匙失效：电脑可能只是关着
        set { $0.phase = t.device != nil && !self.handshaked ? .away : .reconnecting; $0.link = nil; $0.rtt = nil }
        if t.device != nil && !handshaked { nextAddress() } else { scheduleRetry() }
    }

    private func helloBack(_ t: Target, _ mine: Ephemeral, _ bytes: [UInt8]) {
        struct Refused: Decodable { let no: String }
        let data = Data(bytes)
        if address == t.origin, address.hasPrefix("https://"), t.device != nil, (try? JSONDecoder().decode(Refused.self, from: data))?.no == "forgotten" { return forgotten(t) }
        guard let hello = try? JSONDecoder().decode(Hello.self, from: data), let opened = hello.open(t.psk, .mac),
              let channel = Channel(.phone, psk: t.psk, mine: mine, theirs: opened.key) else {
            if t.device == nil { return badSecret() }
            misses += 1
            closeWire()
            set { $0.phase = .away; $0.link = nil; $0.rtt = nil }
            return nextAddress()
        }
        self.channel = channel
        handshaked = true; everHandshaked = true
        rejects = 0; misses = 0
        backoff = Self.firstRetry
        // 电脑收到第一帧密文才算我们真有钥匙
        struct Flags: Decodable { var can: [String]? }
        let can = try? JSONDecoder().decode(Flags.self,from:Data(opened.json))
        if can?.can?.contains("point") == true { _ = write(encode(["t":"ping","at":wall,"point":true])) }
        else { send(.ping(wall)) }
    }

    private func forgotten(_ t: Target) {
        vault.forget(t.origin, only: t.device)
        target = nil
        finish(.forgotten)
        set { $0.usingDevice = false }
    }
    private func badSecret() { finish(.badSecret) }
    private func finish(_ phase: Phase) {
        stopped = true
        clearTimers(); closePeer(); closeWire()
        if phase == .moved || (target?.device == nil && target != nil) { vault.session = nil }
        if phase == .forgotten { desk.clear(); vault.cache?.erase() }
        watching = nil
        hooks.track(nil)
        set { $0.phase = phase; $0.link = nil; $0.rtt = nil; $0.asks = []; $0.talks = []; $0.detail = nil }
    }

    // MARK: 电脑说的话

    // 窗口可能在另一台显示器。只有当前会话已知的屏幕才能切换。
    private func acceptsFrame(_ id: String) -> Bool {
        snap.display == id || (desk.window != nil && snap.displays.contains { $0.id == id })
    }
    private func receive(_ bytes: [UInt8]) {
        guard let msg = MacMsg.parse(bytes) else { desk.receive(Data(bytes)); return }
        if snap.can.contains(.point) {
            switch msg {
            case let .look(display,w,h,_):
                struct Meta: Decodable { let epoch: Int; var local: Bool? }
                guard !sleeping, acceptsFrame(display), let meta = try? JSONDecoder().decode(Meta.self,from:Data(bytes)),
                      meta.epoch > 0, meta.epoch >= pointer.epoch else { return }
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
            set { $0.phase = .wait; $0.stuck = false }
            if let wire { arm(wire, Self.allowWait) }
        case let .ok(ok): accepted(ok)
        case let .displays(list, display):
            let d = list.first { $0.id == display } ?? list.first
            let old = snap.displays.first { $0.id == snap.display }
            if display != snap.display || d?.w != old?.w || d?.h != old?.h {
                resetCapture()
                if !sleeping { armRelay() }
            }
            let full = desk.window == nil
            set { $0.displays = list; $0.display = display; if full, let d { $0.screen = CGSize(width: d.w, height: d.h) } }
        case let .no(why):
            if why == .busy {
                clearTimers(); closePeer(); closeWire()
                return set { $0.phase = .busy; $0.link = nil; $0.rtt = nil }
            }
            finish(Phase(rawValue: why.rawValue) ?? .closed)
        case let .offer(sdp): if !sleeping, !snap.frozen { offered(sdp) }
        case let .ice(c): peer?.add(c)
        case let .look(display, w, h, link):
            guard !sleeping, acceptsFrame(display) else { return }
            if link == .direct {
                guard !snap.frozen, signalled else { return }
                relayTimer?.cancel(); relayAsked = false; jpegSeq = 0
            } else {
                if snap.link == .direct { return directLost(alreadyRelaying: true) }
                relayTimer?.cancel(); relayAsked = true
            }
            set { $0.display = display; $0.screen = CGSize(width: w, height: h); $0.link = link }
        case let .perms(screen, input): set { $0.screenAllowed = screen; $0.inputAllowed = input }
        case let .asks(list):
            // 回答发出后可能还有旧列表在路上，等电脑把那一版移走再放行
            sentAnswers = sentAnswers.filter { id in list.contains { $0.id == id } }
            if !sleeping { set { $0.asks = list.filter { !self.sentAnswers.contains($0.id) } } }
        case let .board(talks): if !sleeping && desk.recent.desk == nil { set { $0.talks = talks } }
        case let .detail(talk): if !sleeping && watching == talk.id { set { $0.detail = talk } }
        case let .cursor(x, y): hooks.cursor(x, y)
        case let .pong(at):
            guard let sent = Int(exactly: at), sent >= 0, sent <= wall else { return }
            set { $0.rtt = self.wall - sent }
        }
    }

    private func accepted(_ ok: MacMsg.Ok) {
        if let id = ok.near, target?.device != nil, let saved = vault.mac(snap.origin)?.near, saved != id {
            handshaked = false
            closeWire()
            return nextAddress()
        }
        sentAnswers = []
        let origin = target?.origin ?? snap.origin, water = Water.known(ok.water)
        var unsaved = false
        if target?.device == nil {
            target?.token = ok.token
            if let psk = target?.psk { vault.session = Session(origin: origin, secret: B64.encode(psk), token: ok.token, at: Date()) }
        }
        if let keep = ok.keep, let key = keep.secret {
            let old = vault.mac(origin)
            unsaved = !vault.remember(Mac(origin: origin, name: ok.mac, device: keep, water: water ?? old?.water, added: old?.added ?? Date(), seen: Date()))
            // 立刻换成记住的钥匙：记住的手机一断开，电脑就把那张二维码作废了，再拿它重连永远接不上
            target?.device = keep
            target?.psk = key
            target?.token = nil
            vault.session = nil
        } else if target?.device != nil {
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
        pointer.begin()
        ice = ok.ice
        relayAsked = false; jpegSeq = 0
        let active = ok.displays.first { $0.id == ok.display } ?? ok.displays.first
        set {
            $0.can = capabilities; $0.lang = ok.lang; $0.away = nil
            $0.quality = capabilities.contains(.point) ? .auto : self.preferredQuality
            $0.phase = .live; $0.stuck = false; $0.frozen = false; $0.unsaved = unsaved
            // 断线前那几条不算数了，等电脑重新给
            $0.asks = []
            if let water { $0.water = water }
            $0.usingDevice = self.target?.device != nil
            $0.mac = ok.mac; $0.displays = ok.displays; $0.display = ok.display; $0.link = nil
            if let active { $0.screen = CGSize(width: active.w, height: active.h) }
        }
        if sleeping { return send(.rest) }
        if let target, ok.keep != nil { desk.restore(origin,target.psk) }
        desk.start(capabilities,language:language)
        if let device = target?.device, capabilities.contains(.power) {
            desk.request(Methods.power,Empty()) { [weak self] reply in
                if let state = try? reply.get() {
                    self?.vault.update(origin) { if $0.device == device { $0.nets = state.nets.map(\.mac) } }
                }
            }
        }
        startPing()
        armRelay()
        // 画质是这部手机上选的，电脑新开一次采集不知道
        if snap.quality != .sharp { send(.look(display: nil, quality: snap.quality)) }
        if let watching { send(.watch(watching)) }
        if !looking { eyes(false) }
    }

    private func picture(_ jpeg: [UInt8], from wire: Wire) {
        // 中转跨采集连续编号。只有当前屏幕的 look 之后，才允许接收无屏幕编号的 JPEG。
        // 已经发出的旧帧仍计入网关的累计序号，不能让下一屏的确认少一张。
        jpegSeq += 1
        guard !sleeping, snap.phase == .live, snap.link == .relay else { return }
        lastPicture = clock.now
        let n = jpegSeq
        hooks.jpeg(jpeg) { [weak self, weak wire] in
            guard let self, let wire, wire === self.wire, self.snap.link == .relay, n <= self.jpegSeq else { return }
            self.send(.ack(n))
        }
    }

    // MARK: 直连

    private func resetCapture() {
        pointer.begin()
        hooks.swap()
        closePeer()
        set { $0.link = nil }
    }

    private func directLost(alreadyRelaying: Bool = false) {
        guard snap.phase == .live, !sleeping else { return }
        if snap.link == .direct || (signalled && snap.link != .relay) {
            set { $0.frozen = true; $0.link = alreadyRelaying ? .relay : nil }
            hooks.swap()
        }
        closePeer()
        if alreadyRelaying { relayAsked = true } else { askRelay() }
    }

    private func offered(_ sdp: String) {
        if snap.link != .relay { resetCapture() } else { closePeer() }
        armRelay()
        guard let peer = makePeer(ice) else { return askRelay() }
        self.peer = peer
        let mine = { [weak self, weak peer] in peer != nil && self?.peer === peer }
        peer.onAnswer = { [weak self] s in if mine() { self?.send(.answerSdp(s)) } }
        peer.onIce = { [weak self] c in if mine() { self?.send(.ice(c)) } }
        peer.onTrack = { [weak self] t in if mine() { self?.hooks.track(t) } }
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
            case .failed, .shaky: self.directLost()
            case .up: self.confirmFrame()
            }
        }
        peer.start(offer: sdp)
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
        guard snap.phase == .live, !sleeping, !relayAsked else { return }
        relayAsked = true
        lastPicture = clock.now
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
        if clock.now - lastMessage > 3 * Self.pingEvery { return lost(retryAt: 0) }
        if looking, snap.screenAllowed, snap.link == .relay || relayAsked, clock.now - lastPicture > 6600 {
            // 静止桌面也会定期补一帧。连接在、图没有，只重开采集
            lastPicture = clock.now
            resetCapture()
            send(.look(display: nil, quality: snap.quality))
            armRelay()
        }
        send(.ping(wall))
        pingTimer = clock.after(Self.pingEvery) { [weak self] in self?.ping() }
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
        guard !stopped, !sleeping else { return }
        if snap.away != nil { return finish(.away) }
        let was = handshaked
        clearTimers(); closePeer(); closeWire()
        hooks.track(nil)
        set { $0.phase = self.target?.device != nil && !was ? .away : .reconnecting; $0.link = nil; $0.rtt = nil }
        if target?.device != nil && !was { nextAddress() } else { scheduleRetry(retryAt) }
    }
    private func scheduleRetry(_ at: Double? = nil) {
        guard !stopped, !sleeping else { return }
        if misses >= Self.stuckAfter, !snap.stuck { set { $0.stuck = true } }
        let delay = at ?? backoff
        if at == nil { backoff = min(Self.maxRetry, backoff * 2) }
        retryTimer?.cancel()
        retryTimer = clock.after(delay) { [weak self] in self?.open() }
    }
    private func send(_ m: PhoneMsg) {
        _ = write(m.bytes)
    }
    private func write(_ bytes: [UInt8]) -> Bool {
        guard let wire, wire.isOpen, let channel else { return false }
        wire.send(channel.seal(FrameKind.json, bytes))
        return true
    }
    private func closePeer() {
        frameReady = false; signalled = false
        let old = peer
        peer = nil
        old?.close()
    }
    private func closeWire() {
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
        for t in [relayTimer, pingTimer, retryTimer, deadline] { t?.cancel() }
        relayTimer = nil; pingTimer = nil; retryTimer = nil; deadline = nil
    }
    private func set(_ change: (inout Snapshot) -> Void) {
        change(&snap)
        hooks.state(snap)
    }
}

// 应用总模型：把连接、画面、手势、键盘、待确认接到一起，界面只读它。
import GameController
@preconcurrency import LocalAuthentication
import Network
import SwiftUI

@MainActor @Observable final class Settings {
    /** 演示时另用一份，截图不会改到真的设置，也不受它影响。 */
    private static let box: UserDefaults = {
        guard ProcessInfo.processInfo.arguments.contains("-demo"), let demo = UserDefaults(suiteName: "demo") else { return .standard }
        demo.removePersistentDomain(forName: "demo")
        return demo
    }()
    var language = box.string(forKey: "language") ?? "" { didSet { Self.box.set(language, forKey: "language") } }
    var macLanguage = box.string(forKey:"macLanguage") { didSet { Self.box.set(macLanguage,forKey:"macLanguage") } }
    var reading = box.string(forKey: "reading") ?? "" { didSet { Self.box.set(reading, forKey: "reading") } }
    var fitWindow = box.bool(forKey: "fitWindow") { didSet { Self.box.set(fitWindow, forKey: "fitWindow") } }
    var natural = box.object(forKey: "natural") as? Bool ?? true { didSet { Self.box.set(natural, forKey: "natural") } }
    var speed = box.object(forKey: "speed") as? Double ?? 1 { didSet { Self.box.set(speed, forKey: "speed") } }
    var palette = box.string(forKey: "palette") ?? "" { didSet { Self.box.set(palette, forKey: "palette") } }
    var appearance = box.string(forKey: "appearance") ?? "" { didSet { Self.box.set(appearance, forKey: "appearance") } }
    var lock = box.bool(forKey: "lock") { didSet { Self.box.set(lock, forKey: "lock") } }
    var haptics = box.object(forKey: "haptics") as? Bool ?? true { didSet { Self.box.set(haptics, forKey: "haptics") } }
    var quality = Quality(rawValue: box.string(forKey: "quality") ?? "") ?? .sharp { didSet { Self.box.set(quality.rawValue, forKey: "quality") } }
    var tallMode = ControlMode(rawValue: box.string(forKey: "mode.tall") ?? "") ?? .trackpad { didSet { Self.box.set(tallMode.rawValue, forKey: "mode.tall") } }
    var wideMode = ControlMode(rawValue: box.string(forKey: "mode.wide") ?? "") ?? .direct { didSet { Self.box.set(wideMode.rawValue, forKey: "mode.wide") } }
    /** 手势说明看过几次就不再占地方。 */
    var hinted = box.integer(forKey: "hinted") { didSet { Self.box.set(hinted, forKey: "hinted") } }
    /** 上次连的电脑是什么水色：回到首页还是那片水。 */
    var water = Water.known(box.string(forKey: "water")) { didSet { Self.box.set(water, forKey: "water") } }
}

@MainActor final class Feel {
    var on = true
    private let light = UIImpactFeedbackGenerator(style: .light), firm = UIImpactFeedbackGenerator(style: .medium), rigid = UIImpactFeedbackGenerator(style: .rigid)
    private let note = UINotificationFeedbackGenerator(), pick = UISelectionFeedbackGenerator()
    func ready() { light.prepare(); firm.prepare() }
    func tap(_ k: TapKind, held: Bool) {
        guard on else { return }
        if held { firm.impactOccurred(intensity: 0.9) } else if k == .right { rigid.impactOccurred() } else { light.impactOccurred(intensity: 0.7) }
        light.prepare(); firm.prepare()
    }
    func ask() { if on { note.notificationOccurred(.warning) } }
    func yes() { if on { firm.impactOccurred() } }
    func no() { if on { light.impactOccurred() } }
    func select() { if on { pick.selectionChanged() } }
}

enum Panel: String, Identifiable { case scan, paste, settings, guide, computer, transfer, notice, shortcuts, windows; var id: String { rawValue } }

@MainActor @Observable final class AppModel {
    var snap = Snapshot()
    var macs: [Mac] = []
    var panel: Panel? { didSet { if oldValue != panel { gate.reveal() } } }
    var progressOpen = false { didSet { if progressOpen != oldValue { covered(progressOpen) } } }
    /** 「进度」里点开的那段。 */
    var talkPath: [String] = [] { didSet { if talkPath != oldValue { watch(talkPath.last) } } }
    var side = false { didSet { if side != oldValue { applyMode(); gate.reveal(); tickCards() } } }
    var typing = false
    var keyboard: CGFloat = 0
    var composing = ""
    var zoom: CGFloat = 1
    var dragging = false
    var flash: String?
    var linkError: String?
    var locked = false
    private let available: () -> Bool
    var canVerify: Bool
    var removalFailed = false
    @ObservationIgnored private var authentication: LAContext?
    @ObservationIgnored private var verified = false
    @ObservationIgnored private var firstWake = true
    var curtain = false
    /** 每次回来只自动问一次脸：面容的框自己也会让应用进出一回，不拦着就问个没完。 */
    @ObservationIgnored private var prompted = false
    @ObservationIgnored private var softAnyway = false
    var active = true
    /** 待确认的卡片变了：gate 自己不是可观察的，靠它叫醒界面。 */
    private(set) var cardsTick = 0
    var modsTick = 0
    /** 要翻到哪一张。 */
    var cardFocus: String?

    let settings = Settings(), feel = Feel(), picture: Picture
    @ObservationIgnored let ocean = OceanView()
    @ObservationIgnored let gate: AskGate
    @ObservationIgnored let keys = KeyModel()
    @ObservationIgnored let engine: GestureEngine
    @ObservationIgnored let stage: StageView
    @ObservationIgnored let field: KeyField
    @ObservationIgnored let client: RemoteClient
    @ObservationIgnored let vault: Vault
    @ObservationIgnored let demo: Demo?
    @ObservationIgnored private let clock: Clock = RealClock()
    @ObservationIgnored private let path = NWPathMonitor()
    @ObservationIgnored private var flashTimer: Ticket?
    @ObservationIgnored private var route = ""
    @ObservationIgnored private var grace = UIBackgroundTaskIdentifier.invalid

    init(demo: Demo? = nil, store: SecretStore? = nil, available: @escaping () -> Bool = { AppModel.canLock }) {
        self.available = available
        canVerify = available()
        self.demo = demo
        vault = Vault(store ?? (demo == nil ? Keychain() : MemoryStore()))
        picture = Picture(clock: clock)
        engine = GestureEngine(clock: clock)
        gate = AskGate(clock: clock)
        field = KeyField(model: keys, clock: clock)
        stage = StageView(engine: engine, picture: picture.view, keys: field, ocean: ocean)
        client = RemoteClient(vault: vault, clock: clock, dial: { SocketWire(origin: $0) }, makePeer: { DirectPeer($0) })
        updateLanguage()
        wire()
        macs = vault.macs
        locked = settings.lock && demo == nil
        curtain = locked
        if let demo { demo.start(self) } else {
            client.use(settings.quality)
            #if DEBUG
            if UserDefaults.standard.bool(forKey: "noresume") { vault.session = nil }
            #endif
            watchPath()
            #if DEBUG
            // 调试时省得每次粘贴
            if !locked, let l = UserDefaults.standard.string(forKey: "link") { take(l) }
            #endif
        }
        applyMode()
    }

    func updateLanguage() {
        let fallback = Bundle.main.preferredLocalizations.first?.hasPrefix("zh") == true ? "zh" : "en"
        Language.shared.code = settings.language.isEmpty ? (snap.lang ?? settings.macLanguage ?? fallback) : settings.language
        client.language = Language.shared.code
    }

    private func wire() {
        client.hooks = .init(
            state: { [weak self] in self?.changed($0) },
            swap: { [weak self] in self?.gate.cancel(); self?.engine.interrupt(); self?.picture.swap() },
            rest: { [weak self] in self?.engine.interrupt(); self?.picture.track(nil); self?.picture.pause() },
            track: { [weak self] in self?.picture.track($0) },
            jpeg: { [weak self] in self?.picture.jpeg($0, ack: $1) },
            cursor: { [weak self] in self?.engine.syncCursor($0, $1) })
        picture.relayDisplayed = { [weak self] in self?.client.relayDisplayed() }
        picture.sized = { [weak self] size in
            guard let self, self.snap.screen == .zero else { return }
            self.engine.setScreen(size)
        }
        client.pointer.draw = { [weak self] p,shape in
            self?.stage.showCursor(p,shape)
            if let p { self?.engine.syncCursor(p.x,p.y) }
        }
        engine.endInput = { [weak self] cancel,settle in self?.client.endInput(cancel:cancel,settle:settle) }
        engine.hooks.input = { [weak self] e in
            guard let self else { return }
            // 松手永远放行，不然电脑上那个键一直按着
            if case .up = e { return self.client.input(e) }
            if self.canControl, !self.progressOpen {
                switch e {
                case let .move(dx, dy):
                    let k = self.settings.speed
                    self.client.input(.move(dx: max(-1, min(1, dx*k)), dy: max(-1, min(1, dy*k))))
                case let .scroll(dx, dy) where !self.settings.natural:
                    self.client.input(.scroll(dx: -dx, dy: -dy))
                default: self.client.input(e)
                }
            }
        }
        engine.hooks.zoom = { [weak self] in self?.zoom = $0 }
        engine.hooks.dragging = { [weak self] in self?.dragging = $0 }
        engine.hooks.tap = { [weak self] in self?.stage.tapped($0, $1) }
        engine.hooks.feel = { [weak self] in self?.feel.tap($0, held: $1) }
        engine.hooks.activity = { [weak self] in
            guard let self, self.engine.mode == .trackpad, !self.hintSeen else { return }
            self.hintSeen = true
            if self.demo == nil { self.settings.hinted += 1 }
        }
        keys.input = { [weak self] e in if let self, self.canControl { self.client.input(e) } }
        keys.changed = { [weak self] in self?.modsTick += 1 }
        field.composing = { [weak self] in self?.composing = $0 }
        field.opened = { [weak self] on in
            guard let self else { return }
            if !on { self.keys.clear(); self.setTyping(false) } else if GCKeyboard.coalesced == nil { self.setTyping(true) }
        }
        let center = NotificationCenter.default
        center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] n in MainActor.assumeIsolated { self?.keyboardMoved(n) } }
        center.addObserver(forName: .GCKeyboardDidConnect, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.hardwareKeys() } }
    }
    var hintSeen = false

    // MARK: 状态

    var status: Status? { Status.of(snap, picture: picture.visible) }
    var live: Bool { snap.phase == .live }
    /** 操作页要不要露出来：断线那几秒画面垫着，不换页。 */
    var screenOpen = false {
        didSet {
            guard oldValue != screenOpen else { return }
            client.eyes(screenOpen)
            if screenOpen { hardwareKeys() }
            else { engine.interrupt(); closeKeys(); _ = field.resignFirstResponder(); picture.previewLast() }
        }
    }
    var up: Bool { (panel == .transfer && client.transfer.busy && (snap.phase == .away || snap.phase == .reconnecting)) || (live && (snap.can.contains(.desk) || status == nil)) || (snap.phase == .reconnecting && picture.visible) }
    var canControl: Bool { screenOpen && live && !snap.frozen && picture.visible && !picture.held && snap.screenAllowed && snap.inputAllowed && !locked && active }
    var mode: ControlMode { side ? settings.wideMode : settings.tallMode }

    func changed(_ s: Snapshot) {
        let was = snap
        snap = s
        engine.pointing = s.can.contains(.point)
        if s.lang != was.lang {
            if let lang = s.lang, DeskLanguage(rawValue:lang) != nil { settings.macLanguage = lang }
            updateLanguage()
        }
        if was.phase == .live, s.phase != .live { engine.interrupt(); if typing { closeKeys() } }
        if s.link != was.link { picture.link(s.link) }
        if s.frozen != was.frozen {
            gate.reveal()
            if s.frozen { closeKeys() }
        }
        if s.phase != .live, s.phase != .reconnecting { picture.clear() }
        if s.screen != .zero { engine.setScreen(s.screen) }
        if let w = s.water, w != settings.water, demo == nil { settings.water = w }
        if s.phase != was.phase {
            macs = demo?.macs ?? vault.macs
            UIApplication.shared.isIdleTimerDisabled = s.phase == .live
            if s.phase == .wait { DirectPeer.warm() }
            if s.phase == .live { feel.ready(); if s.unsaved { say(L("live.unsaved"), for: 5) } }
            if s.phase != .live, s.phase != .reconnecting, s.phase != .away { progressOpen = false }
            if s.phase == .forgotten { UIAccessibility.post(notification: .screenChanged, argument: nil) }
        }
        if s.asks != was.asks || s.phase != was.phase { cards() }
    }
    private func cards() {
        let u = gate.update(snap.asks, live: live && active && !locked)
        if u.fresh { feel.ask(); UIAccessibility.post(notification: .announcement, argument: L("ask.peek", snap.asks.count)) }
        if u.gone { say(L("ask.gone")) }
        cardFocus = gate.front
        tickCards()
    }
    func tickCards() { cardsTick += 1 }

    func press(_ id: String, _ b: AskGate.Button) { if approvalsVisible { gate.down(id, b) } }
    private var approvalsVisible: Bool { live && !snap.frozen && active && !locked && !curtain && panel == nil && !progressOpen && !picture.held && picture.visible }
    /** 返回要不要往下翻一页。 */
    func release(_ id: String, _ b: AskGate.Button, voice: Bool = false) -> Bool {
        guard approvalsVisible else { gate.cancel(); return false }
        let move = gate.up(id, b, voice: voice)
        defer { tickCards() }
        switch move {
        case .nothing: return false
        case .scrollOn: return true
        case .expand: engine.interrupt(); feel.no()
        case .fold: feel.no()
        case .toggled: feel.select()
        case let .answer(ok, picks):
            if ok { feel.yes() } else { feel.no() }
            if let demo { demo.answer(self, id, ok: ok) } else { client.answer(id, ok: ok, picks: picks) }
        }
        return false
    }
    func goTo(_ ask: Ask) {
        progressOpen = false
        gate.focus(ask.id)
        gate.reveal()
        if ask.options != nil { gate.flip(ask.id, true) }
        cardFocus = ask.id
        tickCards()
    }

    // MARK: 连接

    /** 扫到或粘贴的一串字。能连就连，不能连说清楚为什么。 */
    @discardableResult func take(_ raw: String) -> Bool {
        guard active, !locked else { return false }
        switch PairLink.parse(raw) {
        case let .success(link):
            linkError = nil
            panel = nil
            client.connect(link)
            return true
        case let .failure(why):
            linkError = switch why { case .notShoal: L("link.notShoal"); case .noSecret: L("link.noSecret"); case .badSecret: L("link.badSecret"); case .notLocal: L("link.notLocal") }
            return false
        }
    }
    func open(_ mac: Mac) { guard active, !locked else { return }; if let demo { demo.connect(self) } else { client.connect(mac) } }
    func forget(_ mac: Mac) {
        if demo != nil { macs.removeAll { $0.origin == mac.origin }; return }
        if !client.forget(mac.origin) { removalFailed = true }
        macs = vault.macs
    }
    func leave() {
        closeKeys()
        progressOpen = false
        if let demo { demo.leave(self) } else { client.disconnect() }
        picture.clear()
    }
    func act(_ a: Status.Action) {
        guard active, !locked else { return }
        switch a {
        case .retry: client.reconnectNow()
        case .restart: client.restart()
        case .rescan: leave(); panel = .scan
        }
    }
    func nextDisplay() {
        guard let i = snap.displays.firstIndex(where: { $0.id == snap.display }), snap.displays.count > 1 else { return }
        show(snap.displays[(i + 1) % snap.displays.count])
    }
    func show(_ d: Display) {
        say(d.name)
        if let demo { demo.show(self, d) } else { client.show(display: d.id) }
    }
    func use(_ q: Quality) {
        settings.quality = q
        if demo != nil { snap.quality = q } else { client.use(q) }
    }
    private func watch(_ id: String?) { if let demo { demo.watch(self, id) } else { client.watch(id) } }

    // MARK: 操作方式

    func toggleMode() {
        let next: ControlMode = mode == .trackpad ? .direct : .trackpad
        if side { settings.wideMode = next } else { settings.tallMode = next }
        applyMode()
        feel.select()
        say(L(next == .trackpad ? "live.nowTrackpad" : "live.nowTouch"))
    }
    private func applyMode() { engine.setMode(mode); client.pointer.direct = mode == .direct }

    func toggleKeys() { if typing || field.isFirstResponder { closeKeys() } else { openKeys() } }
    func openKeys() {
        progressOpen = false
        setTyping(true)
        if !field.becomeFirstResponder() { setTyping(false) }
    }
    func closeKeys() {
        setTyping(false)
        // 接着外接键盘时输入框不放手：收起的只是快捷键条，打字照样到电脑上
        if GCKeyboard.coalesced == nil || softAnyway || !live { _ = field.resignFirstResponder() }
    }
    private func setTyping(_ on: Bool) {
        guard on != typing else { return }
        withAnimation(.smooth(duration: 0.28)) { typing = on }
        engine.setTyping(on)
        if !on { composing = ""; gate.reveal(); tickCards() }
    }
    /** 接着外接键盘就直接能打字。有的「键盘」（比如套上带翻页键的壳）接着，系统还是会弹出软键盘：那就不自动开。 */
    func hardwareKeys() {
        guard screenOpen, live, demo == nil, GCKeyboard.coalesced != nil, !field.isFirstResponder, panel == nil, !softAnyway, field.window != nil else { return }
        guard field.becomeFirstResponder() else { return }
        // 从别的输入框接过来时键盘本来就开着，系统不会再通知一次：自己量
        for ms in [350.0, 1200] { clock.after(ms) { [weak self] in self?.refuseSoftKeys(self?.stage.keyboardLayoutGuide.layoutFrame.height ?? 0) }.keep() }
    }
    /** 没人要键盘它却出来了：收回去，这次连接不再自动开。 */
    @discardableResult private func refuseSoftKeys(_ height: CGFloat) -> Bool {
        guard height > 120, !typing, field.isFirstResponder else { return false }
        softAnyway = true
        // 可能还在「开始输入」的半路上，等它走完再收
        DispatchQueue.main.async { _ = self.field.resignFirstResponder() }
        return true
    }
    private func keyboardMoved(_ n: Notification) {
        guard let end = n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect, let window = stage.window else { return }
        let h = max(0, window.bounds.maxY - window.convert(end, from: nil).minY), time = n.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        if refuseSoftKeys(h) { return }
        withAnimation(.smooth(duration: max(0.2, time))) { keyboard = h }
        if h < 80, typing, GCKeyboard.coalesced == nil || softAnyway, demo == nil, !field.isFirstResponder { setTyping(false) }
    }
    private func covered(_ on: Bool) {
        gate.reveal()
        if on { engine.interrupt(); if typing { closeKeys() } } else { talkPath = [] }
    }
    func say(_ s: String, for seconds: Double = 1.8) {
        flashTimer?.cancel()
        withAnimation(.smooth(duration: 0.22)) { flash = s }
        flashTimer = clock.after(seconds * 1000) { [weak self] in withAnimation(.smooth(duration: 0.3)) { self?.flash = nil } }
    }

    // MARK: 前后台、网络、锁

    func scene(_ phase: ScenePhase) {
        guard demo == nil else { return }
        active = phase == .active
        if !active {
            curtain = true
            engine.interrupt()
            gate.cancel()
        }
        switch phase {
        case .active:
            canVerify = available()
            if verified { completeVerification() }
            else if !locked { curtain = false; wakeUp() }
            else if !prompted { prompted = true; unlock() }
            gate.reveal()
        case .background:
            invalidateVerification()
            if settings.lock { client.lockCache(); locked = true; prompted = false; panel = nil; progressOpen = false }
            sleepNow()
        default: break
        }
        cards()
    }
    private func sleepNow() {
        engine.interrupt()
        ocean.asleep = true
        // 多要一小会儿：「休息」要送出去；等允许时连接要撑住，断了那张码就作废了
        if grace == .invalid { grace = UIApplication.shared.beginBackgroundTask { [weak self] in self?.endGrace() } }
        client.transfer.extend()
        client.background()
        if snap.phase != .wait { clock.after(1200) { [weak self] in if self?.active == false { self?.endGrace() } }.keep() }
    }
    private func endGrace() {
        if grace != .invalid { UIApplication.shared.endBackgroundTask(grace); grace = .invalid }
    }
    private func wakeUp() {
        endGrace()
        ocean.asleep = false
        if firstWake {
            firstWake = false
            if client.stopped { _ = client.resume() }
        }
        client.foreground()
    }
    func setLock(_ on: Bool) {
        guard active, !locked else { return }
        invalidateVerification()
        if !on || demo != nil { settings.lock = on; return }
        unlock()
    }
    private func invalidateVerification() {
        authentication?.invalidate()
        authentication = nil
        verified = false
    }
    func unlock() {
        guard active, authentication == nil else { return }
        let c = LAContext()
        canVerify = available() && c.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
        guard canVerify else { return }
        authentication = c
        c.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: L("lock.reason")) { [weak self, weak c] ok, _ in
            DispatchQueue.main.async { MainActor.assumeIsolated {
                guard let self, let c, self.authentication === c else { return }
                self.authentication = nil
                self.canVerify = self.available()
                guard ok, self.canVerify else { return }
                // 系统验证框也会暂时离开前台。只有同一次前台周期可以消费结果。
                self.verified = true
                if self.active { self.completeVerification() }
            } }
        }
    }
    private func completeVerification() {
        verified = false
        guard canVerify else { return }
        if !locked { settings.lock = true; return }
        locked = false
        curtain = false
        client.unlockCache()
        wakeUp()
        cards()
        gate.reveal()
    }
    func eraseAndUnlock() {
        guard active, locked else { return }
        invalidateVerification()
        client.disconnect()
        macs = []
        guard vault.erase() else { removalFailed = true; return }
        settings.lock = false
        locked = false
        curtain = false
        wakeUp()
    }
    nonisolated static var canLock: Bool { LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) }

    private func watchPath() {
        path.pathUpdateHandler = { [weak self] p in
            // 只看走哪条路，不看强弱：Wi‑Fi 信号抖一下不用重来
            let now = p.status == .satisfied ? p.availableInterfaces.first.map { "\($0.type)/\($0.index)" } ?? "?" : ""
            DispatchQueue.main.async { MainActor.assumeIsolated {
                guard let self, now != self.route else { return }
                let first = self.route.isEmpty && self.snap.phase == .idle
                self.route = now
                if !now.isEmpty, !first { self.client.networkChanged() }
            } }
        }
        path.start(queue: .global(qos: .utility))
    }

    // MARK: 水

    func water(top: CGFloat, bottom: CGFloat, surface: CGFloat = 0, hidden: Bool = false) -> WaterScene {
        var w = WaterScene(top: top, bottom: bottom, surface: surface, hidden: hidden)
        if snap.phase == .idle {
            w.kind = .home
        } else if up {
            w.kind = .live
            w.fish = Progress.crew(snap.talks).map { .init(id: $0.id, face: $0.face) }
        } else {
            w.kind = .arriving(busy: status?.busy ?? true)
        }
        return w
    }
}
private extension Ticket { func keep() {} }

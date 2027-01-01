// 应用总模型：把连接、画面、手势、键盘、待确认接到一起，界面只读它。
import GameController
@preconcurrency import LocalAuthentication
import Network
import SwiftUI

@MainActor @Observable final class Settings {
    /** 演示时另用一份，截图不会改到真的设置，也不受它影响。 */
    static let box: UserDefaults = {
        guard ProcessInfo.processInfo.arguments.contains("-demo"), let demo = UserDefaults(suiteName: "demo") else { return .standard }
        demo.removePersistentDomain(forName: "demo")
        return demo
    }()
    var gameKeys = box.bool(forKey: "gameKeys") { didSet { Self.box.set(gameKeys, forKey: "gameKeys") } }
    var gameArrows = box.bool(forKey: "gameArrows") { didSet { Self.box.set(gameArrows, forKey: "gameArrows") } }
    var language = box.string(forKey: "language") ?? "" { didSet { Self.box.set(language, forKey: "language") } }
    var macLanguage = box.string(forKey:"macLanguage") { didSet { Self.box.set(macLanguage,forKey:"macLanguage") } }
    var reading = box.string(forKey: "reading") ?? "" { didSet { Self.box.set(reading, forKey: "reading") } }
    /** 剪贴板自动对。 */
    var clip = box.object(forKey: "clip") == nil || box.bool(forKey: "clip") { didSet { Self.box.set(clip, forKey: "clip") } }
    var natural = box.object(forKey: "natural") as? Bool ?? true { didSet { Self.box.set(natural, forKey: "natural") } }
    var speed = box.object(forKey: "speed") as? Double ?? 1 { didSet { Self.box.set(speed, forKey: "speed") } }
    var palette = box.string(forKey: "palette") ?? "" { didSet { Self.box.set(palette, forKey: "palette") } }
    var appearance = box.string(forKey: "appearance") ?? "" { didSet { Self.box.set(appearance, forKey: "appearance") } }
    var lock = box.bool(forKey: "lock") { didSet { Self.box.set(lock, forKey: "lock") } }
    var haptics = box.object(forKey: "haptics") as? Bool ?? true { didSet { Self.box.set(haptics, forKey: "haptics") } }
    /** 看电脑画面的清晰度。跟着手机走，连哪台都一样。 */
    var quality = Clarity.saved(box) { didSet { Clarity.save(quality, Self.box) } }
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

enum Panel: String, Identifiable { case scan, paste, quota, settings, guide, computer, shelf, notice, shortcuts; var id: String { rawValue } }

@MainActor @Observable final class AppModel {
    var snap = Snapshot()
    var macs: [Mac] = []
    var panel: Panel? { didSet { if oldValue != panel { gate.reveal(); if panel != .shelf { shelfItem = nil } } } }
    /** 中转站里点开的那件。 */
    var shelfItem: String?
    /** 人停在哪儿：哪段对话、哪一页、草稿。跟着电脑走，不跟着页面走，断线、换页都不丢。 */
    private(set) var pocket: Pocket?
    @ObservationIgnored private var pocketFor = ""
    /** 正在换到哪台、从哪台来的。换成了就清掉，没换成靠它回得去。session 是只连这一次的那台的口令。 */
    struct Swap { let from, name, to: String, session: Session? }
    private(set) var swapping: Swap?
    /** 眼前这台没记住，换走就回不来，先问一句。放着的是要换去的那台。 */
    var parting: Mac?
    /** 换走时每台各自停在哪儿。硬盘上也各有一份，这里多记着正要去、还没取回来的那段。 */
    @ObservationIgnored private var places = [String: (place: Place, thread: String?)]()
    /** 头一次连这台电脑。只有这时才放开屏。 */
    private(set) var newcomer = false
    var progressOpen = false { didSet { if progressOpen != oldValue { covered(progressOpen) } } }
    /** 「进度」里点开的那段。 */
    var talkPath: [String] = [] { didSet { if talkPath != oldValue { watch(talkPath.last) } } }
    var side = false { didSet { if side != oldValue { game.releaseAll(); applyMode(); gate.reveal(); tickCards() } } }
    var typing = false
    var keyboard: CGFloat = 0
    var composing = ""
    var zoom: CGFloat = 1
    var dragging = false
    var flash: String?
    var linkError: String?
    var locked = false { didSet { if locked { game.releaseAll() }; updateLock() } }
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
    var gate: AskGate { client.gate }
    @ObservationIgnored let game: GameKeys
    @ObservationIgnored let keys = KeyModel()
    @ObservationIgnored let engine: GestureEngine
    @ObservationIgnored let stage: StageView
    @ObservationIgnored let field: KeyField
    @ObservationIgnored let client: RemoteClient
    @ObservationIgnored let vault: Vault
    @ObservationIgnored let demo: Demo?
    let notice: Notice, unlocking: Unlock
    @ObservationIgnored let clip: ClipSync
    @ObservationIgnored private let alive = KeepAlive()
    @ObservationIgnored private var backgroundAt: Double?
    @ObservationIgnored private var review: Ticket?
    @ObservationIgnored private var reviewID = 0
    @ObservationIgnored private(set) var backgroundDesk: Desktop?
    @ObservationIgnored private(set) var backgroundAsks = WidgetAsks()
    @ObservationIgnored private var pendingApproval = false
    @ObservationIgnored private(set) lazy var feed = makeFeed(clock)
    @ObservationIgnored private let clock: Clock = RealClock()
    @ObservationIgnored private let path = NWPathMonitor()
    @ObservationIgnored private var flashTimer: Ticket?
    @ObservationIgnored private var route = ""
    @ObservationIgnored private var grace = UIBackgroundTaskIdentifier.invalid

    init(demo: Demo? = nil, store: SecretStore? = nil, available: @escaping () -> Bool = { AppModel.canLock }, dial: ((String) -> Wire)? = nil) {
        self.available = available
        canVerify = available()
        self.demo = demo
        vault = Vault(store ?? (demo == nil ? Keychain() : MemoryStore()))
        picture = Picture(clock: clock)
        engine = GestureEngine(clock: clock)
        game = GameKeys(clock: clock)
        field = KeyField(model: keys, clock: clock)
        stage = StageView(engine: engine, picture: picture.view, keys: field, ocean: ocean)
        client = RemoteClient(vault: vault, clock: clock, dial: dial ?? { SocketWire(origin: $0) }, makePeer: { servers in
            #if DEBUG && targetEnvironment(simulator)
            // 联调时两头在同一台电脑上，不去外面问地址
            if Trace.shared != nil { return DirectPeer([]) }
            #endif
            return DirectPeer(servers)
        })
        notice = Notice(box: Settings.box)
        unlocking = Unlock(client.desk, vault.passes)
        clip = ClipSync(client.desk, client.shelf, box: Settings.box)
        updateLanguage()
        wire()
        macs = vault.macs
        locked = settings.lock && demo == nil
        curtain = locked
        if let demo { demo.start(self) } else {
            client.use(settings.quality)
            #if DEBUG
            if UserDefaults.standard.bool(forKey: "noresume") { vault.session = nil; vault.last = nil }
            #endif
            watchPath()
            // 上次在看的那台：第一帧就画存着的内容，不先闪一下首页
            if !locked { firstWake = false; _ = client.resume() }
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
            rest: { [weak self] in self?.engine.interrupt(); self?.picture.track(nil) },
            track: { [weak self] in self?.picture.track($0) },
            jpeg: { [weak self] in self?.picture.jpeg($0, ack: $1) },
            cursor: { [weak self] in self?.engine.syncCursor($0, $1) },
            note: { [weak self] note in
                guard let self else { return }
                if self.backgroundAt != nil { self.backgroundAsks.received(note) }
                self.notice.arrived(note, self.snap.origin)
                self.reviewWork()
            },
            clip: { [weak self] in self?.clip.pushed($0) },
            ready: { [weak self] in self?.ready() })
        notice.changed = { [weak self] in self?.client.notifying = $0 }
        notice.say = { [weak self] in self?.say($0, for: 3) }
        client.notifying = notice.working
        unlocking.say = { [weak self] in self?.say($0) }
        client.shelf.say = { [weak self] in self?.say($0) }
        client.shelf.remember = { [weak self] at in if let self { self.vault.update(self.snap.origin) { $0.shelf = at } } }
        clip.on = settings.clip && demo == nil
        clip.stamp = { [weak self] in self.flatMap { $0.vault.mac($0.snap.origin)?.clip ?? $0.stamps[$0.snap.origin] } }
        clip.remember = { [weak self] stamp in
            guard let self else { return }
            stamps[snap.origin] = stamp
            vault.update(snap.origin) { $0.clip = stamp }
        }
        stage.shown = { [weak self] px, long in self?.picture.shown(px); self?.client.shown(long) }
        picture.visibilityChanged = { [weak self] in self?.updateLock() }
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
            self.field.endSegment()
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
        game.acceptsInput = { [weak self] in
            guard let self else { return false }
            return self.gameEnabled && self.canControl && self.snap.link != nil && self.snap.macScreen == MacScreen() && self.panel == nil
        }
        game.input = { [weak self] in self?.client.input($0) }
        keys.input = { [weak self] e in
            guard let self else { return }
            guard self.canControl, self.snap.link != nil else { return self.field.endSegment() }
            self.client.input(e)
        }
        keys.changed = { [weak self] in self?.modsTick += 1 }
        field.composing = { [weak self] in self?.composing = $0 }
        field.opened = { [weak self] on in
            guard let self else { return }
            if !on { self.keys.clear(); self.setTyping(false) } else if GCKeyboard.coalesced == nil { self.setTyping(true) }
        }
        let center = NotificationCenter.default
        center.addObserver(forName: UIPasteboard.changedNotification, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.clip.copied() } }
        center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] n in MainActor.assumeIsolated { self?.keyboardMoved(n) } }
        center.addObserver(forName: .GCKeyboardDidDisconnect, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.game.releaseAll()
                if self?.typing == false { _ = self?.field.resignFirstResponder() }
            }
        }
        center.addObserver(forName: .GCKeyboardDidConnect, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.hardwareKeys() } }
    }
    var hintSeen = false
    /** 只连这一次的电脑不在钥匙串里，剪贴板对到哪儿先记在这儿。 */
    @ObservationIgnored private var stamps = [String: String]()
    /** 接上了，人正看着：断着那会儿错过的补齐，剪贴板对一次。 */
    private func ready() {
        client.shelf.sync()
        clip.sync()
        if notice.on { Task { await notice.check() } }
    }
    func syncClip(_ on: Bool) {
        settings.clip = on
        clip.on = on && demo == nil
        if on { clip.sync() }
    }

    // MARK: 状态

    var status: Status? { Status.of(snap, picture: picture.visible) }
    var live: Bool { snap.phase == .live }
    /** 操作页要不要露出来：断线那几秒画面垫着，不换页。 */
    var screenOpen = false {
        didSet {
            guard oldValue != screenOpen else { return }
            updateLock()
            if !screenOpen { game.releaseAll() }
            client.eyes(screenOpen)
            if screenOpen { hardwareKeys() }
            else { engine.interrupt(); closeKeys(); _ = field.resignFirstResponder(); if picture.visible { picture.previewLast() } }
        }
    }
    /** 露不露对话和画面那几页。连上过的断了不换页，在后面自己接。 */
    var up: Bool {
        guard pocket != nil else { return false }
        if live { return snap.can.contains(.desk) || snap.held && !newcomer || status == nil }
        return snap.held && [.connecting, .reconnecting, .away, .busy, .moved, .wait].contains(snap.phase)
    }
    /** back：按钮是回原来那台，地方不够时能缩成「返回」。 */
    struct Hush: Equatable { let text: String; var button: String?, spin = false, back = false }
    /** 没接上时顶上那一行。多数时候一两秒就接上了，不说。 */
    var hush: Hush? {
        guard up, !live else { return nil }
        if let swapping {
            let late = snap.slow || snap.stale || snap.away != nil || snap.phase == .busy || snap.phase == .away
            let text = snap.stale ? T("电脑可能不认这次连接了") : phrase(late ? "还没连上 {name}" : "正在换到 {name}", ["name": snap.mac])
            if returnable { return Hush(text: text, button: phrase("回到 {name}", ["name": swapping.name]), spin: !late, back: true) }
            guard late else { return Hush(text: text, spin: true) }
            return Hush(text: phrase("还没连上 {name}，回 {back} 要重新配对", ["name": snap.mac, "back": swapping.name]), button: T("重新配对"))
        }
        if snap.phase == .moved { return Hush(text: T("已在另一台设备上打开"), button: T("重新连接")) }
        let far = macs.first { $0.origin == snap.origin }.map { $0.lan != nil || $0.nets?.isEmpty == false } == true
        if let away = snap.away {
            return Hush(text: T(away == .sleep ? "它睡着了" : away == .restart ? "正在重启" : "已关机"), button: away == .sleep && far ? T("叫醒") : nil)
        }
        if snap.phase == .wait { return Hush(text: L("state.wait.title"), spin: true) }
        guard snap.slow else { return nil }
        if snap.phase == .busy { return Hush(text: L("state.busy.title")) }
        if snap.stale { return Hush(text: T("电脑可能不认这次连接了"), button: T("用配对码连接")) }
        return Hush(text: T("正在接上"), button: snap.stuck && far ? T("叫醒") : nil, spin: true)
    }
    func hushed() {
        guard active, !locked, let hush else { return }
        if swapping != nil { return swapBack() }
        if hush.button == T("叫醒") { if let mac = macs.first(where: { $0.origin == snap.origin }) { client.wake.start(mac, self) } }
        else if snap.phase == .moved { client.reconnectNow() }
        else if snap.stale { client.pair(snap.origin) }
    }
    var canControl: Bool { screenOpen && live && !snap.frozen && picture.visible && !picture.held && snap.screenAllowed && snap.inputAllowed && !locked && active }
    var mode: ControlMode { side ? settings.wideMode : settings.tallMode }

    private func updateLock() {
        guard demo == nil else { return }
        let frozen = snap.frozen || picture.held || !picture.visible || !snap.screenAllowed || snap.macScreen.lost || snap.macScreen.dark
        let keep = PowerPolicy.preventLock(active: active && !locked, screen: screenOpen, live: live, frozen: frozen)
        if UIApplication.shared.isIdleTimerDisabled != keep { UIApplication.shared.isIdleTimerDisabled = keep }
    }

    func changed(_ s: Snapshot) {
        let was = snap
        if s.origin != was.origin || s.phase != was.phase || s.display != was.display || s.link != was.link || s.inputAllowed != was.inputAllowed {
            field.endSegment()
        }
        if s.origin != was.origin { unlocking.close(); clip.reset(); parting = nil }
        if let swapping, s.phase == .live || s.origin != swapping.to { self.swapping = nil }
        if s.phase == .idle { newcomer = false } else if !s.held { newcomer = true }
        dock(s)
        snap = s
        if !gameEnabled || s.frozen || !s.inputAllowed || s.macScreen != MacScreen() || s.link != was.link || s.origin != was.origin { game.releaseAll() }
        field.game = gameEnabled ? game : nil
        if was.macScreen.locked, !s.macScreen.locked, unlocking.open, !unlocking.busy { unlocking.close() }
        engine.pointing = s.can.contains(.point)
        if s.lang != was.lang {
            if let lang = s.lang, DeskLanguage(rawValue:lang) != nil { settings.macLanguage = lang }
            updateLanguage()
        }
        if was.phase == .live, s.phase != .live { engine.interrupt(); if typing { closeKeys() } }
        if s.link != was.link { picture.link(s.link) }
        // 黑了、断了，眼前这帧就是旧的：留着看，不许对着它点
        if s.macScreen.dark && !was.macScreen.dark || s.macScreen.lost && !was.macScreen.lost { picture.hold() }
        if s.frozen != was.frozen {
            gate.reveal()
            if s.frozen { closeKeys() }
        }
        if s.phase != .live, !s.held { picture.clear() }
        if s.screen != .zero { engine.setScreen(s.screen) }
        if let w = s.water, w != settings.water, demo == nil { settings.water = w }
        if s.phase != was.phase {
            macs = demo?.macs ?? vault.macs
            if s.phase == .wait { DirectPeer.warm() }
            if s.phase == .live { client.shelf.begin(seen: vault.mac(s.origin)?.shelf, me: vault.mac(s.origin)?.device.id); feel.ready(); if s.unsaved { say(L("live.unsaved"), for: 5) } }
            if s.phase != .live, !s.held { progressOpen = false }
            if s.phase == .pair { UIAccessibility.post(notification: .screenChanged, argument: nil) }
        }
        if s.asks != was.asks || s.phase != was.phase { cards() }
        updateLock()
        feed.touched()
    }
    /** 换了一台电脑才换一份；同一台断了再接，还是原来那份。 */
    private func dock(_ s: Snapshot) {
        let keep = s.phase == .live || s.held
        if !keep {
            guard s.phase == .idle || s.phase == .pair || s.origin != pocketFor, pocket != nil else { return }
            pocket = nil; pocketFor = ""
            // 中转站这些页跟着那台电脑走。留着的话，重新配对完会自己冒出来，盖住对话
            if let open = panel, ![.settings, .scan, .paste].contains(open) { panel = nil }
            return
        }
        guard pocket == nil || s.origin != pocketFor else { return }
        if demo == nil { picture.clear() }
        let next = Pocket(self)
        pocketFor = s.origin
        if demo == nil {
            let left = places.removeValue(forKey: s.origin)
            if let place = left?.place ?? client.desk.recent.place {
                // 存着的内容可能已经是别的电脑的了，先记下要回哪一段，接上就取
                if let thread = left?.thread, thread != client.desk.recent.thread { client.desk.page(thread) }
                next.restore(place)
                if panel == nil, let saved = place.panel.flatMap(Panel.init(rawValue:)) { panel = saved }
            }
            if let frame = client.desk.frame { picture.restore([UInt8](frame)) }
        }
        pocket = next
    }
    /** 离开时记下停在哪儿、最后一帧是什么样。应用被系统收走也照样摆回去。 */
    private func stow() {
        guard let pocket, demo == nil else { return }
        client.desk.keep(pocket.place)
        if let frame = picture.frame { client.desk.keep(frame: frame) }
        client.desk.flush()
    }

    // MARK: 换一台电脑

    /** 直接换到另一台记住的电脑。这边的草稿和看到哪儿先收好，那边从自己的那份开始。 */
    func swap(_ mac: Mac, sure: Bool = false) {
        guard active, !locked, mac.origin != snap.origin else { return }
        // 还没换成时回得去，不用再问
        if demo == nil, !sure, swapping == nil, vault.mac(snap.origin)?.device.secret == nil { return parting = mac }
        // 钥匙以存着的那份为准，没有就别先把这台断了
        guard let now = demo == nil ? vault.mac(mac.origin) : mac, demo != nil || now.device.secret != nil else { return }
        // 还没换成又挑了第三台：能回的仍是最早连着的那台
        let from = swapping?.from ?? snap.origin, name = swapping?.name ?? snap.mac
        let old = swapping?.session, once = demo == nil && !snap.usingDevice
        guard from != now.origin else { return swapBack() }
        cross {
            // 口令在断开时才记下时间，这时取的才是新的
            swapping = Swap(from: from, name: name, to: now.origin, session: old ?? (once ? vault.session : nil))
            if let demo { demoSwap(demo, now) } else { client.connect(now) }
        }
    }
    /** 原来那台还接得回去：记着它的钥匙，或者只连这一次的口令还在时限里。 */
    var returnable: Bool {
        guard let swapping else { return false }
        return demo != nil || macs.contains { $0.origin == swapping.from && $0.device.secret != nil } || swapping.session?.usable() == true
    }
    /** 没换过去，回原来那台。接不回去的就在它那儿要一个配对码。 */
    func swapBack() {
        guard active, !locked, let back = swapping else { return }
        guard returnable else { return cross { client.pair(back.from) } }
        cross {
            if demo != nil {
                if let mac = macs.first(where: { $0.origin == back.from }) { demoSwap(nil, mac) }
            } else if let mac = vault.mac(back.from) { client.connect(mac) }
            else if let session = back.session { vault.session = session; _ = client.resume() }
        }
    }
    private func cross(_ go: () -> Void) {
        panel = nil
        progressOpen = false
        talkPath = []
        closeKeys()
        pocket?.page = 0
        stow()
        if demo == nil, let pocket, !pocketFor.isEmpty { places[pocketFor] = (pocket.place, client.desk.wanted ?? client.desk.recent.thread) }
        // 先把这台好好收掉：没回来的回执都作废，迟到了也落不到下一台头上
        if demo == nil { client.disconnect(hold: true) }
        go()
        pocket?.page = 0
        panel = nil
        UIAccessibility.post(notification: .screenChanged, argument: hush?.text)
    }
    /** 演示里没有真的电脑：睡着的那台连不上，别的一秒后连上。 */
    private func demoSwap(_ demo: Demo?, _ mac: Mac) {
        var s = snap
        s.origin = mac.origin; s.mac = mac.name; s.water = mac.water; s.asks = []
        s.phase = demo == nil ? .live : .reconnecting
        s.link = demo == nil ? .direct : nil; s.slow = false
        changed(s)
        guard demo != nil else { return }
        clock.after(1200) { [weak self] in
            guard let self, self.snap.origin == mac.origin, self.swapping != nil else { return }
            if mac.asleep == true { self.snap.slow = true } else { s.phase = .live; s.link = .direct; self.changed(s) }
        }.keep()
    }
    var approvalTalk: String? { didSet { if oldValue != approvalTalk { gate.cancel(); cards() } } }
    var collapsedAsk: String?
    var requestedAsk: Ask?
    private func cards() {
        gate.retain(snap.asks)
        let u = gate.update(snap.asks.filter { $0.talk != nil && $0.talk == approvalTalk }, live: live && active && !locked)
        if u.fresh { feel.ask(); UIAccessibility.post(notification: .announcement, argument: approvalCount(gate.cards.map { $0.ask })) }
        if u.gone && !snap.asks.contains(where: { $0.id == cardFocus }) { say(L("ask.gone")) }
        #if DEBUG && targetEnvironment(simulator)
        if let id = gate.front, let state = demo?.demoApproval { gate.demoState(id,state) }
        #endif
        cardFocus = gate.front
        tickCards()
    }
    func tickCards() { cardsTick += 1 }

    func press(_ id: String, _ b: AskGate.Button) { if approvalsVisible { gate.down(id, b) } }
    private var approvalsVisible: Bool { live && active && !locked && !curtain && panel == nil && !progressOpen && !screenOpen }
    func release(_ id: String, _ b: AskGate.Button, voice: Bool = false) {
        guard approvalsVisible else { gate.cancel(); return }
        let move = gate.up(id, b, voice: voice)
        defer { tickCards() }
        switch move {
        case .nothing: return
        case .expand: engine.interrupt(); feel.no()
        case .fold: feel.no()
        case .toggled: feel.select()
        case let .answer(ok, picks):
            guard let card = gate.card(id) else { return }
            if let demo {
                card.delivery.record(ok,at:clock.now,sent:true)
                demo.answer(self, id, ok: ok)
            } else if !client.answer(id, ok: ok, picks: picks, keep:card.keep) {
                card.delivery.record(ok,at:clock.now,sent:false)
                return
            }
            if ok { feel.yes() } else { feel.no() }
            let sentAt = card.sentAt
            clock.after(3000) { [weak self] in
                self?.gate.timeout(id,sentAt:sentAt)
                self?.tickCards()
            }.keep()
        }
    }
    func goTo(_ ask: Ask) {
        progressOpen = false
        collapsedAsk = nil
        approvalTalk = ask.talk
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
        case .failure(.noSecret):
            // 只有地址、没有口令：正好用配对码
            return pair(raw)
        case let .failure(why):
            linkError = switch why { case .notShoal: L("link.notShoal"); case .noSecret: L("link.noSecret"); case .badSecret: L("link.badSecret"); case .notLocal: L("link.notLocal") }
            return false
        }
    }
    /** 只填了电脑的地址：让电脑认一下，屏幕上给出配对码。 */
    @discardableResult func pair(_ raw: String) -> Bool {
        guard active, !locked else { return false }
        guard case let .success(origin) = PairLink.address(raw, typed: true) else { linkError = L("link.notShoal"); return false }
        linkError = nil
        panel = nil
        if demo != nil { return true }
        if let mac = vault.mac(origin) { client.connect(mac) } else { client.pair(origin) }
        return true
    }
    func open(_ mac: Mac) {
        guard active, !locked else { return }
        if let demo { return demo.connect(self) }
        // 点了另一台的提醒进来，和自己换过去是一回事
        if pocket != nil, mac.origin != snap.origin { swap(mac) } else { client.connect(mac) }
    }
    func forget(_ mac: Mac) {
        if demo != nil { macs.removeAll { $0.origin == mac.origin }; return }
        places[mac.origin] = nil
        if parting?.origin == mac.origin { parting = nil }
        if !client.forget(mac.origin) { removalFailed = true }
        macs = vault.macs
    }
    func leave() {
        game.releaseAll()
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
        case .pair: client.pair(snap.origin)
        }
    }
    /** 点亮、熄屏、锁屏、关机。电脑做完会自己推来新的样子。 */
    func power(_ a: PowerAction) {
        guard demo == nil, live else { return }
        client.desk.request(Methods.perform, .init(do: a)) { [weak self] in
            switch $0 {
            case .success: if a != .off { self?.say(T(a == .light ? "已点亮" : a == .lock ? "已锁屏" : "已熄屏")) }
            case .failure(DeskError.remote(let why)): self?.say(why, for: 4)
            case .failure: self?.say(T("电脑没有完成操作"), for: 3)
            }
        }
    }
    func openMac() {
        guard demo == nil, live, active, !locked else { return }
        unlocking.start(snap.origin, remembered: snap.usingDevice)
    }
    func nextDisplay() {
        guard let i = snap.displays.firstIndex(where: { $0.id == snap.display }), snap.displays.count > 1 else { return }
        show(snap.displays[(i + 1) % snap.displays.count])
    }
    func show(_ d: Display) {
        game.releaseAll()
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

    var gameEnabled: Bool { live && snap.press && settings.gameKeys }
    var showPad: Bool { gameEnabled && !typing && keyboard < 80 && canControl && snap.link != nil && snap.macScreen == MacScreen() }
    func toggleGame() {
        guard snap.press else { return }
        game.releaseAll()
        settings.gameKeys.toggle()
        field.game = gameEnabled ? game : nil
        hardwareKeys()
    }
    func switchDirections() {
        game.releaseAll()
        settings.gameArrows.toggle()
        feel.select()
    }

    func toggleKeys() { if typing || field.isFirstResponder { closeKeys() } else { openKeys() } }
    func openKeys() {
        progressOpen = false
        setTyping(true)
        if !field.becomeFirstResponder() { setTyping(false) }
    }
    func closeKeys() {
        field.endSegment()
        setTyping(false)
        // 接着外接键盘时输入框不放手：收起的只是快捷键条，打字照样到电脑上
        if GCKeyboard.coalesced == nil || softAnyway || !live { _ = field.resignFirstResponder() }
    }
    private func setTyping(_ on: Bool) {
        guard on != typing else { return }
        if on { game.releaseAll() }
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

    /** 开了面容锁、正在配对：切换器里要盖得严严实实，糊一层不够。 */
    var secret: Bool { settings.lock || panel == .scan || panel == .paste || snap.phase == .pair }
    func scene(_ phase: ScenePhase) {
        guard demo == nil else { return }
        active = phase == .active
        updateLock()
        if !active {
            game.releaseAll()
            // 没开面容锁的，切换器里那张图由外面糊一层，页面自己不动，回来才接得上
            curtain = secret
            engine.interrupt()
            gate.cancel()
            stow()
            // 退到后台以后再起声音，系统不一定让
            if vigilant, backgroundAt == nil { alive.start() }
        }
        switch phase {
        case .active:
            backgroundAt = nil; backgroundDesk = nil; backgroundAsks = WidgetAsks()
            review?.cancel(); review = nil; reviewID += 1
            alive.stop()
            feed.back()
            canVerify = available()
            if verified { completeVerification() }
            else if !locked { curtain = false; wakeUp() }
            else if !prompted { prompted = true; unlock() }
            gate.reveal()
        case .background:
            invalidateVerification()
            unlocking.conceal()
            if panel == .scan { panel = nil }
            // 盖住就行，底下停在哪儿不动
            if settings.lock { locked = true; prompted = false }
            sleepNow()
            feed.leave()
        default: break
        }
        cards()
    }
    private func sleepNow() {
        engine.interrupt()
        ocean.asleep = true
        // 系统给多久就用多久：一会儿就回来的话，连接还是原来那条
        if grace == .invalid { grace = UIApplication.shared.beginBackgroundTask { [weak self] in self?.endGrace() } }
        guard backgroundAt == nil else { return }
        backgroundAt = clock.now
        backgroundAsks = WidgetAsks(snap.asks)
        pendingApproval = !snap.asks.isEmpty
        if !vigilant { alive.stop() }
        client.background(tell: vigilant && alive.playing)
        if alive.on && PowerPolicy.limitBackground { scheduleReview() }
    }
    private func scheduleReview() {
        review?.cancel()
        review = clock.after(PowerPolicy.grace) { [weak self] in self?.reviewWork() }
    }
    // 后台没有对话增量。收到提醒或五分钟到期时只问摘要，不打开正文。
    private func reviewWork() {
        guard let start = backgroundAt, alive.on else { return }
        reviewID += 1
        client.desk.request(Methods.open, .init(lang: DeskLanguage(rawValue: client.language) ?? .en)) { [weak self, id = reviewID] result in
            guard let self, id == self.reviewID, self.backgroundAt != nil else { return }
            if let desk = try? result.get() {
                self.backgroundDesk = desk
                self.backgroundAsks.reconcile(desk.talks.filter { $0.gone == nil && $0.waitingForReply }.map(\.id))
                self.pendingApproval = false
                self.feed.touched()
            }
            let elapsed = self.clock.now - start
            guard PowerPolicy.limitBackground, elapsed >= PowerPolicy.grace else { return }
            let desk = self.backgroundDesk ?? self.client.desk.recent.desk
            let work = desk?.working ?? self.snap.talks.contains { $0.state == .work }
            let ask = desk?.asking ?? self.snap.talks.contains { $0.state == .ask }
            if self.vigilant && PowerPolicy.listening(elapsed: elapsed, working: work, waiting: ask || self.pendingApproval) {
                self.scheduleReview()
            } else {
                self.review?.cancel(); self.review = nil
                self.client.stopListening()
                self.alive.stop()
                self.endGrace()
            }
        }
    }
    /** 开着提醒，而且连的是记住的电脑，才值得在后台撑着。 */
    private var vigilant: Bool { demo == nil && notice.working && snap.usingDevice && snap.held }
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
        wakeUp()
        cards()
        gate.reveal()
    }
    func eraseAndUnlock() {
        guard active, locked else { return }
        invalidateVerification()
        client.disconnect()
        macs = []
        places = [:]
        panel = nil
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

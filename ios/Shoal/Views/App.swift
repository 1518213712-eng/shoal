import SwiftUI
import Combine

@main struct ShoalApp: App {
    @UIApplicationDelegateAdaptor(Door.self) private var door
    @State private var m = AppModel(demo: Demo.fromArguments())
    var body: some Scene {
        WindowGroup {
            #if DEBUG && targetEnvironment(simulator)
            if m.demo != nil, let port = UInt16(exactly: UserDefaults.standard.integer(forKey:"gallery")), port > 0 {
                if ProcessInfo.processInfo.arguments.contains("-moreGallery") { MoreGallery(port:port) }
                else { Gallery(port:port) }
            } else if m.demo != nil {
                Root(m:m)
                    .environment(\._accessibilityReduceMotion,ProcessInfo.processInfo.arguments.contains("-calm") || UIAccessibility.isReduceMotionEnabled)
                    .environment(\._accessibilityReduceTransparency,ProcessInfo.processInfo.arguments.contains("-solid") || UIAccessibility.isReduceTransparencyEnabled)
            } else { Root(m:m) }
            #else
            Root(m:m)
            #endif
        }
    }
}

struct Root: View {
    @Bindable var m: AppModel
    @State private var shield: UIWindow?
    @Environment(\.colorScheme) private var scheme
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var calm

    @State private var opening = OceanView()
    private let launch = Opening.shared
    @State private var parting = false
    @State private var skipped = false
    @State private var since = Date()
    @State private var now = Date()
    private var sample: Bool {
        #if DEBUG
        ProcessInfo.processInfo.arguments.contains("-sample")
        #else
        false
        #endif
    }
    /** 自己选了深浅就直接用。等系统那边换过来要晚一帧，每次打开都会放一遍换色。 */
    private var night: Bool { m.settings.appearance.isEmpty ? scheme == .dark : m.settings.appearance == "dark" }
    private var look: Look { Look(hue: Water.hue(m.settings.palette.isEmpty ? (m.snap.water ?? m.settings.water) : m.settings.palette, now: now), night: night) }
    /** 只有手指正在电脑画面上操作时，底边才先归画面；别处上滑一次就回主屏幕。 */
    private var steering: Bool { m.up && m.pocket?.page == 1 && m.screenOpen && m.panel == nil && !m.curtain }
    var body: some View {
        GeometryReader { g in
            let side = g.size.width > g.size.height, insets = g.safeAreaInsets
            let full = CGSize(width: g.size.width + insets.leading + insets.trailing, height: g.size.height + insets.top + insets.bottom)
            let frame = LiveFrame(full: full, insets: insets, side: side, mode: m.mode, typing: m.typing, keyboard: m.keyboard, ratio: m.snap.screen == .zero ? 1.6 : m.snap.screen.width / m.snap.screen.height, game: m.showPad)
            ZStack {
                if m.up, let p = m.pocket {
                    Deck(p,frame:frame).id(ObjectIdentifier(p)).frame(width:full.width,height:full.height)
                        // 锁着、盖着时底下还摆着原来的页，读屏和自动化也不许看见
                        .accessibilityHidden(m.curtain || m.unlocking.open)
                }
                if (!m.up && m.snap.phase != .idle) || parting {
                    ZStack {
                        if !parting && !sample {
                            Image("FirstWater").resizable().scaledToFill().frame(width: full.width, height: full.height).clipped()
                        }
                        WaterView(ocean: opening, scene: m.up ? WaterScene(kind: .arriving(busy: true)) : water(side, frame), tint: look.tint, night: look.night, calm: calm, asleep: phase == .background)
                    }
                    .contentShape(.rect).onTapGesture { parting = false; skipped = true }
                    .accessibilityHidden(true).transition(.opacity)
                }
                if !m.up && !sample {
                    if m.snap.phase == .idle {
                        Sea(top:insets.top,shift:0,faces:[]).accessibilityHidden(true)
                        if m.panel == .settings { SettingsPage(m:m).padding(insets) }
                        else if m.panel == .paste { Paste(m:m).padding(insets) }
                        else if m.panel == .scan { Scan(m: m, top: insets.top) }
                        else { Home(m:m,side:side).padding(insets) }
                    } else if m.snap.phase == .pair {
                        PairPage(m: m, side: side).padding(insets).transition(.identity)
                    } else {
                        Arriving(m: m, side: side).padding(insets)
                            .simultaneousGesture(TapGesture().onEnded { skipped = true })
                    }
                }
                if let step = m.client.wake.step {
                    look.paint("sunk").opacity(0.75).ignoresSafeArea()
                    WakePanel(m:m,step:step).padding(insets)
                }
                if m.unlocking.open {
                    look.paint("sunk").opacity(0.75).ignoresSafeArea().onTapGesture { m.unlocking.close() }.accessibilityHidden(true)
                    UnlockCard(m:m).padding(insets).padding(.bottom,m.keyboard).ignoresSafeArea(.keyboard)
                }
                if m.curtain { Cover(m: m).transition(.identity) }
                // 放在最上面：锁着时水分开露出的是锁定页
                if launch.on { OpeningCover(opening: launch, tint: look.tint, night: look.night, calm: calm).transition(.identity) }
            }
            .frame(width: full.width, height: full.height)
            .animation(.easeInOut(duration: Double(Mobile.tokens.fade)/1000), value: m.up)
            .onChange(of: m.snap.phase == .idle) { since = Date(); skipped = false }
            .onChange(of: m.up) {
                if !m.up { opening.reset(); since = Date(); parting = false; skipped = false }
                else if m.newcomer && !calm && !skipped && !launch.covers(since) && Date().timeIntervalSince(since)*1000 > Double(Mobile.pool.seenMs) {
                    opening.part()
                    parting = true
                }
            }
            .onChange(of: calm) { if calm { parting = false } }
            .task(id: parting) {
                guard parting else { return }
                try? await Task.sleep(for: .milliseconds(Mobile.pool.partMs))
                if !Task.isCancelled { parting = false }
            }
            .animation(.smooth(duration: calm ? 0.15 : 0.4), value: m.snap.phase == .idle)
            .ignoresSafeArea()
            .onChange(of: side, initial: true) { m.side = side }
        }
        .ignoresSafeArea(.keyboard)
        .background(Color(look.tint.bg).ignoresSafeArea())
        .statusBarHidden(sample)
        .environment(\.look, look)
        .tint(look.accent)
        .fullScreenCover(isPresented: Binding { m.panel == .scan && m.snap.phase != .idle } set: { if !$0, m.panel == .scan { m.panel = nil } }) { Scan(m: m).modifier(Sheeted(m: m, look: look)) }
        .environment(\.locale, Locale(identifier: Language.shared.code == "zh" ? "zh-Hans" : "en"))
        .preferredColorScheme(m.settings.appearance.isEmpty ? nil : m.settings.appearance == "dark" ? .dark : .light)
        .onReceive(Timer.publish(every: 30, on: .main, in: .common).autoconnect()) { now = $0 }
        .persistentSystemOverlays(steering ? .hidden : .automatic)
        .defersSystemGestures(on: steering ? .bottom : [])
        // 系统取快照可能早于 SwiftUI 的下一次绘制。同步盖住所有弹层和扫码预览。
        .onReceive(NotificationCenter.default.publisher(for: UIScene.willDeactivateNotification)) { note in
            guard let scene = note.object as? UIWindowScene, shield == nil else { return }
            // 冷启动时面容的框一出来应用就算离开前台。这时底下只有锁定页，没有要盖的，开屏接着放
            if launch.on && m.locked { return }
            let window = UIWindow(windowScene: scene)
            window.windowLevel = .alert + 1
            let controller = UIViewController()
            // 糊成看不清字，不用一片空白：回来时像是还停在原来那页。开了面容锁的照旧全盖住
            if m.secret { controller.view.backgroundColor = UIColor(Color(look.tint.bg)) }
            else {
                let blur = UIVisualEffectView(effect: UIBlurEffect(style: .regular))
                blur.frame = controller.view.bounds; blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                controller.view.backgroundColor = .clear; controller.view.addSubview(blur)
            }
            window.rootViewController = controller
            window.isHidden = false
            shield = window
        }
        .onReceive(NotificationCenter.default.publisher(for: UIScene.willEnterForegroundNotification)) { _ in
            // 这时快照早拍完了，不等动画放完就撤
            guard !m.secret else { return }
            shield?.isHidden = true
            shield = nil
        }
        .onReceive(NotificationCenter.default.publisher(for: UIScene.didActivateNotification)) { _ in
            shield?.isHidden = true
            shield = nil
        }
        .modifier(LaunchHook(m:m))
        .onOpenURL { _ in launch.entered() }
        .onChange(of: Launch.shared.pending, initial: true) { if Launch.shared.pending != nil { launch.entered() } }
        .modifier(WidgetHook(m:m))
        .onChange(of:m.live) { if m.live { m.client.wake.cancel() } }
        .onChange(of: phase, initial: true) { m.scene(phase) }
        // 横屏左右互换时，画面宽高未变。
        .onReceive(NotificationCenter.default.publisher(for: UIDevice.orientationDidChangeNotification)) { _ in
            if UIDevice.current.orientation.isValidInterfaceOrientation { m.game.releaseAll() }
        }
        .alert(L("lock.eraseFailed"), isPresented: $m.removalFailed) { Button(L("common.close")) {} }
        // 弹单子的样式在这儿浮在正中、看不到「取消」，说明也淡，用提示框说清楚。
        .alert(phrase("换到 {name}？", ["name": m.parting?.name ?? ""]),
               isPresented: Binding { m.parting != nil } set: { if !$0 { m.parting = nil } }) {
            Button(T("换过去")) { [mac = m.parting] in if let mac { m.swap(mac, sure: true) } }
            Button(T("取消"), role: .cancel) {}
        } message: { Text(phrase("{name} 没有记住，换走以后要重新配对才能回来。", ["name": m.snap.mac])) }
        .onAppear { if Demo.sideways { turn() } }
    }
    private func water(_ side: Bool, _ f: LiveFrame) -> WaterScene {
        if m.up { return m.water(top: f.swim.lowerBound / f.full.height, bottom: f.swim.upperBound / f.full.height, surface: !side && m.mode == .trackpad ? f.stage.maxY / f.full.height : 0) }
        return m.water(top: 0.08, bottom: side ? 0.9 : 0.56)
    }
    private func turn() {
        guard let s = UIApplication.shared.connectedScenes.first as? UIWindowScene else { return }
        s.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight))
    }
}
/** 面板是另开一层的，外面设的颜色和锁都要再给一遍。 */
private struct Sheeted: ViewModifier {
    let m: AppModel, look: Look
    func body(content: Content) -> some View {
        content.environment(\.look, look).tint(look.accent)
            .preferredColorScheme(m.settings.appearance.isEmpty ? nil : m.settings.appearance == "dark" ? .dark : .light)
            .environment(\.locale, Locale(identifier:Language.shared.code == "zh" ? "zh-Hans" : "en"))
            .overlay { if m.curtain { Cover(m: m).environment(\.look, look) } }
    }
}

/** 锁着，或者正切到应用切换器：什么都不露。 */
struct Cover: View {
    @State private var confirming = false
    let m: AppModel
    @Environment(\.look) private var look
    var body: some View {
        ZStack {
            Color(uiColor: .systemBackground).ignoresSafeArea()
            if m.locked && m.active {
                ScrollView { VStack(spacing: 18) {
                    DeskIcon("lock").font(.system(size: 34, weight: .semibold)).foregroundStyle(look.accent).accessibilityHidden(true)
                    Headline(text: L("lock.title"))
                    if m.canVerify {
                        WideButton(title: L("lock.unlock"), icon: "lock") { m.unlock() }.frame(maxWidth: 260).padding(.top, 8)
                    } else {
                        Text(L("lock.passcode")).foregroundStyle(.secondary).multilineTextAlignment(.center)
                        Button(L("lock.erase"), role: .destructive) { confirming = true }
                            .buttonStyle(.bordered).controlSize(.large)
                            .confirmationDialog(L("lock.confirm"), isPresented: $confirming, titleVisibility: .visible) {
                                Button(L("lock.erase"), role: .destructive) { m.eraseAndUnlock() }
                                Button(L("common.cancel"), role: .cancel) {}
                            }
                    }
                }.padding(24).frame(maxWidth:.infinity) }.defaultScrollAnchor(.center)
            }
        }
    }
}

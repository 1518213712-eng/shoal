// 冷启动的开屏：从桌面点开时播一次。启动图上那片水接着动起来，鲨鱼游过去，水往两边分开，露出下面那一页。
import SwiftUI
import UIKit

/** 播不播、播完没有。跟着进程走：从后台回来、场景被系统收走又重建，都不会再播。 */
@MainActor @Observable final class Opening {
    static let shared = Opening(plain: plainLaunch)
    /** 盖着，下面的页照常画、照常连。 */
    private(set) var on: Bool
    /** 真的露过面，而且收场了。 */
    @ObservationIgnored private var ended: Date?
    @ObservationIgnored private var shown = false

    /** plain：从桌面点开的。界面测试、演示、联调都带着启动参数。 */
    init(plain: Bool) { on = plain }

    private static var plainLaunch: Bool {
        let p = ProcessInfo.processInfo
        #if DEBUG && targetEnvironment(simulator)
        // 录开屏用：-demo home -opening
        if p.arguments.contains("-opening") { return true }
        #endif
        return p.arguments.count <= 1 && p.environment["XCTestConfigurationFilePath"] == nil
    }

    func appeared() { shown = true }
    func finish(_ now: Date = Date()) {
        guard on else { return }
        on = false
        if shown { ended = now }
    }
    /** 从提醒、小组件、快捷指令、链接进来的：直接到内容。 */
    func entered() { finish() }
    /** 开屏还没收场就开始连的：连上时不再分一次水。 */
    func covers(_ since: Date) -> Bool { on || ended.map { since < $0 } == true }
}

/** 系统在建场景时就说了这次是怎么打开的，比链接、提醒自己送到要早。别的都交给原来那个。 */
final class Door: NSObject, UIApplicationDelegate {
    private let quick = QuickDelegate()
    override func responds(to selector: Selector!) -> Bool { super.responds(to: selector) || quick.responds(to: selector) }
    override func forwardingTarget(for selector: Selector!) -> Any? { quick.responds(to: selector) ? quick : super.forwardingTarget(for: selector) }
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        if Opening.shared.on { OceanView.warm() }
        return quick.application(application, didFinishLaunchingWithOptions: options)
    }
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if options.shortcutItem != nil || options.notificationResponse != nil || !options.urlContexts.isEmpty || !options.userActivities.isEmpty { Opening.shared.entered() }
        return quick.application(application, configurationForConnecting: session, options: options)
    }
}

struct OpeningCover: UIViewRepresentable {
    let opening: Opening
    let tint: Tint, night: Bool, calm: Bool
    func makeUIView(context: Context) -> OpeningView {
        OpeningView(tint: tint, night: night, calm: calm, appeared: { opening.appeared() }, done: { opening.finish() })
    }
    func updateUIView(_ v: OpeningView, context: Context) {}
    static func dismantleUIView(_ v: OpeningView, coordinator: ()) { v.stop() }
}

final class OpeningView: UIView {
    /** 从看得见算起，到这时候不管画到哪儿都撤掉。 */
    static let limit = 1.5
    static let calmFade = 0.15, skipFade = 0.12
    /** 和启动图同一张，叠在活的水上淡掉：水色、深浅和系统的不一样时也不会一下子跳过去。 */
    private let still = UIImageView(image: UIImage(named: "LaunchShark"))
    private(set) var ocean: OceanView?
    private var appeared: (() -> Void)?, done: (() -> Void)?
    private var deadline: Timer?
    private var leaving = false

    init(tint: Tint, night: Bool, calm: Bool, appeared: @escaping () -> Void, done: @escaping () -> Void) {
        self.appeared = appeared; self.done = done
        super.init(frame: .zero)
        accessibilityElementsHidden = true
        clipsToBounds = true
        still.contentMode = .center
        if !calm {
            let o = OceanView(dash: true)
            o.scene = WaterScene(kind: .arriving(busy: true)); o.tint = tint; o.night = night
            o.drawn = { [weak self] in self?.moving() }
            o.parted = { [weak self] in self?.finish() }
            backgroundColor = UIColor(Color(tint.bg))
            addSubview(o)
            ocean = o
        }
        addSubview(still)
        NotificationCenter.default.addObserver(self, selector: #selector(gone), name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(begin), name: UIApplication.willEnterForegroundNotification, object: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        still.frame = bounds; ocean?.frame = bounds
    }
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard let scene = window?.windowScene else { return }
        // 启动图跟的是系统的深浅，不是应用里选的
        still.overrideUserInterfaceStyle = scene.traitCollection.userInterfaceStyle
        if scene.activationState != .background { begin() }
    }
    /** 系统可能先在后台把应用叫起来，等人真点开才算数。 */
    @objc private func begin() {
        guard deadline == nil, done != nil else { return }
        appeared?()
        appeared = nil
        let t = Timer(timeInterval: Self.limit, repeats: false) { [weak self] _ in MainActor.assumeIsolated { self?.finish() } }
        // 手指按着、列表滚着时默认那种计时会停
        RunLoop.main.add(t, forMode: .common)
        deadline = t
        if ocean == nil { leave(Self.calmFade) }
    }
    private func moving() {
        UIView.animate(withDuration: 0.18, delay: 0, options: [.curveEaseInOut, .allowUserInteraction]) { self.still.alpha = 0 }
        // 活的水已经盖满，底色撤掉，分开时才看得见下面那一页
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) { [weak self] in self?.backgroundColor = .clear; self?.still.removeFromSuperview() }
    }
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) { leave(Self.skipFade) }
    private func leave(_ time: Double) {
        guard !leaving else { return }
        leaving = true
        isUserInteractionEnabled = false
        UIView.animate(withDuration: time, delay: 0, options: .curveEaseOut) { self.alpha = 0 } completion: { _ in self.finish() }
    }
    @objc private func gone() { finish() }
    private func finish() {
        guard let done else { return }
        stop()
        done()
    }
    /** 停笔，画布也还回去，不等下一次界面更新。 */
    func stop() {
        done = nil
        deadline?.invalidate()
        NotificationCenter.default.removeObserver(self)
        ocean?.isPaused = true
        ocean?.delegate = nil
        ocean?.removeFromSuperview()
        ocean = nil
    }
}

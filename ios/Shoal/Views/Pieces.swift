// 各页共用的小件：字、图标、按钮、水色。
import SwiftUI
import UIKit

extension EnvironmentValues {
    @Entry var look = Look()
}

struct Headline: View {
    let text: String
    @Environment(\.look) private var look
    var body: some View {
        Text(text).font(.title.weight(.semibold)).foregroundStyle(look.ink)
            .fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
    }
}

/** 一直在动的小记号都从它来。动画交给系统合成，应用自己一帧都不用算。
 没在做、滚出屏幕、低电量、减弱动态时把动画拿掉，停在原样。 */
class Beating: UIView {
    static let silk = CAMediaTimingFunction(controlPoints: 0.22, 1, 0.36, 1)
    private(set) var moving = false
    private var wanted = false
    /** 上一次停下还没回到原样之前，再动起来要等它走完，不然会跳。 */
    private var settled = 0.0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        // 省电开关变了时，系统可能在别的线程上说
        NotificationCenter.default.addObserver(forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.sync() } }
    }
    required init?(coder: NSCoder) { fatalError() }

    final func set(_ on: Bool) { wanted = on; sync() }
    override func didMoveToWindow() { super.didMoveToWindow(); sync() }
    private func sync() {
        let go = Self.allowed(wanted, saving: ProcessInfo.processInfo.isLowPowerModeEnabled) && window != nil
        guard go != moving else { return }
        moving = go
        if go { begin() } else { rest() }
    }
    nonisolated static func allowed(_ wanted: Bool, saving: Bool) -> Bool { wanted && !saving }
    func begin() {}
    func rest() {}

    /** 从 values 头一个开始，一轮一轮走。steps 是一格一格跳，和桌面的 steps() 一样。 */
    final func loop(_ layer: CALayer, _ path: String, _ values: [Double], at times: [Double]? = nil, every: Double, after: Double = 0, curve: CAMediaTimingFunction? = nil, steps: Bool = false) {
        let a = CAKeyframeAnimation(keyPath: path)
        a.values = values
        a.calculationMode = steps ? .discrete : .linear
        a.keyTimes = (times ?? (steps ? (0...values.count).map { Double($0) / Double(values.count) } : values.indices.map { Double($0) / Double(values.count - 1) })) as [NSNumber]
        if let curve { a.timingFunctions = Array(repeating: curve, count: values.count - 1) }
        a.duration = every
        a.repeatCount = .infinity
        // 切到后台再回来，系统默认会把它拿掉
        a.isRemovedOnCompletion = false
        let now = layer.convertTime(CACurrentMediaTime(), from: nil)
        a.beginTime = max(now + after, settled)
        a.preferredFrameRateRange = steps ? .init(minimum: 8, maximum: 15, preferred: 10) : .init(minimum: 15, maximum: 60, preferred: 30)
        layer.add(a, forKey: path)
    }
    /** 停在哪儿就从哪儿走回原样。 */
    final func still(_ layer: CALayer, _ path: String, _ home: Double) {
        guard layer.animation(forKey: path) != nil else { return }
        let from = layer.presentation()?.value(forKeyPath: path) as? Double ?? home
        layer.removeAnimation(forKey: path)
        guard window != nil, abs(from - home) > 0.001 else { return }
        let a = CABasicAnimation(keyPath: path)
        a.fromValue = from; a.toValue = home; a.duration = 0.24
        a.timingFunction = CAMediaTimingFunction(name: .easeOut)
        settled = layer.convertTime(CACurrentMediaTime(), from: nil) + a.duration
        layer.add(a, forKey: path + ".rest")
    }
}

/** 在不在屏幕里。滚出去的、横着推出去的都算不在。 */
struct Watched: ViewModifier {
    let on: Bool
    @Binding var seen: Bool
    // 转屏时要重新量屏幕
    @Environment(\.verticalSizeClass) private var tall
    func body(content: Content) -> some View {
        let on = on, screen = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.effectiveGeometry.coordinateSpace.bounds }.first ?? .infinite
        content.onGeometryChange(for: Bool.self) { g in
            guard on else { return true }
            guard g.frame(in: .global).intersects(screen) else { return false }
            return g.bounds(of: .scrollView)?.intersects(CGRect(origin: .zero, size: g.size)) ?? true
        } action: { seen = $0 }
    }
}

struct FaceIcon: View {
    let face: String
    var size: CGFloat = 22
    /** 正在干活：图标一呼一吸，和桌面的 .breathe 一样。 */
    var busy = false
    /** 同一批里的第几个。错开起步，不一起闪。 */
    var order: Int?
    @State private var seen = true
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var calm
    var body: some View {
        let f = Face.of(face)
        // 不忙时也是同一张图层，开始和停下才不会换一张图
        Breath(name: "face-\(f.key)", white: f.invert && scheme == .dark, on: busy && seen && !calm, order: order)
            .frame(width: size, height: size)
            .modifier(Watched(on: busy, seen: $seen))
            .accessibilityHidden(true)
    }
}
private struct Breath: UIViewRepresentable {
    let name: String, white: Bool, on: Bool, order: Int?
    func makeUIView(context: Context) -> BreathView { BreathView() }
    func updateUIView(_ v: BreathView, context: Context) { v.show(name, white: white); v.order = order; v.set(on) }
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: BreathView, context: Context) -> CGSize? { proposal.replacingUnspecifiedDimensions() }
}
final class BreathView: Beating {
    static let every = 1.6, dim = 0.55, small = 0.92
    /** 桌面派出去的那几个：800ms 起，一个比一个晚 350ms。 */
    static func delay(_ order: Int?) -> Double { order.map { Double((800 + $0 * 350) % 1600) / 1000 } ?? 0 }
    let picture = UIImageView()
    var order: Int?
    private var key = ""
    override init(frame: CGRect) {
        super.init(frame: frame)
        picture.contentMode = .scaleAspectFit
        picture.layer.minificationFilter = .trilinear
        addSubview(picture)
    }
    required init?(coder: NSCoder) { fatalError() }
    /** 要反色的那两家是纯黑透明底，直接染成白的。 */
    func show(_ name: String, white: Bool) {
        let next = name + (white ? "+" : "")
        guard next != key else { return }
        key = next
        picture.tintColor = .white
        picture.image = UIImage(named: name)?.withRenderingMode(white ? .alwaysTemplate : .alwaysOriginal)
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        // 正缩着的时候不能直接设 frame
        picture.bounds = CGRect(origin: .zero, size: bounds.size)
        picture.center = CGPoint(x: bounds.midX, y: bounds.midY)
    }
    override func begin() {
        let wait = Self.delay(order)
        loop(picture.layer, "opacity", [1, Self.dim, 1], every: Self.every, after: wait, curve: Self.silk)
        loop(picture.layer, "transform.scale", [1, Self.small, 1], every: Self.every, after: wait, curve: Self.silk)
    }
    override func rest() { still(picture.layer, "opacity", 1); still(picture.layer, "transform.scale", 1) }
}

/** 桌面那几样会动的小记号。只管形状和明暗，颜色跟着外面的字走。 */
struct Mote: View {
    enum Kind: Equatable {
        /** em.work：三小块一起明暗。 */
        case work
        /** .spin：斜对着的两小块，一格一格转。 */
        case spin
        /** .run-dots：六个点挨个亮。 */
        case march
        /** .thinkdots：三个点一起一伏。 */
        case think
        /** .cell.work：一件活一格。 */
        case cell
        /** .streaming：正在写的那一竖。 */
        case caret
    }
    let kind: Kind
    var busy = true
    @State private var seen = true
    @Environment(\.accessibilityReduceMotion) private var calm
    var body: some View {
        Rectangle().mask { Stencil(kind: kind, on: busy && seen && !calm) }
            .modifier(Watched(on: busy, seen: $seen)).accessibilityHidden(true)
    }
}
private struct Stencil: UIViewRepresentable {
    let kind: Mote.Kind, on: Bool
    func makeUIView(context: Context) -> StencilView { StencilView(kind) }
    func updateUIView(_ v: StencilView, context: Context) { v.set(on) }
}
final class StencilView: Beating {
    let kind: Mote.Kind
    private(set) var parts = [CALayer]()
    private let body = CALayer()
    init(_ kind: Mote.Kind) {
        self.kind = kind
        super.init(frame: .zero)
        layer.addSublayer(body)
        parts = (0..<[.work: 3, .spin: 2, .march: 6, .think: 3][kind, default: 1]).map { _ in
            let l = CALayer()
            l.backgroundColor = UIColor.black.cgColor
            body.addSublayer(l)
            return l
        }
        switch kind {
        case .work: body.opacity = 0.7
        case .spin: body.cornerRadius = 2; body.masksToBounds = true
        case .march: for p in parts { p.opacity = 0.22; p.cornerRadius = 1.5 }
        case .think: for p in parts { p.cornerRadius = 1 }
        case .cell, .caret: break
        }
    }
    required init?(coder: NSCoder) { fatalError() }
    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin(); CATransaction.setDisableActions(true)
        body.bounds = CGRect(origin: .zero, size: bounds.size)
        body.position = CGPoint(x: bounds.midX, y: bounds.midY)
        let w = bounds.width, h = bounds.height
        for (i, p) in parts.enumerated() {
            let n = CGFloat(i)
            p.frame = switch kind {
            case .work: CGRect(x: n * 5, y: 0, width: 4, height: h)
            case .spin: CGRect(x: i == 0 ? w / 2 : 0, y: i == 0 ? 0 : h / 2, width: w / 2, height: h / 2)
            case .march: CGRect(x: n * 6, y: 0, width: 3, height: 3)
            case .think: CGRect(x: n * 4, y: 0, width: 2, height: 2)
            case .cell, .caret: bounds
            }
        }
        CATransaction.commit()
    }
    override func begin() {
        let soft = CAMediaTimingFunction(name: .easeInEaseOut)
        switch kind {
        case .work: loop(body, "opacity", [0.7, 0.55, 0.4, 0.25, 0.4, 0.55], every: 1.4, steps: true)
        case .spin: loop(body, "transform.rotation.z", (0..<4).map { Double($0) * .pi / 8 }, every: 1.2, steps: true)
        case .march: for (i, p) in parts.enumerated() { loop(p, "opacity", [0.22, 1, 0.22, 0.22], at: [0, 0.2, 0.45, 1], every: 1.2, after: Double(i) * 0.15, curve: Self.silk) }
        case .think: for (i, p) in parts.enumerated() { loop(p, "opacity", [1, 0.2, 1], every: 1.2, after: Double(i) * 0.18, curve: soft) }
        case .cell: loop(body, "opacity", [1, 0.35, 1], every: 1.2, curve: soft)
        case .caret: loop(body, "opacity", [1, 0.6, 0.2, 0.6], every: 1, steps: true)
        }
    }
    override func rest() {
        switch kind {
        case .work: still(body, "opacity", 0.7)
        // 四格转完正好和没转时一样，停下直接归位
        case .spin: body.removeAnimation(forKey: "transform.rotation.z")
        case .march: for p in parts { still(p, "opacity", 0.22) }
        case .think: for p in parts { still(p, "opacity", 1) }
        case .cell, .caret: still(body, "opacity", 1)
        }
    }
}

/** 整行宽的大按钮，用系统的玻璃。 */
struct WideButton: View {
    let title: String
    var icon: String?
    var main = true
    let run: () -> Void
    @Environment(\.look) private var look
    var body: some View {
        let label = HStack(spacing: 9) {
            if let icon { DeskIcon(icon).imageScale(.medium) }
            Text(title).lineLimit(nil).fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.center)
        }
        .font(.headline).frame(maxWidth: .infinity, minHeight: 34)
        Button(action:run) {
            label.padding(8).foregroundStyle(main ? Color(look.tint.on):look.ink)
                .background(main ? look.accent:look.fill,in:.rect(cornerRadius:12))
        }.buttonStyle(DeskPress())
    }
}
struct RoundButton: View {
    let icon: String, label: String
    let run: () -> Void
    @Environment(\.look) private var look
    var body: some View {
        Button(action: run) { DeskIcon(icon).font(.system(size: 18, weight: .semibold)).foregroundStyle(look.ink).frame(width:44,height:44).pane(10,small:true) }
            .buttonStyle(DeskPress()).accessibilityLabel(label)
    }
}

/** 按下、滑走、抬起都要知道，系统的按钮只给最后一下。批准卡片上的按钮用它。
 不用 UIControl：滚动视图不肯从它手里抢手指，按在选项上就滚不动了。 */
struct PressPad: UIViewRepresentable {
    var down: () -> Void, up: () -> Void, cancel: () -> Void
    var pressed: (Bool) -> Void = { _ in }
    func makeUIView(context: Context) -> Pad { Pad() }
    func updateUIView(_ v: Pad, context: Context) { v.pad = self }
    final class Pad: UIView {
        var pad: PressPad?
        private var from = CGPoint.zero, dead = true
        init() { super.init(frame: .zero); isExclusiveTouch = true; isAccessibilityElement = false }
        required init?(coder: NSCoder) { fatalError() }
        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
            guard let t = touches.first else { return }
            from = t.location(in: window); dead = false
            pad?.down(); pad?.pressed(true)
        }
        override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
            guard let p = touches.first?.location(in: window) else { return }
            if hypot(p.x - from.x, p.y - from.y) > 9 { kill() }
        }
        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
            pad?.pressed(false)
            if !dead { dead = true; pad?.up() }
        }
        override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { kill() }
        private func kill() { guard !dead else { return }; dead = true; pad?.pressed(false); pad?.cancel() }
    }
}

/** 命令里藏着的看不见的字（改方向的、零宽的）要露出来，不然看到的和真执行的不是一回事。连字符后面不许断行。 */
func plain(_ s: String, code: Bool) -> String {
    var out = ""
    for u in s.unicodeScalars {
        let hidden = (0x200b...0x200f).contains(u.value) || (0x202a...0x202e).contains(u.value) || (0x2060...0x2069).contains(u.value) || u.value == 0xfeff || (u.value < 32 && u.value != 10 && u.value != 9) || u.value == 0x7f
        // 表情里的连接符是正常的
        if hidden, code || u.value != 0x200d { out += "⟨U+" + String(u.value, radix: 16, uppercase: true) + "⟩"; continue }
        out.unicodeScalars.append(u)
        if code, u == "-" { out += "\u{2060}" }
    }
    return out
}

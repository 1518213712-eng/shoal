// 没连上时的两页：首页，和正在连的那一页。
import SwiftUI

struct Home: View {
  @Bindable var m: AppModel
  let side: Bool
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    ZStack(alignment: .topTrailing) {
      GeometryReader { g in
        ScrollView {
          Group {
            if side {
              HStack(alignment: .bottom, spacing: 36) {
                VStack {
                  HomeShark().frame(height: g.size.height * Mobile.pool.wide)
                  head
                }
                VStack(spacing: 14) {
                  nearby
                  scan
                  paste
                }.frame(maxWidth: 360)
              }
            } else {
              VStack(alignment: .leading, spacing: 0) {
                HomeShark().frame(height: g.size.height * Mobile.pool.wide)
                head
                nearby.padding(.top, 14)
                scan.padding(.top, 24)

                paste.frame(maxWidth: .infinity).padding(.top, 6)
              }
            }
          }
          .padding(.horizontal, 24).padding(.bottom, side ? 18 : 6).padding(.top, 60)
          .frame(minHeight: g.size.height, alignment: .bottom)
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicators(.hidden)
        .defaultScrollAnchor(size.isAccessibilitySize ? .top : .bottom)
      }
      RoundButton(icon: "gear", label: L("settings.title")) { m.panel = .settings }
        .accessibilityIdentifier("settings").padding(.trailing, 20).padding(.top, 6)
    }

  }
  private var nearby: some View { NearbyMacs(m: m) }
  private var head: some View {
    VStack(alignment: .leading, spacing: 12) {
      Headline(text: L("home.title"))
      if m.macs.isEmpty {
        Text(L("home.hint")).font(.body).foregroundStyle(look.soft).fixedSize(
          horizontal: false, vertical: true)
      }
    }
  }
  private var scan: some View {
    WideButton(title: L("home.scan"), icon: "scan") {
      m.linkError = nil
      m.panel = .scan
    }.accessibilityIdentifier("scan")
  }
  private var paste: some View {
    Button {
      m.linkError = nil
      m.panel = .paste
    } label: {
      Text(L("home.paste")).font(.footnote.weight(.medium)).foregroundStyle(look.soft).frame(
        minWidth: 88, minHeight: 44
      ).contentShape(.rect)
    }
    .buttonStyle(.plain).accessibilityIdentifier("paste")
  }

}

/// 字要读得清：水往下沉进底色里。
struct Fade: View {
  @Environment(\.look) private var look
  var body: some View {
    LinearGradient(
      stops: [
        .init(color: .clear, location: 0.3),
        .init(color: Color(look.tint.bg).opacity(0.8), location: 0.62),
        .init(color: Color(look.tint.bg).opacity(0.94), location: 1),
      ], startPoint: .top, endPoint: .bottom
    )
    .ignoresSafeArea().allowsHitTesting(false)
  }
}

/// 正在连、等允许、连不上：说清楚正在做什么、下一步要人做什么。
struct Arriving: View {
  let m: AppModel, side: Bool
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.look) private var look
  var body: some View {
    if let s = m.status {
      GeometryReader { g in
        ScrollView {
          VStack(alignment: .leading, spacing: 0) {
            if let step = s.step { steps(step).padding(.bottom, 22) }
            Headline(text: s.title)
            Text(s.desc).font(.body).foregroundStyle(look.soft).fixedSize(
              horizontal: false, vertical: true
            ).padding(.top, 12)
            VStack(spacing: 4) {
              if m.snap.localDenied || (m.snap.stuck && m.snap.origin.hasPrefix("http://")) {
                Text(T("请在「设置 → 隐私与安全性 → 本地网络」中允许群游。"))
              }
              if m.snap.away == .sleep, let mac = m.macs.first(where: { $0.origin == m.snap.origin }) {
                MoreButton("叫醒", "bolt") { m.client.wake.start(mac, m) }
              }
              if let a = s.action {
                WideButton(
                  title: a == .pair ? T("用配对码连接") : L(a == .retry ? "action.retry" : "action.restart"),
                  icon: a == .pair ? "keyboard" : "refresh"
                ) { m.act(a) }.accessibilityIdentifier("act")
              }
              if m.swapping != nil { SwapBack(m: m) }
              Button {
                m.leave()
              } label: {
                Text(L(s.busy ? "common.stop" : "common.home")).font(.headline).foregroundStyle(
                  look.soft
                ).frame(maxWidth: .infinity, minHeight: 48).contentShape(.rect)
              }.buttonStyle(.plain).accessibilityIdentifier("stop")
            }.padding(.top, 26)
          }
          .padding(.top, 12)
          .frame(maxWidth: side ? 520 : .infinity, alignment: .leading)
          .padding(.horizontal, 24).padding(.bottom, side ? 12 : 6)
          .frame(
            maxWidth: .infinity, minHeight: g.size.height,
            alignment: side ? .bottomLeading : .bottom)
        }
        .scrollBounceBehavior(.basedOnSize).scrollIndicators(.hidden).defaultScrollAnchor(.bottom)
      }

      .animation(.smooth(duration: 0.3), value: s)
      .onChange(of: s.title, initial: true) {
        UIAccessibility.post(notification: .announcement, argument: s.title + " " + s.desc)
      }
      .accessibilityIdentifier("arriving")
    }
  }
  private func steps(_ at: Int) -> some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
      : AnyLayout(HStackLayout(alignment: .top, spacing: 8))
    return layout {
      ForEach(1..<4) { i in
        let on = i == at
        let done = i < at
        VStack(alignment: .leading, spacing: 7) {
          // 等人点「允许」也是在等你
          Capsule().fill(
            on && i == 2 ? Color.waiting : on || done ? look.accent : look.ink.opacity(0.2)
          ).frame(height: 4)
          Text(L(["step.find", "step.allow", "step.live"][i - 1])).font(
            .footnote.weight(on ? .semibold : .regular)
          ).foregroundStyle(on ? look.ink : look.soft.opacity(done ? 1 : 0.8)).fixedSize(
            horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityValue(done ? L("step.done") : on ? L("step.now") : "")
      }
    }
  }
}

/// 换电脑没换成，又不是能在后面自己接的那种：给一条回原来那台的路。
struct SwapBack: View {
  let m: AppModel
  @Environment(\.look) private var look
  var body: some View {
    if let from = m.swapping {
      if !m.returnable {
        Text(phrase("回 {name} 要重新配对", ["name": from.name])).font(.footnote).foregroundStyle(look.soft)
          .fixedSize(horizontal: false, vertical: true).padding(.top, 8)
      }
      WideButton(title: m.returnable ? phrase("回到 {name}", ["name": from.name]) : T("重新配对"), icon: m.returnable ? "swap" : "keyboard", main: false) { m.swapBack() }
        .accessibilityIdentifier("swapBack")
    }
  }
}

private struct HomeShark: View {
  @Environment(\.look) var look
  @Environment(\.accessibilityReduceMotion) var calm
  @State private var idle = false
  @State private var seen = true
  var body: some View {
    Swim(color: look.tint.accent, on: seen && !calm && !idle)
      .modifier(Watched(on: !idle, seen: $seen))
      .accessibilityHidden(true).task {
        try? await Task.sleep(for: .milliseconds(Mobile.pool.idleMs))
        idle = true
      }
  }
}
private struct Swim: UIViewRepresentable {
  let color: UInt32, on: Bool
  func makeUIView(context: Context) -> SwimView { SwimView() }
  func updateUIView(_ v: SwimView, context: Context) {
    v.color = color
    v.set(on)
  }
}
/// 一整圈先在后台画成一叠小图，一格一个点，再交给系统一张张翻，应用不用一帧帧重画。
final class SwimView: Beating {
  nonisolated static let fps = 15.0
  /// 游完一圈 8 字的时间。摆尾凑成整数下，接头处不跳。
  nonisolated static let lap = 2 * Double.pi / Mobile.pool.pace
  nonisolated static let beats = (lap * Mobile.pool.beat / (2 * .pi)).rounded()
  nonisolated static let count = Int((lap * fps).rounded())
  var color: UInt32 = 0 { didSet { if color != oldValue { redo() } } }
  let film = CALayer()
  private let gaps = CALayer()
  private var cols = 0, rows = 0
  /// 换了颜色或大小要重画，接着游到的地方翻，不从头来。
  private var born: Double?
  private var baking: Task<Void, Never>?

  override init(frame: CGRect) {
    super.init(frame: frame)
    clipsToBounds = true
    film.magnificationFilter = .nearest
    let cell = CGFloat(Mobile.pool.pitch)
    let tile = UIGraphicsImageRenderer(size: CGSize(width: cell, height: cell)).image {
      $0.fill(CGRect(x: 0, y: 0, width: cell - 1, height: cell - 1))
    }
    gaps.backgroundColor = UIColor(patternImage: tile).cgColor
    film.mask = gaps
    layer.addSublayer(film)
  }
  required init?(coder: NSCoder) { fatalError() }

  override func layoutSubviews() {
    super.layoutSubviews()
    let cell = CGFloat(Mobile.pool.pitch)
    let c = Int((bounds.width / cell).rounded(.up)), r = Int((bounds.height / cell).rounded(.up))
    guard c != cols || r != rows else { return }
    cols = c
    rows = r
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    film.frame = CGRect(x: 0, y: 0, width: CGFloat(c) * cell, height: CGFloat(r) * cell)
    gaps.frame = film.bounds
    CATransaction.commit()
    redo()
  }
  private func redo() {
    guard cols > 2, rows > 2, color != 0 else { return }
    if film.contents == nil || !moving { place(Self.frame(0, cols, rows, color)) }
    if moving { begin() }
  }
  private func place(_ image: CGImage?) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    film.contents = image
    CATransaction.commit()
  }
  override func begin() {
    guard cols > 2, rows > 2, color != 0 else { return }
    let cols = cols, rows = rows, color = color
    baking?.cancel()
    baking = Task { [weak self] in
      let all = await Task.detached(priority: .utility) {
        (0..<Self.count).compactMap { Self.frame($0, cols, rows, color) }
      }.value
      guard let self, !Task.isCancelled, moving, all.count == Self.count else { return }
      let a = CAKeyframeAnimation(keyPath: "contents")
      a.values = all
      a.calculationMode = .discrete
      a.keyTimes = (0...all.count).map { NSNumber(value: Double($0) / Double(all.count)) }
      a.duration = Self.lap
      a.repeatCount = .infinity
      a.isRemovedOnCompletion = false
      let now = CACurrentMediaTime()
      let from = born ?? now
      born = from
      a.beginTime = film.convertTime(from, from: nil)
      a.preferredFrameRateRange = .init(minimum: 10, maximum: 30, preferred: 15)
      film.add(a, forKey: "swim")
    }
  }
  /// 停在正游到的那一格。那一叠小图跟着动画一起放掉。
  override func rest() {
    baking?.cancel()
    if let now = film.presentation()?.contents { place((now as! CGImage)) }
    film.removeAnimation(forKey: "swim")
    born = nil
  }
  nonisolated static func frame(_ i: Int, _ cols: Int, _ rows: Int, _ color: UInt32) -> CGImage? {
    let part = Double(i) / Double(count), phase = part * 2 * .pi
    var fish = Fish()
    // 取开屏的竖向巡游轨迹，再以脊背中心放进标题上方，窄屏也不把鲨鱼挤到一边。
    fish.pose(Double(cols), Double(cols), at: phase)
    let center = fish.spine[fish.spine.count / 2]
    let origin = SIMD2<Double>(
      Double(cols) * (0.5 + Mobile.pool.landscape * sin(phase)),
      Double(rows) * (0.5 + Mobile.pool.high * sin(phase * 2)))
    for i in fish.spine.indices { fish.spine[i] += origin - center }
    var shades = [Float](repeating: 0, count: cols * rows)
    fish.stamp(.classic, beat: part * beats * 2 * .pi) { p, shade in
      let x = Int(p.x.rounded()), y = Int(p.y.rounded())
      guard x >= 0, x < cols, y >= 0, y < rows else { return }
      shades[y * cols + x] = max(shade, shades[y * cols + x])
    }
    var bytes = [UInt8]()
    bytes.reserveCapacity(shades.count * 4)
    for a in shades {
      for shift in [16, 8, 0] { bytes.append(UInt8((Float(color >> UInt32(shift) & 255) * a).rounded())) }
      bytes.append(UInt8((a * 255).rounded()))
    }
    return CGDataProvider(data: Data(bytes) as CFData).flatMap {
      CGImage(
        width: cols, height: rows, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: cols * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
        provider: $0, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }
  }
}

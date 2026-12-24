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
                  title: L(
                    a == .retry
                      ? "action.retry" : a == .restart ? "action.restart" : "action.rescan"),
                  icon: a == .rescan ? "scan" : "refresh"
                ) { m.act(a) }.accessibilityIdentifier("act")
              }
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

private struct HomeShark: View {
  @Environment(\.look) var look
  @Environment(\.accessibilityReduceMotion) var calm
  @State private var idle = false
  var body: some View {
    TimelineView(
      .animation(
        minimumInterval: 1 / 15,
        paused: calm || idle || ProcessInfo.processInfo.isLowPowerModeEnabled)
    ) { t in
      Canvas { ctx, size in
        let cell = CGFloat(Mobile.pool.pitch)
        let time = calm ? 0 : t.date.timeIntervalSinceReferenceDate
        var fish = Fish()
        // 取开屏的竖向巡游轨迹，再以脊背中心放进标题上方，窄屏也不把鲨鱼挤到一边。
        let columns = size.width / cell
        let phase = time * Mobile.pool.pace
        fish.pose(columns, columns, at: phase)
        let center = fish.spine[fish.spine.count / 2]
        let origin = SIMD2<Double>(
          columns * (0.5 + Mobile.pool.landscape * sin(phase)),
          size.height / cell * (0.5 + Mobile.pool.high * sin(phase * 2)))
        for i in fish.spine.indices { fish.spine[i] += origin - center }
        var pixels = [SIMD2<Int>: Float]()
        fish.stamp(.classic, beat: time * Mobile.pool.beat) { p, shade in
          let key = SIMD2<Int>(Int(p.x.rounded()), Int(p.y.rounded()))
          pixels[key] = max(shade, pixels[key] ?? 0)
        }
        for (point, shade) in pixels {
          ctx.opacity = Double(shade)
          ctx.fill(
            Path(
              CGRect(
                x: CGFloat(point.x) * cell, y: CGFloat(point.y) * cell, width: cell - 1,
                height: cell - 1)), with: .color(look.accent))
        }
      }
    }.accessibilityHidden(true).task {
      try? await Task.sleep(for: .milliseconds(Mobile.pool.idleMs))
      idle = true
    }
  }
}

import SwiftUI

struct PageBody<Content: View>: View {
  let title: String
  let done: () -> Void
  @ViewBuilder let content: () -> Content
  @Environment(\.look) var look
  @Environment(\.dynamicTypeSize) var size
  var body: some View {
    VStack(spacing: 12) {
      HStack(alignment: .center) {
        if !size.isAccessibilitySize { Headline(text: title) }
        Spacer()
        Button(T("完成"), action: done).font(.headline).fixedSize().frame(minHeight: 44)
          .accessibilityIdentifier(
            "done")
      }.padding(.horizontal, 20).padding(.top, 59)
      ScrollView {
        VStack(alignment: .leading, spacing: 13) {
          if size.isAccessibilitySize { Headline(text: title) }
          content()
        }.padding(.horizontal, 20).padding(.bottom, 24).frame(
          maxWidth: .infinity, alignment: .leading)
      }.scrollEdgeEffectStyle(.soft, for: .vertical)
        // 截图时看得到长页的下半截
        .defaultScrollAnchor(MoreDemo.scene == "bottom" ? UnitPoint(x: 0.5, y: 0.72) : nil)
    }.foregroundStyle(look.ink).buttonStyle(DeskPress()).toggleStyle(SwitchStyle())
  }
}
struct Rule: View {
  @Environment(\.look) var look
  var body: some View { look.paint("line").frame(height: 1) }
}
private struct SegmentRow: View {
  let title: String
  @Binding var value: String
  let choices: [(String, String)]
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    ViewThatFits(in: .horizontal) {
      if !size.isAccessibilitySize {
        HStack {
          Text(T(title)).fixedSize()
          Spacer(minLength: 8)
          Segments(value: $value, choices: choices).fixedSize()
        }
      }
      VStack(alignment: .leading) {
        Text(T(title))
        Segments(value: $value, choices: choices)
      }
    }
  }
}

private struct PointerSpeed: View {
  @Binding var value: Double
  let feel: Feel
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  private var tick: Int { Int((value * 10).rounded()) }
  private func set(_ v: Int) {
    let next = min(20, max(5, v))
    guard next != tick else { return }
    value = Double(next) / 10
    feel.select()
  }
  var body: some View {
    let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 20))
    layout {
      Text(T("指针速度"))
      HStack {
        GeometryReader { g in
          HStack(spacing: 3) {
            ForEach(5...20, id: \.self) { n in
              RoundedRectangle(cornerRadius: 2).fill(n <= tick ? look.accent : look.paint("line"))
                .frame(height: n == tick ? 22 : 14)
            }
          }.frame(height: 44).contentShape(.rect)
            .gesture(DragGesture(minimumDistance: 0).onChanged {
              set(5 + Int(floor(16 * $0.location.x / max(1, g.size.width))))
            })
        }.frame(height: 44)
        Text(String(format: "%.1f×", value)).font(.system(.footnote, design: .monospaced)).fixedSize()
      }
    }.accessibilityElement(children: .ignore).accessibilityLabel(T("指针速度"))
      .accessibilityValue(String(format: "%.1f×", value))
      .accessibilityAdjustableAction { direction in
        switch direction {
        case .increment: set(tick+1)
        case .decrement: set(tick-1)
        @unknown default: break
        }
      }
  }
}

struct SettingsPage: View {
  @Bindable var m: AppModel
  @State private var dropping: Mac?
  @Environment(\.look) var l
  @Environment(\.dynamicTypeSize) var size
  @Environment(\.accessibilityReduceMotion) var calm
  @Namespace var ns
  let waters = [
    ("", "跟随电脑"), ("tide", "跟随时间"), ("dawn", "破晓"), ("reef", "珊瑚礁"), ("ember", "落日"),
    ("abyss", "深海"), ("ink", "墨"),
  ]
  var body: some View {
    @Bindable var s = m.settings
    PageBody(title: T("设置"), done: { m.panel = nil }) {
      Text(T("外观与语言")).font(.headline)
      Rule()
      SegmentRow(title: "主题", value: $s.appearance, choices: [("dark", "深色"), ("light", "浅色"), ("", "跟随系统")])
      Rule()
      Text(T("水色")).font(.subheadline.weight(.semibold))
      LazyVGrid(
        columns: Array(
          repeating: GridItem(.flexible(), spacing: 5), count: size.isAccessibilitySize ? 2 : 4),
        spacing: 6
      ) {
        ForEach(waters, id: \.0) { id, label in
          Button {
            withAnimation(
              calm ? .easeOut(duration: 0.16) : .spring(response: 0.35, dampingFraction: 0.86)
            ) {
              s.palette = id
            }
          } label: {
            VStack(spacing: 7) {
              if id == "tide" {
                HStack(spacing: 0) {
                  ForEach([Hue.dawn, .reef, .ember, .abyss], id: \.self) { hue in
                    WaterTile(look: Look(hue: hue, night: l.night))
                  }
                }.clipShape(.rect(cornerRadius: 8))
              } else {
                WaterTile(look: Look(hue: Water.hue(id.isEmpty ? m.snap.water ?? s.water : id), night: l.night))
                  .clipShape(.rect(cornerRadius: 8))
                  .overlay(alignment: .bottomTrailing) {
                    if id.isEmpty { DeskIcon("display", size: 12).padding(3).background(l.paint("thick"), in: .rect(cornerRadius: 5)) }
                  }
              }
              Text(T(label)).font(.footnote).fixedSize(horizontal: false, vertical: true)
            }.padding(4).chosen(s.palette == id, ns)
          }.accessibilityIdentifier("water." + id)
        }
      }
      Rule()
      SegmentRow(title: "字体",
        value: $s.reading,
        choices: [("", "跟随电脑"), ("serif", "衬线正文"), ("sans", "无衬线"), ("system", "系统")])
      Text(T("阅读长段回复")).font(
        serif(s.reading.isEmpty ? m.client.desk.recent.desk?.font ?? "serif" : s.reading))
      Rule()
      SegmentRow(title: "语言", value: $s.language, choices: [("", "跟随电脑"), ("zh", "中文"), ("en", "English")])
      Rule()
      Text(T("操控")).font(.headline)
      PointerSpeed(value: $s.speed, feel: m.feel)
      Rule()
      Toggle(T("自然滚动"), isOn: $s.natural)
      Rule()
      Toggle(L("settings.haptics"), isOn: $s.haptics)
      Rule()
      Text(T("安全")).font(.headline)
      Toggle(
        L("settings.lock"),
        isOn: Binding {
          s.lock
        } set: {
          m.setLock($0)
        }
      )
      .disabled(!m.canVerify && m.demo == nil).accessibilityIdentifier("lock")
      Text(L(m.canVerify || m.demo != nil ? "settings.lockDesc" : "settings.lockNone")).font(
        .footnote
      )
      .foregroundStyle(l.soft)
      Rule()
      Toggle(isOn: Binding(get: { s.clip }, set: { m.syncClip($0) })) {
        VStack(alignment: .leading, spacing: 3) {
          Text(T("剪贴板自动对上")).font(.headline)
          Text(T("谁最后复制，两边粘贴的就是谁的")).font(.footnote).foregroundStyle(l.soft)
          Text(T("打开群游时对一次")).font(.footnote).foregroundStyle(l.soft)
        }.multilineTextAlignment(.leading)
      }.accessibilityIdentifier("clip")
      if s.clip {
        Text(T("要每次都不问：在系统设置的群游里，把「从其他 App 粘贴」改成「允许」")).font(.footnote).foregroundStyle(l.soft)
        Button(T("打开系统设置")) {
          if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        }.foregroundStyle(l.accent).frame(minHeight: 44)
      }
      Rule()
      Text(T("记住的电脑")).font(.headline)
      if m.macs.isEmpty { Text(L("settings.noMacs")).font(.footnote) }
      ForEach(m.macs) { mac in
        VStack(alignment: .leading) {
          Text(mac.name)
          Text(PairLink.host(mac.origin)).font(.system(.footnote, design: .monospaced))
            .foregroundStyle(l.soft)
          Button(L("common.remove")) { dropping = mac }.frame(minHeight: 44).accessibilityHint(
            mac.name)
        }
        Rule()
      }
      Text(L("settings.about")).font(.headline)
      LabeledContent(
        L("settings.version"),
        value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
          ?? "")
      Text(L("settings.privacy")).font(.footnote).foregroundStyle(l.soft)
      ForEach(["ShoalSerif-OFL", "WebRTC-LICENSE", "ascii-sharks-LICENSE"], id: \.self) { name in
        DisclosureGroup(name == "ShoalSerif-OFL" ? "Shoal Serif · SIL Open Font License 1.1" : name)
        {
          Text(
            Bundle.main.url(forResource: name, withExtension: "txt").flatMap {
              try? String(contentsOf: $0, encoding: .utf8)
            } ?? ""
          ).font(.footnote).textSelection(.enabled)
        }
      }
    }.onChange(of: s.language) { m.updateLanguage() }
      .onChange(of: s.haptics, initial: true) { m.feel.on = s.haptics }
      .confirmationDialog(
        dropping.map { L("home.forgetTitle", name: $0.name) } ?? "",
        isPresented: Binding {
          dropping != nil
        } set: {
          if !$0 { dropping = nil }
        }, titleVisibility: .visible
      ) {
        Button(L("common.remove"), role: .destructive) { if let d = dropping { m.forget(d) } }
      } message: {
        Text(L("home.forgetDesc"))
      }
  }
}
struct Guide: View {
  @State var mode: ControlMode
  @Environment(\.look) private var look
  private var rows: [(String, String, String)] {
    mode == .trackpad
      ? [
        ("pad", "guide.move", "guide.moveDesc"), ("bend", "guide.tap", "guide.tapDesc"),
        ("chat", "guide.two", "guide.twoDesc"),
        ("swap", "guide.scroll", "guide.scrollDesc"),
        ("grow", "guide.pinch", "guide.pinchDesc"),
        ("clock", "guide.hold", "guide.holdDesc"),
      ]
      : [
        ("bend", "guide.tap", "guide.tapThere"), ("swap", "guide.oneScroll", "guide.oneScrollDesc"),
        ("chat", "guide.two", "guide.twoDesc"),
        ("grow", "guide.pinch", "guide.pinchDesc"),
        ("clock", "guide.hold", "guide.holdDesc"),
      ]
  }
  var close: () -> Void
  var body: some View {
    PageBody(title: L("live.gestures"), done: close) {
      Segments(
        value: Binding(
          get: { mode == .direct ? "direct" : "trackpad" },
          set: { mode = $0 == "direct" ? .direct : .trackpad }),
        choices: [("trackpad", L("guide.trackpad")), ("direct", L("guide.touch"))])
      ForEach(rows, id: \.1) { icon, name, desc in
        Rule()
        HStack {
          DeskIcon(icon).foregroundStyle(look.accent)
          VStack(alignment: .leading) {
            Text(L(name)).font(.headline)
            Text(L(desc)).font(.footnote).foregroundStyle(look.soft)
          }
        }
      }
    }
  }
}

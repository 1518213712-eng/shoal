import SwiftUI

/** 一层层叠着的页。从哪层来就退回哪层，底下那层一直留着，滚到哪儿还在哪儿。
 从屏幕左缘往右滑退一层，和左上角的返回、右上角的完成是一回事。 */
struct Layers<ID: Hashable, Page: View>: View {
  let stack: [ID]
  let back: () -> Void
  @ViewBuilder let page: (ID) -> Page
  /** 手指把最上面那层推开了多少。 */
  @State private var drag: CGFloat = 0
  @State private var width: CGFloat = 400
  @State private var leaving = false
  /** 盖住的那几层挪出屏幕，里面会动的小记号才会停。 */
  @State private var parked = false
  @Environment(\.accessibilityReduceMotion) private var calm
  private var motion: Animation { calm ? .easeOut(duration: 0.16) : .spring(response: 0.35, dampingFraction: 0.86) }
  var body: some View {
    ZStack {
      ForEach(stack, id: \.self) { id in
        let top = id == stack.last, next = drag > 0 && stack.dropLast().last == id
        page(id)
          .animation(nil) { $0.offset(x: top ? 0 : parked && !next ? -4 * width : 0) }
          .offset(x: top ? drag : 0)
          // 页是透的，两层的字不能叠在一起：底下那层只露出推开的那一条。
          .clipShape(Uncovered(width: next ? drag : nil))
          .opacity(top || next ? 1 : 0)
          .allowsHitTesting(top && !leaving)
          .accessibilityHidden(!top)
          .zIndex(top ? 1 : 0)
          .transition(calm ? .opacity : .move(edge: .trailing).combined(with: .opacity))
      }
    }
    .environment(\.layered, true)
    .animation(motion, value: stack)
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = max(1, $0) }
    .contentShape(Beyond())
    .gesture(EdgePan(moved: { if !calm, !leaving { drag = max(0, $0) } }, ended: { settle($0, $1) }))
    .accessibilityAction(.escape) { back() }
    .onChange(of: stack) { UIAccessibility.post(notification: .screenChanged, argument: nil) }
    .task(id: stack) {
      parked = false
      try? await Task.sleep(for: .milliseconds(450))
      if !Task.isCancelled { parked = true }
    }
  }
  private func settle(_ x: CGFloat, _ speed: CGFloat) {
    guard !leaving else { return }
    guard Self.leaves(x, speed, width) else { return withAnimation(motion) { drag = 0 } }
    guard !calm else { return back() }
    leaving = true
    let inner = stack.count > 1
    withAnimation(.easeOut(duration: 0.18), completionCriteria: .logicallyComplete) { drag = width } completion: {
      // 已经推到头了，换层时不再放一遍动画。
      var still = Transaction()
      still.disablesAnimations = inner
      withTransaction(still) {
        back()
        if inner { drag = 0 }
        leaving = false
      }
    }
  }
  /** 推过三分之一，或者甩了一下，就算要退。 */
  static func leaves(_ x: CGFloat, _ speed: CGFloat, _ width: CGFloat) -> Bool { x > 0 && x + speed * 0.2 > width * 0.34 }
}
private struct Uncovered: Shape {
  let width: CGFloat?
  func path(in rect: CGRect) -> Path {
    // 没在推就不裁，阴影和贴边的底色照常露出来。
    guard let width else { return Path(rect.insetBy(dx: -2000, dy: -2000)) }
    return Path(CGRect(x: rect.minX - 200, y: rect.minY - 200, width: 200 + width, height: rect.height + 400))
  }
}
/** 横屏时页的左边让出了刘海，手指却是从屏幕边上来的。 */
private struct Beyond: Shape {
  func path(in rect: CGRect) -> Path { Path(CGRect(x: rect.minX - 120, y: rect.minY, width: rect.width + 120, height: rect.height)) }
}
/** 系统自己的左缘手势：不挡底下的点按，上下滚动和代码横滑都让着它。 */
private struct EdgePan: UIGestureRecognizerRepresentable {
  let moved: (CGFloat) -> Void
  let ended: (CGFloat, CGFloat) -> Void
  func makeCoordinator(converter: CoordinateSpaceConverter) -> Judge { Judge() }
  func makeUIGestureRecognizer(context: Context) -> UIScreenEdgePanGestureRecognizer {
    let pan = UIScreenEdgePanGestureRecognizer()
    pan.edges = .left
    pan.delegate = context.coordinator
    return pan
  }
  func handleUIGestureRecognizerAction(_ pan: UIScreenEdgePanGestureRecognizer, context: Context) {
    switch pan.state {
    case .began, .changed: moved(pan.translation(in: pan.view).x)
    case .ended: ended(pan.translation(in: pan.view).x, pan.velocity(in: pan.view).x)
    case .cancelled, .failed: ended(0, 0)
    default: break
    }
  }
  final class Judge: NSObject, UIGestureRecognizerDelegate {
    func gestureRecognizer(_ pan: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool { other is UIPanGestureRecognizer }
  }
}
extension EnvironmentValues {
  /** 外面已经有人管返回手势了。 */
  @Entry var layered = false
}

struct PageBody<Side: View, Content: View>: View {
  let title: String
  /** 里面那几层左上角是返回，头一层右上角是完成。 */
  let back: Bool
  let done: () -> Void
  let side: () -> Side
  let content: () -> Content
  @Environment(\.look) var look
  @Environment(\.layered) private var layered
  @Environment(\.dynamicTypeSize) var size
  init(title: String, back: Bool = false, done: @escaping () -> Void, @ViewBuilder side: @escaping () -> Side, @ViewBuilder content: @escaping () -> Content) {
    self.title = title
    self.back = back
    self.done = done
    self.side = side
    self.content = content
  }
  var body: some View {
    if layered { page } else { Layers(stack: [0], back: done) { _ in page } }
  }
  private var page: some View {
    VStack(spacing: 12) {
      HStack(alignment: .center, spacing: back ? 4 : 8) {
        if back {
          Button(action: done) { DeskIcon("left").frame(width: 44, height: 44) }
            .accessibilityLabel(T("返回")).accessibilityIdentifier("back")
          if !size.isAccessibilitySize { name }
        } else if !size.isAccessibilitySize { name }
        Spacer(minLength: 0)
        side()
        if !back {
          Button(T("完成"), action: done).font(.headline).fixedSize().frame(minWidth: 44, minHeight: 44)
            .accessibilityIdentifier("done")
        }
      }.padding(.leading, back ? 8 : 20).padding(.trailing, 20).padding(.top, 59)
      ScrollView {
        VStack(alignment: .leading, spacing: 13) {
          if size.isAccessibilitySize { name }
          content()
        }.padding(.horizontal, 20).padding(.bottom, 24).frame(
          maxWidth: .infinity, alignment: .leading)
      }.scrollEdgeEffectStyle(.soft, for: .vertical)
        // 截图时看得到长页的下半截
        .defaultScrollAnchor(MoreDemo.scene == "bottom" ? UnitPoint(x: 0.5, y: 0.72) : nil)
    }.foregroundStyle(look.ink).buttonStyle(DeskPress()).toggleStyle(SwitchStyle())
  }
  /** 里层常拿文件名当标题，字小一号，长了从中间省。 */
  @ViewBuilder private var name: some View {
    if back {
      Text(title).font(.title3.weight(.semibold)).lineLimit(size.isAccessibilitySize ? nil : 2).truncationMode(.middle)
        .fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
    } else { Headline(text: title) }
  }
}
extension PageBody where Side == EmptyView {
  init(title: String, back: Bool = false, done: @escaping () -> Void, @ViewBuilder content: @escaping () -> Content) {
    self.init(title: title, back: back, done: done, side: { EmptyView() }, content: content)
  }
}

/** 取一样东西走到哪儿了。 */
enum Fetched: Equatable { case going, done, failed(String) }
/** 取得慢就说一声，没取到就在原地给重试。300 毫秒内回来的不提，免得闪一下。 */
struct FetchLine: View {
  let state: Fetched
  let retry: () -> Void
  @State private var late = false
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    switch state {
    case .done: EmptyView()
    case .going:
      HStack(spacing: 9) {
        if late {
          ProgressView().controlSize(.small).tint(look.soft)
          Text(T("正在读取")).foregroundStyle(look.soft)
        }
      }.font(.footnote).frame(minHeight: 44).accessibilityElement(children: .combine).accessibilityIdentifier("loading")
        .task {
          try? await Task.sleep(for: .milliseconds(300))
          if !Task.isCancelled { late = true }
        }
        .onDisappear { late = false }
    case .failed(let why):
      let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
      layout {
        Text(why).font(.footnote).foregroundStyle(look.soft).fixedSize(horizontal: false, vertical: true)
        ActButton(T("重试"), main: true, run: retry).accessibilityIdentifier("retry")
      }.onAppear { UIAccessibility.post(notification: .announcement, argument: why) }
    }
  }
}
/** 一行里的动作。主要的有底、用强调色，次要的只描边，都够 44 点高。 */
struct ActButton: View {
  let title: String, main: Bool, run: () -> Void
  @Environment(\.look) private var look
  @Environment(\.isEnabled) private var on
  init(_ title: String, main: Bool = false, run: @escaping () -> Void) {
    self.title = title
    self.main = main
    self.run = run
  }
  var body: some View {
    let shape = RoundedRectangle(cornerRadius: CGFloat(Mobile.look.radius.button))
    Button(action: run) {
      Text(title).font(.callout.weight(.semibold)).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
        .foregroundStyle(main ? look.accent : look.ink).padding(.horizontal, 14).padding(.vertical, 6).frame(minHeight: 44)
        .background(main ? look.paint("on") : .clear, in: shape)
        .overlay { if !main { shape.strokeBorder(look.paint("line")) } }
    }.buttonStyle(DeskPress()).opacity(on ? 1 : 0.4)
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

func versionHint(_ local: String, _ remote: String?) -> String? {
  func parts(_ text: String) -> [Int]? {
    let fields = text.split(separator: ".", omittingEmptySubsequences: false)
    let numbers = fields.compactMap { Int($0) }
    return fields.count == 3 && numbers.count == 3 && numbers.allSatisfy { $0 >= 0 } ? numbers : nil
  }
  guard let remote, let app = parts(local), let mac = parts(remote), app != mac else { return nil }
  return app.lexicographicallyPrecedes(mac) ? "请安装同版本的 App" : "请更新电脑版"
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
    PageBody(title: T("设置"), done: { m.panel = nil }, side: {
      if let a = m.snap.asks.first { ApprovalLink(m:m,ask:a) { m.panel = nil; m.requestedAsk = a } }
    }) {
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
      let info = Bundle.main.infoDictionary
      let version = info?["CFBundleShortVersionString"] as? String ?? ""
      let build = info?["CFBundleVersion"] as? String
      LabeledContent(T("手机 App"), value: version + (build.map { " (\($0))" } ?? ""))
        .accessibilityIdentifier("version.app")
      if m.snap.phase == .live, let mac = m.snap.macVersion, !mac.isEmpty {
        LabeledContent(T("电脑版"), value: mac).accessibilityIdentifier("version.mac")
        if let hint = versionHint(version, mac) {
          Text(T(hint)).font(.footnote).foregroundStyle(l.soft)
        }
      }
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

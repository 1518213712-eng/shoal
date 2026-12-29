import SwiftUI

struct Deck: View {
  let p: Pocket
  @State var lamp = Light()
  @GestureState var tracking = false
  @State private var warming = false
  @State private var pull = Pull()
  let frame: LiveFrame
  @Environment(\.look) var l
  @Environment(\.accessibilityReduceMotion) var calm
  @Environment(\.scenePhase) var phase
  init(_ p: Pocket, frame: LiveFrame) {
    self.p = p
    self.frame = frame
  }
  private var m: AppModel { p.m }
  private var faces: [String] {
    var seen = Set<String>()
    var list = [String]()
    for talk in p.desk?.talks ?? [] {
      for job in talk.jobs where job.running && seen.insert(job.who).inserted {
        list.append(job.face)
        if list.count == 5 { return list }
      }
    }
    if list.isEmpty { list = m.snap.talks.filter { $0.state == .work }.map(\.face) }
    if m.demo?.shot == .idle { return [] }
    return Array(list.prefix(5))
  }
  private var width: CGFloat { frame.full.width }
  private var left: CGFloat { min(width * 0.88, 348) }
  private var panel: Bool {
    m.panel != nil || p.list != nil || p.selection != nil || p.rename != nil || p.file != nil
      || p.job != nil || p.planning
  }
  private var animation: Animation {
    calm ? .easeInOut(duration: 0.16) : .spring(response: 0.35, dampingFraction: 0.86)
  }
  private var edge: some Gesture {
    DragGesture(minimumDistance: 4, coordinateSpace: .global)
      .updating($tracking) { _, state, _ in state = true }
      .onChanged { g in
        if valid(g) {
          #if DEBUG && targetEnvironment(simulator)
            FrameProbe.shared.begin(g.translation.width > 0 ? "side" : "swipe")
          #endif
          let delta = g.translation.width < 0 ? (p.page == -1 ? left : width) : (p.page == 1 ? width : left)
          let value = calm ? 0 : g.translation.width / delta
          pull.update(value, from: p.page)
          lamp.dragShift = (CGFloat(p.page) - pull.position(p.page)) * width
        }
      }.onEnded { g in
        defer { finishDrag() }
        guard valid(g) else { return }
        let x = g.predictedEndTranslation.width
        if abs(x) > width * 0.26 || abs(g.translation.width) > width * 0.33 {
          p.page = min(1, max(-1, p.page + (x > 0 ? -1 : 1)))
        }
      }
  }
  private func finishDrag() {
    pull.update(0, from: p.page)
    lamp.dragShift = 0
  }
  private func valid(_ g: DragGesture.Value) -> Bool {
    guard !panel, !p.board.active, abs(g.translation.width) > abs(g.translation.height) else {
      return false
    }
    return (g.startLocation.x < 24 && p.page != -1)
      || (g.startLocation.x > width - 24 && p.page != 1)
      || (p.page == -1 && g.startLocation.x > left)
  }
  var body: some View {
    ZStack {
      Sea(
        top: frame.insets.top, shift: -CGFloat(p.page) * width, faces: panel || p.page == 1 ? [] : faces,
        dimFish: p.scrolled
      ).accessibilityHidden(true)
      pages.opacity(panel ? 0 : 1).allowsHitTesting(!panel).accessibilityHidden(panel)
      if m.panel == .settings {
        SettingsPage(m: m).padding(frame.insets)
      } else if m.panel == .computer {
        Computer(p: p).padding(frame.insets)
      } else if m.panel == .shelf {
        ShelfPage(m: m).padding(frame.insets)
      } else if m.panel == .shortcuts {
        PageBody(title: T("快捷动作"), done: { m.panel = nil }) { ShortcutBoard(m: m) }.padding(frame.insets)
      } else if m.panel == .notice {
        PageBody(title: T("提醒"), done: { m.panel = nil }) { NoticePage(m: m) }.padding(frame.insets)
      } else if m.panel == .guide {
        Guide(mode: m.mode) { m.panel = nil }.padding(frame.insets)
      } else if p.planning && p.file == nil && p.job == nil {
        LanesPage(p: p).padding(frame.insets)
      } else if panel {
        Detail(p: p).padding(frame.insets)
      }
    }.frame(width: width, height: frame.full.height).clipped()
      .animation(animation, value: p.page).animation(.easeOut(duration: 0.16), value: panel)
      .environment(
        \.reading, m.settings.reading.isEmpty ? p.desk?.font ?? "serif" : m.settings.reading
      ).environment(\.lamp, lamp)
      .background { LampObserver(light: lamp) }
      .overlay {
        HStack(spacing: 0) {
          if !panel && !p.board.active {
            if p.page == 0 {
              Color.clear.frame(width: 24).contentShape(.rect).gesture(edge).padding(.vertical, 108)
            } else if p.page == 1, !frame.side {
              // 画面和触控板一直到最左边都是电脑的，只在上面状态那一段留着返回。
              Color.clear.frame(width: 24, height: frame.stage.minY).contentShape(.rect).gesture(edge)
                .frame(maxHeight: .infinity, alignment: .top)
            }
            Spacer()
            if p.page == 0 {
              Color.clear.frame(width: 24).contentShape(.rect).gesture(edge).padding(.vertical, 108)
            }
          }
        }
      }
      .overlay(alignment: .top) { TopLine(p: p, screen: p.page == 1 && !panel).padding(.top, frame.insets.top + (p.page == 1 && !panel ? 2 : p.page == 0 && !panel && !p.home ? 94 : 58)) }
      .onChange(of: tracking) { if !tracking { finishDrag() } }
      .onChange(of: p.page, initial: true) {
        lamp.touched = CACurrentMediaTime()
        m.gate.cancel()
        m.gate.reveal()
        m.screenOpen = p.page == 1
      }
      .task(id: m.screenOpen) {
        guard m.screenOpen else { return }
        try? await Task.sleep(for: .milliseconds(360))
        if !Task.isCancelled { m.picture.view.video.reveal() }
      }
      .environment(p.board).environment(\.courseFeel, m.feel)
      .onChange(of: panel) {
        lamp.touched = CACurrentMediaTime()
        m.gate.cancel()
        m.gate.reveal()
        if panel { p.board.close() }
        m.screenOpen = (!panel || m.panel == .shortcuts) && p.page == 1
      }
      .onChange(of: m.live, initial: true) {
        if m.live && m.demo == nil { m.client.eyes(m.screenOpen) }
      }
      .modifier(DestinationHook(p: p))
      .onDisappear { m.screenOpen = false }
      .alert(
        p.failure, isPresented: Binding(get: { !p.failure.isEmpty }, set: { _ in p.failure = "" })
      ) {
        Button(T("完成")) {}
      }
  }
  private var pages: some View {
    ZStack(alignment: .leading) {
      Chat(p: p, insets: frame.insets).geometryGroup().foregroundStyle(l.ink).buttonStyle(DeskPress())
        .modifier(Slide(pull: pull, page: p.page, index: 0, width: width, editing: p.editing))
        .opacity(calm && p.page != 0 ? 0 : 1)
        .accessibilityElement(children: .contain).accessibilityHidden(p.page != 0)
      Color.clear
        .contentShape(.rect).onTapGesture { p.page = 0 }.simultaneousGesture(edge)
        .allowsHitTesting(p.page == -1)
      Sidebar(p: p, insets: frame.insets).foregroundStyle(l.ink).buttonStyle(DeskPress())
        .frame(width: left - 8).padding(.leading, 8).padding(.vertical, 8)
        .blur(radius: p.board.active && p.page == -1 ? Mobile.look.hush.blur : 0)
        .opacity(p.board.active && p.page == -1 ? Mobile.look.hush.menu : 1)
        .geometryGroup()
        .modifier(Slide(pull: pull, page: p.page, index: -1, width: left))
        .offset(x: warming && !tracking && p.page == 0 ? left : 0)
        .opacity(warming && !tracking && p.page == 0 ? 0.001 : 1)
        .task {
          try? await Task.sleep(for: .milliseconds(500))
          guard p.page == 0, !tracking, !Task.isCancelled else { return }
          warming = true
          try? await Task.sleep(for: .milliseconds(70))
          warming = false
        }
        .opacity(calm && p.page != -1 ? 0 : 1)
        .allowsHitTesting(p.page == -1).accessibilityElement(children: .contain)
        .accessibilityHidden(p.page != -1)
      if p.page == -1 && p.board.active {
        Color.clear.contentShape(.rect).onTapGesture { p.board.close() }
      }
      if p.page == -1 && p.board.mounted {
        BoardView().environment(p.board).padding(frame.insets).padding(8)
      }
      if !m.snap.asks.isEmpty && p.page == -1 && !p.board.active {
        AskDeck(m: m, room: frame.full.height * 0.48, desk: p.desk)
          // 底下是列表，光靠玻璃两层字会叠在一起
          .background(l.paint("thick"), in: .rect(cornerRadius: 24)).frame(width: left - 8).padding(
          .leading, 8
        ).padding(
          .bottom, max(8, frame.insets.bottom) + p.entries + 8
        ).frame(maxHeight: .infinity, alignment: .bottom)
      }
      screen.geometryGroup().modifier(Slide(pull: pull, page: p.page, index: 1, width: width))
        .opacity(calm && p.page != 1 ? 0 : 1)
        .allowsHitTesting(p.page == 1).accessibilityElement(children: .contain).accessibilityHidden(
          p.page != 1)
      if p.page == 0 && !p.board.active, let ask = m.snap.asks.first {
        Button {
          // 键盘开着时卡片不摆，先收起来。
          UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
          m.goTo(ask)
        } label: {
          Fin().fill(Color.waiting).frame(width: 16, height: 14).frame(width: 44, height: 44)
        }.accessibilityLabel(T("等你的")).padding(.top, frame.insets.top + 39)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
      }
    }
  }
  private var screen: some View {
    let f = frame
    return ZStack {
      WaterView(
        ocean: m.ocean,
        scene: m.water(
          top: f.swim.lowerBound / f.full.height, bottom: f.swim.upperBound / f.full.height,
          surface: !f.side && m.mode == .trackpad ? f.stage.maxY / f.full.height : 0,
          hidden: p.page != 1), tint: l.tint, night: l.night, calm: calm,
        asleep: phase == .background || panel
      )
      .accessibilityHidden(true)
      Live(m: m, frame: f) { p.page = 0 }
    }.frame(width: width, height: f.full.height)
  }
}

/** 顶上浮着的一行：没接上时说一声，做完了什么也说一声。不占位置，底下的内容不动。 */
private struct TopLine: View {
  let p: Pocket, screen: Bool
  @Environment(\.look) private var look
  private var m: AppModel { p.m }
  var body: some View {
    let hush = m.hush, archived = hush == nil && p.archived != nil
    ZStack {
      if let text = hush?.text ?? (archived ? T("已归档") : screen ? nil : m.flash) {
        // 一行放不下，先把「回到哪台」缩成「返回」，再不行才折行。
        ViewThatFits(in: .horizontal) {
          line(text, hush, archived)
          if hush?.back == true { line(text, hush, archived, brief: true) }
          line(text, hush, archived, brief: hush?.back == true, wraps: true)
        }
        // 它压在对话上面，字最大时也只占一小条。
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .font(.footnote.weight(.medium)).foregroundStyle(look.ink).multilineTextAlignment(.center)
        .padding(.horizontal, 16).padding(.vertical, hush?.button == nil && !archived ? 8 : 0).frame(minHeight: 36)
        .pane(17, small: true).padding(.horizontal, 16)
        .accessibilityElement(children: .contain).accessibilityIdentifier("hush")
        .transition(.opacity)
      }
    }
    .animation(.smooth(duration: 0.25), value: hush).animation(.smooth(duration: 0.25), value: archived)
    .allowsHitTesting(hush?.button != nil || archived)
    .onChange(of: archived) { if archived { UIAccessibility.post(notification: .announcement, argument: T("已归档")) } }
    .onChange(of: hush?.text) { if let text = hush?.text { UIAccessibility.post(notification: .announcement, argument: text) } }
  }
  private func line(_ text: String, _ hush: AppModel.Hush?, _ archived: Bool, brief: Bool = false, wraps: Bool = false) -> some View {
    HStack(spacing: 9) {
      if hush?.spin == true { ProgressView().controlSize(.small).tint(look.ink) }
      Text(text).lineLimit(wraps ? nil : 1).fixedSize(horizontal: !wraps, vertical: true)
      if let button = hush?.button {
        Button(brief ? T("返回") : button) { m.hushed() }.foregroundStyle(look.accent).fontWeight(.semibold).frame(minHeight: 44)
          .fixedSize(horizontal: !wraps || brief, vertical: true).accessibilityLabel(button)
      } else if archived {
        Button(T("撤销归档")) { p.unarchive() }.foregroundStyle(look.accent).fontWeight(.semibold).frame(minHeight: 44)
          .accessibilityIdentifier("unarchive")
      }
    }
  }
}

// 手势位移只由合成层和水面读取，避免每次移动都重建屏幕页。
@Observable private final class Pull {
  private(set) var value: CGFloat = 0
  private(set) var side: CGFloat = 0
  private(set) var screen: CGFloat = 0
  func position(_ page: Int) -> CGFloat { min(1, max(-1, CGFloat(page) - value)) }

  func update(_ delta: CGFloat, from page: Int) {
    value = delta
    let x = position(page)
    // 两边独立订阅，向右拉时不触发远端屏幕页。
    let a = min(0, x) - min(0, CGFloat(page))
    let b = max(0, x) - max(0, CGFloat(page))
    if side != a { side = a }
    if screen != b { screen = b }
  }
}

private struct Slide: ViewModifier {
  @Environment(\.accessibilityReduceMotion) var calm
  let pull: Pull, page: Int, index: Int, width: CGFloat
  var editing = false
  func body(content: Content) -> some View {
    if index == 0 {
      // 键盘还跟着插入点时，让屏幕页盖过来，避免输入法逐帧追踪移动中的文本框。
      let x = editing ? min(0, CGFloat(page)) + pull.side : pull.position(page)
      content
        .opacity(1 - max(0, -x) * (1 - Mobile.look.hush.side))
        .modifier(RestBlur(active: page == -1 && pull.value == 0))
        .offset(x: calm ? 0 : -x * width * (x < 0 ? 0.30 : 1))
    } else {
      let distance = index < 0 ? -1 - min(0, CGFloat(page)) - pull.side : 1 - max(0, CGFloat(page)) - pull.screen
      content.offset(x: calm ? 0 : width * distance)
    }
  }
}

struct RestBlur: ViewModifier {
  let active: Bool
  @State private var settled = false
  func body(content: Content) -> some View {
    content.blur(radius: settled && active ? Mobile.look.hush.blur : 0)
      .task(id: active) {
        settled = false
        guard active else { return }
        try? await Task.sleep(for: .milliseconds(350))
        if !Task.isCancelled { settled = true }
      }
  }
}

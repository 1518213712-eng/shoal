import SwiftUI

struct Option {
  /** 图标空着就不占地方，字从最左边起。 */
  let name: String, icon: String, value: String, current: Bool, run: () -> Void
  var children: [Option] = []
  var face: String?
  /** 名字底下的一行小字。 */
  var note = ""
  /** 只是一句话，不能点。画的时候现取，菜单开着也会跟着变；空的就不占地方。 */
  var live: (() -> String)?
  init(live: @escaping () -> String) {
    self.init("", "")
    self.live = live
  }
  init(
    _ name: String, _ icon: String, _ value: String = "", note: String = "", current: Bool = false,
    face: String? = nil, children: [Option] = [],
    run: @escaping () -> Void = {}
  ) {
    self.name = name
    self.icon = icon
    self.value = value
    self.current = current
    self.run = run
    self.face = face
    self.children = children
    self.note = note
  }
}
@Observable final class Board {
  var options = [Option]()
  @ObservationIgnored var frames = [Int: CGRect]()
  @ObservationIgnored var buttons = [String: CGRect]()
  var source = CGRect.zero
  var picked: Int?
  var origin = ""
  var heading = ""
  var parent: [Option]?
  var page = ""
  var active = false
  var mounted: Bool { !options.isEmpty }
  @ObservationIgnored private var removal: Task<Void, Never>?
  var feel: Feel?
  func close() {
    guard active else { return }
    active = false
    picked = nil
    removal = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .milliseconds(380))
      guard !Task.isCancelled, let self, !self.active else { return }
      self.options = []
      self.frames = [:]
      self.parent = nil
    }
  }
  func open(_ id: String, _ rows: [Option]) {
    removal?.cancel()
    if id != origin { frames = [:] }
    parent = nil
    page = ""
    picked = nil
    source = buttons[id] ?? .zero
    origin = id
    options = rows
    active = !rows.isEmpty
  }
  @MainActor func move(_ point: CGPoint) {
    let index = frames.first { $0.value.contains(point) }?.key
    if index != picked {
      picked = index
      if index != nil { feel?.select() }
    }
  }
  @MainActor func choose(_ i: Int) {
    guard active, options.indices.contains(i), options[i].live == nil else { return }
    if !options[i].children.isEmpty {
      #if DEBUG && targetEnvironment(simulator)
        FrameProbe.shared.begin("submenu")
      #endif
      page = options[i].name
      parent = options
      options = options[i].children
      frames = [:]
      picked = nil
      return
    }
    let action = options[i].run
    close()
    action()
  }
}
/** 手指按在菜单按钮上算什么：抬手才开；按住再滑是边滑边选；还没按住就滑开的是在滚动。 */
struct Touch {
  static let hold = 0.2, slack = 8.0, pull = 12.0
  enum Act { case none, open, slide, pick, scroll }
  private let start: CGPoint
  private var held = false, slid = false, over = false
  init(at start: CGPoint) { self.start = start }
  mutating func wait() -> Act {
    guard !held, !over else { return .none }
    held = true
    return .open
  }
  mutating func move(to p: CGPoint) -> Act {
    guard !over else { return .none }
    let far = hypot(p.x - start.x, p.y - start.y)
    if !held {
      over = far > Self.slack
      return over ? .scroll : .none
    }
    if far > Self.pull { slid = true }
    return slid ? .slide : .none
  }
  mutating func lift(at p: CGPoint) -> Act {
    let last = move(to: p)
    guard !over else { return last }
    over = true
    return held ? (slid ? .pick : .none) : .open
  }
}
/** 用系统的识别器：它认出来之前不拦外面的滚动，认出来以后滚动自己让开。 */
final class PressRecognizer: UIGestureRecognizer {
  private(set) var act = Touch.Act.none
  private(set) var start = CGPoint.zero
  var touched: (Bool) -> Void = { _ in }
  private var press: Touch?, finger: UITouch?, timer: Timer?
  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    guard finger == nil, let touch = touches.first else { return touches.forEach { ignore($0, for: event) } }
    // 列表还在滑，这一下是按停它
    let gliding = sequence(first: touch.view, next: { $0?.superview }).contains { ($0 as? UIScrollView)?.isDecelerating == true }
    guard !gliding else { state = .failed; return }
    finger = touch
    start = touch.location(in: nil)
    press = Touch(at: start)
    touched(true)
    let t = Timer(timeInterval: Touch.hold, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, let next = self.press?.wait(), next == .open else { return }
        self.act = next
        self.state = .began
      }
    }
    RunLoop.main.add(t, forMode: .common)
    timer = t
  }
  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let finger, touches.contains(finger), let next = press?.move(to: finger.location(in: nil)) else { return }
    if next == .scroll { state = .failed }
    if next == .slide { act = next; state = .changed }
  }
  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let finger, touches.contains(finger), let next = press?.lift(at: finger.location(in: nil)) else { return }
    act = next
    state = next == .scroll ? .failed : .ended
  }
  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    act = .none
    state = state == .possible ? .failed : .cancelled
  }
  override func reset() {
    timer?.invalidate()
    timer = nil
    finger = nil
    press = nil
    touched(false)
  }
}
private struct Pressing: UIGestureRecognizerRepresentable {
  let board: Board
  @Binding var down: Bool
  let open: () -> Void
  func makeUIGestureRecognizer(context: Context) -> PressRecognizer {
    let r = PressRecognizer()
    r.touched = { on in if down != on { down = on } }
    return r
  }
  func handleUIGestureRecognizerAction(_ r: PressRecognizer, context: Context) {
    let at = context.converter.location(in: .global)
    switch r.act {
    case .open:
      open()
      if r.state == .began { board.feel?.select() }
    case .slide: board.move(at)
    case .pick:
      board.move(at)
      if let i = board.picked {
        board.choose(i)
      } else if abs(r.location(in: nil).y - r.start.y) > 20 {
        board.close()
      }
    case .none, .scroll: board.picked = nil
    }
  }
}
struct Trigger<Label: View>: View {
  @Environment(Board.self) var board
  @Environment(\.accessibilityReduceMotion) private var calm
  @State private var down = false
  let key: String
  var heading = ""
  let rows: () -> [Option]
  @ViewBuilder let label: () -> Label
  var body: some View {
    label().frame(minWidth: 44, minHeight: 44)
      .scaleEffect(down && !calm ? 0.97 : 1).opacity(down ? 0.76 : 1).animation(.easeOut(duration: 0.16), value: down)
      .contentShape(.rect).accessibilityElement(
      children: .combine
    ).accessibilityAddTraits(.isButton)
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { board.buttons[key] = $0 }
      .accessibilityIdentifier(key).accessibilityAction { open() }
      .gesture(Pressing(board: board, down: $down, open: open))
  }
  private func open() {
    guard !board.active else { return }
    #if DEBUG && targetEnvironment(simulator)
      FrameProbe.shared.begin("menu")
    #endif
    board.heading = heading
    board.open(key, rows())
  }
}
// 过渡只改变外壳和内容的可见范围，行始终按目标宽度排版。
private struct Grow: ViewModifier {
  let shown: Bool
  let from: CGRect
  /** 玻璃下面再垫一层底色，跟着玻璃一起长开、收拢。 */
  let thick: Bool
  @Environment(\.look) private var look
  func body(content: Content) -> some View {
    content.opacity(shown ? 1 : 0)
      .background {
        GeometryReader { g in
          let end = g.frame(in: .global)
          let start = from.isEmpty ? CGRect(x: end.midX - 22, y: end.maxY - 44, width: 44, height: 44) : from
          let radius = CGFloat(Mobile.look.radius.menu)
          // 只缩放合成层，避免弹簧每帧重新布局、分配整张玻璃的纹理。
          Color.clear
            .pane(shown ? radius : min(start.height / 2, radius))
            .background { if thick { RoundedRectangle(cornerRadius: shown ? radius : min(start.height / 2, radius)).fill(look.paint("thick")) } }
            .scaleEffect(x: shown ? 1 : start.width / max(1, end.width),
                         y: shown ? 1 : start.height / max(1, end.height))
            .offset(x: shown ? 0 : start.midX - end.midX, y: shown ? 0 : start.midY - end.midY)
            .opacity(shown ? 1 : 0.01)
        }
      }
  }
}

struct BoardView: View {
  var thick = false
  @Environment(\.accessibilityReduceMotion) private var calm
  @Environment(Board.self) var board
  @Environment(\.look) var look
  @Environment(\.dynamicTypeSize) var size
  @Namespace var ns
  @State private var shown = false
  var body: some View {
    ViewThatFits(in: .vertical) {
      rows.fixedSize(horizontal: false, vertical: true)
      ScrollView { rows }
    }.foregroundStyle(look.ink).buttonStyle(DeskPress()).padding(CGFloat(Mobile.look.inset))
      .modifier(Grow(shown: shown, from: board.source, thick: thick))
      .onChange(of: board.active, initial: true) {
        if calm { shown = board.active }
        else { withAnimation(.spring(response: 0.32, dampingFraction: 0.84)) { shown = board.active } }
      }
      .allowsHitTesting(board.active).accessibilityHidden(!board.active)
      .transition(.identity)
      .accessibilityAction(.escape) { board.close() }
  }
  var rows: some View {
    VStack(spacing: 0) {
      if board.parent != nil {
        Button {
          board.options = board.parent ?? []
          board.parent = nil
          board.frames = [:]
        } label: {
          HStack {
            DeskIcon("left")
            Text(board.page)
            Spacer()
          }.frame(minHeight: 44)
        }.accessibilityIdentifier("backToOptions")
      } else if !board.heading.isEmpty {
        Text(board.heading).font(.footnote).foregroundStyle(look.soft)
          .padding(.horizontal, 9).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
      }
      ForEach(Array(board.options.enumerated()), id: \.offset) { i, row in
        if !row.children.isEmpty { Rule() }
        if let live = row.live {
          let words = live()
          if !words.isEmpty {
            Text(words).font(.footnote).foregroundStyle(look.soft).monospacedDigit()
              .padding(.horizontal, 12).padding(.vertical, 6)
              .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).accessibilityIdentifier("live")
          }
        } else {
        Button {
          board.choose(i)
        } label: {
          HStack(spacing: 12) {
            if let face = row.face {
              FaceIcon(face: face, size: 18)
            } else if !row.icon.isEmpty {
              DeskIcon(row.icon).frame(width: 22)
            }
            VStack(alignment: .leading) {
              Text(row.name)
              if !row.note.isEmpty { Text(row.note).font(.footnote).foregroundStyle(look.soft).multilineTextAlignment(.leading) }
              if size.isAccessibilitySize && !row.value.isEmpty {
                Text(row.value).font(.footnote).foregroundStyle(look.soft)
              }
            }
            Spacer(minLength: 2)
            if !size.isAccessibilitySize && !row.value.isEmpty { Text(row.value).font(.footnote).foregroundStyle(look.soft) }
            if !row.children.isEmpty { DeskIcon("right") }
            if row.current { DeskIcon("check").foregroundStyle(look.accent) }
          }.fixedSize(horizontal: false, vertical: true).padding(.horizontal, 12).padding(
            .vertical, 6
          ).frame(
            minHeight: 49
          )
          .chosen(board.picked == i || (board.picked == nil && row.current), ns)
        }
        .accessibilityIdentifier(
          board.origin == "model"
            ? (row.children.isEmpty ? "modelChoice.\(i)" : "reasoning") : row.name
        )
        .onGeometryChange(for: CGRect.self) {
          $0.frame(in: .global)
        } action: {
          board.frames[i] = $0
        }
        }
      }
    }.animation(.easeOut(duration: 0.16), value: board.picked)
  }
}

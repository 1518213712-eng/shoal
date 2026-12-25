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
struct Trigger<Label: View>: View {
  @Environment(Board.self) var board
  let key: String
  var heading = ""
  let rows: () -> [Option]
  @ViewBuilder let label: () -> Label
  var body: some View {
    label().frame(minWidth: 44, minHeight: 44).contentShape(.rect).accessibilityElement(
      children: .combine
    ).accessibilityAddTraits(.isButton)
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { board.buttons[key] = $0 }
      .accessibilityIdentifier(key).accessibilityAction {
        board.heading = heading
        board.open(key, rows())
      }
      .gesture(
        DragGesture(minimumDistance: 0, coordinateSpace: .global).onChanged { g in
          if !board.active {
            #if DEBUG && targetEnvironment(simulator)
              FrameProbe.shared.begin("menu")
            #endif
            board.heading = heading
            board.open(key, rows())
          }
          board.move(g.location)
        }.onEnded { g in
          guard hypot(g.translation.width, g.translation.height) > 12 else {
            board.picked = nil
            return
          }
          board.move(g.location)
          if let i = board.picked {
            board.choose(i)
          } else if abs(g.translation.height) > 20 {
            board.close()
          }
        })
  }
}
// 过渡只改变外壳和内容的可见范围，行始终按目标宽度排版。
private struct Grow: ViewModifier {
  let shown: Bool
  let from: CGRect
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
            .scaleEffect(x: shown ? 1 : start.width / max(1, end.width),
                         y: shown ? 1 : start.height / max(1, end.height))
            .offset(x: shown ? 0 : start.midX - end.midX, y: shown ? 0 : start.midY - end.midY)
            .opacity(shown ? 1 : 0.01)
        }
      }
  }
}

struct BoardView: View {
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
      .modifier(Grow(shown: shown, from: board.source))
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

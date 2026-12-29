import SwiftUI

extension DeskStep.Verb {
  var title: String {
    switch self {
    case .read: T("读取")
    case .edit: T("修改")
    case .run: T("运行")
    case .search: T("搜索")
    case .web: T("查询")
    case .think: T("思考")
    case .tool: T("调用")
    }
  }
  var icon: String {
    switch self {
    case .read: "file"
    case .edit: "edit"
    case .run: "terminal"
    case .search: "search"
    case .web: "web"
    case .think: "more"
    case .tool: "gear"
    }
  }
  func tally(_ n: Int) -> String {
    switch self {
    case .read: counted("读 {n} 个文件", n)
    case .edit: counted("改 {n} 个文件", n)
    case .run: counted("运行 {n} 条命令", n)
    case .search: counted("搜索 {n} 次", n)
    case .web: counted("查网页 {n} 次", n)
    case .think: T("思考")
    case .tool: counted("调用 {n} 个工具", n)
    }
  }
}
extension DeskStep {
  /** 中文接中文不空格，接英文、路径空一格，和桌面的 pair 一样。 */
  private func gap(_ next: String) -> String {
    func han(_ c: Character?) -> Bool { c?.unicodeScalars.first.map { (0x4e00...0x9fff).contains($0.value) } ?? false }
    return han(verb.title.last) && han(next.first) ? "" : " "
  }
  /** 动作粗一点，后面是对象。 */
  var label: Text {
    let name = Text(verb.title).fontWeight(.medium)
    return what.isEmpty || verb == .think ? name : Text("\(name)\(gap(what))\(what)")
  }
  var line: String {
    guard !what.isEmpty, verb != .think else { return verb.title }
    return verb.title + gap(what) + what
  }
  var thought: String? {
    guard verb == .think, let text = out?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
    return text
  }
  /** 点开看得到的输出。思考的话直接画成引文，不算。 */
  var output: String? { verb == .think || out?.isEmpty != false ? nil : out }
  var failed: Bool { ok == false }
  var outcome: String { T(ok == nil ? "正在做" : failed ? "此步骤失败" : "已完成") }
}

struct StepSummary: Equatable {
  let text: String, icon: String, failed: Int
  init(_ list: [DeskStep]) {
    let counts = Dictionary(grouping: list, by: \.verb).mapValues(\.count)
    let order: [DeskStep.Verb] = [.think, .read, .edit, .run, .search, .web, .tool]
    text = order.compactMap { v in counts[v].map(v.tally) }.joined(separator: " · ")
    // 一样多时先算动手的，思考排最后。
    let most = counts.values.max() ?? 0
    icon = ((order.dropFirst() + [.think]).first { counts[$0] == most } ?? .tool).icon
    failed = list.filter(\.failed).count
  }
}
extension Array where Element == DeskItem {
  /** 这一轮里最后一组步骤，就是正在做的那组。 */
  func working(since: Double) -> String? { last { $0.t == .steps && $0.at >= since }?.id }
}

/** 点开过什么。列表把滚远的行拆掉再建，所以不能记在行里。 */
@MainActor @Observable final class Folds {
  private var chosen = [String: Bool]()
  /** 刚点过展开或收起：这一下长高不算新内容，不跟到底，手指下的那行才不会跑掉。 */
  private(set) var moving = false
  @ObservationIgnored private var rest: Task<Void, Never>?
  func isOpen(_ step: DeskStep) -> Bool { step.output != nil && isOpen(step.id, step.failed) }
  func isOpen(_ id: String, _ first: Bool = false) -> Bool { chosen[id] ?? first }
  func toggle(_ step: DeskStep) { toggle(step.id, step.failed) }
  func toggle(_ id: String, _ first: Bool = false) {
    chosen[id] = !isOpen(id, first)
    moving = true
    rest?.cancel()
    rest = Task {
      try? await Task.sleep(for: .milliseconds(300))
      if !Task.isCancelled { moving = false }
    }
  }
}

/** 桌面那个转圈：斜对着的两小块，一格一格转。 */
struct Spin: View {
  var size: CGFloat = 10
  var body: some View { Mote(kind: .spin).frame(width: size, height: size) }
}

struct StepGroup: View {
  let id: String, list: [DeskStep], live: Bool, folds: Folds
  @Environment(\.accessibilityReduceMotion) private var calm
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if live {
        LiveSteps(id: id + ".live", list: list, folds: folds).transition(.identity)
      } else {
        SettledSteps(id: id, list: list, folds: folds)
          .transition(.asymmetric(insertion: .opacity, removal: .identity))
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
      .animation(calm ? nil : .easeOut(duration: 0.18), value: live)
      // 展开、收起到一半时，下面的正文不压在步骤上
      .clipped()
  }
}

extension View {
  func fold(_ open: Bool) -> some View { accessibilityValue(T(open ? "已展开" : "已收起")) }
}

private struct SettledSteps: View {
  let id: String, list: [DeskStep], folds: Folds
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.accessibilityReduceMotion) private var calm
  var body: some View {
    let summary = StepSummary(list), open = folds.isOpen(id), large = size.isAccessibilitySize
    Button { unfold(calm) { folds.toggle(id) } } label: {
      HStack(spacing: 6) {
        DeskIcon(summary.icon, size: 14, with: .footnote)
        let row = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 6))
        row {
          Text(summary.text).lineLimit(large ? nil : 1).multilineTextAlignment(.leading)
          if summary.failed > 0 {
            Text(counted("{n} 步失败", summary.failed)).foregroundStyle(look.paint("amber")).fixedSize(horizontal: !large, vertical: true)
          }
        }
        DeskIcon("right", size: 12, with: .footnote).rotationEffect(.degrees(open ? 90 : 0))
          .animation(calm ? nil : .easeOut(duration: 0.18), value: open)
      }.frame(minHeight: 44)
    }.font(.footnote).foregroundStyle(look.soft).fold(open)
    if open {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(list, id: \.id) { StepRow(step: $0, folds: folds).equatable() }
      }.padding(.leading, 14)
        .background(alignment: .leading) {
          Path { $0.move(to: .init(x: 4, y: 0)); $0.addLine(to: .init(x: 4, y: 20000)) }
            .stroke(look.paint("line"), style: .init(lineWidth: 4, dash: [4, 4])).frame(width: 8).clipped()
        }.transition(.unfold)
    }
  }
}

struct StepRow: View, Equatable {
  let step: DeskStep, folds: Folds
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.accessibilityReduceMotion) private var calm
  nonisolated static func == (a: Self, b: Self) -> Bool { a.step == b.step }
  var body: some View {
    if let thought = step.thought {
      Thought(id: step.id, text: thought, folds: folds)
    } else if let output = step.output {
      let open = folds.isOpen(step)
      VStack(alignment: .leading, spacing: 0) {
        Button { unfold(calm) { folds.toggle(step) } } label: { line.frame(minHeight: 44) }.accessibilityLabel(spoken).fold(open)
        if open { Output(text: output).padding(.leading, 14).padding(.bottom, 8).transition(.unfold) }
      }.clipped()
    } else {
      line.frame(minHeight: 32).accessibilityElement(children: .ignore).accessibilityLabel(spoken)
    }
  }
  private var spoken: String { step.line + T("，") + step.outcome }
  private var line: some View {
    HStack(spacing: 9) {
      if step.ok == nil {
        Spin(size: 8).foregroundStyle(look.soft).padding(.horizontal, -1.5)
      } else {
        RoundedRectangle(cornerRadius: 1).fill(look.paint(step.failed ? "amber" : "faint")).frame(width: 5, height: 5)
      }
      let large = size.isAccessibilitySize
      let row = large ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 8))
      row {
        step.label.font(.system(.footnote, design: .monospaced)).lineLimit(large ? nil : 1)
          .multilineTextAlignment(.leading).foregroundStyle(step.failed ? look.ink : look.soft)
        if step.failed {
          Text(T("此步骤失败")).font(.caption).foregroundStyle(look.paint("amber")).fixedSize(horizontal: !large, vertical: true)
        }
      }
      if step.output != nil { Text(folds.isOpen(step) ? "−" : "+").font(.system(.footnote, design: .monospaced)).foregroundStyle(look.paint("faint")) }
    }.contentShape(.rect)
  }
}

struct Output: View {
  let text: String
  @ScaledMetric(relativeTo: .caption) private var tall: CGFloat = 260
  @Environment(\.look) private var look
  /** 桌面最高 260，再长自己滚。按一行 40 个字母估，汉字算两个。 */
  static func long(_ text: String) -> Bool {
    var rows = 0
    for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
      rows += max(1, (line.unicodeScalars.reduce(0) { $0 + ($1.value > 0x2e7f ? 2 : 1) } + 39) / 40)
      if rows > 13 { return true }
    }
    return false
  }
  var body: some View {
    Group {
      if Self.long(text) { ScrollView { words }.frame(height: min(tall, 420)) } else { words }
    }.background(look.paint("sunk"), in: .rect(cornerRadius: 10))
  }
  private var words: some View {
    Text(verbatim: text).font(.system(.caption, design: .monospaced)).lineSpacing(4).foregroundStyle(look.soft)
      .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 12).padding(.vertical, 8)
  }
}

private struct Thought: View {
  let id: String, text: String, folds: Folds
  @State private var long = false
  @Environment(\.look) private var look
  @Environment(\.accessibilityReduceMotion) private var calm
  var body: some View {
    let open = folds.isOpen(id)
    VStack(alignment: .leading, spacing: 0) {
      Text(text).font(.footnote).lineSpacing(5).foregroundStyle(look.soft).lineLimit(open ? nil : 6)
        .fixedSize(horizontal: false, vertical: true)
        .onPreferenceChange(Text.LayoutKey.self) { lines in
          let cut = lines.contains { $0.layout.isTruncated }
          Task { @MainActor in if cut { long = true } }
        }
        .padding(.leading, 11)
        .overlay(alignment: .leading) { look.paint("line").frame(width: 2) }
      if long {
        Button { unfold(calm) { folds.toggle(id) } } label: {
          Text(T(open ? "收起" : "展开全文")).font(.footnote).foregroundStyle(look.soft)
            .padding(.leading, 13).frame(minHeight: 44).contentShape(.rect)
        }.fold(open)
      }
    }.padding(.vertical, 6)
  }
}

struct LiveSteps: View {
  let id: String, list: [DeskStep], folds: Folds
  @Environment(\.look) private var look
  @Environment(\.accessibilityReduceMotion) private var calm
  /** 正在做的只露最后四步。 */
  static func shown(_ list: [DeskStep], all: Bool) -> [DeskStep] { all ? list : Array(list.suffix(4)) }
  var body: some View {
    let open = folds.isOpen(id), more = list.count - 4
    if more > 0 {
      Button { unfold(calm) { folds.toggle(id) } } label: {
        HStack(spacing: 6) {
          Text(open ? T("收起") : counted("前面还有 {n} 步", more))
          DeskIcon(open ? "down" : "right", size: 12, with: .footnote)
        }.frame(minHeight: 44).contentShape(.rect)
      }.font(.footnote).foregroundStyle(look.soft).fold(open)
    }
    ForEach(Self.shown(list, all: open), id: \.id) { LiveRow(step: $0).equatable().transition(.asymmetric(insertion: .identity, removal: .unfold)) }
  }
}

private struct LiveRow: View, Equatable {
  let step: DeskStep
  @State private var shown = false
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.accessibilityReduceMotion) private var calm
  nonisolated static func == (a: Self, b: Self) -> Bool { a.step == b.step }
  var body: some View {
    let thinking = step.verb == .think && step.ok == nil
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 9) {
        DeskIcon(step.verb.icon, size: 16, with: .footnote).foregroundStyle(look.paint("faint"))
        HStack(alignment: .firstTextBaseline, spacing: 3) {
          Text(thinking ? T("思考中") : step.line).lineLimit(size.isAccessibilitySize ? nil : 1)
          if thinking { Mote(kind: .think).frame(width: 10, height: 2) }
        }
        Spacer(minLength: 0)
        Group {
          if let ok = step.ok {
            DeskIcon(ok ? "check" : "close", size: 14, with: .footnote).foregroundStyle(look.paint(ok ? "faint" : "amber"))
          } else { Spin(size: 11) }
        }.frame(minWidth: 16)
      }.frame(minHeight: 28)
      if thinking, let thought = step.thought {
        Text(thought.split(separator: "\n").suffix(2).joined(separator: "\n")).font(.caption).lineLimit(2)
          .padding(.leading, 25)
      }
    }.font(.footnote).foregroundStyle(look.soft).opacity(shown || calm ? 1 : 0)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(thinking ? T("思考中") : step.line).accessibilityValue(step.outcome)
      .onAppear { withAnimation(.easeOut(duration: 0.18)) { shown = true } }
  }
}

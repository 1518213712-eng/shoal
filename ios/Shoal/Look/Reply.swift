import SwiftUI

private typealias P = Mobile.look.prose
private typealias Read = Mobile.look.read

private final class Document: Sendable {
  let blocks: [Block], narrow: Bool
  let paths: [String]
  private init(_ text: String) {
    blocks = prose(text)
    narrow = latin(text)
    paths = blocks.paths
  }

  private static let cache: NSCache<NSString, Document> = {
    let c = NSCache<NSString, Document>()
    c.countLimit = 160
    c.totalCostLimit = 2_000_000
    return c
  }()

  static func get(_ text: String) -> Document {
    if let hit = cache.object(forKey: text as NSString) { return hit }
    let doc = Document(text)
    cache.setObject(doc, forKey: text as NSString, cost: text.utf8.count)
    return doc
  }
}

extension Array where Element == Block {
  var paths: [String] {
    var paths = [String](), seen = Set<String>()
    func collect(_ spans: [Span]) {
      for span in spans {
        if let path = span.f, !path.isEmpty, seen.insert(path).inserted { paths.append(path) }
      }
    }
    func visit(_ blocks: [Block]) {
      for block in blocks {
        switch block {
        case .p(let x), .h(_, let x), .li(_, _, _, let x): collect(x)
        case .table(let head, let rows):
          for cell in head { collect(cell) }
          for row in rows { for cell in row { collect(cell) } }
        case .quote(let nested): visit(nested)
        default: break
        }
      }
    }
    visit(self)
    return Array<String>(paths.prefix(100))
  }
}

struct Reply: View {
  let text: String
  var live = false
  var files: [String] = []
  var lookup: DeskLink?
  var project: String?
  var open: ((String) -> Void)?
  @State private var verified = [String: String]()
  @State private var latest = ""
  @State private var shown = ""
  @State private var document: Document?
  @State private var next = ContinuousClock.now

  var body: some View {
    if !live && document == nil && text.utf8.count <= 4000 {
      content(Document.get(text))
    } else {
      Group {
        if let document { content(document).modifier(Writing(on: live)) } else { Color.clear.frame(height: CGFloat(Read.line)) }
      }
      .onChange(of: text, initial: true) { latest = text }
      .task(id: (document == nil && !text.isEmpty) || latest != shown) {
        // 持续收到增量时只取最新一份，不能每个字都把上一次排版取消。
        if document == nil { latest = text }
        while latest != shown && !Task.isCancelled {
          try? await Task.sleep(until: next, clock: .continuous)
          guard !Task.isCancelled else { return }
          let input = latest
          let result = await Task.detached(priority: .userInitiated) { Document.get(input) }.value
          guard !Task.isCancelled else { return }
          next = .now + .milliseconds(100)
          document = result
          shown = input
        }
      }
    }
  }

  private func content(_ doc: Document) -> some View {
    let files = lookup == nil ? self.files : doc.paths.filter { verified[$0] != nil }
    return Blocks(blocks: doc.blocks, narrow: doc.narrow, files: files)
      .task(id: [project ?? ""] + doc.paths) {
        guard let lookup, let project, !doc.paths.isEmpty else { return }
        verified = [:]
        if live { try? await Task.sleep(for: .milliseconds(300)) }
        guard let available = try? await lookup.existing(doc.paths, project: project) else { return }
        verified = available
      }
      .environment(
        \.openURL,
        OpenURLAction { url in
          if url.scheme == "shoal-file", let index = Int(url.lastPathComponent),
            files.indices.contains(index)
          {
            open?(verified[files[index]] ?? files[index])
            return .handled
          }
          guard ["http", "https"].contains(url.scheme?.lowercased()), url.host != nil,
            (url.user ?? "").isEmpty, (url.password ?? "").isEmpty
          else { return .discarded }
          return .systemAction
        })
  }
}

/** 还在往外写：最后一个字后面一竖，一明一暗。和桌面的 .streaming 一样。 */
private struct Writing: ViewModifier {
  let on: Bool
  @Environment(\.look) private var look
  func body(content: Content) -> some View {
    content.overlayPreferenceValue(Text.LayoutKey.self) { texts in
      if on {
        GeometryReader { g in
          // 表格一行里几格一样高，排在最后的不一定最靠下，所以看位置，不看先后
          let ends = texts.compactMap { text -> CGRect? in
            guard let line = text.layout.last?.typographicBounds.rect else { return nil }
            let at = g[text.origin]
            return line.offsetBy(dx: at.x, dy: at.y)
          }
          if let end = ends.reduce(nil, { best, next in best.map { next.maxY >= $0.maxY ? next : $0 } ?? next }) {
            Mote(kind: .caret).foregroundStyle(look.ink).frame(width: 1, height: end.height * 0.9)
              .position(x: min(g.size.width - 1, end.maxX + 3), y: end.midY)
          }
        }.allowsHitTesting(false)
      }
    }
  }
}

extension Array where Element == String {
  func changedFile(_ path: String) -> Int? {
    guard !path.isEmpty else { return nil }
    return firstIndex(of: path)
      ?? firstIndex { !$0.isEmpty && ($0.hasSuffix("/" + path) || path.hasSuffix("/" + $0)) }
  }
}

private struct Blocks: View {
  let blocks: [Block], narrow: Bool, files: [String]
  var quoted = false
  @ScaledMetric(relativeTo: .body) var scale: CGFloat = 1
  var body: some View {
    if blocks.count > 32 {
      LazyVStack(alignment: .leading, spacing: 0) { rows }
    } else {
      VStack(alignment: .leading, spacing: 0) { rows }
    }
  }

  private var rows: some View {
    ForEach(blocks.indices, id: \.self) { i in
      let row = position(i)
      Piece(block: blocks[i], narrow: narrow, files: files, quoted: quoted, number: row.number)
        .equatable()
        .padding(.top, CGFloat(row.gap) * scale)
    }
  }

  private func position(_ i: Int) -> (gap: Int, number: Int) {
    if i == 0 {
      if case .li(_, let n, _, _) = blocks[i] { return (0, n ?? 1) }
      return (0, 1)
    }
    switch blocks[i] {
    case .h: return (P.above, 1)
    case .li(let depth, let n, _, _):
      guard case .li = blocks[i - 1] else { return (P.gap, n ?? 1) }
      if let n { return (P.item, n) }
      var position = 1
      for j in (0..<i).reversed() {
        guard case .li(let d, let num, _, _) = blocks[j], d >= depth else { break }
        if depth == d {
          if num != nil { break }
          position += 1
        }
      }
      return (P.item, position)
    default: return (P.gap, 1)
    }
  }
}

/** 复制完变成勾，过一会儿变回来。 */
private struct Copy: View {
  let text: String
  @State private var times = 0
  @State private var done = false
  @Environment(\.look) private var look
  var body: some View {
    Button {
      UIPasteboard.general.string = text
      UIAccessibility.post(notification: .announcement, argument: T("已复制"))
      done = true
      times += 1
    } label: {
      ZStack {
        DeskIcon("copy").opacity(done ? 0 : 1)
        DeskIcon("check").foregroundStyle(look.accent).opacity(done ? 1 : 0)
      }.frame(width: 44, height: 44).contentShape(.rect).animation(.easeOut(duration: 0.16), value: done)
    }.accessibilityLabel(T(done ? "已复制" : "复制")).accessibilityIdentifier("copyCode").foregroundStyle(look.soft)
      .task(id: times) {
        guard done else { return }
        try? await Task.sleep(for: .milliseconds(1200))
        if !Task.isCancelled { done = false }
      }
  }
}

private struct Piece: View, Equatable {
  let block: Block, narrow: Bool, files: [String], quoted: Bool, number: Int
  @Environment(\.look) private var look
  @Environment(\.reading) private var reading
  @Environment(\.dynamicTypeSize) private var size
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

  nonisolated static func == (a: Self, b: Self) -> Bool {
    a.block == b.block && a.narrow == b.narrow && a.files == b.files && a.quoted == b.quoted
      && a.number == b.number
  }

  private func pt(_ value: Int) -> CGFloat { CGFloat(value) * scale }
  private var faint: Color { look.paint("faint") }

  var body: some View {
    switch block {
    case .p(let x): paragraph(x)
    case .h(let level, let x):
      let head = pt(P.head[level - 1])
      paragraph(x, points: head, line: head * 1.4, heading: true)
        .accessibilityAddTraits(.isHeader)
    case .li(let depth, let n, let tick, let x):
      HStack(alignment: .firstTextBaseline, spacing: 0) {
        marker(n, tick).frame(minWidth: pt(P.indent))
          .alignmentGuide(.firstTextBaseline) { d in
            n != nil && tick == nil ? d[.firstTextBaseline] : d.height / 2 + pt(Read.size) * 0.36
          }
          .fixedSize().accessibilityHidden(true)
        paragraph(x).accessibilityValue(
          T("第 {n} 项").replacingOccurrences(of: "{n}", with: String(number))
            + (tick.map { " " + T($0 ? "已勾选" : "未勾选") } ?? ""))
      }
      .padding(.leading, min(104, CGFloat(depth) * pt(P.indent)))
    case .code(let lang, let text):
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 8) {
          if let lang { Text(lang).font(.system(size: pt(P.host), design: .monospaced)).foregroundStyle(faint).lineLimit(1) }
          Spacer(minLength: 0)
          Copy(text: text)
        }.padding(.leading, pt(P.padX))
        Text(verbatim: text).font(.system(size: pt(P.code), design: .monospaced))
          .lineHeight(.exact(points: pt(P.codeLine))).fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, pt(P.padX)).padding(.bottom, pt(P.padY))
      }.background(look.paint("sunk"), in: .rect(cornerRadius: pt(P.radius)))
        .overlay { RoundedRectangle(cornerRadius: pt(P.radius)).strokeBorder(look.paint("line"), lineWidth: 1) }
    case .table(let head, let rows):
      if head.count > P.columns || size.isAccessibilitySize {
        groups(head, rows)
      } else {
        Columns(count: head.count, minimum: pt(P.table * 2 + P.cellX)) {
          ForEach(([head] + rows).indices, id: \.self) { i in
            let row = i == 0 ? head : rows[i - 1]
            ForEach(head.indices, id: \.self) { j in
              let points = pt(i == 0 ? P.th : P.table)
              paragraph(row[j], points: points, line: points * 1.5, muted: i == 0)
                .accessibilityValue(i == 0 ? "" : head[j].map(\.s).joined())
                .padding(.trailing, pt(P.cellX)).padding(.vertical, pt(P.cellY))
            }
            divider
          }
        }
      }
    case .quote(let blocks):
      Blocks(blocks: blocks, narrow: narrow, files: files, quoted: true)
        .padding(.leading, pt(P.quote)).overlay(alignment: .leading) { dots(vertical: true) }
    case .hr:
      dots(vertical: false).padding(.vertical, pt(P.rule))
    }
  }

  @ViewBuilder private func marker(_ n: Int?, _ tick: Bool?) -> some View {
    if let tick {
      RoundedRectangle(cornerRadius: pt(4))
        .fill(tick ? look.ink : .clear)
        .strokeBorder(tick ? look.ink : faint, lineWidth: 1.5)
        .frame(width: pt(P.tick), height: pt(P.tick))
        .overlay {
          if tick { Rectangle().fill(look.paint("top")).frame(width: pt(6), height: pt(6)) }
        }
    } else if let n {
      Text("\(n).").font(.system(size: pt(P.num), design: .monospaced)).foregroundStyle(faint)
        .padding(.trailing, pt(4)).frame(minWidth: pt(P.indent), alignment: .trailing)
    } else {
      RoundedRectangle(cornerRadius: 1).fill(faint).frame(width: pt(P.dot), height: pt(P.dot))
    }
  }

  private func dots(vertical: Bool) -> some View {
    let side = pt(3)
    let step = pt(vertical ? 6 : 8)
    let color = look.paint("rail")
    return Canvas { ctx, size in
      for i in stride(from: CGFloat.zero, to: vertical ? size.height : size.width, by: step) {
        ctx.fill(
          Path(CGRect(x: vertical ? 0 : i, y: vertical ? i : 0, width: side, height: side)),
          with: .color(color))
      }
    }.frame(width: vertical ? side : nil, height: vertical ? nil : side).accessibilityHidden(true)
  }

  private var divider: some View { Rectangle().fill(look.paint("line")).frame(height: 1) }

  private func groups(_ head: [[Span]], _ rows: [[[Span]]]) -> some View {
    VStack(alignment: .leading, spacing: pt(P.cellY)) {
      ForEach(rows.indices, id: \.self) { i in
        if i > 0 { divider }
        ForEach(head.indices, id: \.self) { j in
          let prefix = j == 0 || head[j].isEmpty ? [] : head[j] + [Span(s: "　")]
          paragraph(prefix + rows[i][j], points: pt(P.table), line: pt(P.table) * 1.5, bold: j == 0)
            .accessibilityValue(j == 0 ? head[j].map(\.s).joined() : "")
        }
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }

  @ViewBuilder private func paragraph(
    _ x: [Span], points: CGFloat? = nil, line: CGFloat? = nil,
    heading: Bool = false, muted: Bool = false, bold: Bool = false
  ) -> some View {
    let text = styled(x, points ?? pt(Read.size), heading, muted, bold)
    let urls = x.compactMap { $0.h == true ? nil : $0.u }
    let view = text.lineHeight(.exact(points: line ?? pt(Read.line)))
      .fixedSize(horizontal: false, vertical: true)
    let rendered = Group {
      if x.contains(where: { $0.c == true }) {
        view.textRenderer(
          CodeBackground(color: look.paint("hover"), radius: pt(P.inlineRadius), y: pt(P.inlineY)))
      } else {
        view
      }
    }
    if urls.isEmpty {
      rendered
    } else {
      rendered.contextMenu {
        ForEach(Array(Set(urls)).sorted(), id: \.self) { url in
          Button {
            UIPasteboard.general.string = url
          } label: {
            Label(T("复制地址") + (urls.count > 1 ? " " + url : ""), systemImage: "doc.on.doc")
          }
        }
      }
    }
  }

  private func styled(
    _ spans: [Span], _ points: CGFloat, _ heading: Bool, _ muted: Bool, _ bold: Bool
  ) -> Text {
    var output = Text(verbatim: "")
    var run = AttributedString()
    for span in spans {
      let heavy = heading || bold || span.b == true
      let code = span.c == true
      var string = AttributedString((span.h == true ? " " : "") + span.s)
      let url =
        span.u.flatMap(URL.init(string:))
        ?? span.f.flatMap { path in
          files.firstIndex(of: path).flatMap { URL(string: "shoal-file://open/\($0)") }
        }
      if let url {
        string.link = url
        if span.h != true { string.underlineStyle = .single }
      }
      var face: Font
      if code {
        face = .system(
          size: points * P.inline, weight: heavy ? .semibold : .regular, design: .monospaced)
      } else if span.h == true {
        face = .system(size: pt(P.host))
      } else if heading {
        face = .system(size: points, weight: .semibold)
      } else {
        face = Font(replyFont(points, heavy, reading: reading, narrow: narrow))
      }
      string.font = span.i == true ? face.italic() : face
      if span.d == true { string.strikethroughStyle = .single }
      string.foregroundColor =
        span.h == true || muted || span.d == true
        ? faint
        : url != nil ? look.accent : quoted ? look.soft : look.ink
      if code {
        let fragment = Text(string)
        let pad = Text(verbatim: "\u{2002}").font(.system(size: pt(P.inlineX) * 2))
        let marked = Text("\(pad)\(fragment)\(pad)").customAttribute(CodeMark())
        output = Text("\(output)\(Text(run))\(marked)")
        run = AttributedString()
      } else {
        run.append(string)
      }
    }
    return Text("\(output)\(Text(run))")
  }
}

func replyFont(_ points: CGFloat, _ bold: Bool, reading: String, narrow: Bool) -> UIFont {
  let name =
    reading == "serif"
    ? (bold ? "ShoalSerif-SemiBold" : "ShoalSerif-Regular")
    : (bold ? "PingFangSC-Semibold" : "PingFangSC-Regular")
  let ui =
    (reading == "system" ? nil : UIFont(name: name, size: points))
    ?? UIFont.systemFont(ofSize: points, weight: bold ? .semibold : .regular)
  guard narrow else { return ui }
  let desc = ui.fontDescriptor.addingAttributes([
    .featureSettings: [
      [kCTFontOpenTypeFeatureTag: "pwid", kCTFontOpenTypeFeatureValue: 1]
    ]
  ])
  return UIFont(descriptor: desc, size: points)
}

private struct CodeMark: TextAttribute {}
private struct CodeBackground: TextRenderer {
  let color: Color, radius: CGFloat, y: CGFloat
  func draw(layout: Text.Layout, in context: inout GraphicsContext) {
    for line in layout {
      var rect = CGRect.null
      func fill() {
        if !rect.isNull {
          context.fill(
            Path(roundedRect: rect.insetBy(dx: 0, dy: -y), cornerRadius: radius),
            with: .color(color))
          rect = .null
        }
      }
      for run in line {
        if run[CodeMark.self] != nil {
          rect = rect.union(run.typographicBounds.rect)
        } else {
          fill()
        }
      }
      fill()
      context.draw(line)
    }
  }
}

// 短列按内容收窄，剩下的列均分可用宽度，分隔线跨过整行。
private struct Columns: Layout {
  let count: Int, minimum: CGFloat
  struct Cache { var ideal: [CGFloat] }
  func makeCache(subviews: Subviews) -> Cache {
    var ideal = Array(repeating: CGFloat.zero, count: count)
    for i in subviews.indices where i % (count + 1) < count {
      let col = i % (count + 1)
      ideal[col] = max(ideal[col], ceil(subviews[i].sizeThatFits(.unspecified).width))
    }
    return Cache(ideal: ideal)
  }
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache) -> CGSize {
    let ideal = cache.ideal.reduce(0, +)
    let available = proposal.width ?? ideal
    let width = min(available, max(ideal, available * 0.6))
    return CGSize(width: width, height: layout(width, nil, subviews, cache))
  }
  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout Cache
  ) {
    _ = layout(bounds.width, bounds.origin, subviews, cache)
  }
  private func layout(_ width: CGFloat, _ origin: CGPoint?, _ views: Subviews, _ cache: Cache)
    -> CGFloat
  {
    var widths = cache.ideal
    let ideal = widths.reduce(0, +)
    var left = width
    for (i, j) in widths.indices.sorted(by: { widths[$0] < widths[$1] }).enumerated() {
      let share = max(0, left / CGFloat(count - i))
      if ideal <= width {
        widths[j] += (width - ideal) / CGFloat(count)
      } else {
        widths[j] = i == count - 1 ? share : min(share, max(minimum, widths[j]))
      }
      left -= widths[j]
    }
    var x: CGFloat = 0
    var y: CGFloat = 0
    var height: CGFloat = 0
    for i in views.indices {
      let col = i % (count + 1)
      let rule = col == count
      if rule {
        y += height
        x = 0
        height = 0
      }
      let proposal = ProposedViewSize(width: rule ? width : widths[col], height: nil)
      if let origin {
        views[i].place(at: CGPoint(x: origin.x + x, y: origin.y + y), proposal: proposal)
      }
      if rule {
        y += 1
      } else {
        height = max(height, views[i].sizeThatFits(proposal).height)
        x += widths[col]
      }
    }
    return y
  }
}

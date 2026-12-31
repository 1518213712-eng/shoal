import SwiftUI

struct SearchExcerpt {
  let plain, before, match, after: String
  init(_ raw: String, _ query: String) {
    let text = raw
      .replacingOccurrences(of: #"(?m)^\s*(?:```|~~~).*$"#, with: " ", options:.regularExpression)
      .replacingOccurrences(of: #"!?\[([^\]]*)\]\([^)]*\)"#, with: "$1", options:.regularExpression)
      .replacingOccurrences(of: #"(?m)^\s*(?:#{1,6}|>|[-+*]|\d+\.)\s+"#, with: " ", options:.regularExpression)
      .replacingOccurrences(of: #":?-{3,}:?|[|`*~]|__"#, with:" ", options:.regularExpression)
      .split(whereSeparator: { $0.isWhitespace }).joined(separator:" ")
    plain = text
    guard !query.isEmpty, let range = text.range(of:query, options:.caseInsensitive) else {
      before = ""; match = ""; after = text
      return
    }
    let lead = text[..<range.lowerBound]
    before = (lead.count > 5 ? "…" : "") + String(lead.suffix(5))
    match = String(text[range])
    after = String(text[range.upperBound...])
  }
  func highlighted(_ color: Color, large: Bool) -> Text {
    let prefix = large && !match.isEmpty ? "" : before
    let hit = Text(match).foregroundColor(color).bold().underline()
    return Text("\(prefix)\(hit)\(after)")
  }
}

/** 搜说过的话：停一下再问电脑，等的时候旧结果还在，电脑答了才说没有。 */
@MainActor @Observable final class Finder {
  typealias Hits = [SearchResults.Hit]
  enum Note { case searching, nothing, failed }
  var query = ""
  private(set) var hits = Hits()
  private(set) var pending = false
  private(set) var failed = false
  @ObservationIgnored private var asked = ""
  @ObservationIgnored private var turn = 0
  @ObservationIgnored private var task: Task<Void, Never>?
  @ObservationIgnored private let pause: Duration
  init(pause: Duration = .milliseconds(250)) { self.pause = pause }
  var key: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
  /** 列表底下那句话。found：眼下有没有能列出来的。 */
  func note(found: Bool) -> Note? { pending ? .searching : failed ? .failed : found ? nil : .nothing }
  /** 字变了就叫一次。now 是按了键盘上的搜索，不用再等。answer 收到空的是没问成。 */
  func look(now: Bool = false, ask: @escaping (String, @escaping (Hits?) -> Void) -> Void) {
    guard now || key != asked else { return }
    asked = key
    turn += 1
    task?.cancel()
    failed = false
    pending = !key.isEmpty
    guard pending else { return hits = [] }
    let q = key, mine = turn
    task = Task {
      if !now { try? await Task.sleep(for: pause) }
      guard !Task.isCancelled else { return }
      ask(q) { [weak self] found in
        guard let self, self.turn == mine else { return }
        self.pending = false
        self.failed = found == nil
        self.hits = found ?? []
      }
    }
  }
}

struct Sidebar: View {
  @Bindable var p: Pocket
  let insets: EdgeInsets
  @Environment(\.look) var l
  @Environment(\.dynamicTypeSize) var size
  @Environment(\.accessibilityReduceMotion) private var calm
  @State private var finder = Finder()
  @State private var search = false
  @FocusState private var typing: Bool
  @State private var all = true
  @State private var showAllTalks = false
  @State private var expanded = false
  @State private var moreJobs = false
  @Namespace var ns
  var body: some View {
    VStack(spacing: 7) {
      ScrollView {
        VStack(alignment: .leading, spacing: 6) {
          let top =
            size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading))
            : AnyLayout(HStackLayout(spacing: 4))
          top {
            Button {
              p.m.panel = .computer
            } label: {
              HStack {
                Thumbnail(m: p.m).frame(width: 36, height: 26).clipShape(.rect(cornerRadius: 6))
                VStack(alignment: .leading, spacing: 3) {
                  Text(p.m.snap.mac).font(.headline).fixedSize(horizontal: false, vertical: true)
                  Text(connection(p.m)).font(.footnote).foregroundStyle(l.soft)
                }.fixedSize(horizontal: false, vertical: true)
              }
            }.layoutPriority(1).accessibilityIdentifier("computer")
            HStack(spacing: 4) {
              Spacer(minLength: 2)
              Button {
                p.m.settings.appearance = l.night ? "light" : "dark"
              } label: {
                DeskIcon(l.night ? "sun" : "moon").frame(width: 44, height: 44)
              }.accessibilityLabel(T(l.night ? "浅色" : "深色"))
              Button {
                unfold(calm) { search.toggle() }
              } label: {
                DeskIcon("search").frame(width: 44, height: 44)
              }.accessibilityLabel(T("搜索")).accessibilityIdentifier("search")
            }
          }.padding(.leading, 8)
          if let a = p.m.snap.asks.first { ApprovalLink(m:p.m,ask:a) { p.approve(a) } }
          if search {
            HStack(spacing: 0) {
              TextField(T("搜索说过的话"), text: $finder.query).focused($typing).submitLabel(.search)
                .frame(minHeight: 44).accessibilityIdentifier("searchField")
                .onSubmit { finder.look(now: true, ask: ask) }
              if !finder.query.isEmpty {
                Button {
                  finder.query = ""
                  typing = true
                } label: {
                  DeskIcon("close", size: 14).foregroundStyle(l.soft).frame(width: 44, height: 44)
                }.accessibilityLabel(T("清除")).accessibilityIdentifier("searchClear")
              }
            }.padding(.leading, 10).background(l.paint("sunk"), in: .rect(cornerRadius: 11))
              .onChange(of: finder.query) { finder.look(ask: ask) }
              .onAppear { typing = true }.transition(.unfold)
          }
          if let desk = p.desk {
            if !search {
              caption("项目")
              Button {
                all = true
              } label: {
                HStack {
                  DeskIcon("all")
                  Text(T("全部"))
                  Spacer()
                }.padding(.horizontal, 8).frame(minHeight: 44).background(all ? l.paint("hover") : .clear, in: .rect(cornerRadius: 11))
              }
              let projects = desk.projects.sorted { a, b in
                if (a.pinned == true) != (b.pinned == true) { return a.pinned == true }
                return (a.at ?? latest(a, desk)) > (b.at ?? latest(b, desk))
              }
              ForEach(projects.prefix(expanded ? projects.count : 4), id: \.id) { project in
                Button {
                  all = false
                  p.open(project: project.id)
                } label: {
                  HStack {
                    if let face = desk.members.first(where: { $0.id == project.boss })?.face {
                      FaceIcon(face: face, size: 18)
                    }
                    Text(project.name)
                    Spacer()
                  }.padding(.horizontal, 8).frame(minHeight: 44)
                    .background(
                      (p.home || !all) && project.id == p.currentProject?.id ? l.paint("hover") : .clear,
                      in: .rect(cornerRadius: 11))
                }.accessibilityIdentifier("project").transition(.unfold)
              }
              if projects.count > 4 {
                Button(
                  expanded
                    ? T("收起")
                    : T("还有 {n} 个").replacingOccurrences(
                      of: "{n}", with: String(projects.count - 4))
                ) { unfold(calm) { expanded.toggle() } }.font(.footnote).frame(minHeight: 44)
              }
              Rule()
            }
            let talks = desk.talks.filter { t in
              guard t.gone == nil else { return false }
              if searching {
                return t.title.localizedCaseInsensitiveContains(finder.key) || finder.hits.contains { $0.talk == t.id }
              }
              return all || t.project == p.currentProject?.id
            }.sorted { a, b in rank(a) == rank(b) ? a.since > b.since : rank(a) < rank(b) }
            let note = searching ? finder.note(found: !talks.isEmpty || !finder.hits.isEmpty) : talks.isEmpty ? .nothing : nil
            HStack(alignment: .center) {
              caption("对话").padding(.bottom, 6)
              Text(String(talks.count)).font(.footnote).monospacedDigit().foregroundStyle(l.soft)
              // 等的时候写在这一行，底下的旧结果不会被顶来顶去
              if note == .searching && !size.isAccessibilitySize { Text("· " + T("正在搜索")).font(.footnote).foregroundStyle(l.soft).accessibilityIdentifier("searching") }
              Spacer()
              Button {
                p.select(nil)
              } label: {
                DeskIcon("plus").frame(width: 44, height: 44)
              }.accessibilityLabel(T("新对话"))
            }
            if let note, note != .searching || size.isAccessibilitySize {
              Text(T(note == .searching ? "正在搜索" : note == .failed ? "电脑没有完成操作" : "没有找到对话")).foregroundStyle(l.soft).padding(.leading, 34)
                .accessibilityIdentifier("searchNote")
            }
            ForEach(talks.prefix(showAllTalks || search ? talks.count : 6), id: \.id) { t in row(t).transition(.unfold) }
            if searching {
              ForEach(finder.hits.indices, id: \.self) { i in
                let hit = finder.hits[i]
                let excerpt = SearchExcerpt(hit.text, finder.key)
                let title = talks.first { $0.id == hit.talk }?.title ?? ""
                if excerpt.plain != SearchExcerpt(title, finder.key).plain {
                  Button { p.select(hit.talk, result: hit) } label: {
                    VStack(alignment: .leading, spacing: 3) {
                      Text(desk.members.name(hit.who) + " · " + moment(hit.at)).font(.caption).foregroundStyle(l.soft)
                      excerpt.highlighted(l.accent, large:size.isAccessibilitySize).font(.footnote).lineLimit(2)
                    }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                  }
                }
              }
            }
            if talks.count > 6 && !search {
              Button(showAllTalks ? T("收起") : T("还有 {n} 段").replacingOccurrences(of: "{n}", with: String(talks.count - 6))) {
                unfold(calm) { showAllTalks.toggle() }
              }.font(.footnote).frame(minHeight: 44)
            }
          } else {
            if p.m.snap.talks.isEmpty { Text(T("没有找到对话")).foregroundStyle(l.soft).padding(.leading, 26) }
            ForEach(p.m.snap.talks) { talk in
              Button {
                p.select(talk.id)
              } label: {
                HStack {
                  DeskIcon("chat")
                  Text(talk.title)
                }.frame(minHeight: 44)
              }.accessibilityIdentifier("talk")
            }
          }
        }.padding(.horizontal, 10)
        if size.isAccessibilitySize { footer }
      }.scrollIndicators(.hidden).scrollDismissesKeyboard(.immediately)
        .onChange(of: p.page) { if p.page != -1 { typing = false } }
      if !size.isAccessibilitySize { footer }
    }.padding(.vertical, 8).pane()
      .padding(.top, insets.top).padding(.bottom, max(0, insets.bottom - 8))
  }
  private func badges(_ rows: [Desktop.Member], _ count: Int) -> some View {
    HStack(spacing: 8) {
      ForEach(rows.prefix(count), id: \.id) { Fuel(member: $0) }
    }.fixedSize()
  }
  private var searching: Bool { search && !finder.key.isEmpty }
  private func ask(_ q: String, _ answer: @escaping (Finder.Hits?) -> Void) {
    guard p.m.demo == nil else { return answer([]) }
    p.m.client.desk.request(Methods.find, .init(q: q)) { answer(try? $0.get().hits) }
  }
  private func caption(_ text: String) -> some View {
    Text(T(text)).font(.footnote.weight(.medium)).foregroundStyle(l.soft).padding(.leading, 9)
      .padding(.top, 6)
  }
  private func row(_ t: DeskTalk) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Button {
        // 长按、左滑已经弹了菜单，这次抬手不算点
        guard !p.board.active else { return }
        p.select(t.id, result: searching ? finder.hits.first { $0.talk == t.id } : nil)
      } label: {
        HStack(alignment: .top, spacing: 8) {
          FaceIcon(face: t.face, size: 17, busy: t.state == .work)
          VStack(alignment: .leading, spacing: 4) {
            if searching {
              SearchExcerpt(t.title, finder.key).highlighted(l.accent, large:size.isAccessibilitySize).font(.subheadline).lineLimit(2)
            } else {
              Text(t.title).font(.subheadline).fixedSize(horizontal: false, vertical: true)
            }
            if t.state == .cut || t.waiting {
              Text(t.waiting ? (t.wait?.label ?? T("等待额度恢复")) : (t.why?.label ?? t.now ?? T("断了")))
                .font(.footnote).foregroundStyle(l.paint("amber"))
            }
            TimelineView(.periodic(from: .now, by: 1)) { time in
              Text(
                t.boss + " · " + T("总控")
                  + (t.state == .work
                    ? " · " + stamp(time.date.timeIntervalSince1970 * 1000 - (t.from ?? t.since)) : "")
              )
              .font(.footnote).monospacedDigit().foregroundStyle(l.soft)
            }
          }
          Spacer(minLength: 1)
          if t.state == .work { Activity() }
          if t.state == .ask || p.m.snap.asks.contains(where: { $0.talk == t.id }) { Fin().fill(l.paint("amber")).frame(width: 12, height: 10) }
        }.padding(9).frame(minHeight: 44).chosen(t.id == p.talk?.id, ns)
      }.accessibilityIdentifier("talk")
        .simultaneousGesture(
          DragGesture(minimumDistance: 25).onChanged { g in
            if !p.board.active && g.translation.width < -40 && abs(g.translation.height) < abs(g.translation.width) {
              show(t)
            }
          }
        )
        .simultaneousGesture(LongPressGesture().onEnded { _ in show(t) })
        .accessibilityAction(named: T("更多操作")) { show(t) }
      if !searching && t.id == p.talk?.id && !t.jobs.isEmpty {
        let rows = p.jobs
        let total = max(rows.count, t.jobs.count + (t.more ?? 0))
        VStack(alignment: .leading, spacing: 7) {
          Kin(jobs: t.jobs)
          Text(t.totals.summary).font(.footnote).foregroundStyle(l.soft)
          ForEach(rows.prefix(moreJobs ? rows.count : 4), id: \.id) { j in
            Button {
              p.job = j
            } label: {
              HStack(alignment: .top) {
                FaceIcon(face: j.face, size: 15, busy: j.running)
                VStack(alignment: .leading, spacing: 4) {
                  Text(j.title).font(.footnote)
                  if let label = j.status { Text(label).font(.caption).foregroundStyle(j.state == .cut || j.hold != nil ? l.paint("amber") : l.soft) }
                  Text(
                    [j.name, p.desk?.members.model(j.model, j.who), j.effort?.title].compactMap { $0 }.joined(separator: " · ")
                  ).font(.caption)
                    .foregroundStyle(l.soft)
                }
                Spacer(minLength: 2)
                if j.running { Activity() }
              }.frame(minHeight: 44)
            }.transition(.unfold)
          }
          if total > 4 {
            Button(
              moreJobs
                ? T("收起")
                : T("还有 {n} 件").replacingOccurrences(of: "{n}", with: String(total - 4))
            ) { unfold(calm) { moreJobs.toggle() } }.font(.footnote).frame(minHeight: 44)
          }
        }.clipped().onChange(of: t.id) { moreJobs = false }.padding(.vertical, 8).padding(.leading, 14).padding(.trailing, 8)
          .overlay(alignment: .leading) {
            Canvas { c, s in
              for y in stride(from: 0.0, to: s.height, by: 6) {
                c.fill(Path(CGRect(x: 0, y: y, width: 3, height: 3)), with: .color(l.paint("rail")))
              }
            }.frame(width: 3)
          }.padding(.leading, 16)
      }
    }
  }
  private var footer: some View {
    VStack(spacing: 5) {
      l.paint("line").frame(height: 1)
      if let desk = p.desk {
        Button { p.m.panel = .quota } label: {
          HStack(spacing: 6) {
            Text(T("额度")).font(.footnote).fixedSize()
            if !size.isAccessibilitySize {
              let rows = QuotaBoard(desk.members).subs.filter { $0.remaining != nil }
              ViewThatFits(in: .horizontal) {
                badges(rows, 3)
                badges(rows, 2)
                badges(rows, 1)
                Color.clear.frame(width: 0, height: 0)
              }
              Spacer(minLength: 0)
            } else { Spacer(minLength: 0) }
            DeskIcon("right")
          }.padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
        }.accessibilityIdentifier("quota")
        Rule()
      }
      Group {
        if size.isAccessibilitySize { VStack { entries } }
        else {
          // 平分四格时长的那个词会被断开，先按字宽排，实在放不下才折行
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) { entries }.lineLimit(1)
            HStack(spacing: 0) { entries }
          }
        }
      }.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { p.entries = $0 }
    }
  }
  @ViewBuilder private var entries: some View {
    entry(.computer, "电脑", "display")
    if p.m.snap.can.contains(.tray) { entry(.shelf, "中转站", "tray", p.m.client.shelf.badge) }
    if p.m.snap.can.contains(.notify) { entry(.notice, "提醒", "bell") }
    entry(.settings, "设置", "gear")
  }
  private func latest(_ project: Desktop.Project, _ desk: Desktop) -> Double {
    desk.talks.filter { $0.project == project.id }.map(\.since).max() ?? 0
  }
  private func rank(_ t: DeskTalk) -> Int { t.state == .ask ? 0 : t.state == .work ? 1 : 2 }
  private func show(_ t: DeskTalk) {
    p.board.heading = t.title
    p.board.open("talk", p.actions(t))
  }
  private func entry(_ panel: Panel, _ key: String, _ icon: String, _ badge: String = "") -> some View {
    Button {
      p.m.panel = panel
    } label: {
      VStack {
        DeskIcon(icon).overlay(alignment: .topTrailing) {
          if !badge.isEmpty {
            Text(badge).font(.caption2.bold()).monospacedDigit().fixedSize().foregroundStyle(l.onMain).padding(.horizontal, 5)
              .frame(minWidth: 17, minHeight: 17).background(l.main, in: .capsule).alignmentGuide(.trailing) { $0[.leading] + 8 }.offset(y: -7)
          }
        }
        Text(T(key)).font(.footnote).fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, minHeight: 44)
    }.accessibilityIdentifier(panel == .computer ? "computerEntry" : panel.rawValue).accessibilityValue(badge)
  }
}

/** 没在看画面时不猜传输方式。 */
@MainActor func detour(_ m: AppModel) -> String? {
  if m.live, m.snap.link == .direct { return T("画面和操作直接在两台设备之间传送。") }
  guard m.live, m.snap.link == .relay, let route = m.snap.route, route.link == .relay else { return nil }
  if route.near { return T("手机和电脑在同一个网络。在电脑的「连接」页打开「在这个 Wi‑Fi 里随时能连」，下次连接会更快。") }
  switch route.why {
  case .failed: return T("两边的网络不让直接连，先走中转，会一直自己再试。")
  case .lost: return T("直连断开了，先走中转，正在自己接回来。")
  default: return T("先走中转，正在试着直连。")
  }
}
@MainActor func connection(_ m: AppModel) -> String {
  // 没在看画面时本来就没有画面那条线，连着就是连着
  guard m.live else { return m.hush?.text ?? T("已连接") }
  guard let link = m.snap.link else { return T("已连接") + (m.snap.rtt.map { " · \($0) ms" } ?? "") }
  return L(link == .direct ? "live.direct" : "live.relay")
    + (m.snap.rtt.map { " · \($0) ms" } ?? "")
}

import SwiftUI

struct Sidebar: View {
  @Bindable var p: Pocket
  let insets: EdgeInsets
  @Environment(\.look) var l
  @Environment(\.dynamicTypeSize) var size
  @State private var query = ""
  @State private var search = false
  @State private var hits = [SearchResults.Hit]()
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
                search.toggle()
              } label: {
                DeskIcon("search").frame(width: 44, height: 44)
              }.accessibilityLabel(T("搜索"))
            }
          }.padding(.leading, 8)
          if search {
            TextField(T("搜索说过的话"), text: $query).padding(10).background(
              l.paint("sunk"), in: .rect(cornerRadius: 11)
            )
            .submitLabel(.search).onChange(of: query) {
              let q = query
              hits = []
              if !q.isEmpty {
                p.perform(Methods.find, .init(q: q)) { r in
                  if q == query { hits = r.hits }
                }
              }
            }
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
                  p.project = project.id
                } label: {
                  HStack {
                    if let face = desk.members.first(where: { $0.id == project.boss })?.face {
                      FaceIcon(face: face, size: 18)
                    }
                    Text(project.name)
                    Spacer()
                  }.padding(.horizontal, 8).frame(minHeight: 44)
                    .background(
                      !all && project.id == p.currentProject?.id ? l.paint("hover") : .clear,
                      in: .rect(cornerRadius: 11))
                }
              }
              if projects.count > 4 {
                Button(
                  expanded
                    ? T("收起")
                    : T("还有 {n} 个").replacingOccurrences(
                      of: "{n}", with: String(projects.count - 4))
                ) { expanded.toggle() }.font(.footnote).frame(minHeight: 44)
              }
              Rule()
            }
            let talks = desk.talks.filter { t in
              guard t.gone == nil else { return false }
              if search && !query.isEmpty {
                return t.title.localizedCaseInsensitiveContains(query) || hits.contains { $0.talk == t.id }
              }
              return all || t.project == p.currentProject?.id
            }.sorted { a, b in rank(a) == rank(b) ? a.since > b.since : rank(a) < rank(b) }
            HStack(alignment: .center) {
              caption("对话").padding(.bottom, 6)
              Text(String(talks.count)).font(.footnote).monospacedDigit().foregroundStyle(l.soft)
              Spacer()
              Button {
                p.select(nil)
              } label: {
                DeskIcon("plus").frame(width: 44, height: 44)
              }.accessibilityLabel(T("新对话"))
            }
            if talks.isEmpty { Text(T("没有找到对话")).foregroundStyle(l.soft).padding(.leading, 34) }
            ForEach(talks.prefix(showAllTalks || search ? talks.count : 6), id: \.id) { t in row(t) }
            if search && !query.isEmpty {
              ForEach(hits.indices, id: \.self) { i in
                let hit = hits[i]
                Button { p.select(hit.talk, result: hit) } label: {
                  VStack(alignment: .leading, spacing: 3) {
                    Text(desk.members.name(hit.who) + " · " + moment(hit.at)).font(.caption).foregroundStyle(l.soft)
                    Text(hit.text).font(.footnote)
                  }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
              }
            }
            if talks.count > 6 && !search {
              Button(showAllTalks ? T("收起") : T("还有 {n} 段").replacingOccurrences(of: "{n}", with: String(talks.count - 6))) {
                showAllTalks.toggle()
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
          if !p.m.snap.asks.isEmpty {
            Button {
              p.page = 0
              if let a = p.m.snap.asks.first { p.m.goTo(a) }
            } label: {
              HStack {
                Fin().fill(l.paint("amber")).frame(width: 16, height: 13)
                Text(T("等你的") + " · \(p.m.snap.asks.count)")
              }.frame(minHeight: 44)
            }
          }
        }.padding(.horizontal, 10)
        if size.isAccessibilitySize { footer }
      }.scrollIndicators(.hidden)
      if !size.isAccessibilitySize { footer }
    }.padding(.vertical, 8).pane()
      .padding(.top, insets.top).padding(.bottom, max(0, insets.bottom - 8))
  }
  private func caption(_ text: String) -> some View {
    Text(T(text)).font(.footnote.weight(.medium)).foregroundStyle(l.soft).padding(.leading, 9)
      .padding(.top, 6)
  }
  private func row(_ t: DeskTalk) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Button {
        p.select(t.id, result: search ? hits.first { $0.talk == t.id } : nil)
      } label: {
        HStack(alignment: .top, spacing: 8) {
          FaceIcon(face: t.face, size: 17)
          VStack(alignment: .leading, spacing: 4) {
            Text(t.title).font(.subheadline).fixedSize(horizontal: false, vertical: true)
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
          if t.state == .ask { Fin().fill(l.paint("amber")).frame(width: 12, height: 10) }
        }.padding(9).frame(minHeight: 44).chosen(t.id == p.talk?.id, ns)
      }.accessibilityIdentifier("talk")
        .simultaneousGesture(
          DragGesture(minimumDistance: 25).onEnded { g in
            if g.translation.width < -40 && abs(g.translation.height) < abs(g.translation.width) {
              show(t)
            }
          }
        )
        .simultaneousGesture(LongPressGesture().onEnded { _ in show(t) })
      if t.id == p.talk?.id && !t.jobs.isEmpty {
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
                FaceIcon(face: j.face, size: 15)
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
            }
          }
          if total > 4 {
            Button(
              moreJobs
                ? T("收起")
                : T("还有 {n} 件").replacingOccurrences(of: "{n}", with: String(total - 4))
            ) { moreJobs.toggle() }.font(.footnote).frame(minHeight: 44)
          }
        }.onChange(of: t.id) { moreJobs = false }.padding(.vertical, 8).padding(.leading, 14).padding(.trailing, 8)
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
      if !size.isAccessibilitySize,
        let members = p.desk?.members.filter({ $0.wins?.isEmpty == false }),
        !members.isEmpty
      {
        HStack {
          Text(T("额度")).font(.footnote).fixedSize()
          LazyVGrid(
            columns: Array(repeating: GridItem(.flexible(minimum: 54), spacing: 4), count: 3),
            spacing: 7
          ) {
            ForEach(members, id: \.id) { m in Fuel(member: m) }
          }
        }.padding(.horizontal, 12).padding(.top, 5)
      }
      Rule()
      let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout())
      layout {
        entry(.computer, "电脑", "display")
        if p.m.snap.can.contains(.tray) { entry(.shelf, "中转站", "tray", p.m.client.shelf.badge) }
        if p.m.snap.can.contains(.notify) { entry(.notice, "提醒", "bell") }
        entry(.settings, "设置", "gear")
      }.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { p.entries = $0 }
    }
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

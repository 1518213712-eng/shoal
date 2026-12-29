import SwiftUI

/** 总览上要摆的都从桌面算出来，不碰界面。 */
struct Digest {
  let asking: [DeskTalk], working: [DeskTalk], recent: [DeskTalk], members: [Desktop.Member]
  var total: Int { asking.count + working.count + recent.count }
  init(_ project: String, in desk: Desktop) {
    let talks = desk.talks.filter { $0.project == project && $0.gone == nil }.sorted { $0.since > $1.since }
    // 派出去的活在等人，这一段也算在等你。
    let wants = { (t: DeskTalk) in t.state == .ask || t.state == .work && t.totals.ask > 0 }
    asking = talks.filter(wants)
    working = talks.filter { $0.state == .work && !wants($0) }
    recent = talks.filter { $0.state != .work && !wants($0) }
    let used = Set(talks.flatMap { [$0.who] + $0.jobs.map(\.who) })
    members = desk.members.filter { used.contains($0.id) && $0.wins?.isEmpty == false }
  }
  /** 是零的不写。 */
  var summary: String {
    [(total, "{n} 段对话"), (working.count, "{n} 段在做"), (asking.count, "{n} 段等你")]
      .compactMap { $0.0 > 0 ? counted($0.1, $0.0) : nil }.joined(separator: " · ")
  }
  static let most = 8
}
extension Desktop.Member.Win.Period {
  var label: String {
    switch self {
    case .two: T("2 小时")
    case .five: T("5 小时")
    case .day: T("每天")
    case .week: T("每周")
    case .month: T("每月")
    }
  }
}

struct Overview: View {
  let p: Pocket, desk: Desktop, project: Desktop.Project
  @State private var all = false
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    let digest = Digest(project.id, in: desk)
    ScrollView {
      VStack(alignment: .leading, spacing: 26) {
        VStack(alignment: .leading, spacing: 5) {
          Headline(text: project.name).accessibilityIdentifier("overview")
          if digest.total > 0 {
            Text(digest.summary).font(.footnote).monospacedDigit().foregroundStyle(look.soft).accessibilityIdentifier("summary")
          }
        }
        // 在这个项目里新开、却没发出去的那句，回到总览也看得见。
        if !p.outgoing.isEmpty { VStack(spacing: 12) { ForEach(p.outgoing) { Leaving(p: p, one: $0) } } }
        if let blocker = desk.blocker {
          VStack(alignment: .leading, spacing: 6) {
            Text(blocker.0).font(.headline)
            Text(blocker.1).foregroundStyle(look.soft)
          }.fixedSize(horizontal: false, vertical: true)
        } else if digest.total == 0 {
          VStack(alignment: .leading, spacing: 6) {
            Text(T("还没有对话")).font(.headline)
            Text(T("在下面写下要做的事，就会在这个项目里开始第一段。")).foregroundStyle(look.soft)
          }.fixedSize(horizontal: false, vertical: true).accessibilityElement(children: .combine).accessibilityIdentifier("empty")
        }
        if !digest.asking.isEmpty {
          section("等你点头的") { ForEach(digest.asking, id: \.id) { row($0, .asking) } }
        }
        if !digest.working.isEmpty {
          section("正在做的") { ForEach(digest.working, id: \.id) { row($0, .working) } }
        }
        if !digest.recent.isEmpty {
          section("最近的对话") {
            ForEach(all ? digest.recent : Array(digest.recent.prefix(Digest.most)), id: \.id) { row($0, .recent) }
            if digest.recent.count > Digest.most {
              Button(all ? T("收起") : counted("更早的 {n} 段", digest.recent.count - Digest.most)) { all.toggle() }
                .font(.footnote).foregroundStyle(look.accent).frame(minHeight: 44).accessibilityIdentifier("earlier")
            }
          }
        }
        if !digest.members.isEmpty {
          section("额度") { ForEach(digest.members, id: \.id) { fuel($0) } }
        }
      }.padding(.horizontal, 18).padding(.top, 32).padding(.bottom, 20)
        .frame(maxWidth: .infinity, alignment: .leading)
    }.scrollDismissesKeyboard(.interactively).scrollEdgeEffectStyle(.soft, for: .vertical).clipped()
      .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y > 0 } action: { _, value in p.scrolled = value }
      .onChange(of: project.id) { all = false }
  }
  private func section<Rows: View>(_ title: String, @ViewBuilder rows: () -> Rows) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(T(title)).font(.footnote.weight(.medium)).foregroundStyle(look.soft).accessibilityAddTraits(.isHeader)
      Rule()
      rows()
    }
  }
  private enum Kind { case asking, working, recent }
  private func row(_ talk: DeskTalk, _ kind: Kind) -> some View {
    Button { p.select(talk.id) } label: {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        FaceIcon(face: talk.face, size: 18, busy: talk.state == .work).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
        VStack(alignment: .leading, spacing: 3) {
          Text(talk.title).lineLimit(size.isAccessibilitySize ? nil : 2).multilineTextAlignment(.leading)
          let line = Text(status(talk, kind)).font(.footnote).foregroundStyle(tone(talk, kind))
          if size.isAccessibilitySize {
            line
            time(talk, kind)
          } else {
            line.lineLimit(2).multilineTextAlignment(.leading)
          }
        }
        Spacer(minLength: 6)
        if !size.isAccessibilitySize { time(talk, kind).fixedSize() }
      }.padding(.vertical, 8).frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
    }.accessibilityIdentifier("overviewTalk")
  }
  private func status(_ talk: DeskTalk, _ kind: Kind) -> String {
    switch kind {
    case .asking: return talk.state == .ask ? talk.now ?? T("等你点头") : T("等你点头")
    case .working:
      if let now = talk.now, !now.isEmpty { return now }
      let team = talk.jobs.filter(\.running)
      return team.isEmpty ? T("思考中") : counted("{n} 在做", team.count) + (team.first.map { " · " + $0.title } ?? "")
    case .recent:
      if talk.waiting { return talk.wait?.label ?? T("等待额度恢复") }
      if talk.state == .cut { return talk.why?.label ?? T("断了") }
      return talk.unread == true ? T("有新结果") : T("已完成")
    }
  }
  private func tone(_ talk: DeskTalk, _ kind: Kind) -> Color {
    if kind == .asking || kind == .recent && (talk.waiting || talk.state == .cut) { return look.paint("amber") }
    return kind == .recent && talk.unread == true ? look.accent : look.soft
  }
  private func time(_ talk: DeskTalk, _ kind: Kind) -> some View {
    TimelineView(.periodic(from: .now, by: kind == .recent ? 60 : 1)) { clock in
      let now = clock.date.timeIntervalSince1970 * 1000
      Text(kind == .recent ? Progress.ago(talk.since, now: now) : Progress.duration(talk.from ?? talk.since, now: now))
    }.font(.footnote).monospacedDigit().foregroundStyle(look.soft)
  }
  /** 几个窗口里剩得最少的那个最先用完，只说它。 */
  private func fuel(_ member: Desktop.Member) -> some View {
    let left = member.remaining ?? 0, win = member.wins?.min { $0.left < $1.left }
    let words = VStack(alignment: .leading, spacing: 3) {
      Text(member.name)
      if let win {
        Text([win.name.label, win.reset.map { phrase("{at} 恢复", ["at": moment($0)]) }].compactMap { $0 }.joined(separator: " · "))
          .font(.footnote).foregroundStyle(look.soft)
      }
    }
    let rest = Text(phrase("剩 {n}%", ["n": String(Int(left.rounded()))])).font(.footnote).monospacedDigit()
      .foregroundStyle(left < 15 ? look.paint("amber") : look.soft)
    return HStack(spacing: 10) {
      FaceIcon(face: member.face, size: 18)
      if size.isAccessibilitySize {
        VStack(alignment: .leading, spacing: 3) { words; rest }
        Spacer(minLength: 0)
      } else {
        words
        Spacer(minLength: 6)
        HStack(spacing: 3) {
          ForEach(0..<7, id: \.self) { i in
            Rectangle().fill(look.member(member.face)).frame(width: 3, height: 8).opacity(Double(i) < left * 7 / 100 ? 1 : 0.18)
          }
        }
        rest.frame(minWidth: 58, alignment: .trailing)
      }
    }.padding(.vertical, 6).frame(minHeight: 48).accessibilityElement(children: .combine)
  }
}

/** 对话页顶上的项目名，点一下回总览。 */
struct Crumb: View {
  let p: Pocket
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    if let project = p.currentProject {
      let words = HStack(spacing: 5) {
        DeskIcon("left", size: 11)
        Text(project.name).lineLimit(size.isAccessibilitySize ? nil : 1)
      }.font(.footnote.weight(.medium)).foregroundStyle(look.soft)
      Button { p.open(project: project.id) } label: {
        if size.isAccessibilitySize { words.frame(minHeight: 44) }
        else { words.padding(.horizontal, 10).frame(minHeight: 28).pane(10, small: true).frame(minHeight: 44) }
      }.accessibilityLabel(phrase("回到「{name}」的总览", ["name": project.name])).accessibilityIdentifier("crumb")
    }
  }
}

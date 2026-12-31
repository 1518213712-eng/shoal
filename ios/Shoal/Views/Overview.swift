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
          section("待确认") { ForEach(digest.asking, id: \.id) { row($0, .asking) } }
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
      if title == "额度" {
        Button { p.m.panel = .quota } label: {
          HStack { Text(T(title)); Spacer(); DeskIcon("right") }.frame(minHeight: 44).contentShape(Rectangle())
        }.foregroundStyle(look.accent).accessibilityIdentifier("overview-quota")
      } else {
        Text(T(title)).font(.footnote.weight(.medium)).foregroundStyle(look.soft).accessibilityAddTraits(.isHeader)
      }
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
    case .asking: return talk.state == .ask ? talk.now ?? T("待确认") : T("待确认")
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
    let rest = Text(member.quotaValue).font(.footnote).monospacedDigit()
      .foregroundStyle(left < 20 ? look.paint("amber") : look.soft)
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

func quotaPercent(_ n: Double) -> String {
  if n > 0 && n < 0.1 { return "<0.1%" }
  return String(format: "%.1f", min(100, max(0, n))).replacingOccurrences(of: ".0", with: "") + "%"
}
func quotaTime(_ ms: Double, now: Date = .now) -> String {
  let date = Date(timeIntervalSince1970: ms / 1000), calendar = Calendar.current
  let diff = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 0
  let en = Language.shared.code == "en"
  let f = DateFormatter()
  f.locale = Locale(identifier: en ? "en_US" : "zh_CN")
  switch diff {
  case 0, 1: f.dateFormat = "HH:mm"
  case 2...6: f.dateFormat = "EEE HH:mm"
  default: f.dateFormat = en ? "MMM d" : "M月d日"
  }
  let value = f.string(from: date)
  return diff == 1 ? phrase("明天 {at}", ["at": value]) : value
}
func tokenCount(_ n: Double, en: Bool = Language.shared.code == "en") -> String {
  let scale: Double = en ? (n >= 1e6 ? 1e6 : 1e3) : (n >= 1e8 ? 1e8 : 1e4)
  guard n >= scale else { return String(format: "%.0f", n) }
  let value = String(format: "%.1f", n/scale).replacingOccurrences(of: ".0", with: "")
  return en ? value + (scale == 1e6 ? "M" : "K") : phrase(scale == 1e8 ? "{n} 亿" : "{n} 万", ["n":value])
}
func staleReading(_ at: Double, latest: Double) -> Bool { at > 0 && latest - at >= 1800000 }
extension Desktop.Member.Win {
  var status: String { left <= 0 ? T("已用完") : quotaPercent(left) }
  func recovery(full: Bool = false) -> String {
    guard let reset, reset > 0 else { return "" }
    let at = quotaTime(reset)
    if full {
      let when = Language.shared.code == "en" && at.count == 5 && at.contains(":") ? "at " + at : at
      return phrase(guess == true ? "预计 {at} 恢复" : "{at} 恢复", ["at":when])
    }
    return guess == true ? phrase("预计 {at}", ["at":at]) : at
  }
  var period: String {
    switch name {
    case .day: T("今天的额度")
    case .week: T("本周的额度")
    case .month: T("本月的额度")
    case .two: T("2 小时内")
    case .five: T("5 小时内")
    }
  }
  func speech(_ who: String) -> String {
    let value = left <= 0 ? status : phrase("还剩 {value}", ["value": status])
    return [who, name.label + " " + value, recovery(full:true)].filter { !$0.isEmpty }.joined(separator: Language.shared.code == "en" ? ", " : "，")
  }
}
extension Desktop.Member {
  var readAt: Double { money?.at ?? quota?.at ?? 0 }
  var tight: Win? { wins?.min { $0.left < $1.left } }
  var quotaValue: String { tight?.status ?? "—" }
  var quotaSpeech: String { tight?.speech(name) ?? name + " · " + lack }
  var lack: String {
    if state == "login" || quota?.need == true { return T("请在电脑上重新登录") }
    if state == "checking" || refreshing == true { return T("正在刷新") }
    if !ready { return T("暂时用不了") }
    if let note = money?.note, !note.isEmpty { return note }
    if quota?.none == true { return kind == "api" ? T("不提供余额") : T("未开通套餐") }
    return kind == "api" ? T("未读到余额") : T("未读到额度")
  }
}
struct QuotaBoard {
  let subs, apis: [Desktop.Member]
  let days: [Double]
  init(_ members: [Desktop.Member]) {
    subs = members.filter { $0.kind != "api" && $0.state != "missing" }.sorted {
      $0.ready != $1.ready ? $0.ready : ($0.remaining ?? 101) < ($1.remaining ?? 101)
    }
    apis = members.filter { $0.kind == "api" }.sorted { ($0.money?.left ?? .infinity) < ($1.money?.left ?? .infinity) }
    let series = members.compactMap(\.days).filter { $0.count == 7 }
    days = series.isEmpty ? [] : (0..<7).map { i in series.reduce(0) { $0 + $1[i] } }
  }
  var rows: [Desktop.Member] { subs + apis }
  var latest: Double { rows.map(\.readAt).max() ?? 0 }
  var first: Desktop.Member? { subs.first { $0.ready && $0.tight != nil } }
  var enough: Bool { subs.allSatisfy { $0.ready && ($0.remaining ?? -1) >= 20 } }
  var summary: String {
    guard let first, let w = first.tight else { return T("暂无可用的订阅读数") }
    if enough { return T("各家额度都够用") }
    let key = w.left <= 0 ? "{name} {period}的额度用完了" : w.left < 20 ? "{name} {period}只剩 {value}" : "{name} {period}还剩 {value}"
    return phrase(key, ["name":first.name, "period":w.period.replacingOccurrences(of:"的额度",with:""), "value":w.status])
  }
}

// 用现有鱼种的截面生成静态像素，不启动游动时钟。
private struct QuotaFish: View, Equatable {
  let face: String, level: Double, color: Color
  var body: some View {
    Canvas { ctx, size in
      #if DEBUG && targetEnvironment(simulator)
      if ProcessInfo.processInfo.arguments.contains("-quotaProbe") { NSLog("QuotaFish.draw") }
      #endif
      let profile = Face.of(face).kind.profile
      let unit = size.width / 80
      for x in 0..<80 {
        let s = (Double(x) + 0.5) / 80
        for y in -22...22 {
          let shade = profile.shade(s, abs(Double(y))/80, profile.width(s), true)
          guard shade > 0 else { continue }
          let rect = CGRect(x: CGFloat(x)*unit, y: size.height/2 + CGFloat(y)*unit, width: unit*0.86, height: unit*0.86)
          ctx.fill(Path(rect), with: .color(color.opacity(s < level/100 ? shade : 0.22)))
        }
      }
    }.aspectRatio(1.72, contentMode: .fit).frame(maxWidth: 168).accessibilityHidden(true)
  }
}

@MainActor @Observable final class QuotaRefresh {
  private var pending = false
  private var submitted = Set<String>()
  private(set) var failed = false

  // 一轮结束后，其他设备发起的单家刷新不应再锁住整个页面。
  func sync(_ rows: [Desktop.Member]) {
    guard !pending else { return }
    submitted.formIntersection(rows.filter { $0.refreshing == true }.map(\.id))
  }

  func busy(_ rows: [Desktop.Member]) -> Bool {
    pending || rows.contains { $0.refreshing == true && submitted.contains($0.id) }
      || (!rows.isEmpty && rows.allSatisfy { $0.refreshing == true })
  }

  func run(_ rows: [Desktop.Member], send: (Methods.ItemID) async throws -> Void) async {
    guard !busy(rows) else { return }
    pending = true
    defer { pending = false }
    failed = false
    submitted.removeAll()
    var accepted = false
    for member in rows where member.refreshing != true {
      guard submitted.insert(member.id).inserted else { continue }
      do {
        try await send(.init(id:member.id))
        accepted = true
      } catch {
        // 一家没收到回执，仍要接着刷新其他成员。
        continue
      }
    }
    failed = !submitted.isEmpty && !accepted
  }
}

struct QuotaPage: View {
  let p: Pocket
  @Environment(\.look) var look
  @Environment(\.dynamicTypeSize) var size
  @State private var batch = QuotaRefresh()
  private func refresh() async {
    guard let desk = p.desk, desk.quota == true else { return }
    await batch.run(QuotaBoard(desk.members).rows) { arg in
      if p.demo != nil {
        try await Task.sleep(for: .milliseconds(90))
        guard let i = p.demo?.desk?.members.firstIndex(where: { $0.id == arg.id }) else { return }
        if arg.id == "openai" { p.demo?.desk?.members[i].wins?[1].left = 14 }
        let now = Date.now.timeIntervalSince1970*1000
        if p.demo?.desk?.members[i].kind == "api" { p.demo?.desk?.members[i].money?.at = now }
        else { p.demo?.desk?.members[i].quota?.at = now }
      } else {
        _ = try await p.m.client.desk.call(Methods.checkQuota, arg)
      }
    }
    batch.sync(QuotaBoard(p.desk?.members ?? []).rows)
  }
  var body: some View {
    if p.desk?.quota == true { page.refreshable { await refresh() } }
    else { page }
  }
  private var page: some View {
    let board = QuotaBoard(p.desk?.members ?? [])
    let busy = batch.busy(board.rows)
    return PageBody(title: T("额度"), back: true, done: { p.m.panel = nil }) {
      if p.desk?.quota == true {
        Button { Task { await refresh() } } label: {
          HStack {
            DeskIcon("refresh")
            if !size.isAccessibilitySize { Text(busy ? T("正在刷新") : T("刷新")) }
          }.frame(minWidth: 44, minHeight: 44)
        }.accessibilityLabel(busy ? T("正在刷新") : T("刷新")).accessibilityIdentifier("quota-refresh").disabled(busy || board.rows.isEmpty)
          .onChange(of: board.rows) { _, rows in batch.sync(rows) }
      }
    } content: {
      VStack(spacing: 4) {
        if let m = board.first, let level = m.remaining {
          QuotaFish(face:m.face, level:level, color:level < 20 ? look.paint("amber") : look.member(m.face)).equatable()
        }
        Text(board.summary).font(.headline)
        if !board.enough, let reset = board.first?.tight?.recovery(full:true), !reset.isEmpty {
          Text(reset).font(.subheadline).foregroundStyle(look.soft)
        }
      }.multilineTextAlignment(.center).frame(maxWidth:.infinity).fixedSize(horizontal:false, vertical:true)
      if board.latest > 0 {
        Text(phrase("{at} 读取", ["at":quotaTime(board.latest)])).font(.footnote).monospacedDigit().foregroundStyle(look.soft)
      }
      if busy && size.isAccessibilitySize { Text(T("正在刷新")).foregroundStyle(look.soft) }
      if batch.failed { Text(T("刷新失败，请检查电脑连接")).foregroundStyle(look.paint("amber")) }
      if !board.subs.isEmpty {
        Text(T("订阅")).font(.headline).accessibilityAddTraits(.isHeader)
        ForEach(board.subs, id: \.id) { card($0, latest: board.latest) }
      }
      if !board.apis.isEmpty {
        Text(T("API")).font(.headline).accessibilityAddTraits(.isHeader)
        ForEach(board.apis, id: \.id) { card($0, latest: board.latest) }
      }
      if let high = board.days.max() {
        Text(T("最近 7 天用量")).font(.headline)
        HStack(alignment: .bottom, spacing: 10) {
          ForEach(0..<7, id: \.self) { i in
            RoundedRectangle(cornerRadius: 3).fill(look.accent.opacity(i == 6 ? 1 : 0.55))
              .frame(height: 88 * board.days[i] / max(high, 1))
          }
        }.frame(height: 88, alignment: .bottom).accessibilityElement().accessibilityLabel(board.days.map { String(Int($0)) }.joined(separator: ", "))
        Text(phrase("今天 {n} token", ["n": tokenCount(board.days[6])])).font(.footnote).monospacedDigit()
      }
    }
  }
  @ScaledMetric(relativeTo: .footnote) private var unit: CGFloat = 13
  private func card(_ m: Desktop.Member, latest: Double) -> some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack {
        FaceIcon(face: m.face, size: 22)
        let name = Text(m.name).font(.headline)
        if let plan = m.plan {
          let package = Text(plan).font(.subheadline).foregroundStyle(look.soft)
          ViewThatFits(in: .horizontal) {
            HStack { name.fixedSize(); package.fixedSize() }
            VStack(alignment: .leading) { name; package }
          }
        } else { name }
      }
      if m.kind == "api" {
        if let left = m.money?.left {
          Text(String(left) + " " + (m.money?.unit ?? "")).font(.title2).monospacedDigit()
        } else { Text("— · " + m.lack) }
      } else if m.remaining != nil {
        ForEach(m.wins ?? [], id: \.name) { w in
          let label = Text(w.name.label)
          let value = Text(quotaPercent(w.left)).foregroundStyle(w.left < 20 ? look.paint("amber") : look.ink)
          let time = Text(w.recovery()).foregroundStyle(look.soft)
          let bar = GeometryReader { geo in
            Capsule().fill(look.fill).overlay(alignment: .leading) {
              Capsule().fill(w.left < 20 ? look.paint("amber") : look.member(m.face))
                .frame(width: geo.size.width * min(100,max(0,w.left))/100)
            }
          }.frame(minWidth: 24).frame(height: 4)
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) {
              label.frame(width: unit*3.7, alignment:.leading)
              bar
              value.frame(width: unit*4, alignment:.trailing)
              time.frame(width: unit*9, alignment:.trailing)
            }
            VStack(alignment:.leading) {
              HStack { label; Spacer(); value }
              bar
              if !w.recovery().isEmpty { time }
            }
          }.font(.footnote).monospacedDigit().accessibilityElement().accessibilityLabel(w.speech(m.name))
        }
      } else { Text("— · " + m.lack) }
      if !m.ready && m.remaining != nil { Text(m.lack) }
      if staleReading(m.readAt, latest: latest) {
        Text(phrase("{at} 读取", ["at":quotaTime(m.readAt)])).font(.footnote).monospacedDigit().foregroundStyle(look.soft)
      }
      if let why = m.refreshError?.why { Text(why).foregroundStyle(look.paint("amber")) }
    }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
      .background(look.paint("glass"), in: RoundedRectangle(cornerRadius: 20))
      .fixedSize(horizontal: false, vertical: true)
  }
}

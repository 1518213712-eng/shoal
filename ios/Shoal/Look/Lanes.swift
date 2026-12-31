import SwiftUI

/** 正在改的一份分工。只算数，不碰界面；点了「应用」才交给电脑。 */
struct LanePlan: Codable, Equatable {
  /** 分工表，也就是默认值。 */
  private(set) var table: [DeskLane]
  /** 这段对话眼下用着的。 */
  private(set) var base: [DeskLane]
  private(set) var lanes: [DeskLane]
  /** 这段对话有自己的一份。和分工表看着一样也可能有：电脑上改的快慢、备用这里不显示。 */
  private(set) var own: Bool
  private(set) var stock: Bool?
  private(set) var restored = false
  init(table: [DeskLane], mine: [DeskLane]?, stock: Bool? = nil) {
    self.table = table
    base = mine ?? table
    lanes = base
    own = mine != nil
    self.stock = stock
  }
  // 分类文案随语言变化，比较分工只看分类、顺序和人选。
  private var differs: Bool {
    !lanes.elementsEqual(table) { $0.id == $1.id && $0.team == $1.team }
  }
  var adjusted: Bool { !restored && (changed || (own && stock != true)) && differs }
  var canReset: Bool { !restored && (differs || (own && stock != true)) }
  func moved(_ lane: DeskLane) -> Bool {
    adjusted && table.first { $0.id == lane.id }?.team != lane.team
  }
  var changed: Bool { restored ? own : lanes != base }
  mutating func set(_ team: [DeskSlot], in lane: String) {
    guard (1...LanePlan.most).contains(team.count), let i = lanes.firstIndex(where: { $0.id == lane }) else { return }
    lanes[i].team = team
    restored = false
  }
  mutating func reset() {
    lanes = table
    restored = own
  }
  /** 外面一层空：没改过，不用交。里面一层空：恢复默认。改过的只交变了的那几类。 */
  var wire: [LanePick]?? {
    guard changed else { return nil }
    if restored { return .some(nil) }
    return lanes.filter { lane in base.first { $0.id == lane.id }?.team != lane.team }
      .map { LanePick(id: $0.id, team: $0.team) }
  }
  /** 改到一半电脑上也变了：这边动过的几类留着，其余跟着走。 */
  mutating func follow(table: [DeskLane], mine: [DeskLane]?, stock: Bool? = nil) {
    let next = mine ?? table
    lanes = restored ? table : next.map { lane in
      var lane = lane
      if let now = lanes.first(where: { $0.id == lane.id }), now.team != base.first(where: { $0.id == lane.id })?.team {
        lane.team = now.team
      }
      return lane
    }
    self.table = table
    base = next
    own = mine != nil
    self.stock = stock
    if !own { restored = false }
  }
  /** 一类最多几位，和电脑上的 TALK_MOST 一样。 */
  static let most = 6
  /** 同一位用同一个模型在一类里只能排一次，电脑不收重的。不写模型和写明头一个是同一格。 */
  static func free(_ who: Desktop.Member, _ model: String?, in team: [DeskSlot], except i: Int? = nil) -> Bool {
    !team.enumerated().contains { $0.offset != i && $0.element.who == who.id && who.real($0.element.model) == who.real(model) }
  }
  /** 第 i 格能换成哪几个模型，空的是由总控决定。 */
  static func models(_ who: Desktop.Member, at i: Int, in team: [DeskSlot]) -> [String?] {
    ([nil] + who.models.map(\.id)).filter { $0 == team[i].model || free(who, $0, in: team, except: i) }
  }
}
extension Desktop.Member {
  /** 没写模型的按头一个算，电脑上也是这么查的。 */
  func real(_ model: String?) -> String? { model ?? models.first?.id }
  func efforts(_ model: String?) -> [Effort] {
    let known = models.first { $0.id == real(model) }?.efforts ?? []
    return Effort.allCases.filter(known.contains)
  }
}

/** 这段对话的分工。改的先记在这一页，点「应用」才算数。 */
struct LanesPage: View {
  let p: Pocket
  @State private var board = Board()
  @State private var plan: LanePlan?
  @State private var saving = false
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.accessibilityReduceMotion) private var calm
  private var split: Bool { p.divided }
  private var dirty: Bool { plan != nil && plan != p.plan }
  var body: some View {
    ZStack {
      page.opacity(board.active ? Mobile.look.hush.menu : 1).modifier(RestBlur(active: board.active)).accessibilityHidden(board.active)
      if board.active { Color.clear.contentShape(.rect).onTapGesture { board.close() } }
      if board.mounted {
        GeometryReader { g in
          // 点的在上半页，菜单就开在下半页，不挡着正在改的那一行。
          let low = board.source.midY > g.frame(in: .global).midY
          BoardView().frame(maxWidth: size.isAccessibilitySize ? .infinity : 316).padding(.horizontal, 12)
            .padding(.top, low ? 62 : 0).padding(.bottom, low ? 0 : 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: low ? .top : .bottom)
        }.transition(.identity)
      }
    }.environment(board).foregroundStyle(look.ink).buttonStyle(DeskPress())
      .onAppear {
        board.feel = p.m.feel
        plan = p.plan
      }
      // 开着面板时电脑上也可能改。
      .onChange(of: p.desk?.lanes) { follow() }
      .onChange(of: p.talk?.lanes) { follow() }
      .onChange(of: p.talk?.stock) { follow() }
  }
  /** 按钮单独钉在底下。 */
  private var footed: Bool { split && !size.isAccessibilitySize }
  private func follow() {
    guard let table = p.desk?.lanes else { return p.planning = false }
    plan?.follow(table: table, mine: p.talk?.lanes, stock: p.talk?.stock)
  }
  private var page: some View {
    VStack(spacing: 0) {
      HStack(alignment: .center) {
        if !size.isAccessibilitySize { Headline(text: T("分工")) }
        Spacer()
        Button(dirty ? T("取消") : T("完成")) { p.planning = false }.font(.headline).fixedSize().frame(minHeight: 44)
          .accessibilityIdentifier("done")
      }.padding(.horizontal, 20).padding(.top, 59).padding(.bottom, 8)
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          if size.isAccessibilitySize { Headline(text: T("分工")) }
          division
          if split, let plan {
            Text(T("只影响这一段对话，不改分工表。")).font(.footnote).foregroundStyle(look.soft)
            ForEach(plan.lanes, id: \.id) { lane($0, plan) }
          }
          // 字最大时两个按钮要占半屏，跟着内容走。
          if size.isAccessibilitySize { footer.frame(maxWidth: .infinity).padding(.top, 8) }
        }.padding(.horizontal, 20).padding(.bottom, 36).frame(maxWidth: .infinity, alignment: .leading)
      }.scrollEdgeEffectStyle(.soft, for: .vertical)
        // 按钮上面渐渐淡掉，不硬切一刀。
        .mask {
          VStack(spacing: 0) {
            Color.black
            if footed { LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: 32) }
          }
        }
      if footed { footer.padding(.horizontal, 20) }
    }
  }
  /** 点了马上存。底下没应用的调整不受它影响，切回来还在。 */
  private var division: some View {
    // 当不了总控的，「分工」那一半淡下去。
    let dim = !p.leads && !split
    let halves = size.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
    return VStack(alignment: .leading, spacing: 6) {
      Segments(value: Binding(get: { split ? "split" : "solo" }, set: { p.divide($0 == "split") }),
               choices: [("split", "分工"), ("solo", "单独")], tight: true).fixedSize()
        .animation(calm ? .easeOut(duration: 0.16) : .spring(response: 0.35, dampingFraction: 0.86), value: split)
        .mask { halves { Color.black.opacity(dim ? 0.35 : 1); Color.black } }
        .disabled(dim).accessibilityElement(children: .contain).accessibilityIdentifier("lanesMode")
      if p.unsaved { hint("没存上，再点一次", "amber", "lanesUnsaved") }
      if dim, let leader = p.leader {
        hint(phrase("{name} 当不了总控，只能单独做。", ["name": leader.name]), "soft", "lanesNoLead")
      } else if p.talk?.busy == true {
        hint("切到单独后不再派新活，已派的照常交回，切到分工从下一轮开始。", "soft", "lanesBusy")
      }
      if !split { hint(dirty ? "没应用的调整还留着，切回分工再应用。" : "总控自己做完，不派给别人。", "soft", "lanesSolo") }
    }
  }
  private func hint(_ text: String, _ tone: String, _ id: String) -> some View {
    Text(T(text)).font(.footnote).foregroundStyle(tone == "soft" ? look.soft : look.paint(tone))
      .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier(id)
  }
  private func lane(_ lane: DeskLane, _ plan: LanePlan) -> some View {
    let moved = plan.moved(lane)
    return VStack(alignment: .leading, spacing: 4) {
      Rule()
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline) {
          Text(lane.name).font(.headline).fixedSize()
          Spacer(minLength: 8)
          if moved { tag }
        }
        VStack(alignment: .leading, spacing: 3) {
          Text(lane.name).font(.headline)
          if moved { tag }
        }
      }.padding(.top, 12).accessibilityElement(children: .combine).accessibilityIdentifier("lane.\(lane.id)")
      if let hint = lane.hint, !hint.isEmpty {
        Text(hint).font(.footnote).foregroundStyle(look.soft).fixedSize(horizontal: false, vertical: true)
      }
      ForEach(Array(lane.team.enumerated()), id: \.offset) { i, slot in seat(slot, i, lane) }
      if lane.team.count < LanePlan.most, !spare(lane.team).isEmpty {
        opener("add.\(lane.id)", T("添加成员"), { newcomers(lane) }) {
          HStack(spacing: 10) {
            DeskIcon("plus", size: 14).frame(width: 18)
            Text(T("添加成员"))
          }.font(.subheadline).foregroundStyle(look.accent).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
      }
    }
  }
  private var tag: some View { Text(T("已调整")).font(.footnote).foregroundStyle(look.accent).fixedSize() }
  private func seat(_ slot: DeskSlot, _ i: Int, _ lane: DeskLane) -> some View {
    let member = p.desk?.members.first { $0.id == slot.who }
    return opener("slot.\(lane.id).\(i)", (member?.name ?? slot.who) + " · " + lane.name, { rows(slot, i, lane) }) {
      HStack(spacing: 10) {
        FaceIcon(face: member?.face ?? "", size: 18)
        VStack(alignment: .leading, spacing: 2) {
          Text(member?.name ?? slot.who)
          Text(words(slot)).font(.footnote).foregroundStyle(look.soft)
          if member?.ready != true { Text(absent(member)).font(.footnote).foregroundStyle(look.paint("amber")) }
        }.multilineTextAlignment(.leading)
        Spacer(minLength: 6)
        DeskIcon("down", size: 12).foregroundStyle(look.soft)
      }.padding(.vertical, 6).frame(maxWidth: .infinity, minHeight: 50, alignment: .leading)
    }
  }
  private func opener<Label: View>(_ key: String, _ heading: String, _ rows: @escaping () -> [Option], @ViewBuilder label: () -> Label) -> some View {
    Button {
      board.heading = heading
      board.open(key, rows())
    } label: { label() }
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { board.buttons[key] = $0 }
      .accessibilityIdentifier(key)
  }
  private func absent(_ member: Desktop.Member?) -> String {
    member?.state == "login" ? T("需要重新登录") : T("现在用不了")
  }
  private func words(_ slot: DeskSlot) -> String {
    let model = slot.model.flatMap { p.desk?.members.model($0, slot.who) }
    switch (model, slot.effort) {
    case (nil, nil): return T("模型和强度由总控决定")
    case (nil, let effort?): return T("模型由总控决定") + " · " + effort.title
    case (let model?, nil): return model + " · " + T("强度由总控决定")
    case (let model?, let effort?): return model + " · " + effort.title
    }
  }
  private func set(_ team: [DeskSlot], _ lane: DeskLane) { plan?.set(team, in: lane.id) }
  private func spare(_ team: [DeskSlot], except i: Int? = nil) -> [Desktop.Member] {
    (p.desk?.members ?? []).filter { $0.ready && LanePlan.free($0, nil, in: team, except: i) }
  }
  private func person(_ member: Desktop.Member, current: Bool = false, run: @escaping () -> Void) -> Option {
    Option(member.name, "user", note: member.remaining.map { phrase("剩 {n}%", ["n": String(Int($0.rounded()))]) } ?? "",
           current: current, face: member.face, run: run)
  }
  private func newcomers(_ lane: DeskLane) -> [Option] {
    spare(lane.team).map { member in person(member) { set(lane.team + [DeskSlot(who: member.id)], lane) } }
  }
  private func rows(_ slot: DeskSlot, _ i: Int, _ lane: DeskLane) -> [Option] {
    func put(_ next: DeskSlot) {
      var team = lane.team
      team[i] = next
      set(team, lane)
    }
    let free = T("由总控决定"), member = p.desk?.members.first { $0.id == slot.who }
    var list = [Option]()
    if let member, member.ready {
      // 换了模型，强度按换总控模型的同一条规矩跟。
      func fitted(_ model: String?) -> Effort? {
        let efforts = member.efforts(model)
        return efforts.isEmpty ? nil : slot.effort.map { .fit($0, in: efforts) }
      }
      let models = LanePlan.models(member, at: i, in: lane.team).map { id in
        Option(id.map { id in member.models.first { $0.id == id }?.name ?? id } ?? free, "", current: slot.model == id) {
          if slot.model != id { put(.init(who: slot.who, model: id, effort: fitted(id))) }
        }
      }
      if !member.models.isEmpty {
        list.append(Option(T("模型"), "skills", slot.model.flatMap { p.desk?.members.model($0, slot.who) } ?? free, children: models))
      }
      let efforts = member.efforts(slot.model)
      if !efforts.isEmpty {
        list.append(Option(T("推理强度"), "bars", slot.effort?.title ?? free, children:
          [Option(free, "", current: slot.effort == nil) { put(.init(who: slot.who, model: slot.model)) }]
          + efforts.map { effort in
            Option(effort.title, "", current: slot.effort == effort) { put(.init(who: slot.who, model: slot.model, effort: effort)) }
          }))
      }
    }
    let others = spare(lane.team, except: i).filter { $0.id != slot.who }
    if !others.isEmpty {
      list.append(Option(T("换成员"), "swap", children: others.map { next in person(next) { put(.init(who: next.id)) } }))
    }
    if lane.team.count > 1 {
      list.append(Option(T("移出这一类"), "close") {
        var team = lane.team
        team.remove(at: i)
        set(team, lane)
      })
    }
    return list.isEmpty ? [Option(live: { T("没有别的成员可换") })] : list
  }
  @ViewBuilder private var footer: some View {
    if let plan, split {
      let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
      layout {
        Button(T("恢复默认")) { self.plan?.reset() }.foregroundStyle(look.accent).frame(minHeight: 44)
          .disabled(!plan.canReset).opacity(plan.canReset ? 1 : 0.4).accessibilityIdentifier("lanesReset")
        if !size.isAccessibilitySize { Spacer(minLength: 0) }
        Button {
          saving = true
          p.apply(plan) { done in
            saving = false
            if done { p.planning = false }
          }
        } label: {
          Text(T("应用")).fontWeight(.semibold).foregroundStyle(look.onMain).padding(.horizontal, 26).frame(minHeight: 44)
            .background(look.main, in: .capsule)
        }.disabled(!dirty || saving).opacity(dirty && !saving ? 1 : 0.4).accessibilityIdentifier("lanesApply")
      }.padding(.vertical, 10)
    }
  }
}

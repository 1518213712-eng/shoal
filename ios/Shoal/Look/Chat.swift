import PhotosUI
import SwiftUI

@MainActor @Observable final class Pocket {
  let m: AppModel
  let board = Board()
  var demo: Recent?
  var page = 0
  var project: String?
  var fresh = false
  /** 停在项目总览。底下那只输入框就是在这个项目里新开一段，所以这时 fresh 也是真的。 */
  private(set) var home = false
  /** 侧栏最底下那排入口多高。等你点头的卡片摆在它上面，不把中转站、设置盖住。 */
  var entries = 52.0
  var scrolled = false
  var selection: String?
  var rename: DeskTalk?
  var newTitle = ""
  enum Listing { case work, files }
  var list: Listing?
  var target: DeskTalk?
  func actions(_ talk: DeskTalk?) -> [Option] {
    guard let t = talk else { return [Option(T("新对话"), "plus") { self.select(nil) }] }
    var rows = [
      Option(T("全部的活"), "all") {
        self.target = t
        self.list = .work
      }
    ]
    if m.snap.can.contains(.files) || demo != nil {
      rows.append(
        Option(T("改过的文件"), "file") {
          self.target = t
          self.list = .files
        })
    }
    guard t.state != .unknown else { return rows }
    rows.append(
      Option(T("改名"), "edit") {
        self.rename = t
        self.newTitle = t.title
      })
    rows.append(
      Option(T("归档"), "archive") { self.archive(t) })
    if t.canStop {
      rows.append(Option(T("停止"), "stop") { self.perform(Methods.stop, .init(talk: t.id)) })
    }
    return rows
  }
  /** 刚归档的那段，顶上给 6 秒能撤销。 */
  private(set) var archived: String?
  @ObservationIgnored private var leaving: (open: Bool, timer: Task<Void, Never>)?
  private func archive(_ t: DeskTalk) {
    let done = { [self] in
      let open = talk?.id == t.id
      if open { select(nil) }
      leaving?.timer.cancel()
      archived = t.id
      leaving = (open, Task { [weak self] in
        try? await Task.sleep(for: .seconds(6))
        if !Task.isCancelled { self?.archived = nil }
      })
    }
    if let i = demo?.desk?.talks.firstIndex(where: { $0.id == t.id }) {
      demo?.desk?.talks[i].gone = "archived"
      return done()
    }
    perform(Methods.set, .init(id: t.id, gone: .some(.archived))) { _ in done() }
  }
  /** 刚才正开着的，撤销以后也回到那段。 */
  func unarchive() {
    guard let id = archived else { return }
    let open = leaving?.open == true && fresh && draft.isEmpty && paths.isEmpty
    leaving?.timer.cancel()
    archived = nil
    if let i = demo?.desk?.talks.firstIndex(where: { $0.id == id }) {
      demo?.desk?.talks[i].gone = nil
      if open { select(id) }
      return
    }
    perform(Methods.set, .init(id: id, gone: .some(nil))) { [self] _ in if open, fresh { select(id) } }
  }
  /** 第一次点头以后问一句要不要提醒，只问一次。 */
  private(set) var nudging = false
  func nodded() {
    let box = Settings.box
    guard !m.notice.on, m.snap.usingDevice, m.snap.can.contains(.notify), !box.bool(forKey: "nudged") else { return }
    box.set(true, forKey: "nudged")
    nudging = true
  }
  /** 点头的同一刻卡片就撤走了，等界面刷新再看已经没有，得赶在它撤走之前看。问过以后不再盯着。 */
  private func heed() {
    guard !Settings.box.bool(forKey: "nudged") else { return }
    withObservationTracking { _ = m.snap } onChange: { [weak self] in
      MainActor.assumeIsolated {
        guard let self else { return }
        let nodded = self.m.gate.cards.contains(where: \.answered)
        Task { @MainActor in
          if nodded { self.nodded() }
          self.heed()
        }
      }
    }
  }
  func nudge(_ yes: Bool) {
    if yes, m.demo == nil { m.notice.turn(true, m.client.desk) } else { nudging = false }
  }
  var job: Work?
  var file: String? { didSet { if file == nil { preview = false } } }
  var preview = false
  var hit: SearchResults.Hit?
  var highlight: String?
  var locating: String? { hit?.talk == talk?.id && landed ? hit?.item : nil }
  /** 问电脑哪些文件还在。演示和老版电脑没有。 */
  var lookup: DeskLink? { m.demo == nil && m.snap.can.contains(.files) ? m.client.desk : nil }
  func lost() {
    hit = nil
    failure = T("没翻到那一条，可能太靠前了")
  }
  func openFile(_ path: String) {
    job = nil
    preview = true
    file = path
  }
  var canSend: Bool {
    // 点了一段、电脑还没给到这一行时不能发，不然会另开一段新的。
    // 正文还没到也不能发：人看着的还不是要发去的那段。
    desk != nil && desk?.blocker == nil && landed && talk?.state != .unknown && leader?.ready == true && (fresh || talk != nil || thread == nil)
  }
  var model: String?
  var effort: Effort?
  var permission: Permission?
  var boss: String?
  var split: Bool?
  var fast: Bool?
  /** 新对话自己的分工，发第一句时才交给电脑。已有的对话点「应用」就交了，不放这里。 */
  var lanes: LanePlan?
  /** 刚点的分工还是单独，电脑还没回话。 */
  private var turns = [String: Bool]()
  @ObservationIgnored private var turning = Set<String>()
  /** 哪一段没存上、当时要换成什么。 */
  private var missed: (talk: String, split: Bool)?
  var unsaved: Bool { missed != nil && missed?.talk == talk?.id && missed?.split != divided }
  /** 0.3.4 和更早的电脑：不认手机改分工，已有的对话也换不了分工和单独，多带一样整句都不收。 */
  var outdated: Bool { desk != nil && desk?.lanes == nil }
  /** 没有分工面板时，那一格点开是这几行。 */
  func divisions() -> [Option] {
    let note = Option(live: { T(self.talk == nil ? "调成员要先更新电脑上的群游" : "换分工和单独要先更新电脑上的群游") })
    if outdated, talk != nil { return [note] }
    return [true, false].map { split in
      Option(T(split ? "分工" : "单独"), split ? "split" : "user", current: divided == split) { self.divide(split) }
    } + (outdated ? [note] : [])
  }
  /** 当不了总控的只能单独做。 */
  var leads: Bool { talk == nil || leader?.lead == true }
  var planning = false
  /** 模型、强度、快速合起来是一个选择：要么都照电脑的，要么都是人刚挑的。 */
  struct Choice: Equatable { var model: String?, effort: Effort?, fast = false }
  /** 上一次发出去的选择。电脑要等那句话真送到总控才换过去。 */
  @ObservationIgnored private var sent: Choice?
  /** 输入框里的字归谁。换到别处先按它存回去，不会串。 */
  @ObservationIgnored private var slot = ""
  var editing = false
  var draft = ""
  var paths = [String]()
  /** 点了发送、还没在对话里看见的。 */
  private(set) var outbox = [Outgoing]()
  /** 眼前这一页有一句正在路上。 */
  var sending: Bool { outbox.contains { $0.spot == spot && $0.stage == .going } }
  /** 发完以后同一个位置马上变成「停止」，连点的那一下不算。 */
  @ObservationIgnored private(set) var sentAt = Date.distantPast
  static let calm = 0.8
  var attempts = SendAttempts()
  var drafts = [String: String]()
  var attachments = [String: [String]]()
  var withdrawing = Set<String>()
  let folds = Folds()
  private(set) var moving = Set<String>()
  func canMove(_ job: Work) -> Bool { job.state == .work && job.hold != nil && m.snap.can.contains(.desk) }
  /** 不等额度了，换个成员做。回话之前再按不会多发一次。 */
  func move(_ job: Work, in talk: String) {
    guard m.demo == nil, canMove(job), moving.insert(job.id).inserted else { return }
    m.client.desk.request(Methods.move, .init(talk: talk, job: job.id)) { result in
      self.moving.remove(job.id)
      if case .failure(let error) = result { self.report(error) }
    }
  }
  func withdraw(_ item: DeskItem) {
    guard talk?.state != .unknown, let id = talk?.id, item.wait == true, withdrawing.insert(item.id).inserted else { return }
    func restore(_ original: Methods.Draft) {
      withdrawing.remove(item.id)
      attempts.clear(id)
      if talk?.id == id {
        draft = [draft, original.text].filter { !$0.isEmpty }.joined(separator: "\n")
        paths += original.files ?? []
      } else {
        drafts[id] = [drafts[id] ?? "", original.text].filter { !$0.isEmpty }.joined(separator: "\n")
        attachments[id, default: []] += original.files ?? []
      }
    }
    if demo != nil {
      demo?.items.removeAll { $0.id == item.id }
      restore(.init(text: item.text ?? ""))
      return
    }
    m.client.desk.request(Methods.unsay, .init(talk: id, item: item.id)) { result in
      switch result {
      case .success(let original): restore(original)
      case .failure:
        self.withdrawing.remove(item.id)
        self.failure = T("电脑没有完成操作")
      }
    }
  }
  var grains = [CGPoint]()
  var start = Date()
  var failure = ""
  var changeList: Methods.Changes? {
    guard demo == nil, let talk else { return nil }
    return m.client.desk.cachedChanges(talk.id)
  }
  var changes: [Methods.Changes.Entry] { changeList?.files ?? [] }
  var recent: Recent { demo ?? m.client.desk.recent }
  var desk: Desktop? { recent.desk }
  /** 人要看的那段。点了就算数，不等内容取回来：不然这一会儿挑的模型、写的字都落在上一段头上。 */
  private var thread: String? { demo?.thread ?? m.client.desk.wanted ?? recent.thread }
  var talk: DeskTalk? { fresh ? nil : desk?.talks.first { $0.id == thread } }
  /** 正文是不是这一段的。 */
  var landed: Bool { fresh || recent.thread == thread }
  var currentProject: Desktop.Project? {
    desk?.projects.first { $0.id == (talk?.project ?? project) } ?? desk?.projects.first
  }
  /** 已有的对话换不了总控。 */
  var leader: Desktop.Member? {
    if let talk { return desk?.members.first { $0.id == talk.who } }
    let selected = desk?.members.first { $0.id == (boss ?? currentProject?.boss) }
    if selected?.ready == true && selected?.lead == true { return selected }
    return desk?.members.first { $0.ready && $0.lead == true }
  }
  var selectedModel: Desktop.Member.Model? {
    leader?.models.first { $0.id == (model ?? talk?.model) } ?? leader?.models.first
  }
  /** 界面显示的和发出去的都从这几个来，不会两样。 */
  var modelID: String { selectedModel?.id ?? talk?.model ?? "" }
  var quick: Bool { fast ?? talk?.fast ?? false }
  /** 输入框里的提示，和桌面一样分三种。 */
  var prompt: String {
    if let talk { return T(talk.busy ? "补充要求，或调整方向…" : "接着说…") }
    return leader.map { phrase("向 {name} 描述你的任务", ["name": $0.name]) } ?? T("说点什么")
  }
  var intensity: Effort {
    // 新对话的起步档和电脑一样：Claude 高，别家中。
    .fit(effort ?? talk?.effort ?? (leader?.face == "claude" ? .high : .medium), in: selectedModel?.efforts)
  }
  static let modes: [Permission] = [.plan, .ask, .edits, .bypass]
  /** 只能收紧：电脑上收紧了，先前在这儿挑的宽的就不算了。 */
  var mode: Permission {
    guard let talk else { return permission ?? .ask }
    guard let permission, let a = Self.modes.firstIndex(of: permission), let b = Self.modes.firstIndex(of: talk.perm) else { return talk.perm }
    return Self.modes[min(a, b)]
  }
  var divided: Bool { talk.map(splits) ?? split ?? true }
  private func splits(_ talk: DeskTalk) -> Bool { turns[talk.id] ?? (talk.mode == .split) }
  /** 点了马上算数。已有的对话当场存到电脑，没存上就拨回去。 */
  func divide(_ next: Bool) {
    guard next != divided, !next || leads else { return }
    guard let talk else { return split = next }
    guard !outdated else { return }
    missed = nil
    if let i = demo?.desk?.talks.firstIndex(where: { $0.id == talk.id }) { demo?.desk?.talks[i].mode = next ? .split : .solo; return }
    turns[talk.id] = next
    turn(talk.id)
  }
  private func turn(_ id: String) {
    guard let next = turns[id], turning.insert(id).inserted else { return }
    m.client.desk.request(Methods.plan, .init(talk: id, mode: next ? .split : .solo)) { [self] result in
      turning.remove(id)
      // 等回话时又点了一次，最后那次才算。
      let latest = turns[id] == next
      if case .success = result {
        m.client.desk.turned(id, next ? .split : .solo)
        if !latest { return turn(id) }
      } else if latest { missed = (id, next) }
      turns[id] = nil
    }
  }
  func pick(model next: Desktop.Member.Model) {
    guard next.id != modelID else { return }
    effort = .fit(intensity, in: next.efforts)
    model = next.id
    // 快速是跟着模型的，换了就从头挑，和电脑一样。
    fast = false
  }
  func pick(leader next: Desktop.Member) {
    guard talk == nil, next.id != leader?.id else { return }
    let want = intensity
    boss = next.id
    model = next.models.first?.id
    effort = .fit(want, in: next.models.first?.efforts)
    fast = nil
  }
  private func choice(_ talk: DeskTalk?) -> Choice? { talk.map { Choice(model: $0.model, effort: $0.effort, fast: $0.fast == true) } }
  /** 看着哪儿，电脑上那段用的什么。同一处的选择变了，就是那边改过，或者刚才发的已经换上。 */
  struct Facing: Equatable { let spot: String, choice: Choice? }
  var facing: Facing { Facing(spot: spot, choice: choice(talk)) }
  /** 电脑那边变了：是我们发的那一份就算交到了，不是就照电脑的来。已经又挑了别的，那份留着。 */
  func follow(_ now: Choice?) {
    guard let now else { return }
    // 老电脑不说快速开没开，那一项就不比，也不替人清掉。
    let told = desk?.lanes != nil
    let same = { (a: Choice) in a.model == now.model && a.effort == now.effort && (!told || a.fast == now.fast) }
    if let sent, same(sent) {
      self.sent = nil
      guard same(Choice(model: modelID, effort: intensity, fast: quick)) else { return }
    }
    model = nil
    effort = nil
    if told { fast = nil }
  }
  var jobs: [Work] {
    guard let talk else { return [] }
    return demo == nil ? m.client.desk.cachedJobs(talk) : talk.jobs
  }
  init(_ m: AppModel) {
    self.m = m
    board.feel = m.feel
    defer { heed() }
    demo = m.demo?.recent()
    if let shot = m.demo?.shot {
      if shot == .queued { demo?.items[0].wait = true }
      if shot == .source { file = "Weather.swift" }
      if shot == .nofiles || shot == .nojobs { target = talk; list = shot == .nofiles ? .files : .work }
      if shot == .nochats { demo?.desk?.talks = [] }
      if shot == .overview { enter("weather") }
      if shot == .empty { enter("books") }
      if shot == .lanes { planning = true }
      if [.nochats, .sidebar, .progress].contains(shot) { page = -1 }
      if [.more, .clarity, .moreDark, .dark, .macLocked, .unlock, .wrong, .cut, .keyboard, .touch, .viewonly, .frozen, .lost, .guide].contains(shot) { page = 1 }
    }
  }
  /** 顶上露着的是哪一条，停在最底下就没有。每滚一下都变，不叫界面重画。 */
  @ObservationIgnored var anchor: String?
  /** 刚从存着的内容摆回来，要滚到的那一条。 */
  @ObservationIgnored var back: String?
  var place: Place {
    var drafts = drafts, files = attachments
    drafts[slot] = draft
    files[slot] = paths
    return Place(page: page, panel: m.panel == .scan || m.panel == .paste ? nil : m.panel?.rawValue, project: project, fresh: fresh,
      anchor: fresh ? nil : anchor, attempts: attempts, draftBoss: fresh ? boss : nil, drafts: drafts.filter { !$0.value.isEmpty }, files: files.filter { !$0.value.isEmpty }, home: home ? true : nil,
      unsent: outbox.isEmpty ? nil : outbox, split: fresh ? split : nil, lanes: fresh ? lanes : nil)
  }
  func restore(_ place: Place) {
    page = place.page
    project = place.project
    fresh = place.fresh
    home = place.fresh && place.home == true
    anchor = place.anchor
    back = place.anchor
    boss = place.draftBoss
    split = place.split
    lanes = place.lanes
    attempts = place.attempts ?? SendAttempts()
    drafts = place.drafts
    attachments = place.files
    // 应用被收走时还在路上的，不知道到没到。照没发出摆着，重发还是同一个编号。
    outbox = (place.unsent ?? []).filter { $0.stage != .sent }.map { one in
      var one = one
      one.stage = .failed
      return one
    }
    load()
  }
  /** 新对话的草稿跟着项目走，换个项目看总览不会带过去。 */
  var spot: String { (fresh ? nil : thread) ?? "new/" + (currentProject?.id ?? project ?? "") }
  private func stash() {
    drafts[slot] = draft
    attachments[slot] = paths
  }
  private func load() {
    slot = spot
    // 以前新对话的草稿都记在空名字底下。
    let old = slot.hasPrefix("new/") ? "" : slot
    draft = drafts.removeValue(forKey: slot) ?? drafts.removeValue(forKey: old) ?? ""
    paths = attachments.removeValue(forKey: slot) ?? attachments.removeValue(forKey: old) ?? []
  }
  /** 把写好的字和附件带到另一处，那边原来写的也留着。 */
  private func carry(_ go: () -> Void) {
    let text = draft, files = paths, from = slot
    draft = ""
    paths = []
    go()
    draft = [draft, text].filter { !$0.isEmpty }.joined(separator: "\n")
    paths += files
    follow(from)
  }
  /** 那一页换了编号，还没传完的附件跟过去。 */
  private func follow(_ from: String) {
    for pick in picks.allObjects where pick.spot == from { pick.spot = slot }
  }
  /** 在这个项目里新开一段，写好的字一起过去。 */
  func renew() { carry { select(nil) } }
  /** 新对话换个项目，挑好的和写好的都带着。 */
  func move(to id: String) {
    guard fresh, id != currentProject?.id else { return }
    carry {
      stash()
      project = id
      load()
    }
  }
  /** 选下了、还没传完的。 */
  @ObservationIgnored private let picks = NSHashTable<Pick>.weakObjects()
  /** 照片传完以后，手机上那张小图。 */
  private(set) var pictures = [String: UIImage]()
  /** 电脑一句话最多收这么多。 */
  static let most = 20
  var attaching: [Shelf.Job] { attaching(spot) }
  private func attaching(_ spot: String) -> [Shelf.Job] { m.client.shelf.jobs.filter { $0.pick?.spot == spot } }
  var space: Int { space(slot) }
  private func space(_ spot: String) -> Int {
    max(0, Self.most - (spot == slot ? paths : attachments[spot] ?? []).count - attaching(spot).count)
  }
  /** 人选下的那一刻就叫，后面每一步都照它核对。 */
  func choose() -> Pick {
    let pick = Pick(m.client.desk.owner, slot)
    picks.add(pick)
    return pick
  }
  func attach(_ url: URL, temporary: Bool = false, for pick: Pick) async {
    /** 电脑换了就不传，也别去占新那台的地方。 */
    func fits() -> Bool {
      let same = m.demo == nil && m.client.desk.owner == pick.owner
      if same, space(pick.spot) > 0 { return true }
      if temporary { unstage(url) }
      if same { m.say(T("一次最多 20 个附件")) }
      return false
    }
    guard fits() else { return }
    let small = await Thumb.make(url)
    guard fits() else { return }
    m.client.shelf.put(url, temporary: temporary, pick: pick) { [weak self] path in
      guard let self, m.client.desk.owner == pick.owner else { return }
      pictures[path] = small
      if pick.spot == slot { paths.append(path) } else { attachments[pick.spot, default: []].append(path) }
    }
  }
  func attach(_ photos: [PhotosPickerItem], for pick: Pick) async {
    await attach(loading: photos.map { photo in { try await photo.loadTransferable(type: PhotoFile.self)?.url } }, for: pick)
  }
  /** 照片一张张从相册里取，取的工夫人可能已经换了电脑。 */
  func attach(loading files: [() async throws -> URL?], for pick: Pick) async {
    for load in files {
      guard m.client.desk.owner == pick.owner else { return }
      if let url = try? await load() { await attach(url, temporary: true, for: pick) }
      else if m.client.desk.owner == pick.owner { failure = T("无法读取文件") }
    }
  }
  /** 人没点，看着的却换了：那段在电脑上没了，或者桌面刚取回来。 */
  func settle() {
    guard slot != spot else { return }
    // 桌面还没到时写的字，跟着落到第一个看见的地方。
    if slot == "new/" || slot.isEmpty, drafts[spot] == nil {
      let from = slot
      slot = spot
      return follow(from)
    }
    stash()
    reset()
    load()
  }
  func reset() {
    model = nil
    effort = nil
    permission = nil
    boss = nil
    split = nil
    fast = nil
    lanes = nil
    planning = false
    sent = nil
  }
  private func enter(_ project: String) {
    home = true
    fresh = true
    self.project = project
    page = 0
  }
  /** 项目先到总览，不直接进哪一段对话。 */
  var approvalID: String? {
    guard page == 0, !home, !fresh else { return nil }
    return desk == nil ? m.talkPath.last ?? m.snap.talks.first?.id : talk?.id
  }
  func approve(_ a: Ask) {
    guard let id = a.talk else { return }
    m.panel = nil
    board.close()
    if approvalID != id { select(id) }
    m.goTo(a)
  }
  func open(project id: String) {
    hit = nil
    highlight = nil
    stash()
    reset()
    enter(id)
    load()
  }
  func select(_ id: String?, result: SearchResults.Hit? = nil) {
    hit = result
    highlight = nil
    stash()
    reset()
    let here = currentProject?.id
    page = 0
    home = false
    fresh = id == nil
    defer { load() }
    guard let id else {
      // 还在原来那个项目里新开，不跳到第一个项目去。
      project = here
      return
    }
    project = nil
    if let d = m.demo {
      demo = d.recent(id)
    } else if desk != nil {
      m.client.desk.page(id)
    } else {
      m.talkPath = [id]
    }
  }
  /** 接着做也用眼前挑的，和电脑一样：先把选择交过去，再叫它接着做。 */
  func resume(_ talk: DeskTalk) {
    let go = { self.perform(Methods.resume, .init(talk: talk.id)) }
    guard talk.id == self.talk?.id, model != nil || effort != nil || fast != nil else { return go() }
    let picked = Choice(model: modelID, effort: intensity, fast: quick)
    perform(Methods.plan, .init(talk: talk.id, model: modelID, effort: intensity, fast: fast ?? talk.fast)) { _ in
      if self.talk?.id == talk.id { self.sent = picked }
      go()
    }
  }
  /** 面板里看到的那份分工：已有的对话照它自己的，新对话照刚挑的。 */
  var plan: LanePlan? {
    guard let table = desk?.lanes, !table.isEmpty else { return nil }
    if talk == nil, var mine = lanes {
      mine.follow(table: table, mine: nil)
      return mine
    }
    return LanePlan(table: table, mine: talk?.lanes, stock: talk?.stock)
  }
  /** 点「应用」。新对话先记着，跟第一句一起交；已有的当场交给电脑，没交成留在面板里。 */
  func apply(_ next: LanePlan, done: @escaping (Bool) -> Void) {
    guard let talk else {
      lanes = next.changed ? next : nil
      return done(true)
    }
    guard let wire = next.wire else { return done(true) }
    if m.demo != nil {
      if let i = demo?.desk?.talks.firstIndex(where: { $0.id == talk.id }) {
        demo?.desk?.talks[i].lanes = next.lanes
        demo?.desk?.talks[i].stock = next.restored ? true : nil
      }
      return done(true)
    }
    m.client.desk.request(Methods.plan, .init(talk: talk.id, lanes: wire)) { result in
      if case .failure(let error) = result { self.report(error); done(false) } else { done(true) }
    }
  }
  func projects() -> [Option] {
    (desk?.projects ?? []).map { project in
      Option(project.name, "folder", current: project.id == currentProject?.id) { self.open(project: project.id) }
    }
  }
  func perform<A, R>(_ method: Method<A, R>, _ arg: A, then: @escaping (R) -> Void = { _ in }) {
    guard m.demo == nil else { return }
    m.client.desk.request(method, arg) { [weak self] result in
      switch result {
      case .success(let v): then(v)
      case .failure(let error): self?.report(error)
      }
    }
  }
  private func report(_ error: Error) {
    if case DeskError.remote(let text) = error { failure = text } else { failure = T("电脑没有完成操作") }
  }
  func send(_ light: Light) {
    let text = draft
    if text.isEmpty && paths.isEmpty {
      if let talk, talk.canStop, Date().timeIntervalSince(sentAt) > Self.calm { perform(Methods.stop, .init(talk: talk.id)) }
      return
    }
    guard !sending, canSend, let project = currentProject, let lead = leader else { return }
    let same = talk?.model == modelID
    var request = TalkSend(
      project: project.id, to: talk == nil ? .new : .same, talk: talk?.id,
      mode: divided ? .split : .solo,
      boss: lead.id, model: modelID, effort: intensity, perm: mode, text: text,
      files: paths.isEmpty ? nil : paths)
    attempts.prepare(&request, supported: true)
    let one = Outgoing(
      id: request.sid ?? UUID().uuidString, spot: slot, project: project.id, talk: talk?.id, boss: lead.id, model: modelID,
      effort: intensity, perm: mode, split: divided, text: text, files: paths,
      lanes: talk == nil ? (plan?.wire ?? nil) : nil,
      // 老电脑不说快速开没开，没点过就别替它关。ultracode 手机上改不了，模型没换就原样带回去。
      fast: fast ?? talk?.fast, ultracode: same ? talk?.ultracode : nil,
      after: talk == nil ? nil : recent.items.last?.id)
    draft = ""
    paths = []
    // 从总览发的，也到新对话那一页看着它发出去。
    home = false
    sentAt = Date()
    if !text.isEmpty {
      grains = Atoms.trace(text)
      start = Date()
    }
    if m.demo != nil {
      demo?.items.append(.init(id: UUID().uuidString, at: Date().timeIntervalSince1970 * 1000, t: .me, text: text))
      light.ripple(Face.of(lead.face).color)
      return
    }
    // 没发出的那句又原样写了一遍，编号是同一个，只留一条。
    outbox.removeAll { $0.id == one.id }
    outbox.append(one)
    dispatch(one.id, light)
  }
  func resend(_ id: String, _ light: Light) {
    guard !sending, outbox.contains(where: { $0.id == id && $0.stage == .failed }) else { return }
    sentAt = Date()
    dispatch(id, light)
  }
  /** 放回输入框。原样再发还是那个编号。 */
  func reclaim(_ id: String) {
    guard let i = outbox.firstIndex(where: { $0.id == id && $0.stage == .failed }) else { return }
    let one = outbox.remove(at: i)
    attempts.hold(one)
    draft = [one.text, draft].filter { !$0.isEmpty }.joined(separator: "\n")
    paths = one.files + paths
    save()
  }
  private func save() {
    guard m.demo == nil else { return }
    m.client.desk.keep(place)
    m.client.desk.flush()
  }
  /** 眼前这一页还没在对话里看见的几句。 */
  var outgoing: [Outgoing] {
    outbox.filter { $0.spot == spot && !(recent.thread == $0.spot && $0.arrived(in: recent.items)) }
  }
  /** 对话里已经有了的收掉。在路上的等回话。 */
  func tidy() {
    let seen = outbox.filter { $0.stage != .going && recent.thread == $0.spot && $0.arrived(in: recent.items) }
    guard !seen.isEmpty else { return }
    // 编号用过了就作废。留着的话，下次说一样的话会被电脑当成重发，悄悄丢掉。
    for one in seen where attempts.holds(one) { attempts.clear(one.talk) }
    outbox.removeAll { one in seen.contains { $0.id == one.id } }
  }
  private func mark(_ id: String, _ change: (inout Outgoing) -> Void) {
    if let i = outbox.firstIndex(where: { $0.id == id }) { change(&outbox[i]) }
  }
  private func dispatch(_ id: String, _ light: Light) {
    mark(id) { $0.stage = .going }
    save()
    guard let one = outbox.first(where: { $0.id == id }) else { return }
    let link = m.client.desk
    // 重连时缓存里可能还是上一版电脑的能力，等这次打开桌面的回执。
    guard link.opened else {
      mark(id) { $0.stage = .failed }
      return save()
    }
    // 隔了一会儿再重发的，分工和权限照这段现在的来，不把它们拨回去。
    let now = desk?.talks.first { $0.id == one.talk }
    let perm = [one.perm, now?.perm ?? one.perm].min { (Self.modes.firstIndex(of: $0) ?? 0) < (Self.modes.firstIndex(of: $1) ?? 0) } ?? one.perm
    let request = TalkSend(
      sid: link.supportsSendID ? one.id : nil, project: one.project, to: one.talk == nil ? .new : .same, talk: one.talk,
      mode: now.map(splits) ?? one.split ? .split : .solo, boss: one.boss, model: one.model, effort: one.effort, perm: perm, text: one.text,
      files: one.files.isEmpty ? nil : one.files, lanes: outdated ? nil : one.lanes.map { .some($0) }, fast: one.fast, ultracode: one.ultracode)
    let owner = link.owner
    link.request(Methods.send, request) { [self] result in
      switch result {
      case .success(let reply): took(one, as: reply.talk, light)
      case .failure: mark(id) { $0.stage = .failed }
      }
      // 这时可能已经换到另一台电脑，不能把这边的写进那边的存档。
      if link.owner == owner { save() }
    }
  }
  private func took(_ one: Outgoing, as talk: String, _ light: Light) {
    if attempts.holds(one) { attempts.clear(one.talk) }
    sentAt = Date()
    let here = slot == one.spot
    mark(one.id) {
      $0.stage = .sent
      $0.spot = talk
    }
    if one.talk != nil {
      if here { sent = Choice(model: one.model, effort: one.effort, fast: one.fast ?? false) }
    } else {
      // 还在这一页等着的才跟过去。等的时候又写的字，是接着跟它说的。
      if here, fresh, !home {
        carry { select(talk) }
        project = one.project
      }
    }
    light.ripple(Face.of(desk?.members.first { $0.id == one.boss }?.face ?? "").color)
    // 对话里一出现就收。电脑一直没推来的，也别一直摆着。
    Task { [weak self] in
      try? await Task.sleep(for: .seconds(5))
      self?.outbox.removeAll { $0.id == one.id && $0.stage == .sent }
    }
  }
}

/** 附件的小图。照片本身传完就从手机的临时目录里删了，所以先做好。 */
enum Thumb {
  nonisolated static func make(_ url: URL) async -> UIImage? {
    await Task.detached(priority: .userInitiated) { () -> UIImage? in
      let access = url.startAccessingSecurityScopedResource()
      defer { if access { url.stopAccessingSecurityScopedResource() } }
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 192,
      ]
      guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
            let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
      return UIImage(cgImage: image)
    }.value
  }
}

struct Thumbnail: View {
  let m: AppModel
  var body: some View {
    ZStack {
      if let image = m.picture.preview {
        Image(decorative: image, scale: 1).resizable().scaledToFit()
      } else {
        DeskIcon("display")
      }
    }
  }
}
struct Chat: View {
  @Bindable var p: Pocket
  var insets: EdgeInsets
  @Environment(\.look) var l
  @Environment(\.lamp) var lamp
  @Environment(\.dynamicTypeSize) var size
  @Environment(\.accessibilityReduceMotion) var calm
  @Environment(\.verticalSizeClass) private var tall
  @State private var bottom = true
  /** 卡片展开后对话只剩一条：先收「到最新」，再收项目名，免得和鱼鳍、卡片叠在一起。 */
  @State private var tight = false
  @State private var slim = false
  @State private var shown: String?
  /** 列表正在滚。 */
  @State private var rolling = false
  @State private var resized = Date.distantPast
  private struct Rest: Equatable { var low: Bool, content: CGFloat, room: CGFloat }
  /** 往上翻着的时候底下来了新的。 */
  @State private var news = false
  @State private var keyboard: CGFloat = 0
  /** 键盘是切走时系统收的，等它回来。 */
  @State private var parked = false
  private var m: AppModel { p.m }
  private var motion: Animation {
    calm ? .easeOut(duration: 0.16) : .spring(response: 0.35, dampingFraction: 0.86)
  }
  var body: some View {
    GeometryReader { g in
      ZStack(alignment: .bottom) {
        VStack(spacing: 8) {
            // 横屏打字时只剩一条缝，先让给对话。
            if !cramped { GlassEffectContainer(spacing: 5) { header } }
            if let desk = p.desk, p.home, let project = p.currentProject {
              Overview(p: p, desk: desk, project: project)
            } else if p.desk != nil {
              history.onGeometryChange(for: CGFloat.self) { $0.size.height } action: {
                tight = $0 < 110
                slim = $0 < 36
              }.overlay(alignment: .topLeading) {
                if !size.isAccessibilitySize, !cramped, !slim { Crumb(p: p).padding(.leading, 14).padding(.top, -8) }
              }
            } else if let id = m.talkPath.last ?? m.snap.talks.first?.id {
              TalkDetail(m: m, id: id).onAppear { m.talkPath = [id] }
            } else {
              Spacer()
            }
            if let id = p.approvalID, id == m.approvalTalk, !p.board.active,
               m.cardsTick >= 0, let front = m.gate.front {
              if keyboard > 0 || m.collapsedAsk == front { waiting }
              else {
                AskDeck(m: m, room: max(1,g.size.height - insets.top - insets.bottom))
                  .padding(.horizontal,8)
              }
            }
            if p.nudging && !m.notice.on && m.snap.asks.isEmpty && keyboard == 0 { Nudge(p: p).padding(.horizontal, 8) }
            if p.desk != nil {
              Composer(p: p).padding(.horizontal, 8)
            }
        }
          .overlay(alignment:.topTrailing) {
            if !cramped, let other = m.snap.asks.first(where:{ $0.talk != p.approvalID }) {
              ApprovalLink(m:m,ask:other,excluding:p.approvalID) { p.approve(other) }
                .padding(.trailing,14).padding(.top,44)
            }
          }
          .environment(\.underMenu, p.board.active || p.page == -1)
          .opacity(p.board.active ? Mobile.look.hush.menu : 1)
          .modifier(RestBlur(active: p.board.active))
          .accessibilityHidden(p.board.active)
          if p.board.active && p.page == 0 {
            Color.clear
              .padding(.top, -insets.top - 2)
              .padding(.bottom, -max(keyboard + 6, insets.bottom))
              .padding(.leading, -insets.leading).padding(.trailing, -insets.trailing)
              .contentShape(.rect).onTapGesture { p.board.close() }
          }
          if p.board.mounted && p.page == 0 {
            BoardView().frame(maxWidth: size.isAccessibilitySize ? .infinity : 316)
              .padding(.horizontal, 12).padding(.bottom, p.board.origin == "title" ? 0 : 65)
              .frame(maxWidth: .infinity, maxHeight: .infinity,
                     alignment: p.board.origin == "title" ? .top : .bottomLeading)
              .transition(.identity)
          }
      }
      .padding(.top, insets.top + 2).padding(.bottom, max(keyboard + 6, insets.bottom))
      .padding(.leading, insets.leading).padding(.trailing, insets.trailing)
      .animation(motion, value: p.board.active)
      .animation(p.page == 0 ? motion : nil, value: keyboard)
      .onReceive(
        NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)
      ) { n in
        guard p.page == 0 else { return }
        guard let r = n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
        else {
          keyboard = 0
          return
        }
        let next = max(0, g.size.height - r.minY)
        // 切走时系统会先收起键盘，回来再弹。人没收过它，页面就别跟着缩放两遍
        if next < keyboard, UIApplication.shared.applicationState != .active { parked = true; return }
        parked = false
        keyboard = next
      }
      .task(id: m.active) {
        guard m.active, parked else { return }
        try? await Task.sleep(for: .milliseconds(900))
        if !Task.isCancelled, parked { parked = false; keyboard = 0 }
      }
    }.environment(p.board)
      .overlayPreferenceValue(SendAnchors.self) { anchors in
        if !calm, !p.grains.isEmpty, let input = anchors[.input], let bubble = anchors[.bubble] {
          GeometryReader { g in
            Atoms(source: g[input], target: g[bubble], points: p.grains, start: p.start)
          }.allowsHitTesting(false)
        }
      }
      .task(id: p.start) {
        try? await Task.sleep(for: .milliseconds(780))
        if !Task.isCancelled { p.grains = [] }
      }
      .onChange(of: p.jobs.filter { $0.state == .done }.map(\.id)) { old, new in
        if let j = p.jobs.first(where: { new.contains($0.id) && !old.contains($0.id) }) {
          lamp.ripple(Face.of(j.face).color)
        }
      }
      .onChange(of: p.page) { p.board.close() }
      .task(id: p.page) {
        // 键盘收起时先移走对话，避免一边横滑一边给长列表重排。
        guard keyboard > 0 else { return }
        if p.page == 0 { keyboard = 0; return }
        try? await Task.sleep(for: .milliseconds(460))
        if !Task.isCancelled { keyboard = 0 }
      }
      .onChange(of: p.facing, initial: true) { old, now in
        // 换了一段不算电脑上改过，挑的那些已经清掉了。
        if old.spot != now.spot { return p.settle() }
        guard old.choice != now.choice else { return p.settle() }
        p.follow(now.choice)
        if p.board.origin == "model" { p.board.close() }
      }
      .onChange(of: p.talk?.perm) { old, _ in if p.permission == old { p.permission = nil } }
      .onChange(of: p.talk?.id, initial: true) { _, _ in
        if m.demo == nil { m.client.desk.watchDetails(p.talk, active: m.active) }
      }
      .onChange(of: m.active) { _, active in
        if m.demo == nil { m.client.desk.watchDetails(p.talk, active: active) }
      }
      .onDisappear { m.client.desk.watchDetails(nil, active: m.active) }
      .task(id: p.highlight) {
        guard p.highlight != nil else { return }
        try? await Task.sleep(for: .seconds(2))
        if !Task.isCancelled { p.highlight = nil }
      }
      .task(id: p.locating) {
        guard let hit = p.hit, p.locating != nil else { return }
        let link = m.client.desk
        if let sub = hit.sub {
          let jobs = try? await link.allJobs(hit.talk)
          guard !Task.isCancelled, let jobs else { return }
          if let job = jobs.first(where: { $0.id == sub }) { p.job = job } else { p.lost() }
        } else {
          try? await link.locate(hit.item, in: hit.talk)
          guard !Task.isCancelled else { return }
          switch link.recent.find(hit.item) {
          case .show:
            p.highlight = hit.item
            Launch.shared.item = hit.item
            p.hit = nil
          case .earlier: p.hit = nil
          case .absent: p.lost()
          }
        }
      }
  }
  private var cramped: Bool { tall == .compact && keyboard > 0 }
  /** 键盘开着摆不下卡片，留一行。点了收键盘，卡片就出来，写的字还在。 */
  private var waiting: some View {
    Button {
      m.collapsedAsk = nil
      UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    } label: {
      HStack(spacing: 8) {
        Fin().fill(Color.waiting).frame(width: 14, height: 12)
        Text(approvalCount(m.gate.cards.map { $0.ask })).lineLimit(1).minimumScaleFactor(0.75).font(.subheadline.weight(.medium)).monospacedDigit()
        Spacer(minLength: 0)
        DeskIcon("up", size: 13).foregroundStyle(l.soft)
      }.padding(.horizontal, 14).frame(minHeight: 44).pane(14, small: true)
    }.padding(.horizontal, 8).accessibilityIdentifier("waiting")
  }
  private var header: some View {
    HStack(spacing: 8) {
      Button {
        p.page = -1
      } label: {
        DeskIcon("sideL").frame(width: size.isAccessibilitySize ? 29 : 22, height: 24).frame(
          width: 48, height: 48
        ).pane(15, small: true)
      }
      .accessibilityIdentifier("sidebar").accessibilityLabel(T("左边栏"))
      Trigger(
        key: "title", heading: p.home ? T("项目") : p.talk?.title ?? T("对话"), rows: { p.home ? p.projects() : p.actions(p.talk) }
      ) {
        VStack(alignment: .leading, spacing: 3) {
          Text(
            p.home ? T("总览") : size.isAccessibilitySize
              ? T("对话")
              : (p.talk?.title
                ?? (p.desk == nil ? m.snap.talks.first?.title ?? m.snap.mac : T("新对话")))
          )
          .font(.system(size: 15, weight: .semibold)).lineLimit(size.isAccessibilitySize ? nil : 1).fixedSize(
            horizontal: false, vertical: true
          )
          .accessibilityLabel(p.home ? T("总览") : p.talk?.title ?? m.snap.mac)
          if let talk = p.talk, !size.isAccessibilitySize {
            HStack(spacing: 5) {
              Text(talk.boss + " · " + T("总控")).lineLimit(1)
              if talk.state == .work {
                TimelineView(.periodic(from: .now, by: 1)) { t in
                  Text("· " + stamp(t.date.timeIntervalSince1970 * 1000 - (talk.from ?? talk.since)))
                    .monospacedDigit()
                }
              }
              Kin(jobs: Array(p.jobs.prefix(5)))
            }.font(.system(size: 12.5)).foregroundStyle(l.soft)
          }
        }.padding(.horizontal, 12).padding(.vertical, 7).frame(
          maxWidth: .infinity, minHeight: 48, alignment: .leading
        ).pane(16, small: true)

      }
      Button {
        p.page = 1
      } label: {
        Thumbnail(m: m).frame(width: 56, height: 36).clipShape(.rect(cornerRadius: 9)).padding(6)
          .pane(
            15, small: true
          )
          .overlay(alignment: .bottomTrailing) {
            Circle().fill(m.live ? l.accent : l.soft).frame(width: 8, height: 8).padding(3)
          }
      }.accessibilityIdentifier("screen").accessibilityLabel(T("电脑屏幕"))
    }.padding(.horizontal, 10)
  }
  private func focus(_ proxy: ScrollViewProxy) {
    if let id = Launch.shared.item, p.recent.items.contains(where: { $0.id == id }) {
      Launch.shared.item = nil
      bottom = false
      DispatchQueue.main.async { proxy.scrollTo(id, anchor: .center) }
    }
  }
  /** 上次停在前面哪一条，就摆回那一条。 */
  private func settle(_ proxy: ScrollViewProxy) {
    let turned = shown != p.recent.thread
    shown = p.recent.thread
    if let id = p.back, p.recent.items.contains(where: { $0.id == id }) {
      p.back = nil
      bottom = false
      DispatchQueue.main.async { proxy.scrollTo(id, anchor: .top) }
    } else if turned, p.back == nil, p.m.demo == nil, Launch.shared.item == nil {
      // 等得久了、重试才打开的，列表已经摆定，不会再自己到底。
      DispatchQueue.main.async { proxy.scrollTo("last", anchor: .bottom) }
    }
  }
  private var history: some View {
    let flow = Flow(p.recent.orderedItems, talk: p.talk, members: p.desk?.members ?? [], lookup: p.lookup)
    let follows = !p.folds.moving
      && (!p.outgoing.isEmpty || p.recent.items.last?.t == .say || flow.active != nil && p.recent.items.last?.id == flow.active)
    return ScrollViewReader { proxy in
      VStack(spacing: 0) {
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 12) {
            if size.isAccessibilitySize {
              Crumb(p: p)
              if let talk = p.talk { Headline(text: talk.title) }
            }
            if let blocker = p.desk?.blocker {
              VStack(alignment: .leading, spacing: 8) {
                Text(blocker.0).font(.headline)
                Text(blocker.1).foregroundStyle(l.soft)
              }.fixedSize(horizontal: false, vertical: true)
            }
            if !p.landed {
              // 刚发出去的第一句自己就在这儿摆着，不用再说正在打开。
              // 顶上会浮一行「已归档」「正在重连」，空页面的这一句往下让，别被它盖住。
              if p.outgoing.isEmpty { opening.padding(.top, 40) }
              unsent
            } else if p.fresh {
              if p.outgoing.isEmpty, p.desk?.blocker == nil, let project = p.currentProject {
                Text(phrase("在「{name}」里新开", ["name": project.name])).foregroundStyle(l.soft)
                  .frame(minHeight: 44).padding(.top, 40).accessibilityIdentifier("newIn")
              }
              unsent
            } else {
              if p.recent.more, let id = p.recent.thread {
                Button(T("更早的消息")) { m.client.desk.page(id, older: true) }.buttonStyle(Pill(main: false))
                  .frame(maxWidth: .infinity)
              }
              ForEach(flow.items, id: \.id) { item in
                Message(p: p, item: item, flow: flow, jobs: item.t == .team ? p.jobs : []).equatable()
              }
              unsent
              if !p.jobs.isEmpty && !p.recent.items.contains(where: { $0.t == .team }) {
                Batch(p: p, jobs: p.jobs)
              }
              if !p.changes.isEmpty {
                DisclosureGroup(T("改过的文件") + " · " + String(p.changes.count)) {
                  ForEach(p.changes, id: \.path) { f in
                    Button {
                      p.file = f.path
                    } label: {
                      HStack {
                        Text(f.path)
                        Spacer()
                        if let n = f.add { Text("+\(n)") }
                        if let n = f.del { Text("−\(n)") }
                      }.font(.system(.footnote, design: .monospaced)).frame(minHeight: 44)
                    }
                  }
                }
              }
              if p.changeList?.more == true { Text(T("仅显示最近改过的 500 个文件")).font(.footnote) }
              if let talk = p.talk, talk.state == .work {
                Waiting(talk: talk, jobs: p.jobs)
              }
            }
            Color.clear.frame(height: 1).id("last")
          }.scrollTargetLayout().padding(.horizontal, 18).padding(.top, size.isAccessibilitySize ? 34 : 46)
        }.scrollDismissesKeyboard(.interactively).scrollEdgeEffectStyle(.soft, for: .vertical)
          .defaultScrollAnchor(p.m.demo == nil ? .bottom : .top, for: .initialOffset)
          .onScrollGeometryChange(for: Rest.self) {
            Rest(low: $0.visibleRect.maxY >= $0.contentSize.height - 44, content: $0.contentSize.height, room: $0.containerSize.height)
          } action: { old, now in
            if old.content != now.content || old.room != now.room { resized = Date() }
            if now.low {
              bottom = true
              p.anchor = nil
              news = false
            } else if bottom, follows, p.m.demo == nil, !rolling, Date().timeIntervalSince(resized) < 0.6 {
              // 键盘、附件、没发出那行一下撑高的，不是人往上翻，接着跟到底。撑高和错位常常不在同一拍。
              DispatchQueue.main.async { if bottom, !rolling { proxy.scrollTo("last", anchor: .bottom) } }
            } else {
              bottom = false
            }
          }
          .onScrollTargetVisibilityChange(idType: String.self, threshold: 0.2) { ids in
            if !bottom { p.anchor = ids.first { id in p.recent.items.contains { $0.id == id } } }
          }
          .onScrollGeometryChange(for: Bool.self) {
            $0.contentOffset.y > 0
          } action: { _, value in
            p.scrolled = value
          }
          .onScrollPhaseChange { _, phase in
            rolling = phase != .idle
            #if DEBUG && targetEnvironment(simulator)
              if phase == .interacting { FrameProbe.shared.begin("scroll") }
            #endif
            lamp.touched = CACurrentMediaTime()
          }
          // 流式回复只在布局高度真的变化时跟随底部，避免为每个字定位整条长列表。
          .defaultScrollAnchor(bottom && follows ? .bottom : nil, for: .sizeChanges)
          .onChange(of: p.recent.items.map(\.id), initial: true) { settle(proxy); focus(proxy); p.tidy() }
          .onChange(of: p.recent.items.last) { if !bottom { news = true } }
          .onChange(of: p.recent.thread) { news = false }
          .onChange(of: Launch.shared.item) { focus(proxy) }
          .onChange(of: p.start) { proxy.scrollTo("last", anchor: .bottom) }
          .clipped()
          // 项目名浮在这一条上，正文滚到它底下以前先淡掉，不从它后面穿过去。
          .mask {
            VStack(spacing: 0) {
              if !size.isAccessibilitySize, !cramped, !slim {
                Color.clear.frame(height: 26)
                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: 18)
              }
              Color.black
            }
          }
          .overlay(alignment: .bottomTrailing) {
            if !bottom, !tight {
              Button {
                withAnimation(motion) { proxy.scrollTo("last", anchor: .bottom) }
              } label: {
                DeskIcon("down").frame(width: 40, height: 40).pane(12, small: true)
                  .overlay(alignment: .topTrailing) {
                    if news { Circle().fill(l.accent).frame(width: 9, height: 9).offset(x: 2, y: -2) }
                  }.frame(width: 44, height: 44)
              }.accessibilityLabel(T("到最新")).accessibilityValue(news ? T("有新结果") : "").accessibilityIdentifier("latest")
                .padding(.horizontal, 12).padding(.bottom, 4).transition(.opacity)
            }
          }.animation(.easeOut(duration: 0.16), value: bottom)
      }
    }
  }
  private var opening: some View {
    HStack(spacing: 9) {
      if !m.client.desk.stalled {
        ProgressView().controlSize(.small).tint(l.soft)
        Text(T("正在打开")).foregroundStyle(l.soft)
      } else if let id = m.client.desk.wanted, m.client.desk.opened {
        Text(T("没打开")).foregroundStyle(l.paint("amber"))
        Button(T("重试")) { m.client.desk.page(id) }.buttonStyle(Pill())
      } else {
        Text(T("没打开，接上后自动打开")).foregroundStyle(l.soft)
      }
    }.font(.footnote).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).accessibilityIdentifier("fetching")
  }
  private var unsent: some View {
    ForEach(p.outgoing) { one in Leaving(p: p, one: one) }
  }
}

/** 你说的那一句。 */
private struct Bubble: View {
  let text: String
  @Environment(\.look) private var l
  var body: some View {
    let shape = UnevenRoundedRectangle(topLeadingRadius: 20, bottomLeadingRadius: 20, bottomTrailingRadius: 6, topTrailingRadius: 20)
    Text(text)
      .anchorPreference(key: SendAnchors.self, value: .bounds) { [.bubble: $0] }
      .padding(.horizontal, 15).padding(.vertical, 10)
      .background(l.paint("bubble"), in: shape)
      .overlay { shape.strokeBorder(l.paint("bubbleLine")) }
      .frame(maxWidth: .infinity, alignment: .trailing)
  }
}
/** 点了发送、对话里还没有的那句。 */
struct Leaving: View {
  let p: Pocket, one: Outgoing
  @Environment(\.look) private var l
  @Environment(\.lamp) private var lamp
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    VStack(alignment: .trailing, spacing: 6) {
      if !one.text.isEmpty { Bubble(text: one.text) }
      ForEach(one.files, id: \.self) { path in
        HStack {
          DeskIcon("file")
          Text(pathName(path)).lineLimit(1).truncationMode(.middle)
        }.font(.system(.footnote, design: .monospaced))
      }
      switch one.stage {
      case .going: Text(T("正在发送")).font(.footnote).foregroundStyle(l.soft).accessibilityIdentifier("sending")
      case .sent: EmptyView()
      case .failed:
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .trailing, spacing: 6)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
          Text(T("没发出")).foregroundStyle(l.paint("amber")).accessibilityIdentifier("unsent")
          Button(T("重发")) { p.resend(one.id, lamp) }.buttonStyle(Pill()).disabled(p.sending).accessibilityIdentifier("resend")
          Button(T("放回输入框")) { p.reclaim(one.id) }.buttonStyle(Pill(main: false)).accessibilityIdentifier("reclaim")
        }.font(.footnote)
      }
    }.frame(maxWidth: .infinity, alignment: .trailing)
  }
}
/** 正文里的按钮。主要的带底色，次要的只描边，都有 44 高。 */
struct Pill: ButtonStyle {
  var main = true
  @Environment(\.look) private var l
  @Environment(\.isEnabled) private var on
  @Environment(\.accessibilityReduceMotion) private var calm
  func makeBody(configuration c: Configuration) -> some View {
    let shape = RoundedRectangle(cornerRadius: 12)
    c.label.font(.footnote.weight(.semibold)).foregroundStyle(main ? l.accent : l.ink)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, 14).padding(.vertical, 6).frame(minWidth: 44, minHeight: 44)
      .background { if main { shape.fill(l.paint("on")) } else { shape.strokeBorder(l.paint("line")) } }
      .contentShape(.rect).scaleEffect(!calm && c.isPressed ? 0.97 : 1).opacity(!on ? 0.4 : c.isPressed ? 0.76 : 1)
      .animation(.easeOut(duration: 0.16), value: c.isPressed)
  }
}
/** 第一次点头以后问的那一句。系统里关着通知的，换成去哪儿开。 */
private struct Nudge: View {
  let p: Pocket
  @Environment(\.look) private var l
  @Environment(\.dynamicTypeSize) private var size
  var body: some View {
    let denied = p.m.notice.denied
    let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) : AnyLayout(HStackLayout(spacing: 8))
    layout {
      Text(T(denied ? "通知没有打开" : "离开时也提醒我")).font(.subheadline).fixedSize(horizontal: false, vertical: true)
      if !size.isAccessibilitySize { Spacer(minLength: 4) }
      Button(T(denied ? "去打开" : "打开提醒")) {
        if denied, let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
        else { p.nudge(true) }
      }.buttonStyle(Pill()).disabled(p.m.notice.busy).accessibilityIdentifier("nudgeYes")
      Button(T("不用")) { p.nudge(false) }.buttonStyle(Pill(main: false)).accessibilityIdentifier("nudgeNo")
    }.padding(.leading, 14).padding(.trailing, 6).padding(.vertical, 5).frame(maxWidth: .infinity, alignment: .leading)
      .pane(16, small: true).accessibilityElement(children: .contain).accessibilityIdentifier("nudge")
      // 从系统设置里开了通知回来，这一行跟着变。
      .onChange(of: p.m.active) { if p.m.active { Task { await p.m.notice.check() } } }
  }
}

/** 要前后几条一起看才知道的事，整页只算一次。每一条只拿自己那份，推送来一步，别的行不用重画。 */
struct Flow {
  let items: [DeskItem], talk: DeskTalk?, members: [Desktop.Member], job: Work?
  let active: String?, lookup: DeskLink?
  fileprivate let cut: String?
  fileprivate var leads = [String: DeskNote]()
  init(_ items: [DeskItem], talk: DeskTalk?, members: [Desktop.Member], job: Work? = nil, lookup: DeskLink? = nil) {
    self.items = items
    self.lookup = lookup
    self.members = members
    // 正在干什么、航迹一直在变，消息用不着。
    var still = talk, own = job
    still?.now = nil; still?.jobs = []; still?.count = nil; still?.more = nil; still?.used = nil
    own?.now = nil; own?.trail = nil
    self.talk = still
    self.job = own
    active = job.map { $0.state == .work || $0.state == .ask ? items.working(since: $0.from ?? 0) : nil }
      ?? talk.flatMap { $0.busy && job == nil ? items.working(since: $0.from ?? $0.since) : nil }
    cut = items.last { $0.t == .cut }?.id
    var before: DeskNote?
    for item in items {
      guard let note = item.note, note.k == .lead else { continue }
      leads[item.id] = before
      before = note
    }
  }
}

struct Message: View, Equatable {
  let p: Pocket, item: DeskItem
  @Environment(\.look) var l
  private let talk: DeskTalk?, members: [Desktop.Member], job: Work?, jobs: [Work]
  private let requirement: Bool, live: Bool, last: Bool, previous: DeskNote?, lookup: DeskLink?
  @Environment(\.dynamicTypeSize) private var size
  init(p: Pocket, item: DeskItem, flow: Flow, jobs: [Work] = [], requirement: Bool = false) {
    self.p = p
    self.item = item
    self.jobs = jobs
    self.requirement = requirement
    talk = flow.talk
    members = flow.members
    job = flow.job
    lookup = flow.lookup
    live = flow.active == item.id
    last = flow.cut == item.id
    previous = flow.leads[item.id]
  }
  nonisolated static func == (a: Self, b: Self) -> Bool {
    a.item == b.item && a.live == b.live && a.last == b.last && a.requirement == b.requirement && a.previous == b.previous
      && a.talk == b.talk && a.job == b.job && a.members == b.members && a.jobs == b.jobs && a.lookup === b.lookup
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 7) {
      switch item.t {
      case .me:
        if item.mid == true { Text(T("执行中插入")).font(.footnote).foregroundStyle(l.soft) }
        Bubble(text: item.text ?? "")
        if item.wait == true && talk?.state != .unknown && job == nil {
          HStack {
            Text(T("已排队")).foregroundStyle(l.soft)
            Button(T("撤回")) { p.withdraw(item) }.disabled(p.withdrawing.contains(item.id))
              .foregroundStyle(l.accent).frame(minHeight: 44)
          }.font(.footnote).frame(maxWidth: .infinity, alignment: .trailing)
        }
      case .say:
        if requirement { Text(T("任务要求")).font(.headline) }
        Reply(text: item.text ?? "", live: item.live == true,
              files: p.demo != nil && p.talk?.id == talk?.id ? p.changes.map(\.path) : [],
              lookup: lookup,
              project: talk?.project) { p.openFile($0) }
        let author = item.by ?? job?.name ?? talk?.boss ?? ""
        let face = members.member(author)?.face ?? job?.face ?? talk?.face
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout())
        layout {
          if let face { FaceIcon(face: face, size: 14, busy: item.live == true) }
          Text(members.name(author))
          if item.live == true, let talk, talk.state == .work {
            TimelineView(.periodic(from: .now, by: 1)) { time in
              Text(stamp(time.date.timeIntervalSince1970 * 1000 - (job?.from ?? talk.from ?? talk.since))).monospacedDigit()
            }
          } else {
            Text(moment(item.at)).monospacedDigit()
          }
          // 手指碰得到的有 44，行高不跟着变。
          Button { UIPasteboard.general.string = item.text; p.m.say(T("已复制")) } label: { DeskIcon("copy").frame(width: 44, height: 44) }
            .padding(.vertical, -13).padding(.leading, -8).accessibilityLabel(T("复制")).accessibilityIdentifier("copyReply")
        }.font(.footnote).foregroundStyle(l.soft)
      case .team:
        if case .list(let ids) = item.jobs {
          Batch(p: p, jobs: jobs.batch(ids)).padding(.top, 16)
        }
      case .steps:
        if let list = item.list, !list.isEmpty { StepGroup(id: item.id, list: list, live: live, folds: p.folds) }
      case .cut:
        let active = job == nil && item.done != true && talk?.state != .unknown && last
        Text(item.why?.label ?? T("断了")).foregroundStyle(l.paint("amber"))
        Text(moment(item.at)).font(.footnote).foregroundStyle(l.soft)
        if let text = item.text, !text.isEmpty { Text(text) }
        if active, let talk, talk.waiting || talk.state == .cut {
          if talk.waiting {
            Text(talk.wait?.until.map { phrase("预计 {at} 恢复，届时自动接着做", ["at": moment($0)]) }
                 ?? T("恢复时间未知，每半小时重试一次"))
          }
          let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
          layout {
            Button(T("现在接着做")) { p.resume(talk) }.buttonStyle(Pill())
            if talk.waiting {
              Button(T("不等了")) { p.perform(Methods.stop, .init(talk: talk.id, waitOnly: true)) }.buttonStyle(Pill(main: false))
            }
          }
        }
      case .note:
        if let note = item.note {
          let label = Text(note.label(members, previous: previous)).font(.footnote).foregroundStyle(l.soft)
          if note.k == .older || note.k == .compact {
            HStack {
              Rule()
              label.layoutPriority(1).multilineTextAlignment(.center)
              Rule()
            }
          } else {
            HStack(alignment: .firstTextBaseline) {
              DeskIcon(note.k == .bring ? "book" : note.k == .back || note.k == .renew ? "right" : "swap")
                .foregroundStyle(l.soft)
              label
            }
          }
        }
      case .picked:
        VStack(alignment: .leading, spacing: 7) {
          HStack {
            if let face = members.member(item.who)?.face { FaceIcon(face: face, size: 16) }
            Text(phrase("{name} 询问", ["name": members.name(item.who)])).font(.footnote).foregroundStyle(l.soft)
          }
          Text(item.ask ?? "")
          HStack { DeskIcon("user"); Text(T("你的回复")) }.font(.footnote).foregroundStyle(l.soft)
          Text(item.text ?? "").fontWeight(.medium)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(12).background(l.paint("sunk"), in: .rect(cornerRadius: 12))
      case .memo:
        HStack(alignment: .firstTextBaseline) {
          DeskIcon("book")
          Text(item.memory)
        }.font(.footnote).foregroundStyle(l.soft)
      case .end:
        if let ending = item.ending { Text(ending).font(.footnote).foregroundStyle(l.soft) }
      }
      if item.cut == true { Text(T("已截短，请到电脑上查看全文")).font(.footnote).foregroundStyle(l.soft) }
      if case .list(let files) = item.files {
        ForEach(files, id: \.self) { path in
          Button {
            p.openFile(path)
          } label: {
            HStack {
              DeskIcon("file")
              Text(pathName(path))
            }.font(.system(.footnote, design: .monospaced))
          }
        }
      }
    }.background(p.highlight == item.id ? l.paint("hover") : Color.clear, in: .rect(cornerRadius: 8))
    .contentShape(.rect).onLongPressGesture {
      if let text = item.text, p.job == nil {
        p.board.heading = item.by.map(members.name) ?? T("对话")
        p.board.open(
          "message",
          [
            Option(T("复制"), "copy") { UIPasteboard.general.string = text },
            Option(T("选字"), "edit") { p.selection = text },
            Option(T("引用到输入框"), "quote") {
              p.draft += "> " + text.replacingOccurrences(of: "\n", with: "\n> ") + "\n"
            },
          ])
      }
    }
  }
}
struct CodeBlock: View {
  let text: String
  @ScaledMetric var point: CGFloat = 14
  var controls = false
  @State var zoom = 1.0
  var body: some View {
    if controls {
      HStack(spacing: 12) {
        Button { zoom = FileReader.scale(zoom - 0.15) } label: { Text("A−").frame(minWidth: 44, minHeight: 44) }.accessibilityLabel(T("缩小字号"))
        Button { zoom = FileReader.scale(zoom + 0.15) } label: { Text("A+").frame(minWidth: 44, minHeight: 44) }.accessibilityLabel(T("放大字号"))
      }.font(.headline).buttonStyle(DeskPress()).frame(minHeight: 44)
    }
    ScrollView(.horizontal) {
      Text(text).font(.system(size: point * zoom, design: .monospaced)).textSelection(.enabled)
    }
    .simultaneousGesture(
      MagnifyGesture().onEnded { zoom = FileReader.scale(zoom * $0.magnification) })
  }
}

private struct Waiting: View {
  let talk: DeskTalk, jobs: [Work]
  @Environment(\.look) var look
  var body: some View {
    let working = jobs.filter(\.running)
    let team = working.enumerated().filter { i, job in
      !working.prefix(i).contains { $0.name == job.name }
    }.map(\.element)
    HStack(spacing: 5) {
      FaceIcon(face: talk.face, size: 15, busy: true)
      RunDots()
      if team.isEmpty {
        Text(talk.now ?? "")
      } else {
        ForEach(Array(team.prefix(5).enumerated()), id: \.element.id) { i, job in FaceIcon(face: job.face, size: 15, busy: true, order: i) }
        Text(
          T("等 {who} 交回").replacingOccurrences(
            of: "{who}",
            with: team.map(\.name).joined(separator: Language.shared.code == "en" ? ", " : "、")))
      }
      Spacer(minLength: 0)
      if let from = working.compactMap(\.from).min() {
        TimelineView(.periodic(from: .now, by: 1)) { time in
          Text(stamp(time.date.timeIntervalSince1970 * 1000 - from)).monospacedDigit()
        }
      }
    }.font(.footnote).foregroundStyle(look.soft)
  }
}

import PhotosUI
import SwiftUI

@MainActor @Observable final class Pocket {
  let m: AppModel
  let board = Board()
  var demo: Recent?
  var page = 0
  var project: String?
  var fresh = false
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
      Option(T("归档"), "archive") {
        self.perform(Methods.set, .init(id: t.id, gone: .some(.archived))) { _ in
          if self.talk?.id == t.id { self.select(nil) }
        }
      })
    if t.canStop {
      rows.append(Option(T("停止"), "stop") { self.perform(Methods.stop, .init(talk: t.id)) })
    }
    return rows
  }
  var job: Work?
  var file: String? { didSet { if file == nil { preview = false } } }
  var preview = false
  var hit: SearchResults.Hit?
  var highlight: String?
  var locating: String? { hit?.talk == talk?.id ? hit?.item : nil }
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
  var canSend: Bool { desk != nil && desk?.blocker == nil && talk?.state != .unknown && leader?.ready == true }
  var model: String?
  var effort: Effort?
  var permission: Permission?
  var boss: String?
  var split: Bool?
  var fast: Bool?
  var editing = false
  var draft = ""
  var paths = [String]()
  var sending = false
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
  var talk: DeskTalk? { fresh ? nil : desk?.talks.first { $0.id == recent.thread } }
  var currentProject: Desktop.Project? {
    desk?.projects.first { $0.id == (project ?? talk?.project) } ?? desk?.projects.first
  }
  var leader: Desktop.Member? {
    let selected = desk?.members.first { $0.id == (boss ?? talk?.who ?? currentProject?.boss) }
    if talk != nil || selected?.ready == true && selected?.lead == true { return selected }
    return desk?.members.first { $0.ready && $0.lead == true }
  }
  var selectedModel: Desktop.Member.Model? {
    leader?.models.first { $0.id == (model ?? talk?.model) } ?? leader?.models.first
  }
  /** 输入框里的提示，和桌面一样分三种。 */
  var prompt: String {
    if let talk { return T(talk.busy ? "补充要求，或调整方向…" : "接着说…") }
    return leader.map { phrase("向 {name} 描述你的任务", ["name": $0.name]) } ?? T("说点什么")
  }
  var intensity: Effort { effort ?? talk?.effort ?? selectedModel?.efforts?.first ?? .medium }
  var mode: Permission { permission ?? talk?.perm ?? .ask }
  var divided: Bool { split ?? (talk?.mode == .split) }
  var jobs: [Work] {
    guard let talk else { return [] }
    return demo == nil ? m.client.desk.cachedJobs(talk) : talk.jobs
  }
  init(_ m: AppModel) {
    self.m = m
    board.feel = m.feel
    demo = m.demo?.recent()
    if let shot = m.demo?.shot {
      if shot == .queued { demo?.items[0].wait = true }
      if shot == .source { file = "Weather.swift" }
      if shot == .nofiles || shot == .nojobs { target = talk; list = shot == .nofiles ? .files : .work }
      if shot == .nochats { demo?.desk?.talks = [] }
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
    drafts[talk?.id ?? ""] = draft
    files[talk?.id ?? ""] = paths
    return Place(page: page, panel: m.panel == .scan || m.panel == .paste ? nil : m.panel?.rawValue, project: project, fresh: fresh,
      anchor: fresh ? nil : anchor, attempts: attempts, draftBoss: fresh ? boss : nil, drafts: drafts.filter { !$0.value.isEmpty }, files: files.filter { !$0.value.isEmpty })
  }
  func restore(_ place: Place) {
    page = place.page
    project = place.project
    fresh = place.fresh
    anchor = place.anchor
    back = place.anchor
    boss = place.draftBoss
    attempts = place.attempts ?? SendAttempts()
    drafts = place.drafts
    attachments = place.files
    draft = drafts[talk?.id ?? ""] ?? ""
    paths = attachments[talk?.id ?? ""] ?? []
  }
  func reset() {
    model = nil
    effort = nil
    permission = nil
    boss = nil
    split = nil
    fast = nil
    paths = []
  }
  func select(_ id: String?, result: SearchResults.Hit? = nil) {
    hit = result
    highlight = nil
    attachments[talk?.id ?? ""] = paths
    drafts[talk?.id ?? ""] = draft
    draft = drafts[id ?? ""] ?? ""
    reset()
    paths = attachments[id ?? ""] ?? []
    page = 0
    fresh = id == nil
    guard let id else { return }
    project = nil
    if let d = m.demo {
      demo = d.recent(id)
    } else if desk != nil {
      m.client.desk.page(id)
    } else {
      m.talkPath = [id]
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
    guard !sending else { return }
    let text = draft
    if text.isEmpty && paths.isEmpty {
      if let talk, talk.canStop { perform(Methods.stop, .init(talk: talk.id)) }
      return
    }
    guard canSend, let project = currentProject, let lead = leader else { return }
    var request = TalkSend(
      project: project.id, to: talk == nil ? .new : .same, talk: talk?.id,
      mode: divided ? .split : .solo,
      boss: lead.id, model: selectedModel?.id ?? "", effort: intensity, perm: mode, text: text,
      files: paths.isEmpty ? nil : paths, fast: fast)
    let link = m.client.desk
    func complete(_ created: String?) {
      attempts.clear(request.talk)
      if talk?.id == request.talk {
        if draft == text {
          draft = ""
          grains = Atoms.trace(text)
          start = Date()
        }
        if paths == (request.files ?? []) { paths = [] }
        if let created { select(created) }
      } else {
        let key = request.talk ?? ""
        if drafts[key] == text { drafts[key] = nil }
        if attachments[key] == request.files { attachments[key] = nil }
      }
      light.ripple(Face.of(lead.face).color)
    }
    if m.demo != nil {
      demo?.items.append(.init(id: UUID().uuidString, at: Date().timeIntervalSince1970 * 1000, t: .me, text: text))
      complete(nil)
      return
    }
    // 重连时缓存里可能还是上一版电脑的能力，等这次打开桌面的回执。
    guard link.opened else { failure = T("没有发出，内容已保留"); return }
    attempts.prepare(&request, supported: link.supportsSendID)
    link.keep(place)
    link.flush()
    sending = true
    link.request(Methods.send, request) { [self] result in
      sending = false
      switch result {
      case .success(let reply):
        complete(request.talk == nil ? reply.talk : nil)
        link.keep(place)
        link.flush()
      case .failure: failure = T("没有发出，内容已保留")
      }
    }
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
  @State private var bottom = true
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
            GlassEffectContainer(spacing: 5) { header }
            if p.desk != nil {
              history
            } else if let id = m.talkPath.last ?? m.snap.talks.first?.id {
              TalkDetail(m: m, id: id).onAppear { m.talkPath = [id] }
            } else {
              Spacer()
            }
            if p.page == 0 && !m.snap.asks.isEmpty && keyboard == 0 && !p.board.active {
              AskDeck(m: m, room: g.size.height * (size.isAccessibilitySize ? 0.65 : 0.53), desk: p.desk).padding(.horizontal, 8)
            }
            if p.desk != nil {
              Composer(p: p).padding(.horizontal, 8)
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
        key: "title", heading: p.talk?.title ?? T("对话"), rows: { p.actions(p.talk) }
      ) {
        VStack(alignment: .leading, spacing: 3) {
          Text(
            size.isAccessibilitySize
              ? T("对话")
              : (p.talk?.title
                ?? (p.desk == nil ? m.snap.talks.first?.title ?? m.snap.mac : T("新对话")))
          )
          .font(.system(size: 15, weight: .semibold)).lineLimit(size.isAccessibilitySize ? nil : 1).fixedSize(
            horizontal: false, vertical: true
          )
          .accessibilityLabel(p.talk?.title ?? m.snap.mac)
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
      DispatchQueue.main.async { proxy.scrollTo(id, anchor: .center) }
    }
  }
  /** 上次停在前面哪一条，就摆回那一条。 */
  private func settle(_ proxy: ScrollViewProxy) {
    guard let id = p.back, p.recent.items.contains(where: { $0.id == id }) else { return }
    p.back = nil
    DispatchQueue.main.async { proxy.scrollTo(id, anchor: .top) }
  }
  private var history: some View {
    let flow = Flow(p.recent.orderedItems, talk: p.talk, members: p.desk?.members ?? [], lookup: p.lookup)
    return ScrollViewReader { proxy in
      VStack(spacing: 0) {
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 12) {
            if size.isAccessibilitySize, let talk = p.talk { Headline(text: talk.title) }
            if let blocker = p.desk?.blocker {
              VStack(alignment: .leading, spacing: 8) {
                Text(blocker.0).font(.headline)
                Text(blocker.1).foregroundStyle(l.soft)
              }.fixedSize(horizontal: false, vertical: true)
            }
            if !p.fresh {
              if p.recent.more, let id = p.recent.thread {
                Button(T("更早的消息")) { m.client.desk.page(id, older: true) }
              }
              ForEach(flow.items, id: \.id) { item in
                Message(p: p, item: item, flow: flow, jobs: item.t == .team ? p.jobs : []).equatable()
              }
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
          }.scrollTargetLayout().padding(.horizontal, 18).padding(.top, 34)
        }.scrollDismissesKeyboard(.interactively).scrollEdgeEffectStyle(.soft, for: .vertical)
          .defaultScrollAnchor(p.m.demo == nil ? .bottom : .top, for: .initialOffset)
          .onScrollGeometryChange(for: Bool.self) {
            $0.visibleRect.maxY >= $0.contentSize.height - 44
          } action: { _, v in
            bottom = v
            if v { p.anchor = nil }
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
            #if DEBUG && targetEnvironment(simulator)
              if phase == .interacting { FrameProbe.shared.begin("scroll") }
            #endif
            lamp.touched = CACurrentMediaTime()
          }
          // 流式回复只在布局高度真的变化时跟随底部，避免为每个字定位整条长列表。
          .defaultScrollAnchor(
            bottom && !p.folds.moving && (p.recent.items.last?.t == .say || flow.active != nil && p.recent.items.last?.id == flow.active)
              ? .bottom : nil, for: .sizeChanges)
          .onChange(of: p.recent.items.map(\.id), initial: true) { settle(proxy); focus(proxy) }
          .onChange(of: Launch.shared.item) { focus(proxy) }
          .onChange(of: p.start) { proxy.scrollTo("last", anchor: .bottom) }
          .clipped()
        if !bottom {
          HStack {
            Spacer(minLength: 0)
            Button {
              proxy.scrollTo("last", anchor: .bottom)
            } label: {
              DeskIcon("down").frame(width: 40, height: 40).pane(12, small: true).frame(
                width: 44, height: 44)
            }.accessibilityLabel(T("到最新")).padding(.horizontal, 12).padding(.bottom, 4)
          }
        }
      }
    }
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
        Text(item.text ?? "")
          .anchorPreference(key: SendAnchors.self, value: .bounds) { [.bubble: $0] }
          .padding(.horizontal, 15).padding(.vertical, 10)
          .background(
            l.paint("bubble"),
            in: .rect(
              topLeadingRadius: 20, bottomLeadingRadius: 20, bottomTrailingRadius: 6,
              topTrailingRadius: 20)
          )
          .overlay {
            UnevenRoundedRectangle(
              topLeadingRadius: 20, bottomLeadingRadius: 20, bottomTrailingRadius: 6,
              topTrailingRadius: 20
            ).strokeBorder(l.paint("bubbleLine"))
          }
          .frame(maxWidth: .infinity, alignment: .trailing)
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
          if let face { FaceIcon(face: face, size: 14) }
          Text(members.name(author))
          if item.live == true, let talk, talk.state == .work {
            TimelineView(.periodic(from: .now, by: 1)) { time in
              Text(stamp(time.date.timeIntervalSince1970 * 1000 - (job?.from ?? talk.from ?? talk.since))).monospacedDigit()
            }
          } else {
            Text(moment(item.at)).monospacedDigit()
          }
          Button { UIPasteboard.general.string = item.text; p.m.say(T("已复制")) } label: { DeskIcon("copy") }
            .accessibilityLabel(T("复制"))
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
          Button(T("现在接着做")) { p.perform(Methods.resume, .init(talk: talk.id)) }
          if talk.waiting {
            Button(T("不等了")) { p.perform(Methods.stop, .init(talk: talk.id, waitOnly: true)) }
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
        p.board.heading = item.by ?? T("对话")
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
      FaceIcon(face: talk.face, size: 15)
      Text("····")
      if team.isEmpty {
        Text(talk.now ?? "")
      } else {
        ForEach(team.prefix(5), id: \.id) { job in FaceIcon(face: job.face, size: 15) }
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

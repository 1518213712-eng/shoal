import SwiftUI

struct Computer: View {
  let p: Pocket
  @State private var state: PowerState?
  @Environment(\.look) var look
  @Environment(\.dynamicTypeSize) var size
  private var m: AppModel { p.m }
  var body: some View {
    PageBody(title: m.snap.mac, done: { m.panel = nil }) {
      others
      if m.picture.preview != nil {
        Button {
          p.page = 1
          m.panel = nil
        } label: {
          Thumbnail(m: m).aspectRatio(1.6, contentMode: .fit).clipShape(.rect(cornerRadius: 17))
        }.accessibilityLabel(T("电脑屏幕"))
      }
      if state == nil { Text(connection(m)).monospacedDigit() }
      if let why = detour(m) {
        Text(why).font(.footnote).foregroundStyle(look.soft).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("detour")
      }
      if let s = state {
        info(s)
        let layout =
          size.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout())
        let screen = m.snap.macScreen
        layout {
          if screen.locked { command("解锁", "unlock") { m.openMac() } } else { command("锁屏", "lock") { m.power(.lock) } }
          if screen.dark { command("点亮", "light") { m.power(.light) } } else { command("熄屏", "moon") { m.power(.dark) } }
        }.disabled(!m.live)
        if m.snap.can.contains(.unlock) {
          Text(T("锁屏、熄屏以后，随时能在这里点亮和解锁")).font(.footnote).foregroundStyle(look.soft)
        }
        Rule()
        Toggle(
          isOn: Binding(
            get: { s.awake },
            set: { on in
              if m.demo != nil { state?.awake = on } else { p.perform(Methods.awake, .init(on: on)) { _ in refresh() } }
            })
        ) {
          VStack(alignment: .leading) {
            Text(T("随时连得上"))
            Text(T("屏幕可以黑，电脑不睡。合上盖子、电量低于 20% 时仍会睡。")).font(.footnote).foregroundStyle(look.soft).fixedSize(
              horizontal: false, vertical: true)
          }.multilineTextAlignment(.leading)
        }
        Rule()
        if s.allowed == true {
          Hold(title: T("按住关机"), icon: "power") { m.power(.off) }.disabled(!m.live)
          if let talks = p.desk?.talks {
            Text(phrase("按住 1 秒，会中断 {n} 件正在做的活。", ["n": String(talks.reduce(0) { $0 + $1.interrupted })])).font(.footnote)
          }
          Text(T("关机以后，要有人到电脑前按开机键")).font(.footnote)
        } else {
          Text(T("关机") + " · " + T("需要在电脑上点一次")).font(.footnote)
        }
      }
      Rule()
      Button(T("断开连接")) {
        m.panel = nil
        m.leave()
      }.frame(minHeight: 44)
    }.onChange(of: m.live, initial: true) { if m.live || m.demo != nil { refresh() } }
  }
  /** 记住的不止一台才列出来。眼前这台打勾，点别的直接换过去。 */
  @ViewBuilder private var others: some View {
    if m.macs.contains(where: { $0.origin != m.snap.origin }) {
      VStack(alignment: .leading, spacing: 0) {
        Text(T("换一台电脑")).font(.footnote).foregroundStyle(look.soft).padding(.bottom, 4)
        // 只连这一次的不在记住的里面，也要看得见自己在哪台
        if !m.macs.contains(where: { $0.origin == m.snap.origin }) { choice(m.snap.mac, nil, "display") {} }
        ForEach(m.macs) { mac in
          let here = mac.origin == m.snap.origin
          choice(mac.name, here ? nil : mac.asleep == true ? T("它睡着了") : mac.seen.map {
            L("home.seen", name: Progress.ago($0.timeIntervalSince1970 * 1000, now: Date.now.timeIntervalSince1970 * 1000))
          } ?? "", mac.asleep == true && !here ? "moon" : "display") { m.swap(mac) }
        }
      }
      Rule()
    }
  }
  /** 没有第二行字的就是眼前这台。 */
  private func choice(_ name: String, _ note: String?, _ icon: String, _ go: @escaping () -> Void) -> some View {
    Button(action: go) {
      HStack(spacing: 12) {
        DeskIcon(icon).foregroundStyle(note == nil ? look.accent : look.soft)
        VStack(alignment: .leading, spacing: 2) {
          Text(name).font(.body.weight(note == nil ? .semibold : .regular))
          let line = note ?? connection(m)
          if !line.isEmpty { Text(line).font(.footnote).foregroundStyle(look.soft).monospacedDigit() }
        }.fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        if note == nil { DeskIcon("check").foregroundStyle(look.accent) }
      }.padding(.vertical, 6).frame(minHeight: 52)
    }.allowsHitTesting(note != nil).accessibilityAddTraits(note == nil ? .isSelected : []).accessibilityIdentifier(note == nil ? "thisMac" : "otherMac")
  }
  private func info(_ s: PowerState) -> some View {
    let mins = max(0, Int((Date().timeIntervalSince1970 - s.up / 1000) / 60))
    return ViewThatFits(in: .horizontal) {
      HStack { readings(s, mins, spaced: true) }.frame(maxWidth: .infinity)
      VStack(alignment: .leading) { readings(s, mins) }
    }.font(.caption).monospacedDigit().foregroundStyle(look.soft).frame(maxWidth: .infinity)
  }
  @ViewBuilder private func readings(_ s: PowerState, _ mins: Int, spaced: Bool = false) -> some View {
    if let b = s.battery {
      Text("\(Int(b.left))% · " + T(s.ac ? "接通电源" : b.charging ? "充电中" : "使用电池"))
      if spaced { Spacer(minLength: 4) }
    }
    Text(T("开机") + " \(mins / 60)h \(mins % 60)m")
    if spaced { Spacer(minLength: 4) }
    Text(connection(m))
  }
  private func command(_ title: String, _ icon: String, _ run: @escaping () -> Void) -> some View {
    Button(action: run) {
      HStack {
        DeskIcon(icon)
        Text(T(title)).fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, minHeight: 44).padding(3).background(
        look.paint("on"), in: .rect(cornerRadius: 17))
    }.accessibilityIdentifier(icon)
  }
  private func refresh() {
    if m.demo != nil {
      state = PowerState(
        laptop: true, ac: true, battery: .init(left: 86, charging: true),
        up: (Date().timeIntervalSince1970 - 23220) * 1000, vault: true, awake: true, allowed: true, nets: [])
    } else if m.snap.can.contains(.power) {
      p.perform(Methods.power, Empty()) { state = $0 }
    }
  }
}

/** 子页一层层叠着。对话那头只管指一下要看什么，叠成几层、从哪儿来的在这儿记。 */
struct Trail: Equatable {
  enum Layer: Hashable { case words, rename, work, files, job(String), file(String, preview: Bool) }
  private(set) var layers: [Layer]
  init(_ now: Layer?, in list: Layer?) { layers = Self.start(now, list) }
  private static func start(_ now: Layer?, _ list: Layer?) -> [Layer] { [list, now].compactMap { $0 }.reduce(into: []) { if $0.last != $1 { $0.append($1) } } }
  /** 眼前换了一样：退回看过的那层，或者往上叠一层；从别处来的就从头叠。 */
  mutating func see(_ now: Layer?, in list: Layer?) {
    guard let now, let first = layers.first, [.work, .files].contains(first) ? first == list : list == nil else { return layers = Self.start(now, list) }
    if let i = layers.firstIndex(of: now) { return layers.removeSubrange((i + 1)...) }
    guard let last = layers.last, Self.follows(last, now) else { return layers = Self.start(now, list) }
    layers.append(now)
  }
  private static func follows(_ a: Layer, _ b: Layer) -> Bool {
    switch (a, b) {
    case (.work, .job), (.files, .file), (.job, .file): true
    default: false
    }
  }
  /** 退一层以后露出来的是哪层。空的就是回到对话。 */
  var below: Layer? { layers.dropLast().last }
}
extension Pocket {
  var listing: Trail.Layer? { list.map { $0 == .work ? .work : .files } }
  var layer: Trail.Layer? {
    if selection != nil { return .words }
    if rename != nil { return .rename }
    if let job { return .job(job.id) }
    if let file { return .file(file, preview: preview) }
    return listing
  }
  /** 退回到这一层。空的是全收起来。 */
  func retreat(to layer: Trail.Layer?, _ known: [String: Work]) {
    selection = nil
    rename = nil
    file = nil
    if case .job(let id) = layer { job = known[id] } else { job = nil }
    if layer == nil { list = nil; target = nil }
  }
}

struct Detail: View {
  let p: Pocket
  @State private var trail: Trail
  /** 翻开过的活，退回来时还认得。 */
  @State private var known: [String: Work]
  @State private var home: String?
  init(p: Pocket) {
    self.p = p
    _trail = State(initialValue: Trail(p.layer, in: p.listing))
    _known = State(initialValue: p.job.map { [$0.id: $0] } ?? [:])
    _home = State(initialValue: (p.list == nil ? p.talk : p.target)?.id)
  }
  private var talk: DeskTalk? { p.desk?.talks.first { $0.id == home } ?? (p.list == nil ? p.talk : p.target) }
  var body: some View {
    Layers(stack: trail.layers, back: back) { layer in
      let inner = layer != trail.layers.first
      switch layer {
      case .words: PageBody(title: T("选字"), done: back) { Words(text: p.selection ?? "") }
      case .rename: Rename(p: p, done: back)
      case .work: PageBody(title: T("全部的活"), done: back) { WorkList(p: p, talk: talk) }
      case .files: PageBody(title: T("改过的文件"), done: back) { ChangedFiles(p: p, talk: talk) }
      case .job(let id): if let job = known[id] { JobPage(p: p, talk: talk, opened: job, back: inner, done: back) }
      case .file(let path, let preview): FilePage(p: p, talk: talk?.id, path: path, preview: preview, back: inner, done: back)
      }
    }
    .onChange(of: p.layer) { _, now in
      guard let now else { return }
      if let job = p.job { known[job.id] = job }
      trail.see(now, in: p.listing)
      if trail.layers.count == 1 { home = (p.list == nil ? p.talk : p.target)?.id }
    }
  }
  private func back() { p.retreat(to: trail.below, known) }
}

/** 收起来那一下字还要留在上面。 */
private struct Words: View {
  @State var text: String
  var body: some View { Text(text).textSelection(.enabled) }
}

private struct Rename: View {
  let p: Pocket, done: () -> Void
  @State private var talk: DeskTalk?
  @State private var chosen = false
  @State private var saving = false
  @State private var trouble = ""
  @FocusState private var typing: Bool
  @Environment(\.look) private var look
  @Environment(\.verticalSizeClass) private var tall
  private var empty: Bool { p.newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  var body: some View {
    PageBody(title: T("改名"), done: done) {
      // 横屏时键盘占了下半截，「保存」跟在名字右边。
      let low = tall == .compact
      let line = low ? AnyLayout(HStackLayout(spacing: 10)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 13))
      line {
        TextField(T("改名"), text: Bindable(p).newTitle).focused($typing).submitLabel(.done)
          .onSubmit(save).padding(.horizontal).padding(.vertical, low ? 11 : 16).pane().accessibilityIdentifier("newTitle")
        if !low { problem }
        WideButton(title: T("保存"), run: save).fixedSize(horizontal: low, vertical: false)
          .disabled(empty || saving).opacity(empty || saving ? 0.4 : 1).accessibilityIdentifier("saveTitle")
      }
      if low { problem }
    }.task {
      talk = p.rename
      typing = true
    }
    // 直接打字就是换掉整个名字。只在头一次，人自己再点进来是要改其中几个字
    .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { note in
      guard !chosen, let field = note.object as? UITextField else { return }
      chosen = true
      // 系统随后还会把光标放到末尾，等它放完
      DispatchQueue.main.async { field.selectAll(nil) }
    }
  }
  @ViewBuilder private var problem: some View {
    if !trouble.isEmpty { Text(trouble).font(.footnote).foregroundStyle(look.paint("amber")) }
  }
  private func save() {
    guard !empty, !saving, let id = (p.rename ?? talk)?.id else { return }
    guard p.m.demo == nil else { return done() }
    saving = true
    trouble = ""
    p.m.client.desk.request(Methods.set, .init(id: id, title: p.newTitle)) { result in
      saving = false
      switch result {
      case .success: if p.rename?.id == id { done() }
      case .failure(DeskError.remote(let why)): trouble = why
      case .failure: trouble = T("电脑没有完成操作")
      }
    }
  }
}

/** 哪一次去取：点了重试、断了又接上，都重来一遍。 */
private struct Try: Equatable { var count = 0, opened = false }

private struct WorkList: View {
  let p: Pocket, talk: DeskTalk?
  @State private var state = Fetched.going
  @State private var tries = 0
  private var jobs: [Work] {
    guard let talk, p.m.demo?.shot != .nojobs else { return [] }
    return p.demo == nil ? p.m.client.desk.cachedJobs(talk) : talk.jobs
  }
  var body: some View {
    Group {
      // 手上已经有的先列着，不用等
      if !(state == .going && !jobs.isEmpty) { FetchLine(state: state) { state = .going; tries += 1 } }
      if state == .done && jobs.isEmpty { Text(T("暂无任务")) }
      if !jobs.isEmpty { Course(jobs: jobs, members: p.desk?.members ?? []) { p.job = $0 } }
    }.task(id: Try(count: tries, opened: p.m.client.desk.opened)) {
      guard let talk, p.m.demo == nil else { state = .done; return }
      do {
        _ = try await p.m.client.desk.allJobs(talk.id, force: true)
        state = .done
      } catch { if !Task.isCancelled { state = .failed(T("电脑没有完成操作")) } }
    }
  }
}

private struct ChangedFiles: View {
  let p: Pocket, talk: DeskTalk?
  @State private var got: Methods.Changes?
  @State private var state = Fetched.going
  @State private var tries = 0
  @Environment(\.look) private var look
  private var list: Methods.Changes? { got ?? talk.flatMap { p.m.client.desk.cachedChanges($0.id) } }
  var body: some View {
    let files = list?.files ?? []
    Group {
      if !(state == .going && !files.isEmpty) { FetchLine(state: state) { state = .going; tries += 1 } }
      if state == .done && files.isEmpty { Text(T("没有改过的文件")) }
      if list?.more == true { Text(T("仅显示最近改过的 500 个文件")).font(.footnote) }
      LazyVStack(alignment: .leading, spacing: 0) {
        ForEach(files, id: \.path) { f in
          Button { p.file = f.path } label: { row(f) }.accessibilityIdentifier("changedFile")
          Rule()
        }
      }
    }.task(id: Try(count: tries, opened: p.m.client.desk.opened)) {
      guard let talk, p.m.demo == nil else {
        if p.m.demo?.shot != .nofiles { got = Self.sample }
        state = .done
        return
      }
      let link = p.m.client.desk
      do {
        do { got = try await link.changes(talk.id) }
        // 十秒内不重复问，刚失败过就会撞上。人点了重试就直接问
        catch DeskError.busy { got = try await link.call(Methods.changes, .init(talk: talk.id)) }
        state = .done
      } catch { if !Task.isCancelled { state = .failed(T("电脑没有完成操作")) } }
    }
  }
  private func row(_ f: Methods.Changes.Entry) -> some View {
    let path = pathName(f.path) as NSString, folder = path.deletingLastPathComponent
    return HStack(spacing: 10) {
      VStack(alignment: .leading, spacing: 2) {
        Text(path.lastPathComponent)
        if !folder.isEmpty { Text(folder).font(.system(.caption, design: .monospaced)).foregroundStyle(look.soft) }
      }.multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
      Spacer(minLength: 0)
      if let n = f.add { Text("+\(n)") }
      if let n = f.del { Text("−\(n)") }
      DeskIcon("right", size: 13).foregroundStyle(look.soft)
    }.font(.system(.footnote, design: .monospaced)).padding(.vertical, 6).frame(minHeight: 48)
  }
  private static let sample = Methods.Changes(files: ["src/cards/week.tsx", "src/pages/home.tsx", "src/lib/days.ts", "package.json"].map { .init(path: $0) })
}

private struct JobPage: View {
  let p: Pocket, talk: DeskTalk?, opened: Work, back: Bool, done: () -> Void
  @State private var state = Fetched.going
  @State private var tries = 0
  private var link: DeskLink { p.m.client.desk }
  private var job: Work {
    guard let talk, p.m.demo?.shot != .nojobs else { return opened }
    return (p.demo == nil ? link.cachedJobs(talk) : talk.jobs).first { $0.id == opened.id } ?? opened.fresh(in: talk)
  }
  private var page: Recent? { link.jobPage?.thread == opened.thread ? link.jobPage : nil }
  private var items: [DeskItem] {
    if p.demo == nil { return page?.orderedItems ?? [] }
    guard let talk else { return [] }
    return [
      DeskItem(id: "request", at: talk.since, t: .say, text: opened.title, by: talk.boss),
      DeskItem(id: "result", at: opened.from ?? talk.since, t: .say, text: opened.now ?? opened.title, by: opened.name, files: .list(["src/cards/week.tsx"]))
    ]
  }
  var body: some View {
    let job = job, messages = items
    ScrollViewReader { proxy in
      PageBody(title: T("过程"), back: back, done: done) {
        Course(jobs: [job], members: p.desk?.members ?? []) { _ in }
        let flow = Flow(messages, talk: talk, members: p.desk?.members ?? [], job: job, lookup: p.lookup)
        let firstSpeech = messages.first { $0.t == .say }?.id
        if messages.isEmpty { FetchLine(state: state) { state = .going; tries += 1 } }
        if page?.more == true {
          ActButton(T("更早的消息")) { link.watchJob(job.thread, older: true) }
        }
        ForEach(messages, id: \.id) { item in
          Message(p: p, item: item, flow: flow,
                  requirement: item.t == .say && (item.by != nil || (page?.more != true && item.id == firstSpeech)))
            .equatable().id(item.id)
        }
        if let talk, talk.state != .unknown, job.state == .work || job.state == .ask {
          let id = talk.id
          if p.canMove(job) {
            ActButton(T("不等了，改派给其他成员"), main: true) { p.move(job, in: id) }.disabled(p.moving.contains(job.id))
          }
          ActButton(T("停止")) { p.perform(Methods.jobStop, .init(talk: id, job: job.id)) }.accessibilityIdentifier("stopJob")
        }
      }.onChange(of: page?.cursor, initial: true) {
        guard let hit = p.hit, hit.sub == opened.id, let page else { return }
        switch page.find(hit.item) {
        case .show:
          p.highlight = hit.item
          p.hit = nil
          DispatchQueue.main.async { proxy.scrollTo(hit.item, anchor: .center) }
        case .earlier: link.watchJob(page.thread, older: true)
        case .absent: if page.cursor != nil { p.lost() }
        }
      }
    }.task(id: Try(count: tries, opened: link.opened)) { await fetch() }
      .onDisappear {
        guard p.m.demo == nil else { return }
        // 收起的动画还没放完就点开了下一件，别把它的也停了
        if link.jobPage?.thread == opened.thread { link.watchJob(nil) }
        if p.hit?.sub == opened.id { p.hit = nil }
      }
  }
  private func fetch() async {
    guard p.m.demo == nil, let thread = opened.thread else { state = .done; return }
    if !items.isEmpty { return }
    // 这条线的回执只写进 jobPage 和 lastError：盯着它俩，不另外再要一遍
    let told = Told()
    withObservationTracking { _ = link.lastError } onChange: { told.yes = true }
    link.watchJob(thread)
    let end = ContinuousClock.now + .seconds(16)
    while !Task.isCancelled, .now < end, items.isEmpty {
      if told.yes, link.lastError != nil { state = .failed(T("电脑没有完成操作")); return }
      try? await Task.sleep(for: .milliseconds(100))
    }
    if !Task.isCancelled { state = .done }
  }
  private final class Told: @unchecked Sendable { var yes = false }
}

private struct FilePage: View {
  let p: Pocket, talk: String?, path: String, preview: Bool, back: Bool, done: () -> Void
  @State private var board = Board()
  @State private var fetch = Fetch()
  @State private var want: FileActions.Want?
  @State private var side: String
  @State private var got = [Bool: Methods.Contents]()
  @State private var state = Fetched.going
  @State private var tries = 0
  @State private var zoom = 1.0
  @Environment(\.look) private var look
  @Environment(\.dynamicTypeSize) private var size
  init(p: Pocket, talk: String?, path: String, preview: Bool, back: Bool, done: @escaping () -> Void) {
    self.p = p; self.talk = talk; self.path = path; self.preview = preview; self.back = back; self.done = done
    _side = State(initialValue: preview ? "file" : "diff")
  }
  private var m: AppModel { p.m }
  private var name: String { (pathName(path) as NSString).lastPathComponent }
  private var folder: String { (pathName(path) as NSString).deletingLastPathComponent }
  private var original: Bool { side == "file" }
  private var why: String? { if case .failed(let text) = state { return text }; return nil }
  /** 从对话里点开的，这段改过它才有「改动」可看。 */
  private var changed: Bool {
    !preview || m.demo != nil || talk.flatMap { m.client.desk.cachedChanges($0) }?.files.contains { path == $0.path || path.hasSuffix("/" + $0.path) } == true
  }
  private var text: String? { got[original]?.text }
  var body: some View {
    ZStack {
      page.opacity(board.active ? Mobile.look.hush.menu : 1).modifier(RestBlur(active: board.active)).accessibilityHidden(board.active)
      if board.active { Color.clear.contentShape(.rect).onTapGesture { board.close() } }
      if board.mounted {
        BoardView().frame(maxWidth: size.isAccessibilitySize ? .infinity : 316).padding(.horizontal, 12).padding(.top, 108).padding(.bottom, 12)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing).transition(.identity)
      }
    }.environment(board).foregroundStyle(look.ink).buttonStyle(DeskPress())
      .onAppear { board.feel = m.feel }
      .onDisappear { fetch.stop() }
  }
  private var page: some View {
    PageBody(title: name, back: back, done: done, side: {
      if !options.isEmpty {
        Trigger(key: "fileMore", heading: name, rows: { options }) { DeskIcon("more") }.accessibilityLabel(T("更多操作"))
      }
    }) {
      if !folder.isEmpty { Text(folder).font(.system(.footnote, design: .monospaced)).foregroundStyle(look.soft) }
      if fetch.stage != .idle || want != nil, let talk {
        FileActions(m: m, fetch: fetch, name: name, picked: $want) {
          try await m.client.desk.call(Methods.pick, .init(talk: talk, path: path))
        }
      }
      let bar = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 0))
      if changed || text != nil {
        bar {
          if changed { Segments(value: $side, choices: [("diff", "改动"), ("file", "原文")]).fixedSize() }
          if !size.isAccessibilitySize { Spacer(minLength: 0) }
          if text?.isEmpty == false {
            HStack(spacing: 0) {
              Button { zoom = FileReader.scale(zoom - 0.15) } label: { Text("A−").frame(minWidth: 44, minHeight: 44) }.accessibilityLabel(T("缩小字号"))
              Button { zoom = FileReader.scale(zoom + 0.15) } label: { Text("A+").frame(minWidth: 44, minHeight: 44) }.accessibilityLabel(T("放大字号"))
            }.font(.headline)
          }
        }
      }
      if got[original] == nil || why != nil {
        // 电脑说文件没了，再试也还是没有
        if let why, FileReader.gone(why) { Text(why) } else { FetchLine(state: state) { state = .going; tries += 1 } }
      }
      if let data = got[original] { FileReader(data: data, original: original, zoom: $zoom) }
    }.task(id: Want(original: original, again: Try(count: tries, opened: m.client.desk.opened))) { await load(original) }
  }
  private struct Want: Equatable { let original: Bool, again: Try }
  private var options: [Option] {
    guard !FileReader.gone(why) else { return [] }
    var rows = [Option]()
    if m.snap.can.contains(.files), talk != nil {
      rows = FileActions.wants(name).map { one in Option(T(one.label), one.icon) { want = one } }
    }
    if let text, !text.isEmpty {
      rows.append(Option(T("复制"), "copy") { UIPasteboard.general.string = text; m.say(T("已复制")) })
    }
    return rows
  }
  private func load(_ original: Bool) async {
    if got[original] != nil { state = .done; return }
    state = .going
    if m.demo != nil {
      got[original] = .init(text: original ? FileReader.sample.1 : FileReader.sample.0)
      state = .done
      return
    }
    guard let talk else { state = .failed(T("无法读取文件")); return }
    do {
      let data = try await m.client.desk.call(Methods.file, .init(talk: talk, path: path, want: FileReader.kind(path, original: original)))
      guard !Task.isCancelled else { return }
      got[original] = data
      state = .done
    } catch {
      guard !Task.isCancelled else { return }
      if case DeskError.remote(let text) = error { state = .failed(text) } else { state = .failed(T("无法读取文件")) }
    }
  }
}

struct FileReader: View {
  let data: Methods.Contents, original: Bool
  @Binding var zoom: Double
  @Environment(\.look) private var look
  /** 电脑说文件没了，就没有什么可存、可看的。那句话跟着电脑的语言走。 */
  static func gone(_ text: String?) -> Bool {
    let key = "文件已经不在了"
    return text != nil && (text == key || text == Mobile.ui[key])
  }
  static func scale(_ x: Double) -> Double { min(3, max(0.8, x)) }
  static func kind(_ path: String, original: Bool) -> FileView {
    guard original else { return .diff }
    return ["png","jpg","jpeg","webp","heic","gif","avif","bmp","tif","tiff"].contains((path as NSString).pathExtension.lowercased()) ? .image : .text
  }
  var body: some View {
    if data.cut == true { Text(T("已截短，请到电脑上查看全文")).font(.footnote).foregroundStyle(look.soft) }
    if let raw = data.image, let bytes = Data(base64Encoded: String(raw.split(separator: ",").last ?? "")),
       let image = UIImage(data: bytes) {
      Image(uiImage: image).resizable().scaledToFit()
    } else if let text = data.text {
      if text.isEmpty, !original { Text(T("没有留下改动内容，可以看原文")).foregroundStyle(look.soft) }
      else { CodeLines(text: text, diff: !original, zoom: $zoom) }
    }
  }
  static let sample = ("""
    @@ -12,9 +12,12 @@ export function WeekCard({ city }) {
       const days = useForecast(city)
    -  const shown = days.slice(0, 3)
    -  const title = "Today"
    +  const shown = days.slice(0, 7)
    +  const title = "This week"
    +  const zone = city.timeZone ?? "UTC"
       return (
         <section className="card">
           <h2>{title}</h2>
    -      {shown.map(d => <Day key={d.at} {...d} />)}
    +      {shown.map(d => <Day key={d.at} label={weekday(d.at, zone)} high={d.high} low={d.low} rain={d.rain} />)}
         </section>
       )
     }
    @@ -31,3 +34,7 @@ function Day({ label, high, low }) {
    +function weekday(at, zone) {
    +  return format(at, "EEE", { timeZone: zone })
    +}
    """, """
    import { format } from "date-fns-tz"

    export function WeekCard({ city }) {
      const days = useForecast(city)
      const shown = days.slice(0, 7)
      return <section className="card">{shown.map(d => <Day key={d.at} {...d} />)}</section>
    }
    """)
}

/** 一行代码。改动里的加、减号单拿出来，不只靠颜色分。 */
struct CodeLine: Equatable {
  enum Kind { case add, cut, same, spot }
  let kind: Kind, text: String
  /** 上一行太长折下来的，不再写一遍加减号。 */
  var more = false
  /** 最多多宽，按半个汉字算。一行几万字的压缩文件会画不出来，折成几行。 */
  static let most = 200
  static func wide(_ c: Unicode.Scalar) -> Int { c.value < 0x1100 ? 1 : 2 }
  var width: Int { text.unicodeScalars.reduce(0) { $0 + Self.wide($1) } }

  static func parse(_ raw: String, diff: Bool) -> [CodeLine] {
    var rows = raw.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    if rows.count > 1, rows.last?.isEmpty == true { rows.removeLast() }
    var out = [CodeLine]()
    out.reserveCapacity(rows.count)
    var heading = false
    for (i, row) in rows.enumerated() {
      var kind = Kind.same, text = Substring(row)
      if diff {
        // 「--- 旧名」后面紧跟「+++ 新名」才是文件头，单独一行的是删掉了「-- 」开头的字
        if row.hasPrefix("--- "), i + 1 < rows.count, rows[i + 1].hasPrefix("+++ ") { kind = .spot; heading = true }
        else if heading { kind = .spot; heading = false }
        else if row.hasPrefix("@@") || row.hasPrefix("\\ ") { kind = .spot }
        else if row.hasPrefix("+") { kind = .add; text = text.dropFirst() }
        else if row.hasPrefix("-") { kind = .cut; text = text.dropFirst() }
        else if row.hasPrefix(" ") { text = text.dropFirst() }
      }
      fold(text.replacingOccurrences(of: "\t", with: "    "), kind, &out)
    }
    return out
  }
  private static func fold(_ text: String, _ kind: Kind, _ out: inout [CodeLine]) {
    guard text.utf8.count > most else { return out.append(.init(kind: kind, text: text)) }
    var part = "", used = 0, more = false
    for c in text {
      let w = c.unicodeScalars.reduce(0) { $0 + wide($1) }
      if used + w > most, !part.isEmpty { out.append(.init(kind: kind, text: part, more: more)); part = ""; used = 0; more = true }
      part.append(c)
      used += w
    }
    out.append(.init(kind: kind, text: part, more: more))
  }
}

/** 代码和改动。一行一条，只画看得见的，几千行也滚得动；横着能滑，两指能放大。 */
struct CodeLines: View {
  let text: String, diff: Bool
  @Binding var zoom: Double
  @State private var lines = [CodeLine]()
  @State private var widest = 0
  @State private var room: CGFloat = 0
  @State private var shift = Shift()
  @ScaledMetric private var point: CGFloat = 13
  @Environment(\.look) private var look
  /** 数一数造了几行，测试看它是不是只造看得见的。 */
  static var built = 0
  private var font: UIFont { .monospacedSystemFont(ofSize: point * zoom, weight: .regular) }
  var body: some View {
    let font = font, step = ("0" as NSString).size(withAttributes: [.font: font]).width, tall = (font.lineHeight * 1.28).rounded(.up)
    let mark = diff ? 3 + step * 2 : 10
    let whole = max(room, mark + step * CGFloat(widest) + 14)
    // 横滑容器套在竖滚的页里，懒加载就不灵了，几千行会一次造完。所以行直接排在页里，
    // 横着滑的是盖在上面的一张空纸，行跟着它挪。
    LazyVStack(alignment: .leading, spacing: 0) {
      ForEach(lines.indices, id: \.self) { i in
        CodeRow(line: lines[i], diff: diff, font: Font(font), mark: mark, look: look).frame(width: whole, height: tall, alignment: .leading)
      }
    }.frame(width: whole, alignment: .leading).modifier(Slid(shift: shift)).padding(.vertical, 6)
    .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading).clipped()
    .overlay {
      ScrollView(.horizontal) { Color.clear.frame(width: whole).frame(maxHeight: .infinity) }.scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .onScrollGeometryChange(for: CGFloat.self) { $0.contentOffset.x } action: { shift.x = $1 }
        .accessibilityHidden(true)
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room = $0 }
    .background(look.paint("sunk")).padding(.horizontal, -20)
    .simultaneousGesture(MagnifyGesture().onEnded { zoom = FileReader.scale(zoom * $0.magnification) })
    .onChange(of: text, initial: true) {
      lines = CodeLine.parse(text, diff: diff)
      widest = lines.reduce(0) { max($0, $1.width) }
    }
  }
}
/** 横着滑到哪儿了。只有挪位置的那一层看它，行不用重画。 */
@MainActor @Observable private final class Shift { var x: CGFloat = 0 }
private struct Slid: ViewModifier {
  let shift: Shift
  func body(content: Content) -> some View { content.offset(x: -shift.x) }
}
private struct CodeRow: View {
  let line: CodeLine, diff: Bool, font: Font, mark: CGFloat, look: Look
  private var tint: Color? {
    switch line.kind {
    case .add: Color(red: 17 / 255, green: 175 / 255, blue: 109 / 255)
    case .cut: Color(red: 226 / 255, green: 62 / 255, blue: 104 / 255)
    default: nil
    }
  }
  var body: some View {
    #if DEBUG
      let _ = CodeLines.built += 1
    #endif
    HStack(spacing: 0) {
      if diff {
        Rectangle().fill(tint ?? .clear).frame(width: 3)
        Text(line.more ? "" : line.kind == .add ? "+" : line.kind == .cut ? "−" : "").fontWeight(.bold).frame(width: mark - 3)
      } else { Color.clear.frame(width: mark) }
      Text(line.text).lineLimit(1).fixedSize().foregroundStyle(line.kind == .spot ? look.soft : look.ink)
      Spacer(minLength: 0)
    }.font(font).background(tint?.opacity(look.night ? 0.24 : 0.17) ?? .clear)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel((line.kind == .add ? T("新增") + " " : line.kind == .cut ? T("删去") + " " : "") + line.text)
  }
}

import SwiftUI

struct Computer: View {
  let p: Pocket
  @State private var state: PowerState?
  @Environment(\.look) var look
  @Environment(\.dynamicTypeSize) var size
  private var m: AppModel { p.m }
  var body: some View {
    PageBody(title: m.snap.mac, done: { m.panel = nil }) {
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

struct Detail: View {
  let p: Pocket
  @State var items = [DeskItem]()
  @State var original = false
  @State var loading = true
  @State var more = false
  @State var files = [Methods.Changes.Entry]()
  private var jobs: [Work] {
    guard let talk, p.m.demo?.shot != .nojobs else { return [] }
    return p.demo == nil ? p.m.client.desk.cachedJobs(talk) : talk.jobs
  }
  @State private var trouble: String?
  @State private var fetch = Fetch()
  private var talk: DeskTalk? { p.list == nil ? p.talk : p.target }
  private var title: String {
    if p.selection != nil { return T("选字") }
    if p.rename != nil { return T("改名") }
    if p.job != nil { return T("过程") }
    if p.file != nil { return T(original || p.preview ? "查看原文" : "文件改动") }
    return T(p.list == .work ? "全部的活" : "改过的文件")
  }
  var body: some View {
    ScrollViewReader { proxy in
    PageBody(
      title: title,
      done: {
        if original { original = false; return }
        p.list = nil
        p.selection = nil
        p.rename = nil
        p.target = nil
        p.job = nil
        p.file = nil
      }
    ) {
      if let selection = p.selection {
        Text(selection).textSelection(.enabled)
      } else if let rename = p.rename {
        TextField(T("改名"), text: Bindable(p).newTitle).padding().pane()
        Button(T("保存")) {
          p.perform(Methods.set, .init(id: rename.id, title: p.newTitle))
          p.rename = nil
        }.disabled(p.newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      } else if let opened = p.job {
        let job = jobs.first { $0.id == opened.id } ?? opened.fresh(in: talk)
        Course(jobs: [job], members: p.desk?.members ?? []) { _ in }
        let messages = p.demo == nil ? p.m.client.desk.jobPage?.orderedItems ?? [] : items
        let flow = Flow(messages, talk: talk, members: p.desk?.members ?? [], job: job, lookup: p.lookup)
        let page = p.m.client.desk.jobPage
        let firstSpeech = messages.first { $0.t == .say }?.id
        if page?.more == true {
          Button(T("更早的消息")) { p.m.client.desk.watchJob(job.thread, older: true) }
        }
        ForEach(messages, id: \.id) { item in
          Message(p: p, item: item, flow: flow,
                  requirement: item.t == .say && (item.by != nil || (page?.more != true && item.id == firstSpeech)))
            .equatable().id(item.id)
        }
        if let talk, talk.state != .unknown, job.state == .work || job.state == .ask {
          let id = talk.id
          Button(T("停止")) { p.perform(Methods.jobStop, .init(talk: id, job: job.id)) }.frame(
            minHeight: 44)
          if p.canMove(job) {
            Button(T("不等了，改派给其他成员")) { p.move(job, in: id) }.disabled(p.moving.contains(job.id))
              .opacity(p.moving.contains(job.id) ? 0.4 : 1).frame(minHeight: 44)
          }
        }
      } else if let file = p.file {
        Text(pathName(file)).font(.system(.footnote, design: .monospaced))
        if p.m.snap.can.contains(.files), !FileReader.gone(trouble), let id = talk?.id {
          FileActions(m: p.m, fetch: fetch, name: (pathName(file) as NSString).lastPathComponent) {
            try await p.m.client.desk.call(Methods.pick, .init(talk: id, path: file))
          }
        }
        if let id = talk?.id {
          if !original && !p.preview && !FileReader.gone(trouble) { MoreButton("查看原文", "file") { original = true } }
          FileReader(p: p, id: id, path: file, original: original || p.preview, errorText: $trouble).id(file + String(original))
        }
      } else if p.list == .work {
        if !loading && jobs.isEmpty { Text(T("暂无任务")) }
        Course(jobs: jobs, members: p.desk?.members ?? []) { p.job = $0 }
      } else {
        if !loading && files.isEmpty { Text(T("没有改过的文件")) }
        if more { Text(T("仅显示最近改过的 500 个文件")).font(.footnote) }
        ForEach(files, id: \.path) { f in
          Button(f.path) { p.file = f.path }.font(.system(.footnote, design: .monospaced)).frame(
            minHeight: 44)
          Rule()
        }
      }
    }.onChange(of: p.m.client.desk.jobPage?.cursor, initial: true) {
      guard let hit = p.hit, hit.sub == p.job?.id, let page = p.m.client.desk.jobPage else { return }
      switch page.find(hit.item) {
      case .show:
        p.highlight = hit.item
        p.hit = nil
        DispatchQueue.main.async { proxy.scrollTo(hit.item, anchor: .center) }
      case .earlier: p.m.client.desk.watchJob(page.thread, older: true)
      case .absent: if page.cursor != nil { p.lost() }
      }
    }
    }.task(id: title) {
      if let talk, p.job == nil && p.file == nil {
        loading = true
        defer { loading = false }
        if p.list == .work {
          if p.m.demo == nil { _ = try? await p.m.client.desk.allJobs(talk.id, force: true) }
        } else if p.list == .files {
          if p.m.demo == nil {
            do {
              let reply = try await p.m.client.desk.changes(talk.id)
              files = reply.files
              more = reply.more == true
            } catch { if !Task.isCancelled { p.failure = T("电脑没有完成操作") } }
          }
        }
      }
      if let job = p.job, let talk {
        if p.demo != nil {
          items = [
            DeskItem(id: "request", at: talk.since, t: .say, text: job.title, by: talk.boss),
            DeskItem(id: "result", at: job.from ?? talk.since, t: .say, text: job.now ?? job.title, by: job.name)
          ]
        } else if let thread = job.thread {
          p.m.client.desk.watchJob(thread)
          if talk.id != p.talk?.id, p.m.snap.can.contains(.files) {
            if let result = try? await p.m.client.desk.changes(talk.id) {
              if p.job?.thread == thread { files = result.files }
            }
          }
        }
      }
    }.onChange(of: p.file) { fetch.stop() }
    .onDisappear {
      fetch.stop()
      if p.m.demo == nil {
        p.m.client.desk.watchJob(nil)
        p.hit = nil
      }
    }
  }
}

struct FileReader: View {
  let p: Pocket, id: String, path: String, original: Bool
  @State private var data: Methods.Contents?
  @Binding var errorText: String?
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
    VStack(alignment: .leading, spacing: 10) {
      if let errorText { Text(errorText) }
      if data?.cut == true { Text(T("已截短，请到电脑上查看全文")).font(.footnote) }
      if let raw = data?.image, let bytes = Data(base64Encoded: String(raw.split(separator: ",").last ?? "")),
         let image = UIImage(data: bytes) {
        Image(uiImage: image).resizable().scaledToFit()
      } else if let text = data?.text { CodeBlock(text: text, controls: true) }
    }.task(id: path) {
      errorText = nil
      if p.m.demo != nil {
        data = .init(text: original ? "let days = 7" : "- let days = 3\n+ let days = 7", cut: !original)
        return
      }
      do {
        data = try await p.m.client.desk.call(Methods.file,
          .init(talk: id, path: path, want: Self.kind(path, original: original)))
      } catch DeskError.remote(let text) { errorText = text }
      catch { if !Task.isCancelled { errorText = T("无法读取文件") } }
    }
  }
}

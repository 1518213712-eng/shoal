import SwiftUI

struct Computer: View {
  let p: Pocket
  @State private var state: PowerState?
  @State private var night: NightState?
  @State private var planning = false
  @State private var date = Date().addingTimeInterval(3600)
  @Environment(\.look) var look
  @Environment(\.dynamicTypeSize) var size
  var body: some View {
    PageBody(title: p.m.snap.mac, done: { p.m.panel = nil }) {
      if p.m.picture.preview != nil {
        Button {
          p.page = 1
          p.m.panel = nil
        } label: {
          Thumbnail(m: p.m).aspectRatio(1.6, contentMode: .fit).clipShape(.rect(cornerRadius: 17))
        }.accessibilityLabel(T("电脑屏幕"))
      }
      if state == nil { Text(connection(p.m)).monospacedDigit() }
      if let s = state {
        info(s)
        let layout =
          size.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout())
        layout {
          command(.lock, "锁屏", "lock")
          command(.dark, "熄屏", "display")
          command(.sleep, "睡眠", "moon")
        }
        Rule()
        Toggle(
          isOn: Binding(
            get: { s.awake },
            set: { on in
              if p.m.demo != nil {
                state = PowerState(
                  laptop: s.laptop, ac: s.ac, battery: s.battery, up: s.up, vault: s.vault,
                  awake: on,
                  timer: s.timer, allowed: s.allowed, nets: [])
              } else {
                p.perform(Methods.awake, .init(on: on)) { _ in refresh() }
              }
            })
        ) {
          detail("一直叫得到", "接电时只熄屏，电脑不睡眠")
        }
        if let night {
          Rule()
          Toggle(
            isOn: Binding(
              get: { night.on },
              set: { on in
                if p.m.demo != nil {
                  self.night = .init(on: on)
                } else {
                  p.perform(Methods.night, .init(on: on)) { self.night = $0 }
                }
              })
          ) {
            detail("夜里叫醒接着做", night.need == .power ? "接上电源才能夜里叫醒" : "额度恢复后一分钟叫醒，做完且无人使用两分钟后再睡。")
          }.disabled(night.need != nil && !night.on)
        }
        Rule()
        if s.timer {
          Button {
            planning.toggle()
          } label: {
            HStack {
              Text(T("定时"))
              Spacer()
              Text(s.plan.map { Date(timeIntervalSince1970: $0.at / 1000).formatted() } ?? T("没有定时"))
                .font(.footnote).foregroundStyle(look.soft)
              DeskIcon(planning ? "down" : "right")
            }.frame(minHeight: 44)
          }
          .accessibilityIdentifier("timer")
          if planning {
            TimeControl(date: $date)
            Button(T("定时唤醒")) { plan(date, .wake) }.frame(minHeight: 44)
            Button(T("定时开机")) { plan(date, .on) }.frame(minHeight: 44)
          }
          if let alarm = s.plan {
            Button(T("取消定时")) { plan(nil, alarm.do) }.frame(minHeight: 44)
          }
        } else {
          Text(T("先在电脑上用管理员密码允许定时。")).font(.footnote)
        }
        Rule()
        if s.allowed == true {
          layout {
            Hold(title: T("按住重启"), icon: "refresh") { power(.restart) }
            Hold(title: T("按住关机"), icon: "power") { power(.off) }
          }
        } else {
          Text(T("需要在电脑上点一次"))
        }
        if let talks = p.desk?.talks {
          Text(
            T("按住 1 秒，会中断 {n} 件正在做的活。").replacingOccurrences(
              of: "{n}",
              with: String(
                talks.reduce(0) { $0 + $1.interrupted }))
          ).font(.footnote)
        }
        if s.vault { Text(T("磁盘已加密，开机后要有人在电脑前输入密码才能重新连接。")).font(.footnote) }
        Text(T("关机后网络无法叫醒电脑。")).font(.footnote)
      }
      Rule()
      Button(T("断开连接")) {
        p.m.panel = nil
        p.m.leave()
      }.frame(minHeight: 44)
    }.onAppear { refresh() }
  }
  private func detail(_ name: String, _ note: String) -> some View {
    VStack(alignment: .leading) {
      Text(T(name))
      Text(T(note)).font(.footnote).foregroundStyle(look.soft).fixedSize(
        horizontal: false, vertical: true)
    }.multilineTextAlignment(.leading)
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
    Text(connection(p.m))
  }
  private func command(_ act: PowerAction, _ title: String, _ icon: String) -> some View {
    Button {
      power(act)
    } label: {
      HStack {
        DeskIcon(icon)
        Text(T(title)).fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, minHeight: 44).padding(3).background(
        look.paint("on"), in: .rect(cornerRadius: 17))
    }
  }
  private func power(_ a: PowerAction) {
    guard p.m.demo == nil else {
      p.failure = T("演示操作不会改变电脑。")
      return
    }
    p.perform(Methods.perform, .init(do: a)) { _ in refresh() }
  }
  private func plan(_ d: Date?, _ a: Alarm) {
    if let d, d <= Date() { return }
    if p.m.demo != nil {
      state?.plan = d.map { PowerState.Plan(at: $0.timeIntervalSince1970 * 1000, do: a) }
      return
    }
    p.perform(Methods.schedule, .init(at: d.map { $0.timeIntervalSince1970 * 1000 }, do: a)) { _ in
      refresh()
    }
  }
  private func refresh() {
    if p.m.demo != nil {
      state = PowerState(
        laptop: true, ac: true, battery: .init(left: 86, charging: true),
        up: (Date().timeIntervalSince1970 - 23220) * 1000, vault: true, awake: true, timer: true,
        allowed: true,
        nets: [])
      night = .init(on: false)
    } else {
      if p.m.snap.can.contains(.power) { p.perform(Methods.power, Empty()) { state = $0 } }
      if p.m.snap.can.contains(.night) { p.perform(Methods.night, Methods.Night()) { night = $0 } }
    }
  }
}

private struct TimeControl: View {
  @Binding var date: Date
  @Environment(\.look) var look
  var body: some View {
    ForEach([Calendar.Component.day, .hour, .minute], id: \.self) { part in
      HStack {
        Button {
          step(part, -1)
        } label: {
          DeskIcon("left").frame(width: 44, height: 44)
        }.accessibilityLabel(T("减少"))
        Spacer()
        if part == .day {
          Text(date.formatted(date: .abbreviated, time: .omitted))
        } else {
          Text(
            String(format: "%02d", Calendar.current.component(part, from: date)) + " "
              + T(part == .hour ? "小时" : "分钟"))
        }
        Spacer()
        Button {
          step(part, 1)
        } label: {
          DeskIcon("right").frame(width: 44, height: 44)
        }.accessibilityLabel(T("增加"))
      }.monospacedDigit().background(look.paint("sunk"), in: .rect(cornerRadius: 11))
    }
  }
  func step(_ part: Calendar.Component, _ value: Int) {
    if let next = Calendar.current.date(byAdding: part, value: value, to: date) {
      date = max(Date().addingTimeInterval(60), next)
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
  @State var jobs = [Work]()
  @State private var trouble: String?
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
        let job = opened.fresh(in: talk)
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
        Text(file).font(.system(.footnote, design: .monospaced))
        if p.m.snap.can.contains(.clip), !FileReader.gone(trouble), let id = talk?.id {
          MoreButton("存到手机", "save") {
            p.perform(Methods.pick, .init(talk: id, path: file)) { parcel in
              p.file = nil
              p.list = nil
              p.m.panel = .transfer
              p.m.client.transfer.download(parcel, p.m.client.desk)
            }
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
          jobs = p.m.demo?.shot == .nojobs ? [] : talk.jobs
          if p.m.demo == nil, let all = try? await p.m.client.desk.allJobs(talk.id) { jobs = all }
        } else if p.list == .files {
          if p.m.demo == nil {
            do {
              let reply = try await p.m.client.desk.call(Methods.changes, .init(talk: talk.id))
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
            p.perform(Methods.changes, .init(talk: talk.id)) { result in
              if p.job?.thread == thread { files = result.files }
            }
          }
        }
      }
    }.onDisappear {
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

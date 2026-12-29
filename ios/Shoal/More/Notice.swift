// 提醒：电脑说一声，应用自己弹。不经过别人的服务器，代价是放到后台也得连着。
import SwiftUI
import UserNotifications

/** 系统弹通知的那一头，测试换成假的。 */
@MainActor protocol Bell {
    func allowed() async -> Bool?
    func ask() async -> Bool
    func ring(_ call: DeskCall,_ origin: String)
}
struct SystemBell: Bell {
    /** 空的是还没问过。 */
    func allowed() async -> Bool? {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .notDetermined: nil
        case .denied: false
        default: true
        }
    }
    func ask() async -> Bool { (try? await UNUserNotificationCenter.current().requestAuthorization(options:[.alert,.sound])) ?? false }
    func ring(_ call: DeskCall,_ origin: String) {
        let c = UNMutableNotificationContent()
        c.title = call.title
        c.body = call.body
        c.sound = .default
        if let talk = call.talk { c.threadIdentifier = talk }
        c.userInfo = ["id":call.id,"kind":call.kind,"talk":call.talk ?? "","origin":origin]
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier:call.id,content:c,trigger:nil))
    }
}

@MainActor @Observable final class Notice {
    static let options: [(Reminder,String)] = [(.ask,"等你点头"),(.done,"做完了"),(.cut,"断了"),(.quota,"额度恢复接着做了"),(.battery,"干着活快没电了")]
    private(set) var on: Bool
    /** 系统里允不允许。拒绝过就只能去系统设置里开。 */
    private(set) var denied = false
    private(set) var busy = false
    private(set) var kinds: Set<Reminder> = [.ask,.done,.cut]
    private let bell: Bell, box: UserDefaults
    /** 开关变了，连接那头要跟着变。 */
    @ObservationIgnored var changed: (Bool) -> Void = { _ in }
    @ObservationIgnored var say: (String) -> Void = { _ in }
    init(_ bell: Bell? = nil, box: UserDefaults) {
        self.bell = bell ?? SystemBell(); self.box = box
        on = box.bool(forKey:"notify")
    }
    var working: Bool { on && !denied }
    func demo(_ scene: String) { on = scene != "notice"; denied = scene == "denied" }

    /** 每次回到前台看一眼：人可能刚从系统设置里回来。 */
    func check() async {
        let was = working
        denied = await bell.allowed() == false
        if was != working { changed(working) }
    }
    func turn(_ next: Bool,_ link: DeskLink) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            if next {
                let ok = await bell.ask()
                denied = !ok
                guard ok else { return }
            }
            on = next
            box.set(next,forKey:"notify")
            changed(working)
            // 电脑那头也不再往这儿送。没连着也没关系，关了以后不会再连着等
            if !next { link.request(Methods.off,Empty()) { _ in } }
        }
    }
    func load(_ link: DeskLink) async {
        if let state = try? await link.call(Methods.notify,Empty()) { kinds = Set(state.on) }
    }
    func toggle(_ kind: Reminder,_ link: DeskLink) {
        guard !busy else { return }
        busy = true
        var next = kinds
        if next.remove(kind) == nil { next.insert(kind) }
        Task {
            defer { busy = false }
            do {
                _ = try await link.call(Methods.reminders,.init(on:Self.options.map(\.0).filter(next.contains)))
                kinds = next
            } catch { say(T("电脑没有完成操作")) }
        }
    }
    func test(_ link: DeskLink) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do { _ = try await link.call(Methods.test,Empty()); say(T("锁上手机，10 秒后会弹一条")) }
            catch { say(trouble(error) == T("没传完") ? T("电脑没有完成操作") : trouble(error)) }
        }
    }
    /** 断线重连时电脑可能把同一条再送一遍。 */
    func arrived(_ call: DeskCall,_ origin: String) {
        guard working else { return }
        var seen = box.stringArray(forKey:"notified") ?? []
        guard !seen.contains(call.id) else { return }
        seen.append(call.id)
        box.set(Array(seen.suffix(200)),forKey:"notified")
        bell.ring(call,origin)
    }
}

struct NoticePage: View {
    let m: AppModel
    @Environment(\.look) private var look
    var body: some View {
        let n = m.notice, link = m.client.desk
        VStack(alignment:.leading,spacing:13) {
            if !m.snap.usingDevice {
                Text(T("配对时请在电脑上选「允许并记住」。"))
            } else {
                Toggle(T("有事弹提醒"),isOn:Binding(get:{ n.on && !n.denied },set:{ n.turn($0,link) })).font(.headline).disabled(n.busy)
                    .accessibilityIdentifier("notify")
                VStack(alignment:.leading,spacing:4) {
                    Text(T("App 放到后台也连着，会多用一点电"))
                    Text(T("划掉 App 或重启手机后收不到，再打开一次就好"))
                    Text(T("没有活在跑时手机会休息。这时在电脑上新开的活做完，要打开 App 才知道"))
                }.fixedSize(horizontal:false,vertical:true).font(.footnote).foregroundStyle(look.soft)
                if n.denied {
                    HStack {
                        Text(T("通知没有打开")).foregroundStyle(look.paint("amber"))
                        Spacer(minLength:8)
                        Button(T("去打开")) {
                            if let url = URL(string:UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
                        }.font(.body.weight(.semibold)).foregroundStyle(look.accent).frame(minHeight:44)
                    }.padding(.leading,14).padding(.trailing,14).background(look.paint("sunk"),in:.rect(cornerRadius:12))
                }
                if n.working {
                    ForEach(Notice.options,id:\.0) { kind,label in
                        Rule()
                        Toggle(T(label),isOn:Binding(get:{ n.kinds.contains(kind) },set:{ _ in n.toggle(kind,link) })).disabled(n.busy)
                    }
                    Rule()
                    MoreButton("试一条","bell") { n.test(link) }.disabled(n.busy || !m.live).accessibilityIdentifier("tryNotify")
                    Text(T("锁上手机，10 秒后会弹一条")).font(.footnote).foregroundStyle(look.soft)
                }
            }
        }.toggleStyle(SwitchStyle())
        .task { if m.demo == nil, m.snap.can.contains(.notify) { await n.check(); await n.load(link) } }
    }
}

import AppIntents
import UserNotifications
import SwiftUI

enum Destination: Equatable {
    case lock, unlock, wake, compose, screen
    /** 点了一条提醒，或者小组件上的一段。origin 是哪台电脑说的，小组件不带。 */
    case notice(kind:String,talk:String?,origin:String?)

    init?(url: URL) {
        guard url.scheme == "shoal" else { return nil }
        switch url.host {
        case "new": self = .compose
        case "screen": self = .screen
        case "talk":
            let q = URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems
            guard let id = q?.first(where:{ $0.name == "id" })?.value, !id.isEmpty else { return nil }
            self = .notice(kind:q?.contains { $0.name == "ask" } == true ? "ask" : "work",talk:id,origin:nil)
        default: return nil
        }
    }
    var capability: String? {
        switch self {
        case .compose: "desk"
        case .lock: "power"
        case .unlock: "unlock"
        case let .notice(_,talk,_): talk == nil ? "notify" : "desk"
        default: nil
        }
    }
}

@MainActor @Observable final class Launch {
    static let shared = Launch()
    var pending: Destination?
    var item: String?
    /** 等你点头的那段。电脑推来以后翻到它。 */
    var ask: String?
    var noticeID: String?
    private var bound: String?
    private var deadline: Date = .distantPast
    func queue(_ action: Destination) {
        pending = action
        bound = nil
        item = nil
        ask = nil
        noticeID = nil
        deadline = Date().addingTimeInterval(45)
    }
    func open(_ url: URL) {
        guard let route = Destination(url:url) else { return }
        queue(route)
        let key = URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.first { $0.name == "ask" }?.value
        if let key, key != "1", !key.isEmpty { noticeID = key }
    }
    func shortcut(_ item: UIApplicationShortcutItem) {
        if let action = ["new":Destination.compose,"screen":.screen,"unlock":.unlock,"wake":.wake][item.type] { queue(action) }
    }
    func observe(_ m: AppModel) async {
        guard m.demo == nil else { return }
        while let action = pending, !Task.isCancelled {
            guard Date.now < deadline else { pending = nil; return }
            if m.active && !m.locked && !m.curtain {
                if action == .wake {
                    pending = nil
                    if let mac = m.macs.first(where:{ $0.asleep == true }) ?? m.macs.first, !m.live { m.client.wake.start(mac,m) }
                    return
                }
                if m.snap.phase == .idle {
                    if bound != nil { pending = nil; return }
                    let candidates = m.macs.filter { mac in
                        guard let capability = action.capability else { return true }
                        return mac.capabilities?.contains(capability) == true
                    }
                    if candidates.isEmpty { pending = nil; return }
                    var first = candidates.max { ($0.seen ?? $0.added) < ($1.seen ?? $1.added) }
                    if case .notice(_,_,let origin?) = action { first = candidates.first { $0.origin == origin } }
                    if let first { bound = first.origin; m.open(first) }
                } else if bound == nil {
                    // 正看着另一台，提醒是这一台说的：换过去
                    if case .notice(_,_,let origin?) = action, origin != m.snap.origin, let mac = m.macs.first(where:{ $0.origin == origin }) { m.open(mac) }
                    bound = m.snap.origin
                }
                if let bound, bound != m.snap.origin { pending = nil; return }
                if m.live, action == .lock {
                    pending = nil
                    if m.snap.can.contains(.power) { m.power(.lock) }
                    return
                }
                if m.live, action == .unlock {
                    guard m.snap.can.contains(.unlock) else { pending = nil; return }
                    // 刚接上时还不知道屏幕什么样，先问一句
                    guard let now = try? await m.client.desk.call(Methods.power,Empty()) else { try? await Task.sleep(for:.seconds(1)); continue }
                    pending = .screen
                    if now.locked == true { m.openMac() } else if now.dark == true { m.power(.light) }
                    return
                }
            }
            try? await Task.sleep(for:.milliseconds(250))
        }
    }
    func navigate(_ p: Pocket) {
        let m = p.m
        guard let pending, m.demo == nil, m.live, m.active, !m.locked, !m.curtain,
              Date.now < deadline, bound == nil || m.snap.origin == bound else { return }
        switch pending {
        case .compose:
            guard m.snap.can.contains(.desk), p.desk != nil else { return }
            p.select(nil)
        case .screen: p.page = 1
        case let .notice(kind,talk,_):
            guard m.snap.can.contains(talk == nil ? .notify : .desk) else { return }
            if let talk {
                guard p.desk?.talks.contains(where:{ $0.id == talk }) == true else { return }
                // 已经停在这段就别动，草稿和滚到哪儿都留着
                if p.fresh || p.recent.thread != talk { p.select(talk) } else { p.page = 0 }
                if kind == "ask" { ask = talk }
            } else {
                m.panel = kind == "battery" ? .computer : .notice
                self.pending = nil
                return
            }
        default: return
        }
        p.list = nil
        p.selection = nil
        p.rename = nil
        p.target = nil
        p.file = nil
        p.job = nil
        p.board.close()
        m.panel = nil
        self.pending = nil
    }
}

struct LaunchHook: ViewModifier {
    let m: AppModel
    func body(content: Content) -> some View {
        content.onOpenURL { url in
            Launch.shared.open(url)
        }.task(id:Launch.shared.pending) { await Launch.shared.observe(m) }
        .onChange(of:m.macs.map { [$0.origin] + ($0.capabilities ?? []) + [$0.lan ?? "",$0.nets?.first ?? "",Language.shared.code] },initial:true) {
            guard m.demo == nil else { return }
            var actions = [UIApplicationShortcutItem]()
            if m.macs.contains(where:{ $0.capabilities?.contains("desk") == true }) {
                actions.append(.init(type:"new",localizedTitle:T("新对话")))
            }
            actions.append(.init(type:"screen",localizedTitle:T("电脑屏幕")))
            if m.macs.contains(where:{ $0.capabilities?.contains("unlock") == true }) {
                actions.append(.init(type:"unlock",localizedTitle:T("点亮并解锁")))
            }
            if m.macs.contains(where:{ $0.lan != nil || $0.nets?.isEmpty == false }) {
                actions.append(.init(type:"wake",localizedTitle:T("叫醒电脑")))
            }
            UIApplication.shared.shortcutItems = actions
        }
    }
}

struct DestinationHook: ViewModifier {
    let p: Pocket
    func body(content: Content) -> some View {
        content.task(id:Launch.shared.pending) {
            while Launch.shared.pending != nil && !Task.isCancelled {
                Launch.shared.navigate(p)
                try? await Task.sleep(for:.milliseconds(180))
            }
        }.onChange(of:p.m.snap.asks.map(\.id),initial:true) { focus() }
        .onChange(of:Launch.shared.ask) { focus() }
    }
    private func focus() {
        if let talk = Launch.shared.ask, let ask = p.m.snap.asks.first(where:{ $0.talk == talk && (Launch.shared.noticeID == nil || ($0.notice ?? $0.id) == Launch.shared.noticeID) }) {
            p.approve(ask)
            Launch.shared.ask = nil
        }
    }
}

final class QuickDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    /** 点提醒把应用叫起来时，系统只在启动完之前找得到这个接收的人。 */
    func application(_ application: UIApplication,didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey:Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter,willPresent notification: UNNotification) async -> UNNotificationPresentationOptions { [.banner,.sound] }
    func userNotificationCenter(_ center: UNUserNotificationCenter,didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let talk = info["talk"] as? String, kind = info["kind"] as? String ?? "", origin = info["origin"] as? String
        let key = info["id"] as? String
        await MainActor.run {
            Launch.shared.queue(.notice(kind:kind,talk:talk?.isEmpty == false ? talk : nil,origin:origin))
            Launch.shared.noticeID = key
        }
    }
    func application(_ application: UIApplication,configurationForConnecting session: UISceneSession,options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if let item = options.shortcutItem { Launch.shared.shortcut(item) }
        let config = UISceneConfiguration(name:nil,sessionRole:session.role)
        config.delegateClass = QuickScene.self
        return config
    }
}
final class QuickScene: NSObject, UIWindowSceneDelegate {
    func windowScene(_ windowScene: UIWindowScene,performActionFor shortcutItem: UIApplicationShortcutItem,completionHandler: @escaping (Bool)->Void) {
        Launch.shared.shortcut(shortcutItem)
        completionHandler(true)
    }
}

struct LockMac: AppIntent {
    static var title: LocalizedStringResource = "锁屏"
    static var supportedModes: IntentModes { .foreground }
    @MainActor func perform() async throws -> some IntentResult {
        Launch.shared.queue(.lock)
        return .result()
    }
}

struct UnlockMac: AppIntent {
    static var title: LocalizedStringResource = "点亮并解锁"
    static var supportedModes: IntentModes { .foreground }
    @MainActor func perform() async throws -> some IntentResult {
        Launch.shared.queue(.unlock)
        return .result()
    }
}

struct WakeMac: AppIntent {
    static var title: LocalizedStringResource = "叫醒电脑"
    static var supportedModes: IntentModes { .foreground }
    @MainActor func perform() async throws -> some IntentResult {
        Launch.shared.queue(.wake)
        return .result()
    }
}

struct NewConversation: AppIntent {
    static var title: LocalizedStringResource = "新对话"
    static var supportedModes: IntentModes { .foreground }
    @MainActor func perform() async throws -> some IntentResult {
        Launch.shared.queue(.compose)
        return .result()
    }
}

struct ShowScreen: AppIntent {
    static var title: LocalizedStringResource = "打开电脑屏幕"
    static var supportedModes: IntentModes { .foreground }
    @MainActor func perform() async throws -> some IntentResult {
        Launch.shared.queue(.screen)
        return .result()
    }
}

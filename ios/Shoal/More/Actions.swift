import AppIntents
import SwiftUI

enum Destination: Equatable {
    case lock, dark, wake, compose, screen
    case notice(kind:String,id:String?,talk:String?)

    init?(url: URL) {
        guard url.scheme == "shoal", url.host == "notify", let values = URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems else { return nil }
        func value(_ key: String) -> String? { values.first { $0.name == key }?.value }
        guard let kind = value("kind"), kind == "test" || Reminder(rawValue:kind) != nil else { return nil }
        self = .notice(kind:kind,id:value("id"),talk:value("talk"))
    }
    var capability: String? {
        switch self {
        case .compose: "desk"
        case .lock,.dark: "power"
        case .notice: "notify"
        default: nil
        }
    }
}

@MainActor @Observable final class Launch {
    static let shared = Launch()
    var pending: Destination?
    var item: String?
    private var locating: Task<Void,Never>?
    var ask: String?
    private var bound: String?
    private var deadline: Date = .distantPast
    func queue(_ action: Destination) {
        locating?.cancel()
        pending = action
        bound = nil
        item = nil
        ask = nil
        deadline = Date().addingTimeInterval(45)
    }
    func shortcut(_ item: UIApplicationShortcutItem) {
        if let action = ["new":Destination.compose,"screen":.screen,"wake":.wake][item.type] { queue(action) }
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
                    if case .notice(_,_,let talk) = action, candidates.count > 1 {
                        first = candidates.first { mac in
                            guard let secret = mac.device.secret else { return false }
                            return m.vault.cache?.load(origin:mac.origin,secret:secret)?.desk?.talks.contains { $0.id == talk } == true
                        }
                    }
                    if let first { bound = first.origin; m.open(first) }
                } else if bound == nil { bound = m.snap.origin }
                if let bound, bound != m.snap.origin { pending = nil; return }
                if m.live, action == .lock || action == .dark {
                    pending = nil
                    if m.snap.can.contains(.power) {
                        m.client.desk.request(Methods.perform,.init(do:action == .lock ? .lock:.dark)) {
                            if case .failure = $0 { m.say(T("电脑没有完成操作")) }
                        }
                    }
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
        case let .notice(kind,id,talk):
            guard m.snap.can.contains(.notify) else { return }
            if let talk {
                guard p.desk?.talks.contains(where:{ $0.id == talk }) == true else { return }
                p.select(talk)
                if kind == "ask" { ask = id }
                if let id, kind == "done" || kind == "cut" {
                    item = id
                    locating = Task { [weak self, weak p] in
                        guard let self, let p else { return }
                        while !Task.isCancelled, Date.now < deadline, item == id, p.recent.thread != talk {
                            try? await Task.sleep(for:.milliseconds(100))
                        }
                        if !Task.isCancelled, item == id, p.recent.thread == talk {
                            try? await p.m.client.desk.locate(id,in:talk)
                        }
                    }
                }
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
            if let route = Destination(url:url) { Launch.shared.queue(route) }
        }.task(id:Launch.shared.pending) { await Launch.shared.observe(m) }
        .onChange(of:m.macs,initial:true) {
            guard m.demo == nil else { return }
            var actions = [UIApplicationShortcutItem]()
            if m.macs.contains(where:{ $0.capabilities?.contains("desk") == true }) {
                actions.append(.init(type:"new",localizedTitle:T("新对话")))
            }
            actions.append(.init(type:"screen",localizedTitle:T("电脑屏幕")))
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
        if let ask = p.m.snap.asks.first(where:{ $0.id == Launch.shared.ask }) {
            p.m.goTo(ask)
            Launch.shared.ask = nil
        }
    }
}

final class QuickDelegate: NSObject, UIApplicationDelegate {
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

struct DarkMac: AppIntent {
    static var title: LocalizedStringResource = "熄屏"
    static var supportedModes: IntentModes { .foreground }
    @MainActor func perform() async throws -> some IntentResult {
        Launch.shared.queue(.dark)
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

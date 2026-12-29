import SwiftUI

@MainActor @Observable final class Wake {
    enum Step: Equatable { case direct, relay(String), waiting(String), failed(String) }
    var step: Step?
    private var task: Task<Void,Never>?
    static let duration = 30
    static func helpers(for target: Mac, among list: [Mac]) -> [Mac] {
        list.filter { $0.device != target.device && $0.origin != target.origin && $0.near.map { $0 != target.near } != false &&
            $0.asleep != true && $0.capabilities?.contains("wake") != false }
    }
    static func missing(_ mac: Mac, sent: Bool) -> String {
        if sent { return "30 秒内没有回应，请检查电脑的电源和网络。" }
        if (mac.nets ?? []).isEmpty { return "缺少网卡地址。请在电脑醒着时先连一次。" }
        return "需要同一网络中另一台已记住、在线且能代发的电脑。"
    }
    func cancel() {
        task?.cancel()
        task = nil
        step = nil
    }
    func start(_ mac: Mac,_ m: AppModel) {
        guard m.demo == nil, m.active, !m.locked else { return }
        cancel()
        task = Task {
            await drive(mac,m.macs,connect:{ m.open(mac) },live:{ m.live },relay:{ peer,nets,end in
                guard m.active, !m.locked else { return false }
                return await self.relay(peer,nets,until:end)
            },retry:{ m.client.reconnectNow() },stop:{ m.leave() })
            task = nil
        }
    }

    func drive(_ mac: Mac,_ list: [Mac], connect: () -> Void, live: () -> Bool,
               relay: (Mac,[String],ContinuousClock.Instant) async -> Bool,
               retry: () -> Void, stop: () -> Void,
               now: () -> ContinuousClock.Instant = { .now },
               pause: (Duration) async -> Void = { try? await Task.sleep(for:$0) }) async {
        let end = now().advanced(by:.seconds(Self.duration))
        var sent = false
        guard !Task.isCancelled else { return }
        step = mac.lan == nil ? .waiting("") : .direct
        connect()
        if mac.lan != nil { await pause(.seconds(4)) }
        if let nets = mac.nets, !nets.isEmpty {
            for peer in Self.helpers(for:mac,among:list) {
                guard !Task.isCancelled, !live(), now() < end else { break }
                step = .relay(peer.name)
                if await relay(peer,nets,end) {
                    guard !Task.isCancelled, !live() else { return }
                    sent = true
                    step = .waiting(peer.name)
                    retry()
                    break
                }
            }
        }
        guard !Task.isCancelled else { return }
        if !sent && !live() { step = .waiting("") }
        while !Task.isCancelled, !live(), now() < end { await pause(.milliseconds(200)) }
        guard !Task.isCancelled else { return }
        if live() { step = nil; return }
        stop()
        step = .failed(Self.missing(mac,sent:sent))
    }
    // 代发只占用临时连接，不能把当前设备、缓存或扫码会话切到另一台电脑。
    private func relay(_ mac: Mac,_ nets: [String],until end: ContinuousClock.Instant) async -> Bool {
        let vault = Vault(MemoryStore())
        vault.remember(mac)
        let helper = RemoteClient(vault:vault,clock:RealClock(),dial:{ SocketWire(origin:$0) },makePeer:{ _ in nil })
        defer { helper.disconnect() }
        helper.connect(mac)
        let deadline = min(end,ContinuousClock.now.advanced(by:.seconds(7)))
        var sent: Bool?
        var requested = false
        while !Task.isCancelled, .now < deadline {
            if let sent { return sent }
            if helper.stopped || helper.snap.phase == .busy { break }
            if !requested, helper.snap.phase == .live {
                guard helper.snap.can.contains(.wake) else { break }
                requested = true
                helper.desk.request(Methods.wake,.init(macs:nets)) { sent = ((try? $0.get().sent) ?? 0) > 0 }
            }
            try? await Task.sleep(for:.milliseconds(120))
        }
        return false
    }
}

struct WakePanel: View {
    let m: AppModel, step: Wake.Step
    @Environment(\.look) private var look
    var body: some View {
        VStack(alignment:.leading,spacing:12) {
            switch step {
            case .direct: Text(T("正在直连上次的地址")).font(.headline)
            case .relay(let name): Text(T("正在请电脑代发")+" · "+name).font(.headline)
            case .waiting(let name):
                Text(T("等电脑回应")+(name.isEmpty ? "" : " · "+name)).font(.headline)
            case .failed(let why):
                Text(T("没叫醒")).font(.headline)
                Text(T(why)).font(.callout)
            }
            if case .failed = step {} else { Text(T("发出去了，等它回应")).font(.callout) }
            MoreButton("关闭","close") { m.client.wake.cancel(); if !m.live { m.leave() } }
        }.foregroundStyle(look.ink).padding(18).pane(22).padding(20)
    }
}

@MainActor @Observable final class NearbyList {
    let browser: Discovery
    var direct = Set<String>()
    var denied = false
    /** 这个 Wi‑Fi 里问过一遍了。没问过、不让问的，不能说它不在。 */
    private(set) var asked = false
    init(_ browser: Discovery? = nil) { self.browser = browser ?? Nearby() }
    func scan(_ list: [Mac]) {
        browser.find(Set(list.compactMap(\.near))) { [weak self] answers in
            guard let self else { return }
            denied = browser.denied
            asked = !denied
            direct = Set(list.filter { mac in answers.contains { $0.matches(mac.near ?? "") } }.map(\.origin))
        }
    }
    func note(_ mac: Mac) -> String {
        if mac.asleep == true { return "它睡着了" }
        if direct.contains(mac.origin) { return "可直连" }
        return asked && mac.near != nil ? "不在同一个 Wi‑Fi，点按连接" : "点按连接"
    }
    func ordered(_ list: [Mac]) -> [Mac] {
        list.sorted {
            if direct.contains($0.origin) != direct.contains($1.origin) { return direct.contains($0.origin) }
            return ($0.seen ?? $0.added) > ($1.seen ?? $1.added)
        }
    }
}

struct NearbyMacs: View {
    let m: AppModel
    @State private var state = NearbyList()
    @Environment(\.look) private var look
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        if !m.macs.isEmpty {
            VStack(alignment:.leading,spacing:8) {
                ForEach(state.ordered(m.macs)) { mac in
                    Rule()
                    let here = state.direct.contains(mac.origin)
                    let sleeping = mac.asleep == true
                    let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment:.leading)) : AnyLayout(HStackLayout())
                    layout {
                        Button { m.open(mac) } label: {
                            HStack {
                                DeskIcon(sleeping ? "moon":"display").foregroundStyle(here ? look.accent:look.soft)
                                VStack(alignment:.leading,spacing:4) {
                                    Text(mac.name).font(.headline)
                                    Text(T(state.note(mac))).font(.footnote)
                                    if let seen = mac.seen {
                                        Text(L("home.seen",name:Progress.ago(seen.timeIntervalSince1970*1000,now:Date.now.timeIntervalSince1970*1000)))
                                            .font(.footnote).foregroundStyle(look.soft)
                                    }
                                }.fixedSize(horizontal:false,vertical:true)
                            }.frame(maxWidth:.infinity,minHeight:48,alignment:.leading).contentShape(.rect)
                        }.accessibilityLabel(L("home.connectTo",name:mac.name)).accessibilityIdentifier("mac")
                        if sleeping {
                            Button { m.client.wake.start(mac,m) } label: {
                                VStack { Text(T("叫醒")); Text(T("可能叫得醒")).font(.caption) }.foregroundStyle(look.accent)
                            }.padding(.horizontal, 12).frame(minHeight:44)
                                .background(look.paint("on"), in:.rect(cornerRadius: CGFloat(Mobile.look.radius.button)))
                        }
                    }.padding(.vertical, 6)
                }
                if state.denied { Text(T("请在「设置 → 隐私与安全性 → 本地网络」中允许群游。")).font(.footnote) }
            }.foregroundStyle(look.ink).buttonStyle(DeskPress()).multilineTextAlignment(.leading)
            .task(id:m.active) {
                guard m.demo == nil else { state.direct = Set(m.macs.prefix(1).map(\.origin)); return }
                while m.active && !Task.isCancelled {
                    state.scan(m.macs)
                    try? await Task.sleep(for:.seconds(12))
                    if state.denied { break }
                }
            }.onDisappear { state.browser.stop() }
        }
    }
}

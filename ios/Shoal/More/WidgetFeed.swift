import SwiftUI
import WidgetKit

// 普通变化合并五分钟，待确认和完成立即写。没变化就让组件显示上次更新的时间。
@MainActor final class Feed {
    static let gap = 300_000.0
    private let clock: Clock, file: URL?, box: UserDefaults
    private let reload: () -> Void
    /** 眼下的数。说不准就是空的，那就还用上一份。 */
    var read: () -> (origin: String, glance: Glance)? = { nil }
    /** 这台电脑还认不认。移除了，小组件上也不许留着。 */
    var keeps: (String) -> Bool = { _ in true }
    private var next: Glance?, sent: Glance?, sentAt = -Double.infinity
    private var away = false, timer: Ticket?
    private(set) var writes = 0

    init(clock: Clock, file: URL?, box: UserDefaults, reload: @escaping () -> Void) {
        self.clock = clock; self.file = file; self.box = box; self.reload = reload
        guard let file, let old = Glance.load(file) else { return }
        sent = old
        if let at = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date { sentAt = clock.now - max(0, Date().timeIntervalSince(at) * 1000) }
    }
    func touched() {
        guard file != nil else { return }
        if let origin = box.string(forKey: "glance"), !keeps(origin) { clear() }
        if let now = read() {
            if box.string(forKey: "glance") != now.origin { box.set(now.origin, forKey: "glance") }
            next = now.glance
        }
        if away { push() }
    }
    func leave() {
        guard file != nil, !away else { return }
        away = true
        touched()
    }
    func back() { away = false; timer?.cancel(); timer = nil }
    private func push() {
        guard let next, let file else { return }
        guard let sent else { return write(next, file) }
        if next.same(sent) { timer?.cancel(); timer = nil; return }
        let urgent = next.ask != sent.ask || next.work < sent.work ||
            next.talk != sent.talk || next.notice != sent.notice || next.question != sent.question || next.busy != sent.busy || (next.rows.first?.title == nil && sent.rows.first?.title != nil)
        let left = sentAt + Self.gap - clock.now
        if left > 0 && !urgent {
            if timer == nil {
                timer = clock.after(left) { [weak self] in self?.timer = nil; self?.touched() }
            }
            return
        }
        write(next, file)
    }
    private func write(_ next: Glance, _ file: URL) {
        timer?.cancel(); timer = nil
        guard (try? next.save(file)) != nil else { return }
        sent = next; sentAt = clock.now; writes += 1
        #if DEBUG
        Common.log("write")
        #endif
        reload()
    }
    private func clear() {
        timer?.cancel(); timer = nil
        box.removeObject(forKey: "glance")
        next = nil; sent = nil; sentAt = -.infinity
        if let file { try? FileManager.default.removeItem(at: file) }
        reload()
    }
    #if DEBUG
    func demo(_ glance: Glance?) {
        guard let file else { return }
        if let glance { try? glance.save(file) } else { try? FileManager.default.removeItem(at: file) }
        reload()
    }
    #endif
}

// 后台的对话摘要只有等待状态。只保留组件需要的字段，不留正文和能提交答复的编号。
struct WidgetAsks {
    struct Item {
        let talk: String?
        var notice: String?, question: Bool?, busy: Bool?
    }
    private(set) var asks: [Item]
    init(_ list: [Ask] = []) {
        asks = list.map { Item(talk:$0.talk, notice:$0.notice, question:$0.isQuestion, busy:$0.busy) }
    }
    mutating func received(_ note: DeskCall) {
        guard note.kind == "ask", let talk = note.talk, !asks.contains(where: { $0.notice == note.id }) else { return }
        // 退到后台后才出现的问题，提醒协议只带电脑本地化后的摘要。
        let question = note.body == "1 条等你回答" || note.body == "1 question to answer"
        asks.removeAll { $0.talk == talk && $0.notice == nil }
        asks.append(Item(talk:talk, notice:note.id, question:question))
    }
    mutating func reconcile(_ waiting: [String]) {
        let active = Set(waiting)
        asks.removeAll { !active.contains($0.talk ?? "") }
        let known = Set(asks.compactMap(\.talk))
        for id in waiting where !known.contains(id) { asks.append(Item(talk:id)) }
    }
    static func summary(_ snap: Self) -> (count: Int, first: Item?) {
        let first = snap.asks.first { $0.busy != true } ?? snap.asks.first
        let count = first?.busy == true ? snap.asks.count : snap.asks.count { $0.busy != true }
        return (count, first)
    }
}

extension DeskTalk {
    var waitingForReply: Bool { state == .ask || jobs.contains { $0.state == .ask } }
}

extension AppModel {
    var glance: (origin: String, glance: Glance)? {
        // 在后台重新接上的，对话要等有事时才问一次，没问到之前那几个数是旧的
        // 退到后台本机会清空卡片，摘要更新之前沿用离开时的那份。
        if client.sleeping && backgroundDesk == nil { return nil }
        guard demo == nil, live, let desk = backgroundDesk ?? (client.desk.opened ? client.desk.recent.desk : nil) else { return nil }
        let talks = desk.talks.filter { $0.gone == nil }
        let ask = talks.filter(\.waitingForReply)
        let work = talks.filter { t in t.state == .work && t.wait == nil && !ask.contains { $0.id == t.id } }
        let rows = work.prefix(3).map { t in
            Glance.Row(id: t.id, face: t.face, name: desk.members.name(t.who), title: settings.lock ? nil : String(t.title.prefix(60)), since: t.since)
        }
        let requests = backgroundDesk == nil ? WidgetAsks(snap.asks) : backgroundAsks
        let (count, first) = WidgetAsks.summary(requests)
        return (snap.origin, Glance(mac: snap.mac, work: work.count, ask: first == nil ? ask.count : count, rows: rows, talk: first?.talk ?? ask.first?.id,
            notice: first?.notice, question:first?.question, busy:first?.busy,
            water: settings.palette.isEmpty ? snap.water : settings.palette, night: settings.appearance.isEmpty ? nil : settings.appearance == "dark",
            lang: Language.shared.code, at: Date()))
    }
    func makeFeed(_ clock: Clock) -> Feed {
        let feed = Feed(clock: clock, file: demo == nil && vault.cache != nil ? Common.file : nil, box: Settings.box) { WidgetCenter.shared.reloadAllTimelines() }
        feed.read = { [weak self] in self?.glance }
        feed.keeps = { [weak self] origin in self.map { m in m.macs.contains { $0.origin == origin } || m.snap.origin == origin && m.snap.held } ?? true }
        return feed
    }
}

/** 换了颜色、语言、面容锁，移除了电脑：下次写的那份跟着变。 */
struct WidgetHook: ViewModifier {
    let m: AppModel
    func body(content: Content) -> some View {
        content
            .onChange(of: [m.settings.palette, m.settings.appearance, m.settings.language, String(m.settings.lock)] + m.macs.map(\.origin)) { m.feed.touched() }
            #if DEBUG && targetEnvironment(simulator)
            .task { GlanceDemo.show() }
            #endif
    }
}

#if DEBUG && targetEnvironment(simulator)
/** 截小组件用：-demo home -glance busy|calm|minutes|old|none|locked [-tone dark|light]。数据是写死的。 */
@MainActor enum GlanceDemo {
    static func show() {
        let args = ProcessInfo.processInfo.arguments
        guard args.contains("-demo"), let i = args.firstIndex(of: "-glance"), args.indices.contains(i + 1), let file = Common.file else { return }
        let en = Language.shared.code == "en", now = Date()
        func t(_ zh: String, _ english: String) -> String { en ? english : zh }
        let tone = args.firstIndex(of: "-tone").map { args[$0 + 1] }, water = args.firstIndex(of: "-water").map { args[$0 + 1] } ?? "abyss"
        let scene = args[i + 1], old = scene == "minutes" ? 7.0 * 60 : scene == "old" ? 3 * 3600 : 0, ms = (now.timeIntervalSince1970 - old) * 1000
        var g = Glance(mac: "MacBook Pro", work: 3, ask: 1, rows: [
            .init(id: "t1", face: "claude", name: "Claude", title: t("首页看七天天气", "Seven-day view"), since: ms - 162_000),
            .init(id: "t3", face: "codex", name: "Codex", title: t("导出按月分页", "Export by month"), since: ms - 54_000),
            .init(id: "t6", face: "antigravity", name: "Antigravity", title: t("查接口限额", "Check API limits"), since: ms - 1_325_000),
        ], talk: "t2", water: water, night: tone.map { $0 == "dark" }, lang: Language.shared.code, at: now.addingTimeInterval(-old))
        if scene == "calm" { g.work = 0; g.ask = 0; g.rows = []; g.talk = nil }
        if scene == "locked" { for k in g.rows.indices { g.rows[k].title = nil } }
        Feed(clock: RealClock(), file: file, box: Settings.box) { WidgetCenter.shared.reloadAllTimelines() }.demo(scene == "none" ? nil : g)
    }
}
#endif

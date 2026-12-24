// 每种情况说什么、进度怎么排：都是算出来的，不碰界面。
import Foundation

import Observation

@Observable final class Language {
    static let shared = Language()
    var code = Bundle.main.preferredLocalizations.first?.hasPrefix("zh") == true ? "zh" : "en"
    static let tables = ["zh": "zh-Hans", "en": "en"].mapValues {
        Bundle.main.path(forResource: $0, ofType: "lproj").flatMap(Bundle.init(path:)) ?? Bundle.main
    }
}
func T(_ key: String) -> String { Language.shared.code == "en" ? Mobile.ui[key] ?? key : key }
func L(_ key: String) -> String {
    let lang = Language.shared.code
    typealias Z = Mobile.remote.zh
    typealias E = Mobile.remote.en
    switch key {
    case "state.connecting.title": return lang == "en" ? E.stateConnectingTitle : Z.stateConnectingTitle
    case "state.connecting.desc": return lang == "en" ? E.stateConnectingDesc : Z.stateConnectingDesc
    case "state.wait.title": return lang == "en" ? E.stateWaitTitle : Z.stateWaitTitle
    case "state.wait.desc": return lang == "en" ? E.stateWaitDesc : Z.stateWaitDesc
    case "state.loading.title": return lang == "en" ? E.stateLoadingVideoTitle : Z.stateLoadingVideoTitle
    case "state.loading.desc": return lang == "en" ? E.stateLoadingVideoDesc : Z.stateLoadingVideoDesc
    case "state.reconnecting.title": return lang == "en" ? E.stateReconnectingTitle : Z.stateReconnectingTitle
    case "state.reconnecting.desc": return lang == "en" ? E.stateReconnectingDesc : Z.stateReconnectingDesc
    default: return (Language.tables[lang] ?? .main).localizedString(forKey: key, value: nil, table: nil)
    }
}
func L(_ key: String, _ n: Int) -> String { L(key).replacingOccurrences(of: "{n}", with: String(n)) }
func L(_ key: String, name: String) -> String { L(key).replacingOccurrences(of: "{name}", with: name) }

struct Status: Equatable {
    enum Action: Equatable { case retry, restart, rescan }
    var title: String, desc: String
    /** 还在连，鲨鱼游着。 */
    var busy = false
    /** 1 找电脑，2 等电脑点允许，3 出画面。 */
    var step: Int?
    var action: Action?

    /** 返回空就是不用这一屏，画面已经出来了。 */
    static func of(_ s: Snapshot, picture: Bool) -> Status? {
        func t(_ k: String, desc: String? = nil, busy: Bool = false, step: Int? = nil, action: Action? = nil) -> Status {
            Status(title: L("state.\(k).title"), desc: L("state.\(desc ?? k).desc"), busy: busy, step: step, action: action)
        }
        switch s.phase {
        case .idle: return nil
        case .live:
            if !s.screenAllowed { return s.inputAllowed ? t("permScreen") : t("permBoth") }
            if s.frozen && !picture { return Status(title: L("live.frozen"), desc: L("live.relayWait"), busy: true) }
            return picture ? nil : t("loading", busy: true, step: 3)
        case .connecting: return t("connecting", busy: true, step: 1)
        case .wait: return t("wait", busy: true, step: 2)
        case .reconnecting: return t("reconnecting", desc: s.stuck ? "stuck" : nil, busy: true, action: .retry)
        case .moved: return Status(title:T("已在另一台设备上打开"),desc:"")
        case .away where s.away != nil:
            return Status(title:T(s.away == .sleep ? "它睡着了" : s.away == .restart ? "正在重启" : "已关机"),desc:"",action:.restart)
        case .away: return t("away", busy: true, action: .retry)
        case .busy: return t("busy", action: .retry)
        // 记住的电脑只是结束了这一次，随时能再连
        case .closed: return s.usingDevice ? t("closed", desc: "closedDevice", action: .restart) : t("closed", action: .rescan)
        case .badSecret, .forgotten, .denied, .used, .expired: return t(s.phase.rawValue, action: .rescan)
        }
    }
}

extension Talk {
    /** 派出去的活在等人，这一段也算在等你。 */
    var shown: TalkState { state != .ask && jobs.contains { $0.state == .ask } ? .ask : state }
    var line: String {
        switch state {
        case .work: now ?? L("progress.thinking")
        case .ask: now ?? L("ask.tag")
        case .cut: now.map { L("progress.cutPrefix") + $0 } ?? L("progress.cut")
        case .unknown: now ?? ""
        case .done: end ?? L("progress.done")
        }
    }
    /** 等你的这一段对应哪条请求。对不上号时宁可让人回电脑看，不猜。 */
    func ask(in asks: [Ask]) -> Ask? {
        if let a = asks.first(where: { $0.talk == id }) { return a }
        if asks.contains(where: { $0.talk != nil }) { return nil }
        let names = Set([boss] + (all ?? jobs).filter { $0.state == .ask }.flatMap { [$0.who, $0.name] })
        let title = now?.trimmingCharacters(in: .whitespacesAndNewlines)
        let hits = asks.filter { names.contains($0.who) && $0.title.trimmingCharacters(in: .whitespacesAndNewlines) == title }
        return hits.count == 1 ? hits[0] : nil
    }
}

enum Progress {
    enum Zone: String, CaseIterable { case ask, work, rest }
    static func zone(_ t: Talk) -> Zone { switch t.shown { case .ask: .ask; case .work: .work; case .cut, .done, .unknown: .rest } }
    /** 等你的最前，再是在做的，其余按电脑给的先后。 */
    static func grouped(_ talks: [Talk]) -> [(zone: Zone, talks: [Talk])] {
        Zone.allCases.compactMap { z in
            let own = talks.filter { zone($0) == z }
            return own.isEmpty ? nil : (z, own)
        }
    }
    static func summary(_ talks: [Talk]) -> String {
        guard !talks.isEmpty else { return "" }
        let ask = talks.filter { $0.shown == .ask }.count, work = talks.filter { $0.shown == .work }.count
        let parts = [ask > 0 ? L("progress.asking", ask) : nil, work > 0 ? L("progress.working", work) : nil].compactMap { $0 }
        return parts.isEmpty ? L("progress.allDone") : parts.joined(separator: " · ")
    }
    static func duration(_ since: Double, now: Double) -> String {
        guard (0...253402300799999).contains(since), (0...253402300799999).contains(now) else { return "" }
        let s = max(0, Int((now - since) / 1000)), h = s / 3600
        return h > 0 ? String(format: "%d:%02d:%02d", h, s % 3600 / 60, s % 60) : String(format: "%02d:%02d", s / 60, s % 60)
    }
    static func ago(_ since: Double, now: Double) -> String {
        guard (0...253402300799999).contains(since), (0...253402300799999).contains(now) else { return "" }
        let s = max(0, Int((now - since) / 1000))
        if s < 60 { return L("time.now") }
        if s < 3600 { return L("time.minutes", s / 60) }
        if s < 86_400 { return L("time.hours", s / 3600) }
        return s < 172_800 ? L("time.yesterday") : L("time.days", s / 86_400)
    }
    /** 正在做事的都有谁：总控自己，和派出去还没做完的活。水里最多九条，再多就挤了。 */
    static func crew(_ talks: [Talk]) -> [(id: String, face: String)] {
        Array(talks.filter { $0.state == .work }.flatMap { t in
            [(t.id, t.face)] + t.jobs.filter { $0.state == .work }.enumerated().map { ("\(t.id)/\($1.who)/\($0)", $1.face) }
        }.prefix(9))
    }
}

/** 各家的图标、颜色和鱼种，和桌面端一样。 */
struct Face {
    let key: String, color: UInt32, day: UInt32, kind: SharkKind
    /** 纯黑透明底的图标，夜里要反色才看得见。 */
    var invert: Bool { key == "openai" || key == "xai" }

    private static let all: [String: Face] = {
        let list: [(String, UInt32, UInt32, SharkKind)] = [
            ("claude", 0xe07a55, 0xe07a55, .hammer), ("openai", 0x12ab86, 0x0f8f70, .mako), ("antigravity", 0x4186f5, 0x4186f5, .thresher), ("gemini", 0x4186f5, 0x4186f5, .thresher),
            ("opencode", 0xb5ab94, 0x857a63, .tiger), ("xai", 0xdfe2ea, 0x4c505c, .classic), ("kimi", 0x27b2ff, 0x128fd6, .zebra), ("qwen", 0x7466ff, 0x7466ff, .whale), ("minimax", 0xf0416f, 0xf0416f, .nurse),
            ("workbuddy", 0x6be0b0, 0x1aa67a, .hammer), ("zcode", 0xc3c9d6, 0x5f6675, .zebra), ("zhipu", 0x3f6bff, 0x3f6bff, .classic), ("doubao", 0x36c5d8, 0x1590a2, .nurse), ("deepseek", 0x5a78ff, 0x5a78ff, .whale),
            ("openrouter", 0x9aa4ff, 0x5964d8, .thresher), ("siliconflow", 0xa66bff, 0x8a4ae8, .mako), ("api", 0x8fa3b8, 0x5d7186, .zebra),
        ]
        return Dictionary(uniqueKeysWithValues: list.map { ($0.0, Face(key: $0.0, color: $0.1, day: $0.2, kind: $0.3)) })
    }()
    private static let alias = ["anthropic": "claude", "codex": "openai", "stitch": "gemini", "grok": "xai", "moonshot": "kimi", "千问": "qwen", "智谱": "zhipu", "豆包": "doubao", "硅基流动": "siliconflow"]

    static func of(_ face: String) -> Face {
        let raw = face.trimmingCharacters(in: .whitespaces).lowercased()
        return all[alias[raw] ?? raw] ?? all["api"]!
    }
    /** 请求里只有名字：认得出是哪家才配图标，免得配错。 */
    static func known(_ name: String) -> Face? {
        let f = of(String(name.prefix { !" ·（(".contains($0) }))
        return f.key == "api" ? nil : f
    }
}

func phrase(_ key: String, _ values: [String: String]) -> String {
    var text = T(key)
    for (name, value) in values {
        text = text.replacingOccurrences(of: "{"+name+"}", with: value)
    }
    return text
}

func counted(_ key: String, _ n: Int) -> String {
    let text = phrase(key, ["n": String(n)])
    guard let start = text.range(of: "{n:"), let end = text[start.upperBound...].firstIndex(of: "}") else { return text }
    let forms = text[start.upperBound..<end].split(separator: "|")
    guard forms.count == 2 else { return text }
    return text.replacingCharacters(in: start.lowerBound...end, with: "\(n) " + forms[n == 1 ? 0 : 1])
}

func moment(_ ms: Double, now: Date = Date()) -> String {
    let date = Date(timeIntervalSince1970: ms / 1000)
    let calendar = Calendar.current
    let time = date.formatted(date: .omitted, time: .shortened)
    if calendar.isDate(date, inSameDayAs: now) { return time }
    return phrase("{m} 月 {d} 日", ["m": String(calendar.component(.month, from: date)),
        "d": String(calendar.component(.day, from: date))]) + " " + time
}

extension Reason {
    var label: String {
        switch self {
        case .you: T("已手动停止")
        case .lead: T("由总控停止")
        case .quota: T("额度已用尽")
        case .net: T("网络中断")
        case .quit: T("应用已退出")
        case .login: T("需要重新登录")
        case .error: T("发生错误")
        case .plan: T("当前套餐不支持")
        }
    }
}
extension DeskTalk.Wait {
    var label: String {
        until.map { phrase("等待额度恢复，预计 {at}", ["at": moment($0)]) } ?? T("等待额度恢复")
    }
}
extension DeskTalk.Work {
    var running: Bool { state == .work && hold == nil }
    /** 额度恢复、交回都先写在对话里，那份没有航迹。 */
    func fresh(in talk: DeskTalk?) -> Self {
        guard var job = talk?.jobs.first(where: { $0.id == id }) else { return self }
        job.trail = job.trail ?? trail
        return job
    }
    var status: String? {
        switch state {
        case .cut: why?.label ?? T("断了")
        case .work: hold?.label
        case .ask: T("等你点头")
        case .done: T("已交回")
        case .unknown: nil
        }
    }
}
extension DeskTalk {
    /** 这一轮还没完。等额度的已经停了，不算。 */
    var busy: Bool { state == .work || state == .ask }
    var canStop: Bool { state == .ask || state == .work || state == .hold }
    var waiting: Bool { state == .hold || (state != .unknown && wait != nil) }
    var totals: Count {
        if let count { return count }
        var n = Count()
        for j in jobs {
            switch j.state {
            case .done: n.back += 1
            case .ask: n.ask += 1
            case .work: if j.hold != nil { n.held += 1 } else { n.work += 1 }
            case .cut: n.lost += 1
            case .unknown: break
            }
        }
        return n
    }
    var interrupted: Int {
        let c = totals
        return max(canStop ? 1 : 0, c.work + c.ask)
    }
}
extension DeskTalk.Count {
    var summary: String {
        [(back,"{n} 已交回"), (work,"{n} 在做"), (ask,"{n} 等你确认"), (held,"{n} 等额度"), (lost,"{n} 没做完")]
            .compactMap { $0.0 > 0 ? counted($0.1,$0.0) : nil }.joined(separator: " · ")
    }
}
extension Desktop.Member {
    var remaining: Double? { wins?.map(\.left).min().map { min(100, max(0, $0)) } }
}
extension Desktop {
    var blocker: (String,String)? {
        if projects.isEmpty {
            return (T("先在电脑上建一个项目"), phrase("打开「{mac}」上的群游，点左边栏「项目」旁的加号", ["mac": mac.name]))
        }
        guard !members.contains(where: { $0.ready && $0.lead == true }) else { return nil }
        let login = members.first { $0.state == "login" }
        return (login.map { phrase("{name} 要在电脑上重新登录", ["name": $0.name]) } ?? T("电脑上还没有能用的 AI"),
            phrase("打开「{mac}」上的群游，在「设置」里安装或登录", ["mac": mac.name]))
    }
}
extension Array where Element == Desktop.Member {
    func member(_ id: String?) -> Element? { first { $0.id == id || $0.name == id } }
    func name(_ id: String?) -> String { member(id)?.name ?? id ?? "" }
    func model(_ id: String?, _ who: String?) -> String? {
        member(who)?.models.first { $0.id == id }?.name ?? id
    }
}
extension DeskNote {
    func label(_ members: [Desktop.Member], previous: DeskNote? = nil) -> String {
        switch k {
        case .renew: return T("上下文已满，已带上前文结论新开对话")
        case .compact: return T("上下文已自动压缩")
        case .back: return T("应用曾中途退出，已自动继续")
        case .older: return counted("更早的 {n} 条没有读进来", n ?? 0)
        case .swap: return phrase("{a} {why}，已由 {b} 接替", ["a": members.name(from), "why": why?.label ?? T("断了"), "b": members.name(to)])
        case .bring:
            var list = [String](), parts = [String]()
            if let notes, notes > 0 { list.append(counted("{n} 条", notes)) }
            if let files, files > 0 { list.append(counted("{n} 个文件", files)) }
            if !list.isEmpty { parts.append(phrase("已载入共同记忆：{list}", ["list": list.joined(separator: Language.shared.code == "en" ? ", " : "、")])) }
            if let talk { parts.append(phrase("承接「{title}」的结论", ["title": talk])) }
            return parts.joined(separator: T("，"))
        case .lead:
            let options = members.member(to)?.models.first { $0.id == model }?.efforts
            let full = (options?.count ?? 0) > 1 && effort != nil
            let target = phrase(full ? "{name} · {model}，推理强度{e}" : "{name} · {model}",
                ["name": members.name(to), "model": members.model(model, to) ?? "", "e": effort?.title ?? ""])
            var parts = [String]()
            if (previous?.ultracode == true) != (ultracode == true) { parts.append(T(ultracode == true ? "已开启 ultracode" : "已关闭 ultracode")) }
            if let previous, (previous.fast == true) != (fast == true) { parts.append(T(fast == true ? "已开启快速模式" : "已改回标准速度")) }
            if from != to { parts.insert(phrase("总控由 {a} 更换为 {to}", ["a": members.name(from), "to": target]), at: 0) }
            else if parts.isEmpty || previous?.to != to || previous?.model != model || previous?.effort != effort {
                parts.insert(phrase("总控调整为 {to}", ["to": target]), at: 0)
            }
            return parts.joined(separator: T("，"))
        }
    }
}
extension DeskItem {
    var ending: String? {
        guard let ms else { return nil }
        var tails = [String]()
        if case .count(let n) = jobs, n > 0 { tails.append(counted("派发 {n} 项任务", n)) }
        if case .count(let n) = files, n > 0 { tails.append(counted("修改 {n} 个文件", n)) }
        guard ms > 60000 || !tails.isEmpty else { return nil }
        let s = Int(min(1e12, max(0, (ms / 1000).rounded())))
        let span = s < 60 ? counted("{n} 秒", s) : s < 3600
            ? phrase("{m} 分 {s} 秒", ["m": String(s/60), "s": String(s%60)])
            : phrase("{h} 小时 {m} 分", ["h": String(s/3600), "m": String(s/60%60)])
        return ([phrase("耗时 {t}", ["t": span])] + tails).joined(separator: T("，"))
    }
    var memory: String { on == true ? T("已记入共同记忆：") + (text ?? "") : T("未记入共同记忆") }
}

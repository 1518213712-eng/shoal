// App 写、小组件读的那一小份。两边都编进这个文件。
import Foundation

struct Glance: Codable, Equatable {
    struct Row: Codable, Equatable {
        /** title 空着就只写是哪一家：开了面容锁的，标题不摆到桌面上。 */
        let id, face, name: String
        var title: String?
        let since: Double
    }
    var mac: String, work, ask: Int
    /** 正在做的前三件。 */
    var rows: [Row]
    /** 等你的第一段。 */
    var talk: String?
    // 锁屏只带提醒编号，不保存用来批准的编号。
    var notice: String?
    var question: Bool?, busy: Bool?
    func waiting(en: Bool) -> String {
        if busy == true { return en ? "processing" : "条正在处理" }
        return question == true ? (en ? "to answer" : "条等你回答") : (en ? "pending" : "条等你确认")
    }
    var approvalURL: URL? {
        guard let talk, var u = URLComponents(string: "shoal://talk") else { return nil }
        u.queryItems = [URLQueryItem(name:"id",value:talk),URLQueryItem(name:"ask",value:notice ?? "1")]
        return u.url
    }
    /** night 空着就跟着系统。 */
    var water: String?, night: Bool?, lang: String
    /** 这些数最后一次确实是对的，是什么时候。 */
    var at: Date

    func same(_ other: Glance) -> Bool {
        var mine = self
        mine.at = other.at
        return mine == other
    }
    static func load(_ file: URL) -> Glance? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }
    func save(_ file: URL) throws {
        // 锁屏上的小组件要在锁着时读
        try JSONEncoder().encode(self).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}

/** 小组件上某一刻该写什么。放在这儿是为了测试够得着。 */
struct Moment {
    enum State: Equatable {
        /** 找不到和 App 共用的文件夹。 */
        case apart
        case empty
        case known(Glance)
    }
    enum Age: Equatable { case fresh, minutes(Int), old }
    let date: Date, state: State
    var glance: Glance? { if case let .known(g) = state { g } else { nil } }
    var age: Age {
        guard let glance else { return .fresh }
        let minutes = Int(date.timeIntervalSince(glance.at) / 60)
        return minutes >= 60 ? .old : minutes >= 5 ? .minutes(minutes < 10 ? 5 : minutes / 10 * 10) : .fresh
    }
    /** 应用不来叫也照样变旧：隔几分钟该写什么，先全排好。十分钟一格：系统要把每一格都画好存下来，一分钟一格要画十几秒，内存也贴着上限。 */
    static func plan(_ g: Glance, from now: Date, calendar: Calendar = .current) -> [Moment] {
        var dates = ([5] + stride(from: 10, through: 60, by: 10)).map { g.at.addingTimeInterval(Double($0) * 60) }
        // 隔了一天，光写几点就说不清了
        dates.append(calendar.startOfDay(for: now.addingTimeInterval(86_400)))
        if g.water == "tide" { for hour in [5, 8, 16, 19] { if let d = calendar.nextDate(after: now, matching: DateComponents(hour: hour, minute: 0), matchingPolicy: .nextTime) { dates.append(d) } } }
        return ([now] + Set(dates).filter { $0 > now }.sorted()).map { Moment(date: $0, state: .known(g)) }
    }
}

/** 两边共用的文件夹。用户自己重新签名时，签名工具会改掉它的名字，或者干脆没有，所以跑起来再找。 */
enum Common {
    static func groups(_ bundle: URL) -> [String] {
        var list = [String]()
        if let info = NSDictionary(contentsOf: bundle.appending(path: "Info.plist")) {
            list = info["ALTAppGroups"] as? [String] ?? (info["ALTAppGroups"] as? String).map { [$0] } ?? []
        }
        if let data = try? Data(contentsOf: bundle.appending(path: "embedded.mobileprovision")) { list += profile(data) }
        return list
    }
    /** 描述文件外面包着一层签名，里面那段是明文的 plist。 */
    static func profile(_ data: Data) -> [String] {
        guard let from = data.range(of: Data("<?xml".utf8)), let to = data.range(of: Data("</plist>".utf8), in: from.lowerBound..<data.endIndex),
              let plist = try? PropertyListSerialization.propertyList(from: data[from.lowerBound..<to.upperBound], format: nil) as? [String: Any],
              let rights = plist["Entitlements"] as? [String: Any] else { return [] }
        return rights["com.apple.security.application-groups"] as? [String] ?? []
    }
    /** 两边都有的，按 App 那边的先后；名字里还看得出是群游的排前面。 */
    static func shared(_ app: [String], _ widget: [String]) -> [String] {
        var seen = Set<String>()
        let both = app.filter { widget.contains($0) && seen.insert($0).inserted }
        return both.filter { $0.lowercased().contains("shoal") } + both.filter { !$0.lowercased().contains("shoal") }
    }
    static func bundles(_ here: URL) -> (app: URL, widget: URL)? {
        if here.pathExtension == "appex" { return (here.deletingLastPathComponent().deletingLastPathComponent(), here) }
        let inside = (try? FileManager.default.contentsOfDirectory(at: here.appending(path: "PlugIns"), includingPropertiesForKeys: nil)) ?? []
        return inside.first { $0.pathExtension == "appex" }.map { (here, $0) }
    }
    /** 没带小组件的包，或者没有共用的文件夹，就是空的。 */
    static let file: URL? = {
        guard let (app, widget) = bundles(Bundle.main.bundleURL) else { return nil }
        let a = groups(app), b = groups(widget)
        var names = shared(a, b)
        // 模拟器里没有描述文件，也没有谁改过名字
        if a.isEmpty, b.isEmpty, let id = NSDictionary(contentsOf: app.appending(path: "Info.plist"))?["CFBundleIdentifier"] as? String { names = ["group." + id] }
        for name in names { if let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: name) { return folder.appending(path: "glance.json") } }
        return nil
    }()
    #if DEBUG
    /** 试跑时数一数写了几次、排了几次、占了多少内存。 */
    static func log(_ line: String) {
        guard let url = file?.deletingLastPathComponent().appending(path: "glance.log") else { return }
        let data = Data("\(Date().timeIntervalSince1970) \(line)\n".utf8)
        if let h = try? FileHandle(forWritingTo: url) { h.seekToEndOfFile(); h.write(data); try? h.close() } else { try? data.write(to: url) }
    }
    #endif
}

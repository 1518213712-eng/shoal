import Foundation
enum Capability: String, Codable, CaseIterable { case desk, files, point, power, wake, keys, unlock, notify, tray, crisp }

enum DeskLanguage: String, Codable { case zh, en }
enum Permission: String, Codable { case ask, edits, plan, bypass }
enum Division: String, Codable { case solo, split }
enum Effort: String, Codable, CaseIterable { case low, medium, high, xhigh, max, ultra, persistent }
extension Effort {
    /** 人点了才用的两档。跟着换模型时不会自己落到这儿。 */
    var special: Bool { self == .ultra || self == .persistent }
    /** 换了模型，强度怎么跟：支持就不动，不支持在普通档里取不高于原来的最近一档，再没有才取最低的普通档。 */
    static func fit(_ want: Effort, in efforts: [Effort]?) -> Effort {
        if efforts?.contains(want) == true { return want }
        let plain = allCases.filter { !$0.special && efforts?.contains($0) == true }
        // 没给清单的只有几档普通的，那两档它一定没有。
        guard let low = plain.first else { return want.special ? .medium : want }
        return allCases.prefix { $0 != want }.last(where: plain.contains) ?? low
    }
}
enum Reason: String, Codable { case you, lead, quota, net, quit, login, error, plan }
enum Reminder: String, Codable { case ask, done, cut, quota, battery }
enum PowerAction: String, Codable { case light, lock, dark, off }
enum Departure: String, Codable { case sleep, restart, off }
enum FileView: String, Codable { case diff, text, image }

struct Desktop: Codable {
    struct Computer: Codable { let name, os, app: String }
    struct Project: Codable { let id, name, boss: String; var pinned: Bool?, at: Double? }
    struct Member: Codable, Equatable {
        struct Model: Codable, Equatable { let id, name: String; var efforts: [Effort]? }
        struct Win: Codable, Equatable {
            enum Period: String, Codable { case two = "2h", five = "5h", day, week, month }
            let name: Period
            var left: Double
            var reset: Double?, guess: Bool?
        }
        let id, name, face: String, ready: Bool
        var state: String?, lead: Bool?, wins: [Win]?
        let models: [Model]
        struct Balance: Codable, Equatable { var left: Double?, unit: String?, at: Double?, note: String? }
        struct Reading: Codable, Equatable { var at: Double?, need: Bool?, none: Bool? }
        struct Failure: Codable, Equatable { var at: Double?, why: String? }
        var kind: String?, plan: String?, money: Balance?, spent: Double?, quota: Reading?
        var refreshing: Bool?, refreshError: Failure?, days: [Double]?
    }
    var quota: Bool?
    var sendId: Bool?
    var font: String?
    var mac: Computer, lang: DeskLanguage, water: String?, night: Bool
    var projects: [Project], talks: [DeskTalk], members: [Member]
    /** 分工表。老电脑不给，那就没有分工面板。 */
    var lanes: [DeskLane]?
}
extension Desktop {
    /** 归档只是收起来，活照做、照样会来问，所以这两样连归档的一起算。 */
    var working: Bool {
        talks.contains { talk in (talk.state == .work && talk.wait == nil) || talk.jobs.contains { $0.state == .work && $0.hold == nil } }
    }
    var asking: Bool { talks.contains { talk in talk.state == .ask || talk.jobs.contains { $0.state == .ask } } }
}
/** 不写模型或强度就是由总控决定。 */
struct DeskSlot: Codable, Equatable { let who: String; var model: String?, effort: Effort? }
struct DeskLane: Codable, Equatable { let id, name: String; var hint: String?; var team: [DeskSlot] }
/** 改分工只交这两样。名字和说明会进给总控的话里，电脑不收手机写的。 */
struct LanePick: Codable, Equatable { let id: String, team: [DeskSlot] }
struct DeskTalk: Codable, Equatable {
    enum State: String, Codable { case work, ask, cut, done, hold, unknown
        init(from decoder: Decoder) throws {
            self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .unknown
        }
    }
    struct Count: Codable, Equatable { var back = 0, work = 0, ask = 0, held = 0, lost = 0 }
    struct Wait: Codable, Equatable { var until, retry: Double?, source: String? }
    struct Work: Codable, Equatable {
        let id, who, face, name, title: String, state: TalkState
        var thread, model, now: String?
        var effort: Effort?, from, to: Double?
        struct Trail: Codable, Equatable { let every: Double, n: String, k, at: Int }
        var trail: Trail?, why: Reason?, hold: Wait?, pair: String?
    }
    let id, project, title, face, boss, who: String
    var model: String?, effort: Effort?
    let perm: Permission
    var mode: Division?
    let state: State
    var now: String?
    let since: Double
    var unread: Bool?, gone: String?, wait: Wait?
    var jobs: [Work]
    var more: Int?, end: String?
    var used, cap: Int?
    var count: Count?, from: Double?, why: Reason?
    /** 电脑上开着才有。发话时要原样带回去，不带就等于关掉。 */
    var fast, ultracode: Bool?
    /** 首句和恢复默认都保留当时的分工。旧记录没有来源标记。 */
    var lanes: [DeskLane]?
    var stock: Bool?
}
struct DeskStep: Codable, Equatable {
    enum Verb: String, Codable { case read, edit, run, search, web, think, tool }
    let id: String, at: Double, verb: Verb, what: String
    var ok: Bool?, out: String?
}
struct DeskNote: Codable, Equatable {
    enum Kind: String, Codable { case renew, compact, older, swap, back, bring, lead }
    let k: Kind
    var used, before, n, notes, files: Int?
    var from, to, talk, model: String?, why: Reason?, effort: Effort?, fast, ultracode: Bool?
}
/** 手机传上去的存在电脑的数据目录里，名字前面加了一串编号；给人看的是原来的名字。项目里的文件照写路径。 */
func pathName(_ path: String) -> String {
    guard path.hasPrefix("/") else { return path }
    return (path as NSString).lastPathComponent.replacingOccurrences(of: "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-", with: "", options: .regularExpression)
}
struct DeskItem: Codable, Equatable {
    enum Kind: String, Codable { case me, say, steps, team, picked, end, cut, memo, note }
    // end 的 jobs 和 files 是数量，其余为列表。
    enum Links: Codable, Equatable {
        case count(Int), list([String])
        init(from decoder: Decoder) throws {
            let c = try decoder.singleValueContainer()
            if let n = try? c.decode(Int.self) { self = .count(n) }
            else { self = .list(try c.decode(Elements<String>.self).values) }
        }
        func encode(to encoder: Encoder) throws {
            var c = encoder.singleValueContainer()
            switch self { case .count(let n): try c.encode(n); case .list(let l): try c.encode(l) }
        }
    }
    let id: String, at: Double, t: Kind
    var text, by, who, ask, kept: String?
    /** 我说的这一句发送时交的编号。0.3.4 和更早的电脑不给。 */
    var sid: String?
    var files, jobs: Links?, list: [DeskStep]?, ms: Double?, why: Reason?, note: DeskNote?
    var wait, soon, mid, live, done, cut, on: Bool?
}
/** 电脑屏幕眼下的样子。黑着、锁着时没有画面，不是断线。 */
struct MacScreen: Equatable { var dark = false, locked = false, lost = false }
/** 有事要告诉手机的一条。同一个 id 只弹一次。 */
struct DeskCall: Equatable { let id: String, kind: String, title: String; var body = "", talk: String? }
struct TrayItem: Codable, Equatable, Identifiable {
    enum Kind: String, Codable { case file, image, text
        init(from decoder: Decoder) throws {
            self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .file
        }
    }
    struct From: Codable, Equatable { var id: String?; let name: String; var kind: String? }
    let id: String, kind: Kind, name: String
    var text: String?, cut: Bool?
    let size: Int, at: Double, from: From
}
/** stamp 只能比是不是同一份，读不出先后。none 是换了但不给内容。 */
struct Clip: Codable {
    let stamp: String
    var ago: Double?
    var text: String?
    var image: Parcel?
    var none: String?
}
/** 画面、中转站、剪贴板、提醒的推送。字段名和对话的撞，单独解。 */
struct SidePush: Decodable {
    enum Kind: String, Decodable { case mac, tray, trayGone = "tray-gone", clip, note }
    let t: Kind
    var dark, locked: Bool?, picture: String?
    var item: TrayItem?, id: String?, clip: Clip?
    var kind, title, body, talk: String?
}
struct DeskPush: Decodable {
    enum Kind: String, Decodable { case desk, talk, talkGone = "talk-gone", item, itemGone = "item-gone", add, step, reset = "thread-reset", away }
    let t: Kind
    var font: String?
    var mac: Desktop.Computer?, lang: DeskLanguage?, water: String?, night: Bool?
    var projects: [Desktop.Project]?, members: [Desktop.Member]?, talk: DeskTalk?
    var lanes: [DeskLane]?
    var id, thread: String?, item: DeskItem?, from: Int?, text: String?, cut: Bool?, step: DeskStep?
    var `do`: Departure?, undo: Bool?
}

struct PowerState: Codable {
    struct Battery: Codable { let left: Double, charging: Bool }
    struct Network: Codable { let name, mac: String, wired: Bool }
    let laptop, ac: Bool
    var battery: Battery?, locked, dark: Bool?
    let up: Double, vault: Bool
    var awake: Bool
    var allowed: Bool?
    let nets: [Network]
}
struct Parcel: Codable { let name: String, size: Int, ref: String }
struct Empty: Codable {}
struct Page: Codable {
    var items: [DeskItem], more: Bool
    var boundary: String?
    enum CodingKeys: CodingKey { case items, more }
}
extension Page {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        var rows = try c.nestedUnkeyedContainer(forKey: .items)
        items = []
        while !rows.isAtEnd {
            let first = rows.currentIndex == 0
            let row = try rows.superDecoder()
            let item = try? DeskItem(from: row)
            // 即便首条是新种类，也得用它的原始位置翻页。
            if first { boundary = item?.id ?? (try? TalkSetID(from: row).id) }
            if let item { items.append(item) }
        }
        more = try c.decode(Bool.self, forKey: .more)
    }
    private struct TalkSetID: Decodable { let id: String }
}
struct SearchResults: Codable {
    struct Hit: Codable { let talk: String; var sub: String?; let item: String, at: Double, who, text: String }
    let hits: [Hit], more: Bool, talks: Int
}
struct FileList: Codable {
    struct File: Codable {
        enum Kind: String, Codable { case video, audio, image, file }
        let path: String, size: Int, kind: Kind
        var src: String?
    }
    let list: [File?]
}
struct NotifyState: Codable {
    enum Way: String, Codable { case web, app }
    let key: String, on: [Reminder]
    var way: Way?
}
struct JobChange: Encodable { let job: String; var model: String??, effort: Effort??, fast: Bool?? }
struct SendAttempts: Codable, Equatable {
    private struct Attempt: Codable, Equatable {
        let project, boss, text: String
        let files: [String]?
        let sid: String
    }
    private var pending = [String: Attempt]()

    mutating func prepare(_ request: inout TalkSend, supported: Bool) {
        let key = request.talk ?? ""
        let old = pending[key]
        if old?.project != request.project || old?.boss != request.boss ||
            old?.text != request.text || old?.files != request.files {
            pending[key] = Attempt(project: request.project, boss: request.boss,
                                   text: request.text, files: request.files, sid: UUID().uuidString)
        }
        request.sid = supported ? pending[key]?.sid : nil
    }

    mutating func clear(_ talk: String?) { pending[talk ?? ""] = nil }
    func holds(_ one: Outgoing) -> Bool { pending[one.talk ?? ""]?.sid == one.id }
    /** 没发出的那句放回输入框：原样再发还是同一个编号，电脑不会收到两遍。 */
    mutating func hold(_ one: Outgoing) {
        pending[one.talk ?? ""] = Attempt(project: one.project, boss: one.boss, text: one.text, files: one.files.isEmpty ? nil : one.files, sid: one.id)
    }
}
/** 点了发送的一句，从点下去到在对话里看见它为止。存在手机上，中途被系统收走也不丢。 */
struct Outgoing: Codable, Equatable, Identifiable {
    enum Stage: String, Codable { case going, failed, sent }
    /** 也是交给电脑的 sid，重发还是它。 */
    let id: String
    /** 摆在哪一页。新开的一段，电脑收下以后换成那段的编号。 */
    var spot: String
    let project: String, talk: String?, boss, model: String, effort: Effort, perm: Permission, split: Bool, text: String, files: [String]
    var lanes: [LanePick]?, fast, ultracode: Bool?
    /** 点发送那一刻对话里最后一条。它后面新来的才可能是这一句。 */
    var after: String?
    var stage = Stage.going
    /** 对话里已经有它了。只认编号：一样的字、都没有字的，也可能是电脑上另发的一句。 */
    func arrived(in items: [DeskItem]) -> Bool {
        if items.contains(where: { $0.t == .me && $0.sid == id }) { return true }
        // 老电脑不给编号。它回话说收到了的，后面新来的那句就是；没回话的分不清，留着让人重发。
        guard stage == .sent else { return false }
        let from = after.flatMap { id in items.lastIndex { $0.id == id } }.map { $0 + 1 } ?? 0
        return items[from...].contains { $0.t == .me && $0.sid == nil }
    }
}

struct TalkSend: Encodable {
    var sid: String?
    enum Target: String, Encodable { case same, new }
    let project: String, to: Target
    var talk: String?
    let mode: Division, boss, model: String, effort: Effort, perm: Permission, text: String
    /** 外面一层空是没动过，里面一层空是恢复默认。 */
    var files: [String]?, lanes: [LanePick]??, fast, ultracode, aside: Bool?
}
struct TalkPlan: Encodable {
    let talk: String
    var mode: Division?
    var model: String?, effort: Effort?, fast, ultracode: Bool?, lanes: [LanePick]??, jobs: [JobChange]?
}
struct TalkSet: Encodable {
    enum Gone: String, Encodable { case archived, deleted }
    let id: String
    var title: String?, gone: Gone??, seen: Bool?
}
/** 一段字，或者刚传上去的文件。中转站和剪贴板都这样放。 */
enum Putting: Encodable {
    case text(String), path(String)
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self { case .text(let s): try c.encode(["text":s]); case .path(let s): try c.encode(["path":s]) }
    }
}

struct Method<Arg: Encodable, Reply: Decodable> {
    /** 有其中一样就能用。 */
    let name: String, needs: Set<Capability>
    fileprivate init(_ name: String, _ needs: Capability...) { self.name = name; self.needs = needs.isEmpty ? [.desk] : Set(needs) }
}
enum Methods {
    struct Language: Encodable { let lang: DeskLanguage }
    struct Thread: Encodable { let id: String; var before: String? }
    struct File: Encodable { let talk, path: String, want: FileView }
    struct Contents: Decodable { var text, image: String?, cut: Bool? }
    struct Put: Encodable { let id, name: String, size, from: Int, data: String; var last: Bool? }
    struct Saved: Decodable { var path, sum: String? }
    struct Offset: Decodable { let at: Int }
    struct UploadID: Encodable { let id: String }
    static let offset = Method<UploadID,Offset>("desk.put.at",.files)
    static let drop = Method<UploadID,Empty>("desk.put.drop",.files)
    struct TalkID: Codable { let talk: String }
    struct Stop: Encodable { let talk: String; var waitOnly: Bool? }
    struct Job: Encodable { let talk, job: String }
    struct Withdrawal: Encodable { let talk, item: String }
    struct Draft: Decodable { let text: String; var files: [String]? }
    struct Query: Encodable { let q: String }
    struct Paths: Encodable { let project: String, paths: [String] }
    struct Action: Encodable { let `do`: PowerAction }
    struct Toggle: Encodable { let on: Bool }
    struct Wake: Encodable { let macs: [String] }
    struct Sent: Decodable { let sent: Int }
    struct Pass: Encodable { let pass: String }
    struct Thumb: Decodable { var image: String? }
    struct ItemID: Codable { let id: String }
    struct Tray: Decodable { let items: [TrayItem] }
    struct Words: Decodable { let text: String }
    struct Stamp: Decodable { let stamp: String }
    struct Notifications: Encodable { let on: [Reminder] }
    struct Pick: Encodable { let talk, path: String }
    struct Get: Encodable { let ref: String, from: Int }
    struct Chunk: Decodable { let data: String; var last: Bool?, sum: String? }

    struct Changes: Decodable {
        struct Entry: Decodable { let path: String; var add, del: Int?, gone: Bool? }
        let files: [Entry]
        var more: Bool?
    }
    static let changes = Method<TalkID,Changes>("desk.files",.files)
    struct Jobs: Decodable { let jobs: [DeskTalk.Work]; var more: Bool? }
    struct JobPage: Encodable { let talk: String; var before: String? }
    static let jobs = Method<JobPage,Jobs>("desk.jobs")
    static let checkQuota = Method<ItemID,Empty>("member.check")
    static let open = Method<Language,Desktop>("desk.open")
    static let close = Method<Empty,Empty>("desk.close")
    static let thread = Method<Thread,Page>("desk.thread")
    static let file = Method<File,Contents>("desk.file",.files)
    static let put = Method<Put,Saved>("desk.put",.files)
    static let send = Method<TalkSend,TalkID>("talk.send")
    static let unsay = Method<Withdrawal,Draft>("talk.unsay")
    static let stop = Method<Stop,Empty>("talk.stop")
    static let resume = Method<TalkID,Empty>("talk.resume")
    static let move = Method<Job,Empty>("talk.move")
    static let plan = Method<TalkPlan,Empty>("talk.plan")
    static let set = Method<TalkSet,Empty>("talk.set")
    static let find = Method<Query,SearchResults>("talk.find")
    static let jobStop = Method<Job,Empty>("job.stop")
    static let look = Method<Paths,FileList>("file.look",.files)
    static let power = Method<Empty,PowerState>("power.state",.power)
    static let perform = Method<Action,Empty>("power.do",.power)
    static let awake = Method<Toggle,Empty>("power.awake",.power)
    static let unlock = Method<Pass,Empty>("power.unlock",.unlock)
    static let wake = Method<Wake,Sent>("wake",.wake)
    static let tray = Method<Empty,Tray>("tray.list",.tray)
    static let trayAdd = Method<Putting,ItemID>("tray.add",.tray)
    static let trayText = Method<ItemID,Words>("tray.text",.tray)
    static let trayThumb = Method<ItemID,Thumb>("tray.thumb",.tray)
    static let trayTake = Method<ItemID,Parcel>("tray.take",.tray)
    static let trayDrop = Method<ItemID,Empty>("tray.drop",.tray)
    static let clip = Method<Empty,Clip>("clip.now",.tray)
    static let clipPut = Method<Putting,Stamp>("clip.put",.tray)
    static let notify = Method<Empty,NotifyState>("notify.state",.notify)
    static let app = Method<Empty,Empty>("notify.app",.notify)
    static let reminders = Method<Notifications,Empty>("notify.set",.notify)
    static let test = Method<Empty,Empty>("notify.test",.notify)
    static let off = Method<Empty,Empty>("notify.off",.notify)
    static let pick = Method<Pick,Parcel>("file.pick",.files)
    static let get = Method<Get,Chunk>("file.get",.files,.tray)
}


// 只给协议里的展示列表逐项容错，单个操作的必填字段仍须完整。
protocol DisplayElement: Decodable {}
extension Desktop.Project: DisplayElement {}
extension Desktop.Member: DisplayElement {}
extension Desktop.Member.Win: DisplayElement {}
extension Desktop.Member.Model: DisplayElement {}
extension Effort: DisplayElement {}
extension DeskTalk: DisplayElement {}
extension DeskLane: DisplayElement {}
extension DeskSlot: DisplayElement {}
extension DeskTalk.Work: DisplayElement {}
extension DeskStep: DisplayElement {}
extension DeskItem: DisplayElement {}
extension TrayItem: DisplayElement {}
extension Methods.Changes.Entry: DisplayElement {}
extension SearchResults.Hit: DisplayElement {}
extension Ask: DisplayElement {}
extension Ask.Option: DisplayElement {}
extension Talk: DisplayElement {}
extension Job: DisplayElement {}
extension Step: DisplayElement {}
extension Parcel: DisplayElement {}

private struct Elements<Value: Decodable>: Decodable {
    var values: [Value] = []
    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        while !c.isAtEnd {
            let row = try c.superDecoder()
            if let value = try? Value(from: row) { values.append(value) }
        }
    }
}
extension KeyedDecodingContainer {
    func decode<T: DisplayElement>(_ type: [T].Type, forKey key: Key) throws -> [T] {
        try decode(Elements<T>.self, forKey: key).values
    }
    func decodeIfPresent<T: DisplayElement>(_ type: [T].Type, forKey key: Key) throws -> [T]? {
        try decodeIfPresent(Elements<T>.self, forKey: key)?.values
    }
    func decodeIfPresent(_ type: Effort.Type, forKey key: Key) throws -> Effort? {
        try? decode(type, forKey: key)
    }
    func decodeIfPresent(_ type: Reason.Type, forKey key: Key) throws -> Reason? {
        try? decode(type, forKey: key)
    }
}
extension FileList {
    init(from decoder: Decoder) throws {
        var rows = try decoder.container(keyedBy: CodingKeys.self).nestedUnkeyedContainer(forKey: .list)
        var files: [File?] = []
        // file.look 的空位与请求路径一一对应。
        while !rows.isAtEnd {
            let row = try rows.superDecoder()
            files.append(try? File(from: row))
        }
        list = files
    }
}

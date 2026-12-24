import Foundation
enum Capability: String, Codable, CaseIterable { case desk, files, point, power, wake, keys, windows, notify, night, clip }

enum DeskLanguage: String, Codable { case zh, en }
enum Permission: String, Codable { case ask, edits, plan, bypass }
enum Division: String, Codable { case solo, split }
enum Effort: String, Codable, CaseIterable { case low, medium, high, xhigh, max, ultra, persistent }
enum Reason: String, Codable { case you, lead, quota, net, quit, login, error, plan }
enum Reminder: String, Codable { case ask, done, cut, quota, battery }
enum PowerAction: String, Codable { case lock, dark, sleep, restart, off }
enum Departure: String, Codable { case sleep, restart, off }
enum Alarm: String, Codable { case wake, on }
enum FileView: String, Codable { case diff, text, image }

struct Desktop: Codable {
    struct Computer: Codable { let name, os, app: String }
    struct Project: Codable { let id, name, boss: String; var pinned: Bool?, at: Double? }
    struct Member: Codable, Equatable {
        struct Model: Codable, Equatable { let id, name: String; var efforts: [Effort]? }
        struct Win: Codable, Equatable {
            enum Period: String, Codable { case two = "2h", five = "5h", day, week, month }
            let name: Period, left: Double
            var reset: Double?, guess: Bool?
        }
        let id, name, face: String, ready: Bool
        var state: String?, lead: Bool?, wins: [Win]?
        let models: [Model]
    }
    var font: String?
    var mac: Computer, lang: DeskLanguage, water: String?, night: Bool
    var projects: [Project], talks: [DeskTalk], members: [Member]
}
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
    var files, jobs: Links?, list: [DeskStep]?, ms: Double?, why: Reason?, note: DeskNote?
    var wait, soon, mid, live, done, cut, on: Bool?
}
struct DeskWindow: Codable {
    let id: Int, app, title, display: String, w, h: Double
    var front, fitted: Bool?
}
struct ViewedWindow: Codable { let id: Int, app, title: String; var fitted: Bool? }
struct DeskPush: Decodable {
    enum Kind: String, Decodable { case desk, talk, talkGone = "talk-gone", item, itemGone = "item-gone", add, step, reset = "thread-reset", away, view }
    let t: Kind
    var font: String?
    var mac: Desktop.Computer?, lang: DeskLanguage?, water: String?, night: Bool?
    var projects: [Desktop.Project]?, members: [Desktop.Member]?, talk: DeskTalk?
    var id, thread: String?, item: DeskItem?, from: Int?, text: String?, cut: Bool?, step: DeskStep?
    var `do`: Departure?, undo: Bool?, window: ViewedWindow?, gone: Bool?
}

struct PowerState: Codable {
    struct Battery: Codable { let left: Double, charging: Bool }
    struct Plan: Codable { let at: Double, `do`: Alarm }
    struct Network: Codable { let name, mac: String, wired: Bool }
    let laptop, ac: Bool
    var battery: Battery?, locked, dark: Bool?
    let up: Double, vault, awake, timer: Bool
    var allowed: Bool?, plan: Plan?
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
struct NightState: Codable {
    enum Need: String, Codable { case timer, power }
    let on: Bool
    var at: Double?, need: Need?
}
struct NotifyState: Codable {
    enum Way: String, Codable { case web, bark }
    let key: String, on: [Reminder]
    var way: Way?
}
struct Lane: Encodable {
    struct Slot: Encodable { let who: String; var model: String?, effort: Effort?, fast: Bool? }
    enum How: String, Encodable { case auto, all }
    let id, name, hint: String, team: [Slot], how: How, spare: [Slot]
}
struct JobChange: Encodable { let job: String; var model: String??, effort: Effort??, fast: Bool?? }
struct TalkSend: Encodable {
    enum Target: String, Encodable { case same, new }
    let project: String, to: Target
    var talk: String?
    let mode: Division, boss, model: String, effort: Effort, perm: Permission, text: String
    var files: [String]?, lanes: [Lane]??, fast, ultracode, aside: Bool?
}
struct TalkPlan: Encodable {
    let talk: String
    var model: String?, effort: Effort?, fast, ultracode: Bool?, lanes: [Lane]??, jobs: [JobChange]?
}
struct TalkSet: Encodable {
    enum Gone: String, Encodable { case archived, deleted }
    let id: String
    var title: String?, gone: Gone??, seen: Bool?
}
struct Schedule: Encodable {
    let at: Double?, `do`: Alarm
    enum Keys: CodingKey { case at, `do` }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(at, forKey:.at)
        try c.encode(`do`,forKey:.do)
    }
}
enum ClipboardValue: Encodable {
    case text(String), path(String)
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self { case .text(let s): try c.encode(["text":s]); case .path(let s): try c.encode(["path":s]) }
    }
}

struct Method<Arg: Encodable, Reply: Decodable> {
    let name: String, capability: Capability
    fileprivate init(_ name: String, _ capability: Capability = .desk) { self.name = name; self.capability = capability }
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
    struct Night: Encodable { var on: Bool? }
    struct Wake: Encodable { let macs: [String] }
    struct Sent: Decodable { let sent: Int }
    struct Windows: Decodable { let list: [DeskWindow] }
    struct Window: Encodable { let id: Int }
    struct Thumb: Decodable { var image: String? }
    struct Fit: Encodable { let id: Int, w, h: Double }
    struct Size: Decodable { let w, h: Double }
    struct Web: Encodable { let endpoint, p256dh, auth: String }
    struct Bark: Codable, Equatable { let key: String; var server, encryptionKey: String? }
    struct Notifications: Encodable { let on: [Reminder] }
    struct Clipboard: Decodable { var text: String?, image: Parcel?, files: [Parcel]? }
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
    static let schedule = Method<Schedule,Empty>("power.plan",.power)
    static let wake = Method<Wake,Sent>("wake",.wake)
    static let night = Method<Night,NightState>("power.night",.night)
    static let windows = Method<Empty,Windows>("windows.list",.windows)
    static let thumb = Method<Window,Thumb>("windows.thumb",.windows)
    static let focus = Method<Window,Empty>("windows.focus",.windows)
    static let fit = Method<Fit,Size>("windows.fit",.windows)
    static let back = Method<Empty,Empty>("windows.back",.windows)
    static let notify = Method<Empty,NotifyState>("notify.state",.notify)
    static let web = Method<Web,Empty>("notify.web",.notify)
    static let bark = Method<Bark,Empty>("notify.bark",.notify)
    static let reminders = Method<Notifications,Empty>("notify.set",.notify)
    static let test = Method<Empty,Empty>("notify.test",.notify)
    static let off = Method<Empty,Empty>("notify.off",.notify)
    static let read = Method<Empty,Clipboard>("clip.get",.clip)
    static let write = Method<ClipboardValue,Empty>("clip.set",.clip)
    static let pick = Method<Pick,Parcel>("file.pick",.clip)
    static let get = Method<Get,Chunk>("file.get",.clip)
}


// 只给协议里的展示列表逐项容错，单个操作的必填字段仍须完整。
protocol DisplayElement: Decodable {}
extension Desktop.Project: DisplayElement {}
extension Desktop.Member: DisplayElement {}
extension Desktop.Member.Win: DisplayElement {}
extension Desktop.Member.Model: DisplayElement {}
extension Effort: DisplayElement {}
extension DeskTalk: DisplayElement {}
extension DeskTalk.Work: DisplayElement {}
extension DeskStep: DisplayElement {}
extension DeskItem: DisplayElement {}
extension DeskWindow: DisplayElement {}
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

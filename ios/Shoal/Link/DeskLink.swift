import Foundation
import CryptoKit
import Observation

enum DeskError: Error, Equatable { case disconnected, unsupported, timeout, invalid, remote(String), busy }

private struct Call<A: Encodable>: Encodable {
    let t = "call", n: Int, `do`: String, arg: A
}
private struct Back<R: Decodable>: Decodable {
    let ok: Bool, data: R?, error: String?
}
/** 人停在哪儿。应用被系统收走以后，再打开照样摆回去。 */
struct Place: Codable, Equatable {
    var page = 0, panel: String?, project: String?, fresh = false
    /** 顶上露着的是哪一条；停在最底下就没有。 */
    var anchor: String?
    var attempts: SendAttempts?, draftBoss: String?
    var drafts: [String: String] = [:], files: [String: [String]] = [:]
    /** 停在项目总览。以前存的没有这一项。 */
    var home: Bool?
    /** 点了发送、还没在对话里看见的。 */
    var unsent: [Outgoing]?
    /** 新对话还没发第一句时挑的：分工还是单独，调过的分工。 */
    var split: Bool?, lanes: LanePlan?
}
struct Recent: Codable {
    var desk: Desktop?
    var place: Place?
    var thread: String?
    var items: [DeskItem] = []
    var more = false
    var boundary: String?
    enum Match { case show, earlier, absent }
    func find(_ item: String) -> Match {
        if items.contains(where: { $0.id == item }) { return .show }
        return more && cursor != nil ? .earlier : .absent
    }
    var orderedItems: [DeskItem] {
        guard items.contains(where: { $0.note?.k == .older }) else { return items }
        return items.filter { $0.note?.k == .older } + items.filter { $0.note?.k != .older }
    }
    var cursor: String? { boundary ?? items.first?.id }
    mutating func prepend(_ page: Page) {
        let known = Set(items.map(\.id))
        items.insert(contentsOf: page.items.filter { !known.contains($0.id) }, at: 0)
        more = page.more && page.boundary != nil && page.boundary != boundary
        boundary = page.boundary
    }
    mutating func apply(_ p: DeskPush) {
        switch p.t {
        case .desk:
            if let mac = p.mac { desk?.mac = mac }
            if let font = p.font { desk?.font = font }
            if let lang = p.lang { desk?.lang = lang }
            if let water = p.water { desk?.water = water }
            if let night = p.night { desk?.night = night }
            if let members = p.members { desk?.members = members }
            if let projects = p.projects { desk?.projects = projects }
            if let lanes = p.lanes { desk?.lanes = lanes }
        case .talk:
            guard let row = p.talk else { return }
            if let i = desk?.talks.firstIndex(where: { $0.id == row.id }) { desk?.talks[i] = row }
            else { desk?.talks.insert(row, at: 0) }
        case .talkGone:
            desk?.talks.removeAll { $0.id == p.id }
            if thread == p.id { thread = nil; items = []; boundary = nil; more = false }
        default:
            guard let thread, p.thread == thread else { return }
            if p.t == .reset { items = []; boundary = nil; more = false; return }
            if let item = p.item, p.t == .item {
                if let i = items.firstIndex(where: { $0.id == item.id }) { items[i] = item }
                else { items.append(item) }
                return
            }
            guard let i = items.firstIndex(where: { $0.id == p.id }) else { return }
            switch p.t {
            case .itemGone: items.remove(at:i)
            case .add:
                guard let text = p.text, let old = items[i].text, items[i].cut != true, old.utf16.count == p.from else { return }
                items[i].text = old + text
                items[i].cut = p.cut
            case .step:
                guard let step = p.step else { return }
                if let j = items[i].list?.firstIndex(where: { $0.id == step.id }) { items[i].list?[j] = step }
                else { items[i].list?.append(step) }
                if p.cut == true { items[i].cut = true }
            default: break
            }
        }
    }
}

// 每台电脑各一份，换来换去都留着自己的草稿。钥匙来自这次配对，忘记电脑、换码后不能沿用。
struct RecentCache {
    let folder: URL
    static var local: Self { Self(folder: URL.cachesDirectory.appending(path:"recent")) }
    /** 最多留几台，再多就丢掉最久没用的。 */
    static let most = 8
    /** 文件名里看不出是哪台电脑。 */
    private func name(_ origin: String) -> URL { folder.appending(path: String(SHA256.hash(data:Data(origin.utf8)).hex.prefix(32))) }
    func file(_ origin: String) -> URL { name(origin).appendingPathExtension("bin") }
    private func picture(_ origin: String) -> URL { name(origin).appendingPathExtension("frame") }
    /** 以前只留一台时的那份，认得出是这台的就接着用。 */
    private var old: URL { folder.appendingPathExtension("bin") }
    private func key(_ secret: [UInt8], _ origin: String) -> SymmetricKey {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data:secret), salt: Data("shoal.recent.v1".utf8), info: Data(origin.utf8), outputByteCount:32)
    }
    func save(_ value: Recent, origin: String, secret: [UInt8]) throws {
        var copy = value
        // 停在前面读的，从那儿往后都存，不然回来就跳到底了
        let from = copy.place?.anchor.flatMap { id in copy.items.firstIndex { $0.id == id } } ?? copy.items.count
        let keep = min(200, max(40, copy.items.count - from + 4))
        if copy.items.count > keep { copy.items = Array(copy.items.suffix(keep)); copy.boundary = nil; copy.more = true }
        let box = try AES.GCM.seal(JSONEncoder().encode(copy), using:key(secret,origin))
        try write(box, file(origin))
        trim()
        if FileManager.default.fileExists(atPath:old.path), read(old,origin,secret) != nil { drop([old, folder.appendingPathExtension("frame")]) }
    }
    private func write(_ box: AES.GCM.SealedBox, _ to: URL) throws {
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
        try box.combined?.write(to:to,options:[.atomic,.completeFileProtection])
    }
    private func read(_ from: URL, _ origin: String, _ secret: [UInt8]) -> Data? {
        guard let box = try? AES.GCM.SealedBox(combined:Data(contentsOf:from)) else { return nil }
        return try? AES.GCM.open(box,using:key(secret,origin))
    }
    func load(origin: String, secret: [UInt8]) -> Recent? {
        (read(file(origin),origin,secret) ?? read(old,origin,secret)).flatMap { try? JSONDecoder().decode(Recent.self,from:$0) }
    }
    private func trim() {
        let all = (try? FileManager.default.contentsOfDirectory(at:folder,includingPropertiesForKeys:[.contentModificationDateKey])) ?? []
        let kept = all.filter { $0.pathExtension == "bin" }
        guard kept.count > Self.most else { return }
        func age(_ url: URL) -> Date { (try? url.resourceValues(forKeys:[.contentModificationDateKey]))?.contentModificationDate ?? .distantPast }
        let ages = kept.map { (url: $0, at: age($0)) }.sorted { $0.at > $1.at }
        for one in ages.dropFirst(Self.most) { drop([one.url, one.url.deletingPathExtension().appendingPathExtension("frame")]) }
    }
    private func drop(_ urls: [URL]) { for url in urls { try? FileManager.default.removeItem(at:url) } }
    /** 最后一帧画面，和内容用同一把钥匙。 */
    func save(frame: Data, origin: String, secret: [UInt8]) {
        guard let box = try? AES.GCM.seal(frame, using:key(secret,origin)) else { return }
        try? write(box, picture(origin))
    }
    func frame(origin: String, secret: [UInt8]) -> Data? { read(picture(origin),origin,secret) }
    func erase(_ origin: String) { drop([file(origin),picture(origin)]); eraseOld() }
    func erase() { drop([folder]); eraseOld() }
    /** 旧的那份看不出是哪台的，一起清掉。 */
    private func eraseOld() { drop([old, folder.appendingPathExtension("frame")]) }
}

@MainActor @Observable final class DeskLink {
    private struct Pending {
        let timer: Ticket, chunk: Bool, finish: (Result<Data,Error>) -> Void
    }
    private let clock: Clock, cache: RecentCache?
    private var origin = ""
    private var key = [UInt8]()
    private var timer: Ticket?
    private var pending: [Int:Pending] = [:]
    private var serial = 0
    var owner = UUID() { didSet { abandoned.removeAll(); resetDetails() } }
    private var abandoned = Set<String>()
    func discardUpload(_ id: String) {
        abandoned.insert(id)
        guard can.contains(.files) else { return }
        request(Methods.drop,.init(id:id)) { [weak self] result in
            if case .success = result { self?.abandoned.remove(id) }
        }
    }
    private var generation = 0
    private var pageID = 0
    private var loadingThread: String?
    @ObservationIgnored private var pagePushes = [DeskPush]()
    /** 人点了要去、还没取回来的那段。刚接上时别的回执也会要一遍正看着的，不能把这一次挤掉。 */
    private(set) var wanted: String?
    /** 要去的那段没取到，也没在取了。 */
    var stalled: Bool { wanted != nil && loadingThread == nil }
    private var openID = 0
    private(set) var recent = Recent()
    private(set) var jobPage: Recent?

    // 子任务和主对话共用推送格式，只有主对话进离线缓存。
    private var jobID = 0
    private(set) var revision = 0
    private var details = [String: Details]()
    private var watching: String?
    private var foreground = true

    @MainActor @Observable fileprivate final class Details {
        var rows = [DeskTalk.Work]()
        var files: Methods.Changes?
        var latest: DeskTalk?
        var pending = [String: DeskTalk.Work]()
        var jobsTask: Task<[DeskTalk.Work], Error>?
        var filesTask: Task<Methods.Changes, Error>?
        var wake: Ticket?
        var jobsDue = 0.0
        var filesDue = 0.0
        var reload = true
        var changed = false

        func cancel() {
            wake?.cancel()
            jobsTask?.cancel()
            filesTask?.cancel()
            jobsTask = nil
            filesTask = nil
            reload = true
        }

        func merge(_ talk: DeskTalk) {
            if latest != talk {
                if latest?.jobs != talk.jobs || latest?.count != talk.count || latest?.more != talk.more ||
                    latest?.state != talk.state || latest?.now != talk.now || latest?.since != talk.since ||
                    latest?.end != talk.end { changed = true }
                latest = talk
                if jobsTask != nil {
                    for job in talk.jobs { pending[job.id] = job }
                }
                let ids = Set(talk.jobs.map(\.id))
                let old = rows
                rows = talk.jobs.map { job in
                    var value = job
                    if value.trail == nil { value.trail = old.first { $0.id == job.id }?.trail }
                    return value
                }
                if (talk.more ?? 0) > 0 { rows += old.filter { !ids.contains($0.id) } }
            }
        }

        var incomplete: Bool {
            guard let talk = latest else { return false }
            if rows.count != talk.jobs.count + (talk.more ?? 0) { return true }
            guard let expected = talk.count else {
                return rows.contains { job in job.running && !talk.jobs.contains { $0.id == job.id } }
            }
            var count = DeskTalk.Count()
            for job in rows {
                if job.state == .cut || job.why != nil { count.lost += 1 }
                else if job.state == .done { count.back += 1 }
                else if job.state == .ask { count.ask += 1 }
                else if job.running { count.work += 1 }
                else if job.state == .work { count.held += 1 }
            }
            return count != expected
        }
    }

    private func resetDetails() {
        for entry in details.values { entry.cancel() }
        details.removeAll()
        watching = nil
    }

    private func entry(_ id: String) -> Details {
        if let existing = details[id] { return existing }
        let value = Details()
        details[id] = value
        return value
    }

    func cachedJobs(_ talk: DeskTalk) -> [DeskTalk.Work] { details[talk.id]?.rows ?? talk.jobs }
    func cachedChanges(_ id: String) -> Methods.Changes? { details[id]?.files }

    func watchDetails(_ talk: DeskTalk?, active: Bool) {
        if !active && foreground { for value in details.values { value.cancel() } }
        foreground = active
        let next = active ? talk?.id : nil
        if watching != next {
            if let watching { details[watching]?.wake?.cancel() }
            watching = next
            if let next { entry(next).reload = true }
        }
        guard active, let talk else { return }
        let value = entry(talk.id)
        value.merge(talk)
        if value.reload { value.changed = true }
        schedule(talk.id)
    }

    private func schedule(_ id: String) {
        guard foreground, watching == id, can.contains(.desk), let value = details[id],
              let talk = value.latest else { return }
        value.wake?.cancel()
        var due = Double.infinity
        if value.jobsTask == nil && (value.reload || value.incomplete) {
            if clock.now >= value.jobsDue { _ = loadJobs(id, value) }
            else { due = value.jobsDue }
        }
        if can.contains(.files), value.filesTask == nil, value.changed,
           !talk.jobs.isEmpty || talk.busy || talk.from != nil || talk.end != nil || talk.now != nil ||
           (recent.thread == id && recent.items.contains { [.say, .steps, .end, .cut].contains($0.t) }) {
            if clock.now >= value.filesDue { _ = loadFiles(id, value) }
            else { due = min(due, value.filesDue) }
        }
        if due.isFinite {
            value.wake = clock.after(due - clock.now) { [weak self] in self?.schedule(id) }
        }
    }

    func watchJob(_ id: String?, older: Bool = false) {
        guard let id else {
            guard jobPage != nil else { return }
            jobID += 1
            jobPage = nil
            // 电脑一次只订阅一条线，回来时接回主线，保留已翻出的历史。
            if let thread = recent.thread { page(thread, restoring: true) }
            return
        }
        let before = older ? jobPage?.cursor : nil
        if older && (before == nil || id != jobPage?.thread || jobPage?.more != true) { return }
        if !older { jobPage = Recent(thread: id) }
        jobID += 1
        request(Methods.thread, .init(id: id, before: before)) { [weak self, ticket = jobID] result in
            guard let self, ticket == jobID, jobPage?.thread == id else { return }
            do { jobPage?.prepend(try result.get()) }
            catch { lastError = error }
        }
    }
    /** 这一次连接里问到过整张桌面，之后变了电脑会推来。 */
    private(set) var opened = false
    var supportsSendID: Bool { opened && recent.desk?.sendId == true }
    private(set) var away: Departure?
    private(set) var can = Set<Capability>()
    private(set) var lastError: Error?
    var send: (Data) -> Bool = { _ in false }
    var changed: () -> Void = {}
    /** 画面、中转站、剪贴板和提醒的推送，各有各的地方管。 */
    var side: (SidePush) -> Void = { _ in }
    init(clock: Clock, cache: RecentCache? = nil) { self.clock = clock; self.cache = cache }

    func restore(_ origin: String, _ secret: [UInt8]) {
        flush()
        self.origin = origin; key = secret
        recent = cache?.load(origin:origin,secret:secret) ?? Recent()
        away = nil; wanted = nil
    }
    /** 口令换成记住的那把，内容还是这些。用配对码进来的，到这时才知道该记在哪台名下。 */
    func rekey(_ origin: String, _ secret: [UInt8]) { self.origin = origin; key = secret; dirty(false) }
    func clear() {
        disconnect()
        resetDetails()
        flush()
        recent = Recent(); key = []; origin = ""; away = nil; wanted = nil
    }
    func keep(_ place: Place) {
        guard recent.desk != nil, recent.place != place else { return }
        recent.place = place
        dirty(false)
    }
    func keep(frame: Data) { if !key.isEmpty { cache?.save(frame:frame,origin:origin,secret:key) } }
    var frame: Data? { key.isEmpty ? nil : cache?.frame(origin:origin,secret:key) }
    func flush() {
        timer?.cancel(); timer = nil
        if !key.isEmpty, recent.desk != nil { try? cache?.save(recent,origin:origin,secret:key) }
    }
    private func dirty(_ sidebar: Bool = true) {
        if timer == nil { timer = clock.after(450) { [weak self] in self?.flush() } }
        if sidebar { changed() }
    }
    /** 在后台接上的：只让几样小事能问，不打开整张桌面。 */
    func arm(_ capabilities: Set<Capability>) { can = capabilities; away = nil }
    func start(_ capabilities: Set<Capability>, language: String) {
        can = capabilities; away = nil
        for id in abandoned { discardUpload(id) }
        if !can.contains(.desk) { recent = Recent(); return }
        open(language)
    }
    func disconnect() {
        generation += 1
        for value in details.values { value.cancel() }
        jobPage = nil; opened = false
        let old = pending
        pending = [:]; serial = 0; can = []
        for call in old.values { call.timer.cancel(); call.finish(.failure(DeskError.disconnected)) }
    }
    private func finish(_ n: Int, _ result: Result<Data,Error>) {
        guard let call = pending.removeValue(forKey:n) else { return }
        call.timer.cancel(); call.finish(result)
    }
    func request<A,R>(_ method: Method<A,R>, _ arg: A, timeout: Double = 15000, answer: @escaping (Result<R,Error>) -> Void) {
        guard !can.isDisjoint(with:method.needs) else { return answer(.failure(DeskError.unsupported)) }
        let chunk = method.name == "desk.put" || method.name == "file.get"
        if chunk && pending.values.filter({ $0.chunk }).count >= 4 { return answer(.failure(DeskError.busy)) }
        let n = serial+1
        let encoder = JSONEncoder(); encoder.outputFormatting = [.withoutEscapingSlashes]
        guard let data = try? encoder.encode(Call(n:n, do:method.name,arg:arg)), data.count <= 256*1024 else { return answer(.failure(DeskError.invalid)) }
        serial = n
        let ticket = clock.after(timeout) { [weak self] in self?.finish(n,.failure(DeskError.timeout)) }
        pending[n] = Pending(timer:ticket,chunk:chunk) { result in
            answer(Result {
                let back = try JSONDecoder().decode(Back<R>.self,from:result.get())
                if !back.ok, let text = back.error { throw DeskError.remote(text) }
                guard back.ok, let value = back.data else { throw DeskError.invalid }
                return value
            })
        }
        if !send(data) { finish(n,.failure(DeskError.disconnected)) }
    }
    func call<A,R>(_ method: Method<A,R>, _ arg: A) async throws -> R {
        try Task.checkCancellation()
        return try await withCheckedThrowingContinuation { c in request(method,arg) { c.resume(with:$0) } }
    }
    func open(_ lang: String) {
        guard can.contains(.desk), let code = DeskLanguage(rawValue:lang) else { return }
        openID += 1
        request(Methods.open,.init(lang:code)) { [weak self, id = openID] result in
            guard let self, id == openID else { return }
            do {
                recent.desk = try result.get(); lastError = nil; opened = true; dirty()
                if let watching, let talk = recent.desk?.talks.first(where: { $0.id == watching }) {
                    watchDetails(talk, active: foreground)
                }
                // 已经翻开的那段接着用，人停在哪儿就还在哪儿
                if let thread = wanted ?? recent.thread { page(thread, restoring: true) }
                else if let first = recent.desk?.talks.first(where: { $0.gone == nil })?.id { page(first) }
            } catch { lastError = error }
        }
    }
    /** 电脑说存上了，推送还在后面。先照新的画，不然会闪回去一下。 */
    func turned(_ id: String, _ mode: Division) {
        guard let i = recent.desk?.talks.firstIndex(where: { $0.id == id }) else { return }
        recent.desk?.talks[i].mode = mode
        dirty()
    }
    func page(_ thread: String, older: Bool = false, restoring: Bool = false) {
        let before = older ? recent.cursor : nil
        if older && (before == nil || wanted != nil || thread != recent.thread || !recent.more) { return }
        pageID += 1
        loadingThread = thread
        pagePushes = []
        if !older { wanted = thread }
        request(Methods.thread,.init(id:thread,before:before)) { [weak self,id = pageID] result in
            guard let self, id == pageID else { return }
            defer { loadingThread = nil; pagePushes = [] }
            do {
                let page = try result.get()
                wanted = nil
                if older {
                    recent.prepend(page)
                } else if restoring, recent.thread == thread, page.items.isEmpty, page.more {
                    // 最新一页全是新种类，已读历史依然有效。
                } else if restoring, recent.thread == thread, let first = page.boundary,
                          let i = recent.items.firstIndex(where: { $0.id == first }), i > 0 {
                    // 断线期间旧消息可能被移到末尾，保留新页的位置和内容。
                    let moved = Set(page.items.map(\.id))
                    recent.items = recent.items.prefix(i).filter { !moved.contains($0.id) } + page.items
                    if let boundary = recent.boundary, moved.contains(boundary) {
                        recent.boundary = recent.items.first?.id
                    }
                } else {
                    recent.thread = thread
                    recent.items = page.items
                    recent.boundary = page.boundary
                    recent.more = page.more
                }
                // 回执可能是推送之前的快照。按原顺序重放，增量由 from 去重。
                for push in pagePushes { recent.apply(push) }
                if !older {
                    revision += 1
                    schedule(thread)
                }
                lastError = nil; dirty(false)
            } catch {
                lastError = error
                // 那段真没了才算了。没接上、没等到、一时没读出来都还要去，不能把人悄悄放回上一段，字会发错地方。
                if older { return }
                if case DeskError.disconnected = error { return }
                let gone = recent.desk?.talks.contains { $0.id == thread } == false
                if case DeskError.remote = error, gone {} else if recent.thread != thread { return }
                wanted = nil
                if case DeskError.remote = error, recent.thread == thread, gone {
                    recent.thread = nil; recent.items = []; recent.boundary = nil; recent.more = false
                }
            }
        }
    }
    func receive(_ data: Data) {
        struct Message: Decodable { let t: String; var n: Int? }
        struct Pushed<P: Decodable>: Decodable { let p: P }
        guard data.count <= 256*1024, let m = try? JSONDecoder().decode(Message.self,from:data) else { return }
        if m.t == "back", let n = m.n { finish(n,.success(data)); return }
        guard m.t == "push" else { return }
        // 「画面变了」可能早于 ok
        if let p = try? JSONDecoder().decode(Pushed<SidePush>.self,from:data).p { return side(p) }
        guard !can.isEmpty, let p = try? JSONDecoder().decode(Pushed<DeskPush>.self,from:data).p else { return }
        if p.t == .talk, let talk = p.talk, let value = details[talk.id] {
            value.merge(talk)
            schedule(talk.id)
        } else if p.t == .talkGone, let id = p.id {
            details.removeValue(forKey: id)?.cancel()
        } else if let thread = p.thread, thread == recent.thread || thread == jobPage?.thread,
                  [.item,.step,.reset].contains(p.t), let id = watching, id == recent.thread {
            details[id]?.changed = true
            schedule(id)
        }
        if (p.t == .talk && p.talk?.id == recent.thread) ||
            (p.thread != nil && (p.thread == recent.thread || p.thread == jobPage?.thread) &&
             [.item,.itemGone,.step,.reset].contains(p.t)) { revision += 1 }
        if let thread = p.thread, thread == jobPage?.thread {
            if p.t == .reset { watchJob(thread) }
            else { jobPage?.apply(p) }
            return
        }
        switch p.t {
        case .away: away = p.undo == true ? nil : p.do
        default:
            if let loadingThread {
                if p.t == .talkGone, p.id == loadingThread {
                    pageID += 1
                    self.loadingThread = nil
                    wanted = nil
                    pagePushes = []
                } else if p.thread == loadingThread, [.item, .itemGone, .add, .step].contains(p.t) {
                    pagePushes.append(p)
                }
            }
            recent.apply(p)
            if p.t == .reset, let thread = p.thread, thread == recent.thread, wanted == nil || wanted == thread { page(thread) }
        }
        dirty([.desk,.talk,.talkGone,.away].contains(p.t))
    }

    // 通知可能指向上一页的消息。用户换了对话或连接，立即放弃这次定位。
    func locate(_ id: String, in thread: String) async throws {
        let session = generation, selected = pageID
        var cursor: String?
        while generation == session, selected == pageID, recent.thread == thread,
              !recent.items.contains(where:{ $0.id == id }), recent.more,
              let first = recent.cursor, first != cursor {
            cursor = first
            try await Task.sleep(for:.milliseconds(75))
            guard generation == session, selected == pageID else { return }
            let older = try await call(Methods.thread,.init(id:thread,before:first))
            guard generation == session, selected == pageID, recent.thread == thread else { return }
            recent.prepend(older)
            dirty(false)
        }
    }

    func existing(_ paths: [String], project: String) async throws -> [String: String] {
        guard !paths.isEmpty else { return [:] }
        let reply = try await call(Methods.look, .init(project: project, paths: paths))
        try Task.checkCancellation()
        var available = [String: String]()
        for (key, file) in zip(paths, reply.list) { available[key] = file?.path }
        return available
    }

    func changes(_ id: String) async throws -> Methods.Changes {
        guard foreground else { throw DeskError.disconnected }
        let value = entry(id)
        if let task = value.filesTask { return try await task.value }
        if clock.now < value.filesDue {
            guard let files = value.files else { throw DeskError.busy }
            return files
        }
        return try await loadFiles(id, value).value
    }

    private func loadFiles(_ id: String, _ value: Details) -> Task<Methods.Changes, Error> {
        value.filesDue = clock.now + 10_000
        value.changed = false
        let task = Task {
            defer {
                if !Task.isCancelled { value.filesTask = nil; schedule(id) }
            }
            let result = try await call(Methods.changes, .init(talk: id))
            try Task.checkCancellation()
            value.files = result
            return result
        }
        value.filesTask = task
        return task
    }

    func allJobs(_ talk: String, force: Bool = false) async throws -> [DeskTalk.Work] {
        guard foreground else { throw DeskError.disconnected }
        let value = entry(talk)
        if let task = value.jobsTask { return try await task.value }
        if !force && (clock.now < value.jobsDue || (!value.reload && !value.incomplete)) { return value.rows }
        return try await loadJobs(talk, value).value
    }

    private func loadJobs(_ id: String, _ value: Details) -> Task<[DeskTalk.Work], Error> {
        value.jobsDue = clock.now + 10_000
        value.reload = false
        value.pending.removeAll()
        let task = Task {
            defer {
                if !Task.isCancelled { value.jobsTask = nil; schedule(id) }
            }
            do {
                var rows = try await pages(id)
                try Task.checkCancellation()
                // 分页期间推送过的活可能已经挤出前四，逐份保留最后一次状态。
                for i in rows.indices {
                    if var job = value.pending.removeValue(forKey: rows[i].id) {
                        job.trail = job.trail ?? rows[i].trail
                        rows[i] = job
                    }
                }
                value.rows = Array(value.pending.values) + rows
                value.pending.removeAll()
                return value.rows
            } catch {
                if !Task.isCancelled { value.reload = true }
                throw error
            }
        }
        value.jobsTask = task
        return task
    }

    private func pages(_ talk: String) async throws -> [DeskTalk.Work] {
        var rows = [DeskTalk.Work](), ids = Set<String>(), cursor: String?
        let session = generation
        while session == generation {
            try Task.checkCancellation()
            let page = try await call(Methods.jobs,.init(talk:talk,before:cursor))
            for job in page.jobs where ids.insert(job.id).inserted { rows.append(job) }
            guard page.more == true else { return rows }
            guard let next = page.jobs.last?.id, next != cursor, rows.last?.id == next else { throw DeskError.invalid }
            cursor = next
            try await Task.sleep(for:.milliseconds(65))
        }
        throw DeskError.disconnected
    }
}
extension SHA256.Digest {
    var hex: String { map { String(format:"%02x",$0) }.joined() }
}

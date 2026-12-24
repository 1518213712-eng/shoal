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
struct Recent: Codable {
    var desk: Desktop?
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

// 只保留最近一台。钥匙来自这次配对，忘记电脑、换码后不能沿用。
struct RecentCache {
    let file: URL
    static var local: Self { Self(file: URL.cachesDirectory.appending(path:"recent.bin")) }
    private func key(_ secret: [UInt8], _ origin: String) -> SymmetricKey {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data:secret), salt: Data("shoal.recent.v1".utf8), info: Data(origin.utf8), outputByteCount:32)
    }
    func save(_ value: Recent, origin: String, secret: [UInt8]) throws {
        var copy = value
        if copy.items.count > 40 { copy.items = Array(copy.items.suffix(40)); copy.more = true }
        let box = try AES.GCM.seal(JSONEncoder().encode(copy), using:key(secret,origin))
        try box.combined?.write(to:file,options:[.atomic,.completeFileProtection])
    }
    func load(origin: String, secret: [UInt8]) -> Recent? {
        guard let box = try? AES.GCM.SealedBox(combined:Data(contentsOf:file)),
              let data = try? AES.GCM.open(box,using:key(secret,origin)) else { return nil }
        return try? JSONDecoder().decode(Recent.self,from:data)
    }
    func erase() { try? FileManager.default.removeItem(at:file) }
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
    var owner = UUID() { didSet { abandoned.removeAll() } }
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
    private var openID = 0
    private(set) var recent = Recent()
    private(set) var jobPage: Recent?

    // 子任务和主对话共用推送格式，只有主对话进离线缓存。
    private var jobID = 0
    @ObservationIgnored private var refresh: AsyncStream<Void>.Continuation?
    private(set) var revision = 0 { didSet { refresh?.yield(()) } }
    // 一条线只开一个详情刷新循环。请求在路上时来了多次推送，只需再取一次。
    func updates() -> AsyncStream<Void> {
        refresh?.finish()
        let stream = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
        refresh = stream.continuation
        stream.continuation.yield(())
        return stream.stream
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
    private(set) var window: ViewedWindow?
    private(set) var gone = false
    private(set) var away: Departure?
    private(set) var can = Set<Capability>()
    private(set) var lastError: Error?
    var send: (Data) -> Bool = { _ in false }
    var changed: () -> Void = {}
    init(clock: Clock, cache: RecentCache? = nil) { self.clock = clock; self.cache = cache }

    func restore(_ origin: String, _ secret: [UInt8]) {
        flush()
        self.origin = origin; key = secret
        recent = cache?.load(origin:origin,secret:secret) ?? Recent()
        away = nil; window = nil; gone = false
    }
    // 锁应用不一定断开套接字。同一条连接上的编号不能退回 1。
    func clear(locked: Bool = false) {
        let last = serial
        disconnect()
        if locked { serial = last }
        flush()
        recent = Recent(); key = []; origin = ""; window = nil; gone = false; away = nil
    }
    private func flush() {
        timer?.cancel(); timer = nil
        if !key.isEmpty, recent.desk != nil { try? cache?.save(recent,origin:origin,secret:key) }
    }
    private func dirty(_ sidebar: Bool = true) {
        if timer == nil { timer = clock.after(450) { [weak self] in self?.flush() } }
        if sidebar { changed() }
    }
    func start(_ capabilities: Set<Capability>, language: String) {
        can = capabilities; away = nil; window = nil; gone = false
        for id in abandoned { discardUpload(id) }
        if !can.contains(.desk) { recent = Recent(); return }
        open(language)
    }
    func disconnect() {
        generation += 1
        jobPage = nil
        let old = pending
        pending = [:]; serial = 0; can = []
        for call in old.values { call.timer.cancel(); call.finish(.failure(DeskError.disconnected)) }
    }
    private func finish(_ n: Int, _ result: Result<Data,Error>) {
        guard let call = pending.removeValue(forKey:n) else { return }
        call.timer.cancel(); call.finish(result)
    }
    func request<A,R>(_ method: Method<A,R>, _ arg: A, timeout: Double = 15000, answer: @escaping (Result<R,Error>) -> Void) {
        guard can.contains(method.capability) else { return answer(.failure(DeskError.unsupported)) }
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
                recent.desk = try result.get(); lastError = nil; dirty()
                if let thread = recent.thread ?? recent.desk?.talks.first(where: { $0.gone == nil })?.id { page(thread) }
            } catch { lastError = error }
        }
    }
    func page(_ thread: String, older: Bool = false, restoring: Bool = false) {
        let before = older ? recent.cursor : nil
        if older && (before == nil || thread != recent.thread || !recent.more) { return }
        pageID += 1
        request(Methods.thread,.init(id:thread,before:before)) { [weak self,id = pageID] result in
            guard let self, id == pageID else { return }
            do {
                let page = try result.get()
                if older {
                    recent.prepend(page)
                } else if restoring, recent.thread == thread, page.items.isEmpty, page.more {
                    // 最新一页全是新种类，已读历史依然有效。
                } else if restoring, recent.thread == thread, let first = page.boundary,
                          let i = recent.items.firstIndex(where: { $0.id == first }), i > 0 {
                    recent.items.replaceSubrange(i..., with: page.items)
                } else {
                    recent.thread = thread
                    recent.items = page.items
                    recent.boundary = page.boundary
                    recent.more = page.more
                }
                if !older { revision += 1 }
                lastError = nil; dirty(false)
            } catch { lastError = error }
        }
    }
    func receive(_ data: Data) {
        struct Message: Decodable { let t: String; var n: Int?, p: DeskPush? }
        guard data.count <= 256*1024, let m = try? JSONDecoder().decode(Message.self,from:data) else { return }
        if m.t == "back", let n = m.n { finish(n,.success(data)); return }
        guard m.t == "push", let p = m.p, !can.isEmpty else { return }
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
        case .view: window = p.window; gone = p.gone == true
        default:
            recent.apply(p)
            if p.t == .reset, let thread = p.thread, thread == recent.thread { page(thread) }
        }
        dirty([.desk,.talk,.talkGone,.away,.view].contains(p.t))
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

    func allJobs(_ talk: String) async throws -> [DeskTalk.Work] {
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

    func upload(_ data: Data, name: String, expectedSHA256: String? = nil) async throws -> String {
        guard data.count <= 200*1024*1024 else { throw DeskError.invalid }
        let session = generation, id = UUID().uuidString
        var from = 0, hash = SHA256()
        repeat {
            guard session == generation else { throw DeskError.disconnected }
            let end = min(data.count,from+180*1024), last = end == data.count
            let part = data[(data.startIndex+from)..<(data.startIndex+end)]
            hash.update(data:part)
            if last, let expectedSHA256, hash.finalize().hex != expectedSHA256 { throw DeskError.invalid }
            let result = try await call(Methods.put,.init(id:id,name:name,size:data.count,from:from,data:part.base64EncodedString(),last:last ? true : nil))
            if last, let path = result.path, !path.isEmpty {
                guard result.sum?.lowercased() == hash.finalize().hex else {
                    request(Methods.drop,.init(id:id)) { _ in }
                    throw DeskError.invalid
                }
                return path
            }
            guard !last, result.path == nil else { throw DeskError.invalid }
            from = end
        } while from < data.count
        throw DeskError.invalid
    }
    func download(_ parcel: Parcel, partial: inout Data) async throws {
        guard (0...200*1024*1024).contains(parcel.size), partial.count <= parcel.size else { throw DeskError.invalid }
        var hash = SHA256(); hash.update(data:partial)
        let session = generation
        while true {
            guard session == generation else { throw DeskError.disconnected }
            let part = try await call(Methods.get,.init(ref:parcel.ref,from:partial.count))
            guard let data = Data(base64Encoded:part.data), partial.count+data.count <= parcel.size,
                  (part.last == true) == (partial.count+data.count == parcel.size),
                  !data.isEmpty || part.last == true else { throw DeskError.invalid }
            hash.update(data:data)
            if part.last == true, hash.finalize().hex != part.sum { partial.removeAll(); throw DeskError.invalid }
            partial.append(data)
            if part.last == true { return }
        }
    }
}
extension SHA256.Digest {
    var hex: String { map { String(format:"%02x",$0) }.joined() }
}

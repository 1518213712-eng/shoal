// 中转站：一台电脑一份，连着它的设备看到的都一样。放东西排队一个一个传，断了等接上再接着，离开这一页也不停。
import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

/** 临时放文件的地方。每件一个单独的目录，删的时候连目录一起删。 */
func staging(_ name: String) throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let leaf = (name as NSString).lastPathComponent
    guard !["",".","..","/"].contains(leaf) else { throw CarryError.changed }
    try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false)
    return dir.appendingPathComponent(leaf)
}
func unstage(_ url: URL) { try? FileManager.default.removeItem(at:url.deletingLastPathComponent()) }

struct PhotoFile: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType:.movie) { try take($0) }
        FileRepresentation(importedContentType:.image) { try take($0) }
    }
    /** 系统给的那份看完就收走，先挪一份出来。同一个盘上不占双份。 */
    private static func take(_ file: ReceivedTransferredFile) throws -> Self {
        guard let size = try file.file.resourceValues(forKeys:[.fileSizeKey]).fileSize, size <= ParcelStream.limit else { throw CarryError.size }
        let copy = try staging(file.file.lastPathComponent)
        do { try FileManager.default.copyItem(at:file.file,to:copy) } catch { unstage(copy); throw error }
        return Self(url:copy)
    }
}

/** 没传成，说给人听的那句。 */
func trouble(_ error: Error) -> String {
    switch error {
    case CarryError.size: T("单个文件不能超过 1 GB")
    case CarryError.mismatch, CarryError.missing: T("文件校验不一致")
    case CarryError.changed: T("电脑上的文件已变化")
    case DeskError.remote(let text): text
    default: T("没传完")
    }
}

/** 选下附件那一刻就定好的归属：传给哪台电脑、归哪一页。那一页换了编号（新对话发出去了）才跟着换。 */
@MainActor @Observable final class Pick {
    let owner: UUID
    var spot: String
    init(_ owner: UUID, _ spot: String) { self.owner = owner; self.spot = spot }
}

@MainActor @Observable final class Shelf {
    enum Stage: Equatable { case wait, work, paused, failed(String) }
    struct Job: Identifiable {
        let id = UUID()
        let url: URL, name: String, size: Int, temporary: Bool
        /** 要传给哪台电脑。 */
        var owner: UUID?
        /** 附件传完交给输入框，不放进中转站。 */
        var pick: Pick?, attach: ((String) -> Void)?
        var done = 0, stage = Stage.wait
    }
    static let words = 128 * 1024
    var items = [TrayItem]()
    var jobs = [Job]()
    /** 列表取到过没有：没取到时不能说「还没有东西」。 */
    var loaded = false
    private(set) var thumbs = [String: UIImage]()
    /** 只连这一次的手机没有编号，靠放的时候记下来认出是自己放的。 */
    @ObservationIgnored private var mine = Set<String>()
    @ObservationIgnored private var asked = Set<String>()
    @ObservationIgnored private var lane: Task<Void,Never>?
    @ObservationIgnored private var pumping: Task<Void,Never>?
    @ObservationIgnored private var running: (id: UUID, task: Task<String,Error>)?
    @ObservationIgnored var me: String?
    /** 看到哪儿了，按电脑记。空的是头一次来：以前的都不算新。 */
    private(set) var seen: Double?
    @ObservationIgnored var remember: (Double) -> Void = { _ in }
    @ObservationIgnored var say: (String) -> Void = { _ in }
    /** 正开着这一页，新来的当场就看见了。 */
    var watching = false { didSet { if watching { look() } } }
    private let link: DeskLink
    init(_ link: DeskLink) { self.link = link }

    func begin(seen: Double?, me: String?) { self.seen = seen; self.me = me }
    func reset() {
        pumping?.cancel(); pumping = nil
        running?.task.cancel(); running = nil
        lane?.cancel(); lane = nil
        for job in jobs { finish(job) }
        items = []; jobs = []; thumbs = [:]; asked = []; mine = []
        loaded = false; seen = nil; me = nil
    }

    // MARK: 里头有什么

    func own(_ x: TrayItem) -> Bool { mine.contains(x.id) || (x.from.id != nil && x.from.id == me) }
    var news: Int { items.count { $0.at > (seen ?? 0) && !own($0) } }
    /** 入口上那个小牌：在传就写传了多少，不然写有几件新的。 */
    var badge: String {
        let going = jobs.filter { if case .failed = $0.stage { return false }; return $0.attach == nil }
        let total = going.reduce(0) { $0 + $1.size }
        if !going.isEmpty { return total == 0 ? "" : "\(100 * going.reduce(0) { $0 + $1.done } / total)%" }
        return news > 0 ? String(news) : ""
    }
    private func look() {
        let newest = items.map(\.at).max() ?? 0
        guard loaded, newest > (seen ?? -1) else { return }
        seen = newest
        remember(newest)
    }
    /** 每次接上叫一次：断着的时候少收到的都在这一份里。 */
    func sync() {
        guard link.can.contains(.tray) else { return }
        link.request(Methods.tray,Empty()) { [weak self] reply in
            guard let self, let got = try? reply.get() else { return }
            items = got.items.sorted { $0.at > $1.at }
            loaded = true
            if seen == nil { look() }
            if watching { look() }
            pump()
        }
    }
    func arrived(_ item: TrayItem) {
        items.removeAll { $0.id == item.id }
        items.insert(item,at:items.firstIndex { $0.at <= item.at } ?? items.count)
        if watching { look() }
    }
    func gone(_ id: String) { items.removeAll { $0.id == id }; thumbs[id] = nil }
    /** 看得到才去要，一张一张来。 */
    func thumb(_ id: String) {
        guard thumbs[id] == nil, asked.insert(id).inserted else { return }
        lane = Task { [last = lane] in
            await last?.value
            guard !Task.isCancelled else { return }
            if let raw = try? await link.call(Methods.trayThumb,.init(id:id)).image, let data = Data(base64Encoded:raw), let image = UIImage(data:data) { thumbs[id] = image }
            else { asked.remove(id) }
        }
    }
    func show(_ image: UIImage, for id: String) { thumbs[id] = image }

    // MARK: 放进去

    /** owner 是选下它那一刻连着的电脑。中间换了一台就不传，临时文件收掉。 */
    func put(_ url: URL, temporary: Bool = false, owner: UUID? = nil, pick: Pick? = nil, attach: ((String) -> Void)? = nil) {
        guard (owner ?? pick?.owner ?? link.owner) == link.owner else {
            if temporary { unstage(url) }
            return
        }
        let access = !temporary && url.startAccessingSecurityScopedResource()
        guard let size = try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize, size <= ParcelStream.limit else {
            say(T("单个文件不能超过 1 GB"))
            if temporary { unstage(url) } else if access { url.stopAccessingSecurityScopedResource() }
            return
        }
        jobs.append(Job(url:url,name:url.lastPathComponent,size:size,temporary:temporary,owner:link.owner,pick:pick,attach:attach))
        pump()
    }
    func put(_ text: String) async throws {
        // 太长的一段字一次装不下，当文件传
        guard text.utf8.count <= Self.words else { return try put(Data(text.utf8),name:"text.txt") }
        mine.insert(try await link.call(Methods.trayAdd,.text(text)).id)
    }
    func put(_ data: Data, name: String) throws {
        let url = try staging(name)
        try data.write(to:url)
        put(url,temporary:true)
    }
    func retry(_ id: UUID) { set(id) { $0.stage = .wait }; pump() }
    func cancel(_ id: UUID) {
        guard let job = jobs.first(where:{ $0.id == id }) else { return }
        jobs.removeAll { $0.id == id }
        if running?.id == id { running?.task.cancel() } else { finish(job) }
    }
    func drop(_ id: String) async throws {
        _ = try await link.call(Methods.trayDrop,.init(id:id))
        gone(id)
    }
    private func finish(_ job: Job) {
        if job.temporary { unstage(job.url) } else { job.url.stopAccessingSecurityScopedResource() }
    }
    private func set(_ id: UUID, _ change: (inout Job) -> Void) {
        if let i = jobs.firstIndex(where:{ $0.id == id }) { change(&jobs[i]) }
    }
    private func pump() {
        guard pumping == nil else { return }
        pumping = Task {
            while !Task.isCancelled, let job = jobs.first(where:{ $0.stage == .wait }) { await send(job) }
            if !Task.isCancelled { pumping = nil }
        }
    }
    private func send(_ job: Job) async {
        let task = Task { () throws -> String in
            for _ in 0..<3 {
                while link.can.isEmpty { try await Task.sleep(for:.milliseconds(300)) }
                guard link.owner == job.owner else { throw CancellationError() }
                let pipe = ParcelStream(link)
                pipe.progress = { [weak self] at,_ in self?.set(job.id) { $0.done = at; $0.stage = .work } }
                pipe.waiting = { [weak self] in self?.set(job.id) { $0.stage = .paused } }
                let path = try await pipe.send(job.url)
                if job.attach != nil { return path }
                // 传完到挪进去之间断了，电脑就不认那一份了，只能重传
                do { mine.insert(try await link.call(Methods.trayAdd,.path(path)).id); return path } catch DeskError.disconnected { continue }
            }
            throw DeskError.disconnected
        }
        running = (job.id,task)
        set(job.id) { $0.stage = link.can.isEmpty ? .paused : .work }
        do {
            let path = try await task.value
            guard jobs.contains(where:{ $0.id == job.id }) else { return finish(job) }
            jobs.removeAll { $0.id == job.id }
            finish(job)
            if let attach = job.attach { attach(path) } else { say(T("已放进中转站")) }
        } catch {
            guard jobs.contains(where:{ $0.id == job.id }) else { return finish(job) }
            let why = trouble(error)
            set(job.id) { $0.stage = .failed(why) }
            if !watching { say(why) }
        }
        if running?.id == job.id { running = nil }
    }
}

/** 从电脑取一个文件到手机上。边取边写盘，断了接着取。 */
@MainActor @Observable final class Fetch {
    enum Stage: Equatable { case idle, going, paused, done(URL), failed(String) }
    private(set) var stage = Stage.idle
    private(set) var done = 0
    private(set) var size = 0
    @ObservationIgnored private var task: Task<Void,Never>?
    var file: URL? { if case .done(let url) = stage { return url }; return nil }
    var busy: Bool { stage == .going || stage == .paused }
    func start(_ link: DeskLink, name: String, size: Int = 0, _ take: @escaping () async throws -> Parcel) {
        guard !busy, file == nil else { return }
        stage = .going; done = 0; self.size = size
        task = Task {
            do {
                let url = try staging(name), pipe = ParcelStream(link)
                pipe.progress = { [weak self] at,all in self?.done = at; self?.size = all; self?.stage = .going }
                pipe.waiting = { [weak self] in self?.stage = .paused }
                do {
                    _ = try await pipe.receive(to:url,take)
                    if Task.isCancelled { unstage(url) } else { stage = .done(url) }
                } catch { unstage(url); throw error }
            } catch { if !Task.isCancelled { stage = .failed(trouble(error)) } }
        }
    }
    func stop() {
        task?.cancel(); task = nil
        if let file { unstage(file) }
        stage = .idle
    }
}

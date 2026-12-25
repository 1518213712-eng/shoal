// 手机和电脑的剪贴板自动对上，谁最后复制算谁的。系统不让在后台碰剪贴板，所以打开那一刻对一次，开着时一直对。
import UIKit
import UniformTypeIdentifiers

enum Copied: Equatable { case text(String), image(Data) }

/** 系统剪贴板，测试换成假的。 */
@MainActor protocol Clipboard: AnyObject {
    var count: Int { get }
    /** 空的是拿不到：不是文字图片、标了保密，或者人点了「不允许粘贴」。 */
    func read() async -> Copied?
    func write(_ what: Copied)
}
final class PhoneBoard: Clipboard {
    private var board: UIPasteboard { .general }
    var count: Int { board.changeCount }
    private static let secret = ["org.nspasteboard.ConcealedType","org.nspasteboard.TransientType","com.agilebits.onepassword"]
    func read() async -> Copied? {
        // 看有没有、是什么类型都不会弹出来问，取内容才会
        guard !board.contains(pasteboardTypes:Self.secret) else { return nil }
        let words = board.hasStrings, item = board.itemProviders.first
        guard let item else { return nil }
        if words {
            return await withCheckedContinuation { done in
                _ = item.loadObject(ofClass:String.self) { text,_ in done.resume(returning:text.flatMap { $0.isEmpty ? nil : .text($0) }) }
            }
        }
        guard board.hasImages, let type = item.registeredTypeIdentifiers.first(where:{ UTType($0)?.conforms(to:.image) == true }) else { return nil }
        return await withCheckedContinuation { done in
            _ = item.loadDataRepresentation(forTypeIdentifier:type) { data,_ in done.resume(returning:data.map(Copied.image)) }
        }
    }
    func write(_ what: Copied) {
        // 只放在这台手机上，不然又从 iCloud 剪贴板绕回电脑去
        switch what {
        case .text(let text): board.setItems([[UTType.utf8PlainText.identifier:text]],options:[.localOnly:true])
        case .image(let data): board.setItems([[Self.type(data).identifier:data]],options:[.localOnly:true])
        }
    }
    static func type(_ data: Data) -> UTType {
        CGImageSourceCreateWithData(data as CFData,nil).flatMap(CGImageSourceGetType).flatMap { UTType($0 as String) } ?? .png
    }
}

@MainActor final class ClipSync {
    static let text = 128*1024, image = 20*1048576, justNow = 60_000.0
    var on = true
    /** 连着的电脑上一次对过的那一份。 */
    var stamp: () -> String? = { nil }, remember: (String) -> Void = { _ in }
    private let link: DeskLink, shelf: Shelf, board: Clipboard, box: UserDefaults
    private var line = Task<Void,Never> {}
    /** 读出来了还没送到。断线时留着，接上再送，不再问一遍「允许粘贴吗」。 */
    private var mine: Copied?
    init(_ link: DeskLink,_ shelf: Shelf,_ board: Clipboard? = nil, box: UserDefaults) {
        self.link = link; self.shelf = shelf; self.board = board ?? PhoneBoard(); self.box = box
    }
    /** 看过的那一次。空的是头一次用：以前复制的不碰。 */
    private var seen: Int? {
        get { box.object(forKey:"clip.count") as? Int }
        set { box.set(newValue,forKey:"clip.count") }
    }
    private var able: Bool { on && link.can.contains(.tray) }
    /** 一件一件来：放过去还没回话时电脑推来的，多半就是刚放的那份，要等拿到编号才认得出。 */
    private func queue(_ work: @escaping @MainActor () async -> Void) {
        line = Task { [line] in await line.value; await work() }
    }
    func idle() async { await line.value }
    func reset() { mine = nil }

    /** 回到前台并且接上了：两边对一遍。 */
    func sync() {
        queue { [self] in
            guard able, let theirs = try? await link.call(Methods.clip,Empty()) else { return }
            let known = stamp()
            // 头一次连这台：说不清谁先谁后，只有刚复制的才算新
            let fresh = !theirs.stamp.isEmpty && theirs.none == nil && (known == nil ? recent(theirs) : theirs.stamp != known)
            await glance()
            guard let phone = mine else {
                if fresh { await take(theirs) } else { mark(theirs) }
                return
            }
            if !fresh { mark(theirs); return await send() }
            if recent(theirs) {
                mine = nil
                await aside(phone)
                await take(theirs)
            } else {
                if let other = await fetch(theirs) { await aside(other) }
                mark(theirs)
                await send()
            }
        }
    }
    /** 开着时电脑推来的。 */
    func pushed(_ c: Clip) {
        queue { [self] in
            guard able, !c.stamp.isEmpty, c.stamp != stamp() else { return }
            if mine != nil { return mark(c) }
            if c.none == nil { await take(c) } else { mark(c) }
        }
    }
    /** 开着时手机上又复制了一份。 */
    func copied() {
        queue { [self] in
            guard able else { return }
            await glance()
            await send()
        }
    }
    private func recent(_ c: Clip) -> Bool { c.ago.map { $0 <= Self.justNow } ?? false }
    private func mark(_ c: Clip) { if !c.stamp.isEmpty || stamp() == nil { remember(c.stamp) } }
    /** 变过才读。读之前先记下：人不让读，同一份也不再问。 */
    private func glance() async {
        let now = board.count
        guard now != seen else { return }
        let first = seen == nil
        seen = now
        guard !first else { return }
        mine = await board.read()
    }
    private func send() async {
        guard let what = mine else { return }
        do {
            switch what {
            case .text(let text):
                guard text.utf8.count <= Self.text else { mine = nil; return }
                remember(try await link.call(Methods.clipPut,.text(text)).stamp)
            case .image(let data):
                guard data.count <= Self.image else { mine = nil; return }
                let url = try staging("clipboard." + (PhoneBoard.type(data).preferredFilenameExtension ?? "png"))
                defer { unstage(url) }
                try data.write(to:url)
                let path = try await ParcelStream(link).send(url)
                remember(try await link.call(Methods.clipPut,.path(path)).stamp)
            }
            mine = nil
        } catch DeskError.disconnected {} catch { mine = nil }
    }
    private func take(_ c: Clip) async {
        guard let what = await fetch(c) else { return }
        remember(c.stamp)
        board.write(what)
        // 自己写的不倒回去
        seen = board.count
    }
    private func fetch(_ c: Clip) async -> Copied? {
        if let text = c.text { return .text(text) }
        guard let image = c.image, image.size <= Self.image, let url = try? staging("clipboard") else { return nil }
        defer { unstage(url) }
        guard (try? await ParcelStream(link).receive(to:url,{ image })) != nil else { return nil }
        return (try? Data(contentsOf:url)).map(Copied.image)
    }
    /** 没用上的那一份不丢。 */
    private func aside(_ what: Copied) async {
        switch what {
        case .text(let text): try? await shelf.put(text)
        case .image(let data): try? shelf.put(data,name:"clipboard." + (PhoneBoard.type(data).preferredFilenameExtension ?? "png"))
        }
    }
}

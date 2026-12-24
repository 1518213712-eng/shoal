import SwiftUI
import PhotosUI
import Photos
import UniformTypeIdentifiers

struct PhotoFile: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType:.image) { file in
            let info = try file.file.resourceValues(forKeys:[.fileSizeKey])
            guard let size = info.fileSize, size <= ParcelStream.limit else { throw CarryError.size }
            let copy = try staging(file.file.lastPathComponent)
            do { try FileManager.default.copyItem(at:file.file,to:copy) }
            catch { try? FileManager.default.removeItem(at:copy.deletingLastPathComponent()); throw error }
            return PhotoFile(url:copy)
        }
    }
}

private func staging(_ name: String) throws -> URL {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let leaf = (name as NSString).lastPathComponent
    guard !["",".","..","/"].contains(leaf) else { throw CarryError.changed }
    try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false)
    return dir.appendingPathComponent(leaf)
}

@MainActor @Observable final class Transfer {
    var text = ""
    var note = ""
    var name = ""
    var path: String?
    var done = 0
    var size = 0
    var busy = false
    var paused = false
    var clip: Methods.Clipboard?
    var file: URL?
    var task: Task<Void,Never>?
    var attachment: ((String) -> Void)?
    private var background = UIBackgroundTaskIdentifier.invalid
    func reset() {
        task?.cancel()
        task = nil
        if let file { try? FileManager.default.removeItem(at:file.deletingLastPathComponent()) }
        file = nil
        clip = nil
        note = ""
        text = ""
        path = nil
        name = ""
        size = 0
        done = 0
        paused = false
        busy = false
        end()
    }
    func extend() {
        if busy, background == .invalid {
            background = UIApplication.shared.beginBackgroundTask { [weak self] in self?.end() }
        }
    }
    private func end() {
        if background != .invalid { UIApplication.shared.endBackgroundTask(background); background = .invalid }
    }
    func run(_ link: DeskLink, name: String = "", work: @escaping (ParcelStream) async throws -> Void) {
        guard !busy else { return }
        busy = true
        note = ""
        if !name.isEmpty {
            self.name = name
            done = 0
            size = 0
            path = nil
            if let file { try? FileManager.default.removeItem(at:file.deletingLastPathComponent()) }
            file = nil
        }
        let pipe = ParcelStream(link)
        pipe.valid = { [weak link, owner = link.owner] in link?.owner == owner }
        pipe.progress = { [weak self] bytes,total in self?.done = bytes; self?.size = total; self?.paused = false }
        pipe.waiting = { [weak self] in self?.paused = true }
        task = Task {
            do {
                try Task.checkCancellation()
                try await work(pipe)
            } catch CarryError.size { note = "单个文件不能超过 200 MB" }
            catch CarryError.mismatch, CarryError.missing {
                note = "校验不符，未保留本地副本。请检查电脑上的文件。"
            } catch {
                if !Task.isCancelled { note = "电脑没有完成操作" }
            }
            if !Task.isCancelled {
                end()
                task = nil
                busy = false
                paused = false
            }
        }
    }
    func upload(_ url: URL, _ link: DeskLink, temporary: Bool = false) {
        run(link,name:url.lastPathComponent) { pipe in
            let access = url.startAccessingSecurityScopedResource()
            defer {
                if access { url.stopAccessingSecurityScopedResource() }
                if temporary { try? FileManager.default.removeItem(at:url.deletingLastPathComponent()) }
            }
            let saved = try await pipe.send(url)
            self.path = saved
            self.note = "已核对 SHA-256"
        }
    }
    func download(_ parcel: Parcel,_ link: DeskLink) {
        run(link,name:parcel.name) { pipe in
            let url = try staging(parcel.name)
            do { try await pipe.receive(parcel,to:url) }
            catch {
                try? FileManager.default.removeItem(at:url.deletingLastPathComponent())
                if case CarryError.mismatch = error { self.note = "电脑上的文件已变化"; return }
                throw error
            }
            self.file = url
            self.note = "已核对 SHA-256"
        }
    }
    func write(_ value: ClipboardValue,_ link: DeskLink) {
        run(link) { _ in
            _ = try await link.call(Methods.write,value)
            try Task.checkCancellation()
            self.note = "已放进电脑剪贴板"
        }
    }
}

struct TransferPage: View {
    let m: AppModel
    @Environment(\.look) private var look
    @Environment(\.dynamicTypeSize) private var scale
    @State private var picking = false
    @State private var photos = false
    @State private var share = false
    @State private var save = false
    @State private var chosen: PhotosPickerItem?
    private var link: DeskLink { m.client.desk }
    private var state: Transfer { m.client.transfer }
    var body: some View {
        @Bindable var s = state
        VStack(alignment:.leading,spacing:13) {
            if !s.name.isEmpty {
                Text(s.name).font(.headline)
                meter
            }
            if s.paused { Text(T("已断开，连上后继续")).foregroundStyle(look.soft) }
            if !s.note.isEmpty { Text(T(s.note)).font(.callout) }
            if s.busy { MoreButton("取消","close") { s.reset() } }
            if let path = s.path {
                if m.snap.can.contains(.desk) {
                    MoreButton("发给它看","chat") { s.attachment?(path); m.panel = nil }
                }
                if m.snap.can.contains(.clip) { MoreButton("放进剪贴板","copy") { s.write(.path(path),link) } }
            }
            if let file = s.file {
                MoreButton("存入文件","folder") { save = true }
                    .sheet(isPresented:$save) { ExportFile(url:file,share:false) }
                if UTType(filenameExtension:file.pathExtension)?.conforms(to:.image) == true {
                    MoreButton("存到照片","photo") {
                        s.run(link) { _ in
                            do {
                                try await PHPhotoLibrary.shared().performChanges {
                                    PHAssetCreationRequest.forAsset().addResource(with:.photo,fileURL:file,options:nil)
                                }
                                s.note = "已存到照片"
                            } catch { s.note = "无法保存，请检查照片权限。" }
                        }
                    }
                }
                MoreButton("分享","up") { share = true }
                    .sheet(isPresented:$share) { ExportFile(url:file,share:true) }
            }
            if !s.name.isEmpty || !s.note.isEmpty { Rule() }
            Group {
                if m.snap.can.contains(.clip) {
                    Text(T("第一次读取剪贴板时，电脑可能会询问是否允许。")).font(.footnote).foregroundStyle(look.soft)
                    MoreButton("查看电脑剪贴板","copy") {
                        s.run(link) { _ in
                            let value = try await link.call(Methods.read,Empty())
                            try Task.checkCancellation()
                            s.clip = value
                            if value.text == nil && value.image == nil && (value.files ?? []).isEmpty { s.note = "剪贴板是空的" }
                        }
                    }
                    Rule()
                    TextField(T("输入文字"),text:$s.text,axis:.vertical).lineLimit(2...5).padding(12)
                        .background(look.paint("sunk"),in:.rect(cornerRadius:12))
                    MoreButton("发到电脑剪贴板","up") { s.write(.text(s.text),link) }.disabled(s.text.isEmpty)
                    if let clip = s.clip {
                        if let text = clip.text {
                            Text(text).textSelection(.enabled)
                            MoreButton("在手机上复制","copy") { UIPasteboard.general.string = text; s.note = "已复制" }
                        }
                        ForEach((clip.files ?? []) + [clip.image].compactMap { $0 },id:\.ref) { parcel in
                            Button { s.download(parcel,link) } label: { HStack { DeskIcon("down"); Text(parcel.name) } }
                        }
                    }
                }
                if m.snap.can.contains(.files) {
                    Rule()
                    Text(T("发到电脑")).font(.headline)
                    LazyVGrid(columns:[GridItem(.adaptive(minimum:scale.isAccessibilitySize ? 220:122))]) {
                        MoreButton("文件","file") { picking = true }
                        MoreButton("照片","photo") { photos = true }
                    }
                    Text(T("单个文件不能超过 200 MB")).font(.footnote).foregroundStyle(look.soft)
                }
            }.disabled(s.busy || m.demo != nil)
        }
        .textFieldStyle(.plain)
        .fileImporter(isPresented:$picking,allowedContentTypes:[.data]) { result in
            if let url = try? result.get() { s.upload(url,link) }
        }
        .photosPicker(isPresented:$photos,selection:$chosen,matching:.images)
        .task(id:chosen) {
            guard let chosen else { return }
            defer { self.chosen = nil }
            if let file = try? await chosen.loadTransferable(type:PhotoFile.self) {
                guard !Task.isCancelled, !s.busy else { try? FileManager.default.removeItem(at:file.url.deletingLastPathComponent()); return }
                s.upload(file.url,link,temporary:true)
            }
            else { s.note = "无法读取文件" }
        }
    }
    private var meter: some View {
        let layout = scale.isAccessibilitySize ? AnyLayout(VStackLayout(alignment:.trailing)) : AnyLayout(HStackLayout())
        return layout {
            let fraction = Double(state.done)/Double(max(1,state.size))
            Canvas { c, size in
                typealias Track = Mobile.look.track
                let cols = max(1,Int(size.width)/Track.pitch)
                for i in 0..<cols {
                    let on = Double(i) < fraction*Double(cols)
                    let h = CGFloat(i == Int(fraction*Double(cols)) ? Track.head : Track.tall)
                    c.fill(Path(CGRect(x:CGFloat(i*Track.pitch),y:(size.height-h)/2,width:CGFloat(Track.cell),height:h)),
                           with:.color(on ? look.accent : look.soft.opacity(0.22)))
                }
            }.frame(height:12)
            Text(String(format:"%.1f / %.1f MB",Double(state.done)/1048576,Double(state.size)/1048576))
                .font(.system(.footnote,design:.monospaced)).fixedSize(horizontal:false,vertical:true).layoutPriority(1)
        }
    }
}

private struct ExportFile: UIViewControllerRepresentable {
    let url: URL, share: Bool
    func makeUIViewController(context: Context) -> UIViewController {
        if share { return UIActivityViewController(activityItems:[url],applicationActivities:nil) }
        return UIDocumentPickerViewController(forExporting:[url],asCopy:true)
    }
    func updateUIViewController(_ vc: UIViewController,context: Context) {}
}

extension Pocket {
    func attachTransfer() {
        m.client.transfer.attachment = { [weak self] path in
            self?.paths.append(path)
            self?.page = 0
        }
    }
}

extension Pocket {
    func offer(_ url: URL, temporary: Bool = false) {
        guard m.demo == nil, m.live, !m.client.transfer.busy else {
            if temporary { try? FileManager.default.removeItem(at:url.deletingLastPathComponent()) }
            return
        }
        m.panel = .transfer
        m.client.transfer.upload(url,m.client.desk,temporary:temporary)
    }
    func offer(_ photo: PhotosPickerItem) {
        let owner = m.client.desk.owner
        Task {
            if let file = try? await photo.loadTransferable(type:PhotoFile.self) {
                guard m.client.desk.owner == owner else {
                    try? FileManager.default.removeItem(at:file.url.deletingLastPathComponent())
                    return
                }
                offer(file.url,temporary:true)
            } else { failure = T("无法读取文件") }
        }
    }
}

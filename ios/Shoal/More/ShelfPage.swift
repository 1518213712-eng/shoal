// 中转站这一页：放东西、看有什么、点开一件。
import Photos
import PhotosUI
import QuickLook
import SwiftUI
import UniformTypeIdentifiers

func sized(_ bytes: Int) -> String {
    let n = Double(bytes)
    if n < 1024 { return "\(bytes) B" }
    if n < 1048576 { return String(format:"%.0f KB",n/1024) }
    return n < 1073741824 ? String(format:"%.1f MB",n/1048576) : String(format:"%.2f GB",n/1073741824)
}

/** 传了多少。和桌面端的航迹一个样子。 */
struct Meter: View {
    let done: Int, size: Int
    @Environment(\.look) private var look
    @Environment(\.dynamicTypeSize) private var scale
    var body: some View {
        let layout = scale.isAccessibilitySize ? AnyLayout(VStackLayout(alignment:.trailing)) : AnyLayout(HStackLayout())
        layout {
            let fraction = Double(done)/Double(max(1,size))
            Canvas { c, area in
                typealias Track = Mobile.look.track
                let cols = max(1,Int(area.width)/Track.pitch)
                for i in 0..<cols {
                    let on = Double(i) < fraction*Double(cols)
                    let h = CGFloat(i == Int(fraction*Double(cols)) ? Track.head : Track.tall)
                    c.fill(Path(CGRect(x:CGFloat(i*Track.pitch),y:(area.height-h)/2,width:CGFloat(Track.cell),height:h)),
                           with:.color(on ? look.accent : look.soft.opacity(0.22)))
                }
            }.frame(height:12)
            Text(String(format:"%.1f / %.1f MB",Double(done)/1048576,Double(size)/1048576))
                .font(.system(.footnote,design:.monospaced)).fixedSize(horizontal:false,vertical:true).layoutPriority(1)
        }.accessibilityElement(children:.ignore).accessibilityValue(Text(Double(done)/Double(max(1,size)),format:.percent.precision(.fractionLength(0))))
    }
}

struct ShelfPage: View {
    let m: AppModel
    @State private var photos = false
    @State private var files = false
    @State private var chosen = [PhotosPickerItem]()
    @Environment(\.look) private var look
    @Environment(\.dynamicTypeSize) private var scale
    private var shelf: Shelf { m.client.shelf }
    private var opened: TrayItem? { m.shelfItem.flatMap { id in shelf.items.first { $0.id == id } } }
    var body: some View {
        Layers(stack:[""] + (opened.map { [$0.id] } ?? []),back:{ if m.shelfItem != nil { m.shelfItem = nil } else { m.panel = nil } }) { id in
            if id.isEmpty { PageBody(title:T("中转站"),done:{ m.panel = nil }) { list } }
            else if let item = shelf.items.first(where:{ $0.id == id }) {
                PageBody(title:item.kind == .text ? T("文字") : item.name,back:true,done:{ m.shelfItem = nil }) { ShelfItem(m:m,item:item) }
            }
        }
        .photosPicker(isPresented:$photos,selection:$chosen,maxSelectionCount:20,matching:.any(of:[.images,.videos]),preferredItemEncoding:.current)
        .fileImporter(isPresented:$files,allowedContentTypes:[.item],allowsMultipleSelection:true) { result in
            for url in (try? result.get()) ?? [] { shelf.put(url) }
        }
        .onChange(of:chosen) {
            let picked = chosen, owner = m.client.desk.owner
            guard !picked.isEmpty else { return }
            chosen = []
            Task {
                for photo in picked {
                    guard let file = try? await photo.loadTransferable(type:PhotoFile.self) else { m.say(T("无法读取文件")); continue }
                    // 挑的工夫换了电脑，就不放了
                    shelf.put(file.url,temporary:true,owner:owner)
                }
            }
        }
        .onChange(of:shelf.items.contains { $0.id == m.shelfItem }) { old,here in
            if old, !here, m.shelfItem != nil { m.shelfItem = nil }
        }
        .onAppear { shelf.watching = true }
        .onDisappear { shelf.watching = false }
    }
    @ViewBuilder private var list: some View {
        Text(T("放进来的东西，连着这台电脑的设备都能取")).foregroundStyle(look.soft)
        LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:10),count:scale.isAccessibilitySize ? 1:2),spacing:10) {
            if m.snap.can.contains(.files) {
                MoreButton("加照片","photo") { photos = true }.accessibilityIdentifier("addPhotos")
                MoreButton("加文件","file") { files = true }.accessibilityIdentifier("addFiles")
            }
        }.disabled(m.demo != nil)
        PasteStrip(m:m)
        if !shelf.jobs.isEmpty {
            ForEach(shelf.jobs.filter { $0.attach == nil }) { JobRow(shelf:shelf,job:$0) }
            Rule()
        }
        if shelf.items.isEmpty && shelf.jobs.isEmpty {
            if shelf.loaded {
                VStack(spacing:10) {
                    DeskIcon("tray",size:26).foregroundStyle(look.soft)
                    Text(T("还没有东西")).foregroundStyle(look.soft)
                }.frame(maxWidth:.infinity).padding(.vertical,44)
            }
        }
        // 「多久以前」一分钟换一次
        TimelineView(.periodic(from:.now,by:30)) { time in
            LazyVStack(spacing:0) {
                ForEach(shelf.items) { item in
                    Button { m.shelfItem = item.id } label: { row(item,time.date) }.accessibilityIdentifier("shelfItem")
                    if item.id != shelf.items.last?.id { Rule() }
                }
            }
        }
        Text(T("7 天后自动清掉") + (Language.shared.code == "zh" ? "，" : ". ") + T("单个文件不能超过 1 GB")).font(.footnote).foregroundStyle(look.soft)
    }
    private func row(_ item: TrayItem,_ now: Date) -> some View {
        HStack(spacing:12) {
            Group {
                if let image = shelf.thumbs[item.id] { Image(uiImage:image).resizable().scaledToFill() }
                else if item.kind == .text { Text(T("文字")).font(.caption.weight(.medium)).minimumScaleFactor(0.6).lineLimit(1).padding(3).foregroundStyle(look.soft) }
                else { DeskIcon(item.kind == .image ? "photo" : "file").foregroundStyle(look.soft) }
            }.frame(width:46,height:46).background(look.paint("sunk")).clipShape(.rect(cornerRadius:10))
            VStack(alignment:.leading,spacing:3) {
                Text(item.name).font(.headline).lineLimit(scale.isAccessibilitySize ? 3:1).truncationMode(.middle)
                Text(item.about(m,now)).font(.footnote).foregroundStyle(look.soft).fixedSize(horizontal:false,vertical:true)
            }
            Spacer(minLength:0)
        }.padding(.vertical,9).frame(minHeight:44).contentShape(.rect).multilineTextAlignment(.leading)
            .onAppear { if item.kind == .image { shelf.thumb(item.id) } }
    }
}
extension TrayItem {
    @MainActor func about(_ m: AppModel,_ now: Date) -> String {
        let who = from.id == "mac" ? m.snap.mac : from.name
        return [phrase("来自 {name}",["name":who]),Progress.ago(at,now:now.timeIntervalSince1970*1000),sized(size)].joined(separator:" · ")
    }
}

/** 系统自己的粘贴按钮：人点了才给内容，不再弹「允许粘贴吗」。 */
private struct PasteStrip: View {
    let m: AppModel
    @Environment(\.look) private var look
    var body: some View {
        HStack {
            Text(T("粘贴到这里，电脑上就能看到")).font(.callout).foregroundStyle(look.soft).fixedSize(horizontal:false,vertical:true)
            Spacer(minLength:8)
            PasteButton(supportedContentTypes:[.image,.movie,.pdf,.fileURL,.text]) { take($0) }
                .labelStyle(.titleOnly).buttonBorderShape(.roundedRectangle(radius:CGFloat(Mobile.look.radius.button))).tint(look.accent)
        }.padding(.leading,14).padding(.trailing,8).padding(.vertical,8).background(look.paint("sunk"),in:.rect(cornerRadius:12))
            .disabled(m.demo != nil)
    }
    private func take(_ list: [NSItemProvider]) {
        let shelf = m.client.shelf, owner = m.client.desk.owner
        for one in list {
            let kind = [UTType.image,.movie,.pdf].first { one.hasItemConformingToTypeIdentifier($0.identifier) }
            if let kind {
                _ = one.loadFileRepresentation(for:kind) { url,_,_ in
                    // 出了这个闭包系统就把文件收走
                    let copy = url.flatMap { url -> URL? in
                        guard let to = try? staging(url.lastPathComponent), (try? FileManager.default.copyItem(at:url,to:to)) != nil else { return nil }
                        return to
                    }
                    Task { @MainActor in if let copy { shelf.put(copy,temporary:true,owner:owner) } else { m.say(T("无法读取文件")) } }
                }
            } else {
                _ = one.loadObject(ofClass:String.self) { text,_ in
                    guard let text, !text.isEmpty else { return }
                    Task { @MainActor in
                        guard m.client.desk.owner == owner else { return }
                        do { try await shelf.put(text); m.say(T("已放进中转站")) } catch { m.say(trouble(error)) }
                    }
                }
            }
        }
    }
}

struct JobRow: View {
    let shelf: Shelf, job: Shelf.Job
    @Environment(\.look) private var look
    var body: some View {
        HStack(spacing:10) {
            VStack(alignment:.leading,spacing:6) {
                Text(job.name).font(.headline).lineLimit(1).truncationMode(.middle)
                switch job.stage {
                case .failed(let why): Text(why).font(.footnote).foregroundStyle(look.paint("amber"))
                case .paused:
                    Meter(done:job.done,size:job.size)
                    Text(T("等连上接着传")).font(.footnote).foregroundStyle(look.soft)
                default: Meter(done:job.done,size:job.size)
                }
            }.frame(maxWidth:.infinity,alignment:.leading)
            if case .failed = job.stage {
                Button(T("接着传")) { shelf.retry(job.id) }.font(.callout.weight(.semibold)).foregroundStyle(look.accent).frame(minHeight:44)
            }
            Button { shelf.cancel(job.id) } label: { DeskIcon("close").frame(width:44,height:44) }.accessibilityLabel(T("取消"))
        }.padding(.leading,14).padding(.vertical,6).background(look.paint("on"),in:.rect(cornerRadius:12))
    }
}

/** 点开的一件。 */
private struct ShelfItem: View {
    let m: AppModel, item: TrayItem
    static let preview = 25*1048576
    @State private var fetch = Fetch()
    @State private var full: String?
    @State private var image: UIImage?
    @State private var dropping = false
    @Environment(\.look) private var look
    private var link: DeskLink { m.client.desk }
    private var words: String { full ?? item.text ?? item.name }
    var body: some View {
        if item.kind == .text {
            Text(words).textSelection(.enabled).frame(maxWidth:.infinity,alignment:.leading)
                .padding(14).background(look.paint("sunk"),in:.rect(cornerRadius:12))
                .task {
                    guard item.cut == true, full == nil else { return }
                    full = try? await link.call(Methods.trayText,.init(id:item.id)).text
                }
        } else if let shown = image ?? m.client.shelf.thumbs[item.id] {
            Image(uiImage:shown).resizable().scaledToFit().frame(maxWidth:.infinity,maxHeight:420).clipShape(.rect(cornerRadius:12))
                .accessibilityLabel(item.name)
        }
        Text(item.about(m,.now)).font(.footnote).foregroundStyle(look.soft)
        if item.kind == .text {
            MoreButton("复制文字","copy") { UIPasteboard.general.string = words; m.say(T("已复制")) }.disabled(item.cut == true && full == nil)
            ShareLink(item:words) { MoreLabel("分享","share") }.buttonStyle(DeskPress())
        } else {
            FileActions(m:m,fetch:fetch,name:item.name,size:item.size) { try await link.call(Methods.trayTake,.init(id:item.id)) }
                .onChange(of:fetch.stage) { if let url = fetch.file { Task { image = await picture(url) } } }
                .task {
                    if item.kind == .image, item.size <= Self.preview, m.demo == nil {
                        fetch.start(link,name:item.name,size:item.size) { try await link.call(Methods.trayTake,.init(id:item.id)) }
                    }
                }
                .onDisappear { fetch.stop() }
        }
        MoreButton("删掉","trash") {
            dropping = true
            Task {
                defer { dropping = false }
                do { try await m.client.shelf.drop(item.id); m.shelfItem = nil } catch { m.say(trouble(error)) }
            }
        }.disabled(dropping || m.demo != nil).accessibilityIdentifier("dropItem")
    }
    /** 几千万像素的原图不整张解开。 */
    private nonisolated func picture(_ url: URL) async -> UIImage? {
        guard item.kind == .image, let source = CGImageSourceCreateWithURL(url as CFURL,nil) else { return nil }
        let options = [kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:2400] as CFDictionary
        return CGImageSourceCreateThumbnailAtIndex(source,0,options).map { UIImage(cgImage:$0) }
    }
}

/** 一个电脑上的文件能怎么办。先取下来，再接着做刚才点的那一样。 */
struct FileActions: View {
    enum Want: CaseIterable {
        case look, share, files, photos
        var label: String { switch self { case .look: "预览"; case .share: "分享"; case .files: "存到文件"; case .photos: "存到照片" } }
        var icon: String { switch self { case .look: "grow"; case .share: "share"; case .files: "folder"; case .photos: "photo" } }
    }
    let m: AppModel, fetch: Fetch, name: String
    var size = 0
    /** 按钮收进了别处的菜单，这里只剩进度。菜单里点了哪样写进来。 */
    var picked: Binding<Want?>?
    let take: () async throws -> Parcel
    @State private var want: Want?
    @State private var shown: URL?
    @State private var out: Out?
    @Environment(\.look) private var look
    private struct Out: Identifiable { let url: URL, share: Bool; var id: String { url.path + String(share) } }
    private var type: UTType? { Self.type(name) }
    private static func type(_ name: String) -> UTType? { UTType(filenameExtension:(name as NSString).pathExtension) }
    static func wants(_ name: String) -> [Want] {
        let type = type(name), media = type?.conforms(to:.image) == true || type?.conforms(to:.movie) == true
        return Want.allCases.filter { $0 != .photos || media }
    }
    var body: some View {
        VStack(alignment:.leading,spacing:13) {
            if fetch.busy {
                Meter(done:fetch.done,size:fetch.size)
                Text(T(fetch.stage == .paused ? "等连上接着传" : "正在取")).font(.footnote).foregroundStyle(look.soft)
            }
            if case .failed(let why) = fetch.stage { Text(why).font(.callout).foregroundStyle(look.paint("amber")) }
            if picked == nil {
                ForEach(Self.wants(name),id:\.self) { one in
                    MoreButton(one.label,one.icon) { go(one) }.accessibilityIdentifier(one == .look ? "look" : one.label)
                }
            }
        }
        .onChange(of:picked?.wrappedValue,initial:true) { _,one in if let one { picked?.wrappedValue = nil; go(one) } }
        .quickLookPreview($shown)
        .sheet(item:$out) { ExportFile(url:$0.url,share:$0.share) }
        .onChange(of:fetch.stage) { if fetch.file != nil, let want { self.want = nil; act(want) } }
    }
    private func go(_ what: Want) {
        guard m.demo == nil else { return }
        if fetch.file != nil { return act(what) }
        want = what
        fetch.start(m.client.desk,name:name,size:size,take)
    }
    private func act(_ what: Want) {
        guard let url = fetch.file else { return }
        switch what {
        case .look: shown = url
        case .share: out = Out(url:url,share:true)
        case .files: out = Out(url:url,share:false)
        case .photos:
            let movie = type?.conforms(to:.movie) == true
            Task {
                do {
                    try await PHPhotoLibrary.shared().performChanges {
                        PHAssetCreationRequest.forAsset().addResource(with:movie ? .video : .photo,fileURL:url,options:nil)
                    }
                    m.say(T("已存到照片"))
                } catch { m.say(T("无法保存，请检查照片权限。"),for:4) }
            }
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

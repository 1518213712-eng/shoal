import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct Composer: View {
  @Bindable var p: Pocket
  @FocusState private var focused: Bool
  @State private var expanded = false
  @State private var importing = false
  @State private var choosing = false
  @State private var camera = false
  @State private var room: CGFloat = 0
  @State private var photos = [PhotosPickerItem]()
  @Environment(\.look) var look
  @Environment(\.lamp) var light
  @Environment(\.dynamicTypeSize) var size
  @Environment(\.accessibilityReduceMotion) var calm
  @Environment(\.verticalSizeClass) private var tall
  /** 横屏太矮，只留一行，别的都在加号里。 */
  private var low: Bool { tall == .compact }
  private var open: Bool { !low && (expanded || focused || !p.paths.isEmpty || !p.attaching.isEmpty) }
  private var stop: Bool { p.draft.isEmpty && p.paths.isEmpty && p.talk?.canStop == true }
  var body: some View {
    VStack(spacing: 0) {
      if open {
        ScrollView(.horizontal) {
          HStack(spacing: 12) {
            if p.fresh, let project = p.currentProject {
              Trigger(key: "where", heading: T("项目"), rows: places) {
                HStack {
                  Text(project.name).fontWeight(.semibold).lineLimit(1)
                  DeskIcon("down", size: 12)
                }
              }
            }
            Trigger(key: "boss", heading: T("总控"), rows: leaders) {
              HStack {
                if let lead = p.leader {
                  FaceIcon(face: lead.face, size: 18)
                  Text(lead.name).fontWeight(.semibold)
                }
              }
            }
            if p.plan != nil {
              Button {
                focused = false
                p.planning = true
              } label: { division }.accessibilityIdentifier("lanes")
            } else {
              Trigger(key: "lanes", heading: T("分工"), rows: p.divisions) { division }
            }
            Trigger(key: "thread", heading: T("对话"), rows: threads) {
              HStack {
                Text(p.fresh ? T("新对话") : T("继续当前对话"))
                DeskIcon("down", size: 12)
              }
            }
            Button {
              focused = false
              expanded = false
            } label: {
              DeskIcon("down").frame(width: 44, height: 44)
            }
            .accessibilityLabel(T("收起"))
          }.padding(.horizontal, 12)
        }.scrollIndicators(.hidden).font(.footnote)
        look.paint("line").frame(height: 1)
        if !p.attaching.isEmpty {
          let list = VStack(spacing: 6) { ForEach(p.attaching) { JobRow(shelf: p.m.client.shelf, job: $0) } }
          // 一次传很多张时只露两件多一点，剩下的在里面滑。
          if p.attaching.count > 2 { ScrollView { list }.frame(height: 150).padding(.horizontal, 8).padding(.top, 8) }
          else { list.padding(.horizontal, 8).padding(.top, 8) }
        }
        if !p.paths.isEmpty {
          ScrollView(.horizontal) {
            HStack(spacing: 0) {
              ForEach(p.paths, id: \.self) { file in
                Attached(name: pathName(file), picture: p.pictures[file]) { p.paths.removeAll { $0 == file } }
              }
            }.padding(.horizontal, 10)
          }.scrollIndicators(.hidden)
        }
      }
      HStack(spacing: 7) {
        if !open && canAdd { add }
        TextField(
          "", text: $p.draft,
          prompt: Text(Self.prompt(p.prompt, room: room, size)).foregroundColor(look.soft), axis: .vertical
        )
        .textFieldStyle(.plain).focused($focused).lineLimit(low ? 1...1 : 1...4)
        .anchorPreference(key: SendAnchors.self, value: .bounds) { [.input: $0] }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { room = $0 }
        .padding(.vertical, 10).padding(.horizontal, open ? 14 : 0)
        .accessibilityIdentifier("draft")
        #if DEBUG && targetEnvironment(simulator)
        .onChange(of: p.draft) { FrameProbe.shared.begin("type") }
        #endif
        if !open { submit }
      }.frame(minHeight: 52)
      if open {
        HStack(spacing: 0) {
          if canAdd { add }
          ScrollView(.horizontal) {
            HStack(spacing: 8) {
              Trigger(key: "model", heading: (p.leader?.name ?? "") + " · " + T("模型"), rows: models)
              {
                HStack(spacing: 5) {
                  Text(p.selectedModel?.name ?? (p.modelID.isEmpty ? T("模型") : p.modelID))
                  if p.selectedModel?.efforts?.isEmpty == false { Level(effort: p.intensity) }
                  DeskIcon("down", size: 12)
                }
              }
              Button {
                p.fast = !p.quick
              } label: {
                DeskIcon("bolt").frame(width: 44, height: 44)
              }
              .accessibilityLabel(T("快速")).foregroundStyle(p.quick ? look.accent : look.soft)
              .accessibilityAddTraits(p.quick ? .isSelected : []).accessibilityIdentifier("fast")
              Trigger(key: "permission", heading: permTitle(p.mode), rows: permissions) {
                DeskIcon("shield").accessibilityHidden(false).accessibilityLabel(permTitle(p.mode))
              }
            }.padding(.trailing, 6)
          }.scrollIndicators(.hidden)
          if let used = p.talk?.used, let cap = p.talk?.cap, cap > 0, used >= 0 {
            let fraction = min(1, Double(used) / Double(cap))
            Circle().stroke(look.paint("line"), lineWidth: 3)
              .overlay {
                Circle().trim(from: 0, to: fraction).stroke(look.accent, lineWidth: 3)
                  .rotationEffect(.degrees(-90))
              }.frame(width: 16, height: 16).padding(.horizontal, 7)
              .accessibilityLabel(T("上下文用量")).accessibilityValue(fraction.formatted(.percent))
          }
          if !stop, let t = p.talk, t.state == .ask || t.state == .hold {
            Button { p.perform(Methods.stop, .init(talk: t.id)) } label: {
              DeskIcon("stop").frame(width: 44, height: 44)
            }.accessibilityLabel(T("停止"))
          }
          submit
        }.font(.footnote)
      }
    }.padding(.horizontal, 5).padding(.vertical, 4).pane(pale: open)
      .onAppear { expanded = p.m.demo?.shot == .compose || p.m.demo?.shot == .menu || (p.m.demo?.shot == .arrival && ProcessInfo.processInfo.arguments.contains("-tour")) }
      .task {
        #if DEBUG && targetEnvironment(simulator)
        if p.m.demo?.shot == .compose && ProcessInfo.processInfo.arguments.contains("-compare") {
          focused = true
        }
        #endif
        if p.m.demo?.shot == .menu {
          try? await Task.sleep(for: .milliseconds(250))
          p.board.heading = (p.leader?.name ?? "") + " · " + T("模型")
          p.board.open("model", models())
        }
      }
      .onChange(of: focused) {
        p.editing = focused
        if focused { expanded = true }
      }
      .task(id: p.page) {
        // 横滑回弹时保持输入法的组字，切页弹簧停稳再交还焦点。
        guard p.page != 0, focused else { return }
        try? await Task.sleep(for: .milliseconds(400))
        if !Task.isCancelled { focused = false }
      }
      .animation(
        calm ? .easeOut(duration: 0.16) : .spring(response: 0.35, dampingFraction: 0.86),
        value: open
      )
      .fileImporter(isPresented: $importing, allowedContentTypes: [.data], allowsMultipleSelection: true) { result in
        guard let urls = try? result.get() else { return }
        let pick = p.choose()
        Task { for url in urls { await p.attach(url, for: pick) } }
      }
      .photosPicker(isPresented: $choosing, selection: $photos, maxSelectionCount: max(1, p.space), selectionBehavior: .ordered, matching: .images)
      .onChange(of: photos) {
        guard !photos.isEmpty else { return }
        let picked = photos, pick = p.choose()
        photos = []
        Task { await p.attach(picked, for: pick) }
      }
      .fullScreenCover(isPresented: $camera) {
        Capture { data in
          camera = false
          guard let data, p.m.demo == nil else { return }
          do {
            let url = try staging("photo.jpg"), pick = p.choose()
            try data.write(to: url)
            Task { await p.attach(url, temporary: true, for: pick) }
          } catch { p.failure = T("没有上传附件") }
        }
      }
  }
  /** 一行放不下才换成短的。还没量到宽度时先当放得下。 */
  static func prompt(_ text: String, room: CGFloat, _ size: DynamicTypeSize) -> String {
    let trait = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
    let wide = (text as NSString).size(withAttributes: [.font: UIFont.preferredFont(forTextStyle: .body, compatibleWith: trait)]).width
    return room == 0 || wide <= room ? text : T("说点什么")
  }
  private var canAdd: Bool { p.talk?.state != .unknown && (p.m.demo != nil || p.m.snap.can.contains(.files)) }
  private var add: some View {
    Trigger(
      key: "add", heading: T("添加附件"),
      rows: {
        var rows = [
          Option(T("照片"), "photo") {
            if p.m.demo == nil { choosing = true } else { p.paths.append("Forecast.png") }
          },
          Option(T("文件"), "folder") {
            if p.m.demo == nil { importing = true } else { p.paths.append("WeekCard.tsx") }
          },
        ]
        if UIImagePickerController.isSourceTypeAvailable(.camera) {
          rows.insert(
            Option(T("拍照"), "camera") {
              if p.m.demo == nil { camera = true } else { p.paths.append("Camera.jpg") }
            }, at: 1)
        }
        return low ? rows + folded() : rows
      }
    ) {
      DeskIcon(open ? "clip" : "plus").frame(width: size.isAccessibilitySize ? 28 : 18, height: 24)
        .overlay(alignment: .topTrailing) {
          if low, !p.paths.isEmpty || !p.attaching.isEmpty { Circle().fill(look.accent).frame(width: 8, height: 8).offset(x: 4, y: -2) }
        }
        .accessibilityHidden(false).accessibilityLabel(T("添加附件"))
    }

  }
  private var submit: some View {
    Button {
      if !stop && p.draft.isEmpty && p.paths.isEmpty {
        focused = true
      } else {
        p.send(light)
        focused = false
        expanded = false
      }
    } label: {
      Group {
        if stop {
          RoundedRectangle(cornerRadius: 3).fill(Color.black).frame(width: 14, height: 14)
        } else {
          DeskIcon("up", size: 18).foregroundStyle(look.onMain)
        }
      }
        .frame(width: 36, height: 36).background(stop ? Color.white : look.main, in: .circle).frame(
          width: 44, height: 44)
    }.accessibilityLabel(stop ? T("停止") : T("发送")).accessibilityIdentifier("submit").disabled(
      p.sending || (!stop && !p.canSend))
      .opacity(!stop && !p.canSend ? 0.4 : 1)
  }
  private var division: some View {
    HStack(spacing: 3) {
      DeskIcon("split", size: 14)
      Text(!p.divided ? T("单独") : p.plan?.adjusted == true ? T("分工") + " · " + T("已调整") : T("分工"))
    }.padding(.horizontal, 5).frame(minHeight: 26).foregroundStyle(look.accent)
      .background(look.paint("on"), in: .rect(cornerRadius: 8)).frame(minHeight: 44)
  }
  private func leaders() -> [Option] {
    if p.talk != nil {
      return [
        Option(live: { T("总控定下来就不换了。新开一段可以换，写好的字会带过去。") }),
        Option(T("新开一段"), "plus") { p.renew() },
      ]
    }
    return (p.desk?.members ?? []).filter { $0.ready && $0.lead == true }.map { member in
      Option(member.name, "user", current: p.leader?.id == member.id) {
        p.pick(leader: member)
      }
    }
  }
  private func threads() -> [Option] {
    [Option(T("新对话"), "plus", current: p.fresh) { if !p.fresh { p.renew() } }]
      + (p.desk?.talks ?? []).filter { $0.gone == nil }.map { t in
        Option(t.title, "chat", current: p.talk?.id == t.id) { p.select(t.id) }
      }
  }
  private func places() -> [Option] {
    (p.desk?.projects ?? []).map { project in
      Option(project.name, "folder", current: project.id == p.currentProject?.id) { p.move(to: project.id) }
    }
  }
  private func models() -> [Option] {
    let children = efforts()
    // 行号是模型的编号，说明只能放在最后。
    let note = Option(live: { p.talk?.busy == true ? T("现在这一轮照旧，下一句话开始用新的。") : "" })
    return choices() + (children.isEmpty ? [] : [Option(T("推理强度"), "bars", p.intensity.title, children: children)]) + [note]
  }
  private func choices() -> [Option] {
    (p.leader?.models ?? []).map { m in
      Option(
        m.name, "skills", current: p.selectedModel?.id == m.id, face: p.leader?.face
      ) {
        p.pick(model: m)
        #if DEBUG && targetEnvironment(simulator)
        p.m.demo?.review(p.m)
        #endif
      }
    }
  }
  private func efforts() -> [Option] {
    let known = p.selectedModel?.efforts ?? []
    return Effort.allCases.filter { known.contains($0) }.map { e in
      Option(e.title, "bars", current: e == p.intensity) { p.effort = e }
    }
  }
  /** 横屏时收进加号里的那些。 */
  private func folded() -> [Option] {
    var rows = [Option]()
    if !p.paths.isEmpty {
      rows.append(Option(T("附件"), "clip", String(p.paths.count), children: p.paths.map { file in
        Option(T("移除") + " " + pathName(file), "close") { p.paths.removeAll { $0 == file } }
      }))
    }
    if p.fresh, let project = p.currentProject { rows.append(Option(T("项目"), "folder", project.name, children: places())) }
    rows.append(Option(T("总控"), "user", p.leader?.name ?? "", children: leaders()))
    if p.plan != nil {
      rows.append(Option(T("分工"), "split", T(p.divided ? "分工" : "单独")) {
        focused = false
        p.planning = true
      })
    } else {
      rows.append(Option(T("分工"), "split", T(p.divided ? "分工" : "单独"), children: p.divisions()))
    }
    rows.append(Option(T("模型"), "skills", p.selectedModel?.name ?? p.modelID, children: choices()))
    let levels = efforts()
    if !levels.isEmpty { rows.append(Option(T("推理强度"), "bars", p.intensity.title, children: levels)) }
    rows.append(Option(T("快速"), "bolt", current: p.quick) { p.fast = !p.quick })
    rows.append(Option(T("权限"), "shield", permTitle(p.mode), children: permissions()))
    return rows
  }
  private func permTitle(_ mode: Permission) -> String {
    switch mode {
    case .ask: T("动手前问我")
    case .plan: T("只做计划")
    case .edits: T("允许编辑")
    case .bypass: T("不再询问")
    }
  }
  private func permissions() -> [Option] {
    let limit = Pocket.modes.firstIndex(of: p.talk?.perm ?? .edits) ?? 1
    return Pocket.modes.prefix(limit + 1).map { v in
      Option(permTitle(v), "shield", current: p.mode == v) { p.permission = v }
    }
  }
}
/** 一件附件。只有右上角的叉能删，碰到别处不会没。 */
private struct Attached: View {
  let name: String, picture: UIImage?, drop: () -> Void
  @Environment(\.look) private var look
  var body: some View {
    ZStack(alignment: .topTrailing) {
      Group {
        if let picture {
          Color.clear.frame(width: 48, height: 48).overlay { Image(uiImage: picture).resizable().scaledToFill() }.clipShape(.rect(cornerRadius: 10))
        } else {
          HStack(spacing: 7) {
            DeskIcon("file", size: 16)
            Text(name).font(.footnote).lineLimit(1).truncationMode(.middle).frame(maxWidth: 160)
          }.padding(.leading, 10).padding(.trailing, 26).frame(height: 48).background(look.paint("on"), in: .rect(cornerRadius: 10))
        }
      }
        // 图自己把点按接住。没人接的话，系统会算给旁边的叉。
        .contentShape(.rect).onTapGesture {}
        .accessibilityElement(children: .ignore).accessibilityLabel(name).accessibilityIdentifier("attached")
        .padding(.top, 12).padding(.trailing, 24).padding(.bottom, 4)
      Button(action: drop) {
        DeskIcon("close", size: 11).foregroundStyle(look.ink).frame(width: 22, height: 22)
          .background(look.paint("thick"), in: .circle).overlay { Circle().strokeBorder(look.paint("line")) }
          // 触控区往图外让，只压右上角；盖到图中间，点图就给删了。
          .offset(x: -8, y: -4).frame(width: 44, height: 44).contentShape(.rect)
      }.accessibilityLabel(T("移除") + " " + name).accessibilityIdentifier("detach")
    }
  }
}
private struct Capture: UIViewControllerRepresentable {
  let finish: (Data?) -> Void
  class Delegate: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let owner: Capture
    init(_ owner: Capture) { self.owner = owner }
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { owner.finish(nil) }
    func imagePickerController(
      _ picker: UIImagePickerController,
      didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
      owner.finish((info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.92))
    }
  }
  func makeCoordinator() -> Delegate { Delegate(self) }
  func makeUIViewController(context: Context) -> UIImagePickerController {
    let c = UIImagePickerController()
    c.sourceType = .camera
    c.delegate = context.coordinator
    return c
  }
  func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}
}

extension Effort {
  var title: String {
    T(["低", "中", "高", "很高", "最高", "Ultra", "Persistent"][Self.allCases.firstIndex(of: self) ?? 0])
  }
}

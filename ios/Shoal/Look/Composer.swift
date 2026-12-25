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
  @State private var photo: PhotosPickerItem?
  @Environment(\.look) var look
  @Environment(\.lamp) var light
  @Environment(\.dynamicTypeSize) var size
  @Environment(\.accessibilityReduceMotion) var calm
  private var open: Bool { expanded || focused || !p.paths.isEmpty || !attaching.isEmpty }
  private var attaching: [Shelf.Job] { p.m.client.shelf.jobs.filter { $0.attach != nil } }
  private var stop: Bool { p.draft.isEmpty && p.paths.isEmpty && p.talk?.canStop == true }
  var body: some View {
    VStack(spacing: 0) {
      if open {
        ScrollView(.horizontal) {
          HStack(spacing: 12) {
            Trigger(key: "boss", heading: T("总控"), rows: leaders) {
              HStack {
                if let lead = p.leader {
                  FaceIcon(face: lead.face, size: 18)
                  Text(lead.name).fontWeight(.semibold)
                }
              }
            }
            Button {
              if p.talk != nil { p.select(nil) }
              p.split = !p.divided
            } label: {
              HStack(spacing: 3) {
                DeskIcon("split", size: 14)
                Text(p.divided ? T("分工") : T("独自做"))
              }.padding(.horizontal, 5).frame(minHeight: 26).foregroundStyle(look.accent)
                .background(look.paint("on"), in: .rect(cornerRadius: 8)).frame(minHeight: 44)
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
        if !attaching.isEmpty {
          VStack(spacing: 6) { ForEach(attaching) { JobRow(shelf: p.m.client.shelf, job: $0) } }.padding(.horizontal, 8).padding(.top, 8)
        }
        if !p.paths.isEmpty {
          ScrollView(.horizontal) {
            HStack {
              ForEach(p.paths, id: \.self) { file in
                Button {
                  p.paths.removeAll { $0 == file }
                } label: {
                  HStack {
                    DeskIcon("close")
                    Text(pathName(file))
                  }.font(.footnote)
                }
              }
            }.padding(10)
          }
        }
      }
      HStack(spacing: 7) {
        if !open && canAdd { add }
        TextField(
          "", text: $p.draft,
          prompt: Text(Self.prompt(p.prompt, room: room, size)).foregroundColor(look.soft), axis: .vertical
        )
        .textFieldStyle(.plain).focused($focused).lineLimit(1...4)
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
                  Text(p.selectedModel?.name ?? T("模型"))
                  Level(effort: p.intensity)
                  DeskIcon("down", size: 12)
                }
              }
              Button {
                p.fast = !(p.fast ?? false)
              } label: {
                DeskIcon("bolt").frame(width: 44, height: 44)
              }
              .accessibilityLabel(T("快速")).foregroundStyle(p.fast == true ? look.accent : look.soft)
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
      .fileImporter(isPresented: $importing, allowedContentTypes: [.data]) { result in
        if let url = try? result.get() { p.offer(url) }
      }
      .photosPicker(isPresented: $choosing, selection: $photo, matching: .images)
      .onChange(of: photo) {
        if let photo { p.offer(photo); self.photo = nil }
      }
      .fullScreenCover(isPresented: $camera) {
        Capture { data in
          camera = false
          guard let data, p.m.demo == nil else { return }
          do {
            let url = try staging("photo.jpg")
            try data.write(to: url)
            p.offer(url, temporary: true)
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
        return rows
      }
    ) {
      DeskIcon(open ? "clip" : "plus").frame(width: size.isAccessibilitySize ? 28 : 18, height: 24)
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
  private func leaders() -> [Option] {
    (p.desk?.members ?? []).filter { $0.ready && $0.lead == true }.map { member in
      Option(member.name, "user", current: p.leader?.id == member.id) {
        if let t = p.talk, t.who != member.id { p.select(nil) }
        p.boss = member.id
        p.model = member.models.first?.id
        p.effort = member.models.first?.efforts?.first
      }
    }
  }
  private func threads() -> [Option] {
    [Option(T("新对话"), "plus") { p.select(nil) }]
      + (p.desk?.talks ?? []).filter { $0.gone == nil }.map { t in
        Option(t.title, "chat", current: p.talk?.id == t.id) { p.select(t.id) }
      }
  }
  private func models() -> [Option] {
    let rows = (p.leader?.models ?? []).map { m in
      Option(
        m.name, "skills", current: p.selectedModel?.id == m.id, face: p.leader?.face
      ) {
        p.model = m.id
        #if DEBUG && targetEnvironment(simulator)
        p.m.demo?.review(p.m)
        #endif
        p.effort = m.efforts?.first
      }
    }
    let choices = p.selectedModel?.efforts ?? []
    let children = Effort.allCases.filter { choices.contains($0) }.map { e in
      Option(e.title, "bars", current: e == p.intensity) { p.effort = e }
    }
    return children.isEmpty
      ? rows : rows + [Option(T("推理强度"), "bars", p.intensity.title, children: children)]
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
    let modes: [Permission] = [.plan, .ask, .edits, .bypass]
    let limit = modes.firstIndex(of: p.talk?.perm ?? .edits) ?? 1
    return modes.prefix(min(limit + 1, 3)).map { v in
      Option(permTitle(v), "shield", current: p.mode == v) { p.permission = v }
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

// 连上以后：电脑画面、水面触控板、底下（横屏在右侧）一组玻璃按钮。
import SwiftUI

/** 各块摆在哪儿。单独算，手势和水面用的是同一份。 */
struct LiveFrame: Equatable {
    static let bar: CGFloat = 60, strip: CGFloat = 52
    var full: CGSize, insets: EdgeInsets, side: Bool, stage: CGRect, pad: CGRect, barTop: CGFloat
    /** 鱼待在哪一段：触控板上，或者触屏模式下画面上方空着的水里。 */
    var swim: ClosedRange<CGFloat> {
        if side { return full.height * 0.1...full.height * 0.9 }
        if !pad.isNull { return stage.maxY + 40...max(stage.maxY + 60, barTop - 30) }
        let shown = min(stage.height, stage.width / ratio)
        return stage.minY...max(stage.minY + 60, stage.midY - shown / 2 - 10)
    }
    var ratio: CGFloat
    /** 键盘开着时快捷键条的下沿。 */
    var floor: CGFloat

    init(full: CGSize, insets: EdgeInsets, side: Bool, mode: ControlMode, typing: Bool, keyboard: CGFloat, ratio: CGFloat) {
        self.full = full; self.insets = insets; self.side = side; self.ratio = max(0.4, ratio)
        let bottom = max(insets.bottom - 8, 12)
        floor = typing ? full.height - max(keyboard, bottom) : full.height
        if side {
            barTop = full.height
            let right = full.width - max(insets.trailing, 12) - 60
            let low = typing ? floor - Self.strip - 6 : full.height
            stage = CGRect(x: insets.leading > 0 ? insets.leading : 12, y: 0, width: 0, height: max(80, low))
            stage.size.width = max(80, right - 10 - stage.minX)
            // 触控板模式下整个画面都是触控板
            pad = mode == .trackpad ? CGRect(x: 0, y: 0, width: right - 6, height: stage.height) : .null
        } else {
            barTop = typing ? floor - Self.strip - 6 : full.height - bottom - Self.bar
            let top = insets.top + 52
            if mode == .direct {
                stage = CGRect(x: 0, y: top, width: full.width, height: max(80, barTop - 10 - top)); pad = .null
            } else {
                let room = barTop - top
                stage = CGRect(x: 0, y: top, width: full.width, height: max(80, min(full.width / max(0.4, ratio), room * (typing ? 0.72 : 0.56))))
                pad = CGRect(x: 0, y: stage.maxY, width: full.width, height: max(0, barTop - stage.maxY))
            }
        }
    }
}

struct Live: View {
    @Environment(\.dynamicTypeSize) private var size
    @Bindable var m: AppModel
    let frame: LiveFrame
    var back: ()->Void = {}
    @State private var board = Board()
    @Environment(\.look) private var look

    private var held: Bool { m.snap.phase == .reconnecting || m.picture.held }
    var body: some View {
        let f = frame
        ZStack(alignment: .topLeading) {
            StageHost(view: m.stage, stage: f.stage, pad: f.pad, label: L(m.mode == .trackpad ? "live.pad" : "live.screen"), held: held)
            if !f.side && !held { hint }
            top
            if m.screenOpen, !m.snap.asks.isEmpty, !held { asks }
            if m.typing { strip }
            if !m.typing && !board.active { if f.side { column } else { bar } }
            if board.active {
                Color.clear.contentShape(.rect).onTapGesture { board.close() }
            }
            if board.mounted {
                Group {
                    BoardView().environment(board)
                }.padding(f.insets).padding(8).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
            }

        }
        .onChange(of: m.screenOpen) { if !m.screenOpen { board.close() } }
        .animation(.smooth(duration: 0.3), value: held)
        .animation(.smooth(duration: 0.3), value: m.snap.asks.isEmpty)
        .statusBarHidden(f.side)
        .onAppear { DispatchQueue.main.async { m.hardwareKeys() } }
    }

    // MARK: 顶上一粒

    @ViewBuilder private var top: some View {
        let f = frame, note = m.snap.frozen ? L("live.frozen") : m.flash ?? (m.dragging ? L("live.dragging") : nil), lost = m.snap.phase == .reconnecting
        // 横屏时画面要紧，没话说就不摆
        if !f.side || note != nil || lost {
            HStack(spacing: 9) {
                if lost {
                    ProgressView().controlSize(.small).tint(look.ink)
                    Text(L("state.reconnecting.title"))
                    Button { m.act(.retry) } label: { DeskIcon("refresh").fontWeight(.bold).frame(width: 40, height: 44).contentShape(.rect) }
                        .buttonStyle(.plain).accessibilityLabel(L("action.retry")).padding(.trailing, -14)
                } else if let note {
                    Text(note)
                } else {
                    Circle().fill(m.snap.link == nil ? look.soft.opacity(0.6) : look.accent).frame(width: 7, height: 7)
                    if !size.isAccessibilitySize { Text(m.snap.mac).lineLimit(1) }
                    Text(link).foregroundStyle(look.soft).monospacedDigit().lineLimit(1).fixedSize()
                }
            }
            .font(.footnote.weight(.medium)).foregroundStyle(look.ink).multilineTextAlignment(.center)
            .padding(.horizontal, 16).padding(.vertical, lost ? 0 : 5).frame(minHeight: 40)
            .pane(17, small: true)
            .frame(maxWidth: f.side ? f.stage.width - 24 : f.full.width - 32)
            .frame(width: f.side ? f.stage.width : f.full.width)
            .offset(x: f.side ? f.stage.minX : 0, y: f.side ? 12 : f.insets.top + 2)
            .accessibilityElement(children: lost ? .contain : .combine)
            .accessibilityIdentifier("status")
            .allowsHitTesting(lost)
        }
    }
    private var link: String {
        guard let l = m.snap.link else { return L("live.linking") }
        let name = L(l == .direct ? "live.direct" : "live.relay")
        return m.snap.rtt.map { name + " · \($0) ms" } ?? name
    }

    // MARK: 水面上的一句话

    @ViewBuilder private var hint: some View {
        let f = frame, blind = !m.snap.inputAllowed
        if f.pad.height > 90 || blind, !m.typing, m.snap.asks.isEmpty, blind || (!m.hintSeen && m.settings.hinted < 3) {
            Text(L(blind ? "live.permInput" : "live.padHint"))
                .font(.footnote.weight(.medium)).foregroundStyle(look.ink.opacity(blind ? 1 : 0.86)).multilineTextAlignment(.center)
                .shadow(color: Color(look.tint.bg), radius: 6).shadow(color: Color(look.tint.bg).opacity(0.8), radius: 2)
                .fixedSize(horizontal: false, vertical: true)
                .frame(width: f.full.width - 64)
                .frame(width: f.full.width, height: max(1,f.barTop - 20), alignment:.bottom)
                .allowsHitTesting(false).transition(.opacity)
        }
    }

    // MARK: 按钮

    private var bar: some View {
        GlassEffectContainer(spacing: 10) {
            HStack(spacing: 10) {
                HStack(spacing: 0) { buttons(labels: true) }.padding(.horizontal, 6).frame(height: LiveFrame.bar).pane(20, small: true)
                more.frame(width: LiveFrame.bar, height: LiveFrame.bar).pane(15,small:true)
            }
        }
        .padding(.horizontal, 16).frame(width: frame.full.width).offset(y: frame.barTop)
        .transition(.opacity)
    }
    private var column: some View {
        GlassEffectContainer(spacing: 10) {
            VStack(spacing: 10) {
                VStack(spacing: 0) { buttons(labels: false) }.padding(.vertical, 6).frame(width: 56).pane(20, small: true)
                more.frame(width: 56, height: 56).pane(15,small:true)
            }
        }
        .frame(width: 60, height: frame.full.height - 24, alignment: .bottom)
        .offset(x: frame.full.width - max(frame.insets.trailing, 12) - 60, y: 12 - max(0, frame.insets.bottom - 12) / 2)
    }
    @ViewBuilder private func buttons(labels: Bool) -> some View {
        let waiting = m.snap.talks.contains { $0.shown == .ask } || !m.snap.asks.isEmpty, working = m.snap.talks.filter { $0.shown == .work }.count
        if !Shortcuts().items(m.snap).isEmpty {
            Tool(icon: "bolt", name: T("快捷动作"), labelled: labels) { m.panel = .shortcuts }.disabled(held).accessibilityIdentifier("shortcuts")
        }
        Tool(icon: "keyboard", name: L("live.keyboard"), labelled: labels, on: m.typing) { m.toggleKeys() }.disabled(held || !m.snap.inputAllowed).accessibilityIdentifier("keyboard")
        Tool(icon: m.mode == .trackpad ? "pad" : "bend", name: L(m.mode == .trackpad ? "live.trackpad" : "live.touch"), hint: L(m.mode == .trackpad ? "live.toTouch" : "live.toTrackpad"), labelled: labels) { m.toggleMode() }.accessibilityIdentifier("mode")
        if m.snap.displays.count > 1 {
            Tool(icon: "display", name: L("live.display"), labelled: labels) { m.nextDisplay() }.accessibilityIdentifier("display")
        }
        Tool(icon: "chat", name: T("对话"), labelled: labels, dot: waiting, count: working) { back() }
            .accessibilityValue(Progress.summary(m.snap.talks)).accessibilityIdentifier("chat")
    }
    private var more: some View {
        Button {
            board.heading = m.snap.mac + " · " + link
            board.open("more", actions)
        } label: {
            DeskIcon("more").foregroundStyle(look.ink).frame(width: 56, height: 56)
        }.accessibilityLabel(L("live.more")).accessibilityIdentifier("more")
    }
    private var actions: [Option] {
        var rows = [Option]()
        if m.snap.can.contains(.windows) {
            rows.append(Option(T("窗口"), "windows") { m.panel = .windows })
        }
        if m.zoom > 1.02 { rows.append(Option(L("live.resetZoom"), "shrink") { m.engine.resetZoom() }) }
        if m.snap.displays.count > 1 {
            rows.append(Option(L("live.displays"), "display", children: m.snap.displays.map { d in
                Option(d.name, "display", current: m.snap.display == d.id) { m.show(d) }
            }))
        }
        if !m.snap.can.contains(.point) {
            rows.append(Option(L("live.quality"), "bars", children: [Quality.sharp, .smooth].map { q in
                Option(L(q == .sharp ? "live.sharp" : "live.smooth"), "bars", current: m.settings.quality == q) { m.use(q) }
            }))
        }
        rows.append(Option(L("live.gestures"), "pad") { m.panel = .guide })
        rows.append(Option(L("settings.title"), "gear") { m.panel = .settings })
        rows.append(Option(T("断开连接"), "leave") { m.leave() })
        return rows
    }

    // MARK: 键盘

    private var strip: some View {
        VStack(spacing: 8) {
            HStack {
                if !m.composing.isEmpty {
                    Text(m.composing).font(.body.weight(.medium)).foregroundStyle(look.ink).lineLimit(1).truncationMode(.head)
                        .padding(.horizontal, 14).frame(minHeight: 36).pane(17, small: true).accessibilityHidden(true)
                }
                Spacer(minLength: 0)
                if !m.snap.asks.isEmpty {
                    Button { m.closeKeys() } label: {
                        HStack(spacing: 7) { Circle().fill(Color.waiting).frame(width: 8, height: 8); Text(L("ask.peek", m.snap.asks.count)) }
                            .font(.footnote.weight(.semibold)).foregroundStyle(look.ink).padding(.horizontal, 14).frame(minHeight: 44).contentShape(.capsule)
                    }.buttonStyle(.plain).pane(12,small:true).accessibilityIdentifier("peek")
                }
            }.padding(.horizontal, 12)
            KeyStrip(m: m)
        }
        .frame(width: frame.side ? frame.full.width - max(frame.insets.trailing, 12) - max(frame.insets.leading, 0) : frame.full.width)
        .frame(height: frame.floor - 6, alignment: .bottom)
        .offset(x: frame.side ? frame.insets.leading : 0)
        .transition(.opacity)
    }

    // MARK: 待确认和横屏的进度

    @ViewBuilder private var asks: some View {
        let f = frame
        if !m.typing, !(f.side && m.progressOpen) {
            if f.side {
                let w = min(400, f.stage.width * 0.62)
                AskDeck(m: m, room: f.full.height - 24).frame(width: w)
                    .frame(height: f.full.height - 12, alignment: .bottom).offset(x: f.stage.maxX - w)
            } else {
                AskDeck(m: m, room: f.barTop - f.insets.top - (size.isAccessibilitySize ? 96 : 62)).frame(width: f.full.width - 24)
                    .frame(height: f.barTop - 10, alignment: .bottom).offset(x: 12)
            }
        }
    }

}

/** 底栏里的一格。 */
private struct Tool: View {
    let icon: String, name: String
    var hint = "", labelled = true, on = false, dot = false, count = 0
    let run: () -> Void
    @Environment(\.look) private var look
    @Environment(\.isEnabled) private var enabled
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        Button(action: run) {
            VStack(spacing: 3) {
                DeskIcon(icon).font(.system(size: labelled ? 18 : 19, weight: .semibold)).frame(height: 22)
                    .overlay(alignment: .topTrailing) {
                        if dot { Circle().fill(Color.waiting).stroke(look.night ? .black.opacity(0.5) : .black.opacity(0.55), lineWidth: 1).frame(width: 10, height: 10).offset(x: 8, y: -4) }
                        else if count > 0 && !size.isAccessibilitySize { Text(String(count)).font(.caption2.bold()).foregroundStyle(look.onMain).frame(minWidth: 16, minHeight: 16).background(look.main, in: .capsule).offset(x: 12, y: -6) }
                    }
                if labelled && !size.isAccessibilitySize {
                    ViewThatFits { Text(name).font(.footnote.weight(.medium)).fixedSize(); Color.clear.frame(height: 0) }
                }
            }
            .foregroundStyle(on ? look.onMain : look.ink).opacity(enabled ? 1 : 0.4)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background { if on { Selection() } }
            .contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityLabel(name).accessibilityHint(hint)
        .accessibilityShowsLargeContentViewer { HStack { DeskIcon(icon); Text(name) } }
    }
}

/** 系统键盘上面那一条：电脑才有的键。 */
struct KeyStrip: View {
    @ScaledMetric(relativeTo:.callout) private var capHeight: CGFloat = 24
    let m: AppModel
    @Environment(\.look) private var look
    var body: some View {
        GlassEffectContainer(spacing: 8) {
            HStack(spacing: 8) {
                ScrollView(.horizontal) {
                    HStack(spacing: 4) {
                        cap("esc", L("keys.esc")) { m.keys.key("Escape") }
                        cap("tab", L("keys.tab")) { m.keys.key("Tab") }
                        mod(.cmd, "⌘", "Command"); mod(.alt, "⌥", "Option"); mod(.ctrl, "⌃", "Control"); mod(.shift, "⇧", "Shift")
                        arrow("ArrowLeft", "left", "keys.left"); arrow("ArrowDown", "down", "keys.down"); arrow("ArrowUp", "up", "keys.up"); arrow("ArrowRight", "right", "keys.right")
                        cap(L("keys.copy")) { m.keys.key("c", [.cmd]) }
                        cap(L("keys.paste")) { m.keys.key("v", [.cmd]) }
                        cap(L("keys.undo")) { m.keys.key("z", [.cmd]) }
                        cap(L("keys.spaceShort"), L("keys.space")) { m.keys.key("Space", [.cmd]) }
                    }.padding(.horizontal, 5)
                }
                .scrollIndicators(.hidden).frame(height:max(LiveFrame.strip,capHeight+12)).clipShape(.rect(cornerRadius:20)).pane(20, small: true)
                Button { m.closeKeys() } label: { DeskIcon("down").font(.system(size: 18, weight: .semibold)).foregroundStyle(look.ink).frame(width: LiveFrame.strip, height: LiveFrame.strip).contentShape(.circle) }
                    .buttonStyle(.plain).pane(15,small:true).accessibilityLabel(L("keys.hide")).accessibilityIdentifier("hidekeys")
            }
        }
        .padding(.horizontal, 10)
    }
    private func cap(_ text: String, _ voice: String? = nil, _ run: @escaping () -> Void) -> some View {
        Button { run(); m.feel.select() } label: { Text(text).font(.callout.weight(.medium)).fixedSize().foregroundStyle(look.ink).padding(.horizontal, 12).frame(minWidth: 44, minHeight: 44).contentShape(.capsule) }
            .buttonStyle(KeyPress()).accessibilityLabel(voice ?? text)
    }
    private func arrow(_ key: String, _ icon: String, _ voice: String) -> some View {
        Button { m.keys.key(key); m.feel.select() } label: { DeskIcon(icon).font(.callout.weight(.semibold)).foregroundStyle(look.ink).frame(width: 44, height: 44).contentShape(.capsule) }
            .buttonStyle(KeyPress()).buttonRepeatBehavior(.enabled).accessibilityLabel(L(voice))
    }
    private func mod(_ k: Mod, _ sign: String, _ voice: String) -> some View {
        // 看一眼 modsTick，按键状态变了才会重画
        let s = m.modsTick >= 0 ? m.keys.state(k) : .off
        return Button { m.keys.tap(k); m.feel.select() } label: {
            Text(sign).font(.title3.weight(.medium)).foregroundStyle(s == .off ? look.ink : look.onMain).frame(width: 44, height: 40)
                .background { if s != .off { Selection() } }
                .overlay(alignment: .bottom) { if s == .locked { Capsule().fill(look.onMain).frame(width: 14, height: 2.5).padding(.bottom, 5) } }
                .frame(minHeight: 44).contentShape(.capsule)
        }
        .buttonStyle(.plain).accessibilityLabel(voice).accessibilityValue(L(s == .off ? "keys.off" : s == .once ? "keys.once" : "keys.locked"))
    }
    private struct KeyPress: ButtonStyle {
        @Environment(\.look) private var look
        func makeBody(configuration c: Configuration) -> some View { c.label.background { if c.isPressed { RoundedRectangle(cornerRadius: 10).fill(look.fill) } } }
    }
}

private struct WindowTile: View {
    let m: AppModel, item: DeskWindow, current: Bool
    @Environment(\.look) private var look
    @State private var visible = false
    @State private var image: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Color.clear.aspectRatio(1.6, contentMode: .fit)
                .background(look.paint("sunk"))
                .overlay {
                    if let image { Image(uiImage: image).resizable().scaledToFit() }
                    else { DeskIcon("windows") }
                }.clipShape(.rect(cornerRadius: 12))
                .overlay(alignment: .bottomLeading) {
                    if current {
                        Text(T("正在看")).font(.caption.bold()).padding(6)
                            .background(look.paint("thick"), in: .rect(cornerRadius: 8)).padding(5)
                    }
                }
            Text(item.app).font(.headline)
            if !item.title.isEmpty { Text(item.title).font(.footnote).foregroundStyle(look.soft) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .onScrollVisibilityChange(threshold: 0.01) { visible = $0 }
        .task(id: visible) {
            guard visible, image == nil else { return }
            if m.demo != nil {
                image = DemoDesk.preview(item.id)
                return
            }
            // 快速掠过的格子不发请求，离页后丢弃已在途的回复。
            try? await Task.sleep(for: .milliseconds(85))
            guard !Task.isCancelled,
                  let reply = try? await m.client.desk.call(Methods.thumb, .init(id: item.id)),
                  !Task.isCancelled, let raw = reply.image, let data = Data(base64Encoded: raw) else { return }
            image = UIImage(data: data)
        }
    }
}

struct WindowsPage: View {
    let m: AppModel, size: CGSize
    @Environment(\.look) private var look
    @Environment(\.dynamicTypeSize) private var type
    @State private var list: [DeskWindow]?
    @State private var busy = false
    @State private var error = false
    private var current: Int? { m.demo == nil ? m.client.desk.window?.id : m.demo?.viewed }
    private var fit: some View {
        Toggle(T("排成竖屏"), isOn: Bindable(m.settings).fitWindow)
            .fixedSize(horizontal: !type.isAccessibilitySize, vertical: true)
            .accessibilityIdentifier("fitWindow")
    }
    var body: some View {
        VStack(spacing: 12) {
            HStack {
                if !type.isAccessibilitySize { Headline(text: T("窗口")) }
                Spacer()
                if !type.isAccessibilitySize { fit }
                Button(T("完成")) { m.panel = nil }.font(.headline).fixedSize().frame(minHeight: 44)
                    .disabled(busy).accessibilityIdentifier("done")
            }
            ScrollView {
                if type.isAccessibilitySize {
                    Headline(text: T("窗口")).frame(maxWidth: .infinity, alignment: .leading)
                    fit
                }
                if current != nil { MoreButton("回整块屏幕","display") { select(nil) } }
                if let list {
                    if list.isEmpty { Text(T("没有可看的窗口")).foregroundStyle(look.soft) }
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .topLeading),
                                             count: type.isAccessibilitySize ? 1 : 2), spacing: 18) {
                        ForEach(list, id: \.id) { item in
                            Button { select(item.id) } label: {
                                WindowTile(m: m, item: item, current: current == item.id)
                            }.accessibilityIdentifier("window.\(item.id)")
                        }
                    }
                } else if !error { ProgressView() }
            }.disabled(busy)
        }
        .padding(.horizontal, 20).padding(.top, 59)
        .toggleStyle(SwitchStyle()).foregroundStyle(look.ink).buttonStyle(DeskPress())
        .alert(T("电脑没有完成操作"), isPresented: $error) {
            Button(T("完成")) { if list == nil { m.panel = nil } }
        }
        .task {
            if let demo = m.demo { list = demo.windows; return }
            do { list = try await m.client.desk.call(Methods.windows, Empty()).list }
            catch { if !Task.isCancelled { self.error = true } }
        }
    }

    private func select(_ id: Int?) {
        guard !busy else { return }
        busy = true
        let fit = m.settings.fitWindow
        Task {
            defer { busy = false }
            do {
                var fitted: Methods.Size?
                if let demo = m.demo {
                    demo.viewed = id
                    let fitted = fit && id != nil
                    if let image = DemoDesk.preview(id ?? 1, fitted: fitted ? size : nil).cgImage { m.picture.demo(image) }
                    var snap = m.snap
                    snap.screen = fitted
                        ? CGSize(width: min(size.width, size.height), height: max(size.width, size.height))
                        : CGSize(width: 1440, height: 900)
                    m.changed(snap)
                } else if let id {
                    if fit {
                        fitted = try await m.client.desk.call(Methods.fit, .init(id: id, w: min(size.width, size.height).rounded(), h: max(size.width, size.height).rounded()))
                    } else {
                        _ = try await m.client.desk.call(Methods.focus, .init(id: id))
                    }
                } else {
                    _ = try await m.client.desk.call(Methods.back, Empty())
                }
                guard m.panel == .windows else { return }
                m.panel = nil
                if let fitted { m.say("\(Int(fitted.w)) × \(Int(fitted.h))") }
            } catch { self.error = true }
        }
    }
}

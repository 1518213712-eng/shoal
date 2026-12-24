// 扫码和粘贴网址。
@preconcurrency import AVFoundation
import SwiftUI

struct Scan: View {
    let m: AppModel
    var top: CGFloat = 0
    @State private var eye = Eye()
    @State private var torch = false
    @Environment(\.look) private var look
    var body: some View {
        GeometryReader { g in
            let side = g.size.width > g.size.height, hole = min(side ? g.size.height * 0.62 : g.size.width - 88, 300)
            let mid = CGPoint(x: side ? g.size.width * 0.32 : g.size.width / 2, y: side ? g.size.height * 0.54 : g.size.height * 0.4)
            ZStack {
                Color.black
                if m.demo != nil { MockRoom(); MockQR().frame(width: hole * 0.66, height: hole * 0.66).position(mid) } else if eye.state == .on { CameraView(session: eye.session) }
                if ready {
                    Canvas { c, size in
                        var p = Path(CGRect(origin: .zero, size: size))
                        p.addRoundedRect(in: CGRect(x: mid.x - hole / 2, y: mid.y - hole / 2, width: hole, height: hole), cornerSize: CGSize(width: 24, height: 24))
                        c.fill(p, with: .color(.black.opacity(0.55)), style: FillStyle(eoFill: true))
                    }.allowsHitTesting(false)
                    RoundedRectangle(cornerRadius: 24).strokeBorder(look.accent, lineWidth: 2).frame(width: hole, height: hole).position(mid).accessibilityHidden(true)
                }
                let start = ready && !side ? mid.y + hole / 2 + 12 : 92
                let room = max(1,g.size.height-start-32)
                ScrollView {
                    words.fixedSize(horizontal:false,vertical:true)
                        .frame(maxWidth:.infinity,minHeight:room)
                }
                .scrollBounceBehavior(.basedOnSize)
                .frame(width: side ? g.size.width * 0.42 : g.size.width - 48,height:room)
                .position(x: side ? g.size.width * 0.75 : g.size.width / 2, y:start+room/2)
            }
            .mask {
                let edge = top > 0 && !side ? min(mid.y - hole / 2, top + 92) / g.size.height : 0
                LinearGradient(stops: [
                    .init(color: .clear, location: edge * 0.54),
                    .init(color: .black, location: max(0.001, edge)),
                ], startPoint: .top, endPoint: .bottom)
            }
        }
        .ignoresSafeArea()
        .overlay(alignment: .top) {
            HStack {
                RoundButton(icon: "close", label: L("common.close")) { m.panel = nil }
                Spacer()
                if eye.hasTorch || m.demo != nil {
                    RoundButton(icon: "bolt", label: L(torch ? "scan.torchOff" : "scan.torchOn")) { torch.toggle(); eye.torch(torch) }
                }
            }.padding(.horizontal, 20).padding(.top, top + 6)
                .environment(\.look, look)
        }
        // 取景框上的字永远压在黑底上
        .environment(\.colorScheme, .dark).environment(\.look, Look(hue: look.hue, night: true))
        .onAppear { if m.demo == nil { eye.found = { m.take($0) }; eye.start() } }
        .onDisappear { eye.stop(); if m.panel == nil { m.linkError = nil } }
    }
    private var ready: Bool { m.demo != nil || eye.state == .on }
    private var words: some View {
        VStack(spacing: 14) {
            Text(ready ? L("scan.title") : eye.state == .denied ? L("scan.denied") : eye.state == .none ? L("scan.none") : " ").font(.title2.weight(.semibold))
            Text(m.linkError ?? (ready ? L("scan.hint") : eye.state == .denied ? L("scan.deniedDesc") : eye.state == .none ? L("scan.noneDesc") : " ")).font(.body).foregroundStyle(.white.opacity(0.86))
            VStack(spacing: 10) {
                if eye.state == .denied { WideButton(title: L("scan.openSettings")) { if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) } } }
                WideButton(title: L("home.paste"), icon: "copy", main: false) { m.linkError = nil; m.panel = nil; DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { m.panel = .paste } }
            }.frame(maxWidth: 280).padding(.top, 10)
        }
        .foregroundStyle(.white).multilineTextAlignment(.center)
        .onChange(of: m.linkError) { if let e = m.linkError { UIAccessibility.post(notification: .announcement, argument: e) } }
    }
}

@MainActor @Observable private final class Eye: NSObject, AVCaptureMetadataOutputObjectsDelegate {
    enum State { case idle, on, denied, none }
    private(set) var state = State.idle
    private(set) var hasTorch = false
    @ObservationIgnored let session = AVCaptureSession()
    @ObservationIgnored var found: (String) -> Bool = { _ in false }
    @ObservationIgnored private var device: AVCaptureDevice?
    @ObservationIgnored private var last = ""
    @ObservationIgnored private var lastAt = Date.distantPast
    @ObservationIgnored private let queue = DispatchQueue(label: "shoal.camera")

    func start() {
        Task {
            guard let d = AVCaptureDevice.default(for: .video) else { state = .none; return }
            guard await AVCaptureDevice.requestAccess(for: .video) else { state = .denied; return }
            guard let input = try? AVCaptureDeviceInput(device: d), session.canAddInput(input) else { state = .none; return }
            let out = AVCaptureMetadataOutput()
            session.beginConfiguration()
            session.addInput(input)
            if session.canAddOutput(out) { session.addOutput(out); out.setMetadataObjectsDelegate(self, queue: .main); out.metadataObjectTypes = [.qr] }
            session.commitConfiguration()
            device = d; hasTorch = d.hasTorch
            let s = session
            queue.async { s.startRunning() }
            state = .on
        }
    }
    func stop() { let s = session; queue.async { if s.isRunning { s.stopRunning() } } }
    func torch(_ on: Bool) {
        guard let d = device, (try? d.lockForConfiguration()) != nil else { return }
        d.torchMode = on ? .on : .off
        d.unlockForConfiguration()
    }
    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard let s = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue else { return }
        MainActor.assumeIsolated {
            // 同一个码一直在镜头里：不行就隔一会儿再说，不刷屏
            guard s != last || Date().timeIntervalSince(lastAt) > 3 else { return }
            last = s; lastAt = Date()
            if found(s) { stop() }
        }
    }
}
private struct CameraView: UIViewRepresentable {
    let session: AVCaptureSession
    final class V: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
        override func layoutSubviews() {
            super.layoutSubviews()
            let angle: CGFloat = switch window?.windowScene?.effectiveGeometry.interfaceOrientation { case .landscapeRight: 0; case .landscapeLeft: 180; default: 90 }
            if let c = preview.connection, c.isVideoRotationAngleSupported(angle) { c.videoRotationAngle = angle }
        }
    }
    func makeUIView(context: Context) -> V { let v = V(); v.preview.session = session; v.preview.videoGravity = .resizeAspectFill; return v }
    func updateUIView(_ v: V, context: Context) {}
}
/** 演示时镜头里的样子：一块亮着的屏幕。 */
private struct MockRoom: View {
    @State private var desk = DemoDesk.draw(Bundle.main.preferredLocalizations.first?.hasPrefix("zh") != true)
    var body: some View {
        GeometryReader { g in
            Image(decorative: desk, scale: 2).resizable().scaledToFill().frame(width: g.size.width, height: g.size.height).blur(radius: 14).brightness(-0.08).clipped()
        }.accessibilityHidden(true)
    }
}
/** 演示时的假二维码：看着像，扫不出东西。 */
private struct MockQR: View {
    var body: some View {
        Canvas { c, size in
            let n = 25, u = size.width / CGFloat(n)
            var seed: UInt32 = 20251
            func eye(_ x: Int, _ y: Int) -> Bool? {
                for (ox, oy) in [(0, 0), (n - 7, 0), (0, n - 7)] where x >= ox - 1 && x <= ox + 7 && y >= oy - 1 && y <= oy + 7 {
                    let a = max(abs(x - ox - 3), abs(y - oy - 3))
                    return a == 3 || a <= 1
                }
                return nil
            }
            for y in 0..<n { for x in 0..<n {
                seed = seed &* 1664525 &+ 1013904223
                if eye(x, y) ?? (seed >> 24 & 1 == 1) { c.fill(Path(CGRect(x: CGFloat(x) * u, y: CGFloat(y) * u, width: u + 0.3, height: u + 0.3)), with: .color(Color(0x0a1230))) }
            } }
        }.padding(16).background(.white, in: .rect(cornerRadius: 14)).padding(-16).accessibilityHidden(true)
    }
}

struct Paste: View {
    let m: AppModel
    @State private var text = ""
    @FocusState private var typing: Bool
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.look) private var look
    var body: some View {
        PageBody(title: L("paste.title"), done: { m.panel = nil }) {
                    Text(L("paste.desc")).font(.body).foregroundStyle(look.soft)
                    let input = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 10))
                    input {
                        TextField("", text: $text, prompt: Text("https://"), axis: .vertical).lineLimit(1...4).font(.system(.body, design: .monospaced))
                            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().focused($typing).submitLabel(.go)
                            .accessibilityLabel(L("paste.title")).accessibilityIdentifier("url")
                        // 系统自己的粘贴按钮：不弹「允许粘贴吗」
                        PasteButton(payloadType: String.self) { s in Task { @MainActor in text = s.first ?? text; m.linkError = nil } }.labelStyle(.titleOnly).buttonStyle(DeskPress()).tint(look.accent)
                    }.padding(.leading, 16).padding(8).background(look.fill, in: .rect(cornerRadius: 22))
                    if let e = m.linkError { Text(e).font(.footnote.weight(.medium)).foregroundStyle(look.ink).accessibilityIdentifier("linkerror") }
                    WideButton(title: L("paste.connect")) { m.take(text) }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityIdentifier("connect")
        }
        .onChange(of: text) { if text.contains("\n") { text = text.replacingOccurrences(of: "\n", with: ""); m.take(text) } }
        .onAppear { if m.demo == nil { typing = true } }

    }
}

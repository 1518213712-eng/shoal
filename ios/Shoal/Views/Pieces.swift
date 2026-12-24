// 各页共用的小件：字、图标、按钮、水色。
import SwiftUI
import UIKit

struct Look: Equatable {
    var hue = Hue.abyss, night = true
    var tint: Tint { .of(hue, night: night) }
    var accent: Color { Color(tint.accent) }
    /** 浮在水上的字。 */
    var ink: Color { paint("ink") }
    var soft: Color { paint("soft") }
    /** 屏上最要紧的那个按钮：夜里纯白，白天用水色里最深的那个。 */
    var main: Color { night ? .white : accent }
    var onMain: Color { night ? Color(0x050918) : .white }
    var fill: Color { night ? .white.opacity(0.14) : accent.opacity(0.1) }
}
extension EnvironmentValues {
    @Entry var look = Look()
}

struct Headline: View {
    let text: String
    @Environment(\.look) private var look
    var body: some View {
        Text(text).font(.title.weight(.semibold)).foregroundStyle(look.ink)
            .fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
    }
}

struct FaceIcon: View {
    let face: String
    var size: CGFloat = 22
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let f = Face.of(face)
        Image("face-\(f.key)").resizable().scaledToFit().frame(width: size, height: size)
            .modifier(Flip(on: f.invert && scheme == .dark))
            .accessibilityHidden(true)
    }
    private struct Flip: ViewModifier { let on: Bool; func body(content: Content) -> some View { if on { content.colorInvert() } else { content } } }
}

/** 整行宽的大按钮，用系统的玻璃。 */
struct WideButton: View {
    let title: String
    var icon: String?
    var main = true
    let run: () -> Void
    @Environment(\.look) private var look
    var body: some View {
        let label = HStack(spacing: 9) {
            if let icon { DeskIcon(icon).imageScale(.medium) }
            Text(title).lineLimit(nil).fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.center)
        }
        .font(.headline).frame(maxWidth: .infinity, minHeight: 34)
        Button(action:run) {
            label.padding(8).foregroundStyle(main ? Color(look.tint.on):look.ink)
                .background(main ? look.accent:look.fill,in:.rect(cornerRadius:12))
        }.buttonStyle(DeskPress())
    }
}
struct RoundButton: View {
    let icon: String, label: String
    let run: () -> Void
    @Environment(\.look) private var look
    var body: some View {
        Button(action: run) { DeskIcon(icon).font(.system(size: 18, weight: .semibold)).foregroundStyle(look.ink).frame(width:44,height:44).pane(10,small:true) }
            .buttonStyle(DeskPress()).accessibilityLabel(label)
    }
}

/** 按下、滑走、抬起都要知道，系统的按钮只给最后一下。批准卡片上的按钮用它。
 不用 UIControl：滚动视图不肯从它手里抢手指，按在选项上就滚不动了。 */
struct PressPad: UIViewRepresentable {
    var down: () -> Void, up: () -> Void, cancel: () -> Void
    var pressed: (Bool) -> Void = { _ in }
    func makeUIView(context: Context) -> Pad { Pad() }
    func updateUIView(_ v: Pad, context: Context) { v.pad = self }
    final class Pad: UIView {
        var pad: PressPad?
        private var from = CGPoint.zero, dead = true
        init() { super.init(frame: .zero); isExclusiveTouch = true; isAccessibilityElement = false }
        required init?(coder: NSCoder) { fatalError() }
        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
            guard let t = touches.first else { return }
            from = t.location(in: window); dead = false
            pad?.down(); pad?.pressed(true)
        }
        override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
            guard let p = touches.first?.location(in: window) else { return }
            if hypot(p.x - from.x, p.y - from.y) > 9 { kill() }
        }
        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
            pad?.pressed(false)
            if !dead { dead = true; pad?.up() }
        }
        override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { kill() }
        private func kill() { guard !dead else { return }; dead = true; pad?.pressed(false); pad?.cancel() }
    }
}

/** 命令里藏着的看不见的字（改方向的、零宽的）要露出来，不然看到的和真执行的不是一回事。连字符后面不许断行。 */
func plain(_ s: String, code: Bool) -> String {
    var out = ""
    for u in s.unicodeScalars {
        let hidden = (0x200b...0x200f).contains(u.value) || (0x202a...0x202e).contains(u.value) || (0x2060...0x2069).contains(u.value) || u.value == 0xfeff || (u.value < 32 && u.value != 10 && u.value != 9) || u.value == 0x7f
        // 表情里的连接符是正常的
        if hidden, code || u.value != 0x200d { out += "⟨U+" + String(u.value, radix: 16, uppercase: true) + "⟩"; continue }
        out.unicodeScalars.append(u)
        if code, u == "-" { out += "\u{2060}" }
    }
    return out
}

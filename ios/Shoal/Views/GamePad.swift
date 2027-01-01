import SwiftUI

struct GamePad: UIViewRepresentable {
    static let height: CGFloat = 156
    let m: AppModel, frame: LiveFrame, look: Look

    func makeUIView(context: Context) -> GamePadView {
        let pad = GamePadView(game: m.game)
        pad.select = { [weak m] in m?.switchDirections() }
        pad.feedback = { [weak m] in m?.feel.tap(.left, held: false) }
        return pad
    }
    func updateUIView(_ pad: GamePadView, context: Context) {
        pad.arrange(frame, arrows: m.settings.gameArrows, look: look)
    }
}

private final class KeyCap: UILabel {
    var area = CGRect.zero
    var codes: [String] = []
    var activate: () -> Void = {}
    override func accessibilityActivate() -> Bool { activate(); return true }
}

final class GamePadView: UIView {
    let game: GameKeys
    var select: () -> Void = {}, feedback: () -> Void = {}
    private let caps = (0..<16).map { _ in KeyCap() }
    private var look = Look()
    private var side = false

    init(game: GameKeys) {
        self.game = game
        super.init(frame: .zero)
        isMultipleTouchEnabled = true
        for (i, cap) in caps.enumerated() {
            cap.textAlignment = .center
            cap.layer.cornerCurve = .continuous
            cap.layer.masksToBounds = true
            cap.isAccessibilityElement = i != 4
            cap.accessibilityTraits = .button
            cap.activate = { [weak self] in
                self?.start(.voice, i)
                self?.game.end(.voice)
            }
            addSubview(cap)
        }
        game.changed = { [weak self] in self?.paint() }
    }
    required init?(coder: NSCoder) { fatalError() }

    func arrange(_ f: LiveFrame, arrows: Bool, look: Look) {
        self.look = look
        side = f.side
        let size: CGFloat = side ? 56 : min(52, max(48, floor((f.full.width - 24) / 7)))
        let bottom = side ? f.full.height - max(f.insets.bottom, 12) - 6 : f.barTop - 10
        let left = side ? f.stage.minX + 8 : max(6, (f.full.width - 7 * size - 12) / 2)
        let right = (side ? f.stage.maxX - 8 : f.full.width - left) - size * 4
        let top = bottom - 3 * size
        let actions = ["KeyQ", "KeyE", "KeyR", "KeyF", "ShiftLeft", "Space"]
        let names = ["Q", "E", "R", "F", "Shift", L("game.space")]
        let symbols = ["ArrowUp": "↑", "ArrowDown": "↓", "ArrowLeft": "←", "ArrowRight": "→"]
        for (i, cap) in caps.enumerated() {
            var label: String
            if i < 9 {
                cap.frame = CGRect(x: left + CGFloat(i % 3) * size, y: top + CGFloat(i / 3) * size, width: size, height: size)
                cap.codes = GameKeys.direction(i, arrows: arrows)
                cap.text = cap.codes.count == 1 ? (symbols[cap.codes[0]] ?? String(cap.codes[0].suffix(1))) : i == 4 ? "" : "•"
                label = cap.codes.map { $0.hasPrefix("Arrow") ? L("game." + $0.dropFirst(5).lowercased()) : String($0.suffix(1)) }.joined(separator: " + ")
                cap.accessibilityIdentifier = "direction.\(i)"
            } else if i < 15 {
                let j = i - 9
                let width = j < 4 ? size : size * 2
                cap.frame = CGRect(x: right + width * CGFloat(j % 4), y: top + size * CGFloat(1 + j / 4), width: width, height: size)
                cap.codes = [actions[j]]
                label = names[j]
                cap.text = label
                cap.accessibilityIdentifier = actions[j]
            } else {
                cap.frame = CGRect(x: right + 2 * size, y: top + (side ? 4 : 0), width: 2 * size, height: side ? size - 8 : size)
                label = arrows ? "WASD" : L("game.arrows")
                cap.text = arrows ? "WASD" : "↑ ← ↓ →"
                cap.accessibilityIdentifier = arrows ? "wasd" : "arrows"
            }
            // 视觉上留出缝隙，触摸区仍然无缝相接。
            cap.area = cap.frame
            cap.frame = cap.area.insetBy(dx: 2, dy: 2)
            cap.accessibilityLabel = label
            cap.font = .systemFont(ofSize: i == 15 ? 15 : i >= 13 ? 16 : 19, weight: .semibold)
        }
        paint()
    }

    private func paint() {
        let held = game.held
        let base = UIColor(Color(look.tint.panel)).withAlphaComponent(side ? 0.82 : 1)
        for (i, cap) in caps.enumerated() {
            let on = !cap.codes.isEmpty && held.isSuperset(of: cap.codes)
            let dot = i < 9 && cap.codes.count != 1
            let clear = dot
            cap.textColor = UIColor(on && !dot ? Color(look.tint.on) : look.ink)
            cap.backgroundColor = clear ? .clear : on ? UIColor(look.accent) : base
            cap.layer.cornerRadius = i == 15 ? 22 : 14
            cap.layer.borderWidth = clear ? 0 : 1
            cap.layer.borderColor = UIColor(look.ink).withAlphaComponent(0.16).cgColor
            cap.accessibilityTraits = on ? [.button, .selected] : .button
            cap.alpha = dot && !on ? 0.65 : 1
        }
    }

    private func index(_ point: CGPoint) -> Int? { caps.firstIndex { $0.area.contains(point) } }

    // 空白处交给底下的 StageView。两边按着的手指不计入画面上的拖动、缩放。
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { index(point) != nil }

    private func start(_ source: GameKeys.Source, _ i: Int) {
        if i == 15 {
            select()
        } else {
            game.update(source, caps[i].codes)
            if !caps[i].codes.isEmpty { feedback() }
        }
    }
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        for t in touches {
            if let i = index(t.location(in: self)) { start(.touch(ObjectIdentifier(t)), i) }
        }
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        for t in touches {
            let codes = index(t.location(in: self)).map { caps[$0].codes } ?? []
            let before = game.held
            game.move(.touch(ObjectIdentifier(t)), codes)
            if !game.held.isSubset(of: before) { feedback() }
        }
    }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        for t in touches { game.end(.touch(ObjectIdentifier(t))) }
    }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { game.releaseAll() }
    override func didMoveToWindow() { if window == nil { game.releaseAll() } }
}

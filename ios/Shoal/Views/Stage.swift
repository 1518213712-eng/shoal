// 控制区：电脑画面、手指、看不见的输入框。铺在水上面、按钮下面。
import SwiftUI
import UIKit

final class StageView: UIView {
    let engine: GestureEngine
    let keys: KeyField
    private let picture: PictureView
    private let clip = UIView()
    private let ring = UIView()
    private let cursor = UIImageView()
    private var position: CGPoint?, shape = PointerShape.arrow
    func showCursor(_ p: CGPoint?, _ kind: PointerShape) {
        position = p
        cursor.isHidden = p == nil
        guard p != nil else { return }
        if shape != kind || cursor.image == nil {
            shape = kind
            cursor.image = Self.pointerImage(kind)
            cursor.layer.shadowColor = kind == .hand ? UIColor.black.cgColor : UIColor.white.cgColor
        }
        placeCursor()
    }
    private static func pointerImage(_ kind: PointerShape) -> UIImage {
        let p = UIBezierPath()
        func move(_ x:CGFloat,_ y:CGFloat) { p.move(to:CGPoint(x:x,y:y)) }
        func line(_ x:CGFloat,_ y:CGFloat) { p.addLine(to:CGPoint(x:x,y:y)) }
        func curve(_ u:CGFloat,_ v:CGFloat,_ x:CGFloat,_ y:CGFloat) {
            p.addQuadCurve(to:CGPoint(x:x,y:y),controlPoint:CGPoint(x:u,y:v))
        }
        switch kind {
        case .arrow:
            move(1,1); line(19,14); line(11,14); line(15,22); line(11,24); line(7,16); line(1,22); p.close()
        case .hand:
            move(7,13); line(7,3); curve(9,-1,11,3); line(11,9); curve(13,6,15,10)
            curve(18,8,19,11); curve(23,10,22,15); line(20,23); line(9,23); line(2,14); curve(2,10,7,13); p.close()
        case .text:
            move(7,2); line(17,2); move(12,2); line(12,22); move(7,22); line(17,22); move(9,12); line(15,12)
        }
        return UIGraphicsImageRenderer(bounds:CGRect(x:-2,y:-2,width:28,height:29)).image { _ in
            p.lineJoinStyle = .round
            if kind != .text { (kind == .arrow ? UIColor.black : .white).setFill(); p.fill() }
            UIColor.white.setStroke(); p.lineWidth = 3.5; p.stroke()
            UIColor.black.setStroke(); p.lineWidth = 1.6; p.stroke()
        }
    }
    private func placeCursor() {
        guard let p = position else { return }
        let rect = engine.surface, x = shape == .arrow ? 0.04 : shape == .hand ? 0.37 : 0.5
        let y = shape == .arrow ? 0.04 : shape == .hand ? 0.06 : 0.48
        let scale = engine.zoom
        cursor.frame = CGRect(x:rect.minX-clip.frame.minX+p.x*rect.width-(20*x+2*20/24)*scale,
                              y:rect.minY-clip.frame.minY+p.y*rect.height-(21*y+2*21/25)*scale,
                              width:28*20/24*scale,height:29*21/25*scale)
    }
    private weak var ocean: OceanView?
    /** 整块画面在屏幕上占的物理像素变了：对齐以后的宽高，和长边。 */
    var shown: (CGSize, Int) -> Void = { _, _ in }
    private var told = CGSize.zero
    private var fingers: [UITouch: Int] = [:], nextId = 0
    /** 触屏模式下手指底下画个环；触控板上是水里的一圈。 */
    private let mark = CAShapeLayer()

    init(engine: GestureEngine, picture: PictureView, keys: KeyField, ocean: OceanView) {
        self.engine = engine; self.picture = picture; self.keys = keys; self.ocean = ocean
        super.init(frame: .zero)
        isMultipleTouchEnabled = true
        clip.clipsToBounds = true
        clip.isUserInteractionEnabled = false
        clip.addSubview(picture)
        cursor.isHidden = true
        cursor.layer.shadowOffset = .zero; cursor.layer.shadowRadius = 1; cursor.layer.shadowOpacity = 1
        clip.addSubview(cursor)
        addSubview(clip)
        ring.isUserInteractionEnabled = false
        ring.bounds = CGRect(x: 0, y: 0, width: 26, height: 26)
        ring.layer.cornerRadius = 13
        ring.layer.borderWidth = 2
        ring.layer.borderColor = UIColor.white.cgColor
        ring.layer.shadowOpacity = 0.6; ring.layer.shadowRadius = 2; ring.layer.shadowOffset = .zero
        ring.alpha = 0
        addSubview(ring)
        mark.fillColor = nil; mark.lineWidth = 2.5; mark.opacity = 0
        mark.path = UIBezierPath(ovalIn: CGRect(x: -22, y: -22, width: 44, height: 44)).cgPath
        layer.addSublayer(mark)
        isAccessibilityElement = true
        accessibilityTraits = .allowsDirectInteraction
        engine.hooks.moved = { [weak self] in self?.place() }
        engine.hooks.pointer = { [weak self] p in self?.point(p) }
    }
    required init?(coder: NSCoder) { fatalError() }

    func arrange(stage: CGRect, pad: CGRect) {
        clip.frame = stage
        engine.layout(stage: stage, pad: pad)
        place()
    }
    // 先摆好再进窗口的话，摆的那一下还不知道屏幕几倍，进来以后再量一次
    override func didMoveToWindow() { super.didMoveToWindow(); if window != nil { place() } }
    func dim(_ on: Bool) { picture.dim(on) }
    private func place() {
        // 只改变换不改尺寸：放大时视频层不用重新建几倍大的画布
        let base = engine.base, scale = max(1, traitCollection.displayScale), fit = PixelRect(engine.surface, scale: scale), s = fit.rect
        CATransaction.begin(); CATransaction.setDisableActions(true)
        if picture.bounds.size != base { picture.bounds = CGRect(origin: .zero, size: base) }
        placeCursor()
        picture.center = CGPoint(x: s.midX - clip.frame.minX, y: s.midY - clip.frame.minY)
        picture.transform = CGAffineTransform(scaleX: s.width / base.width, y: s.height / base.height)
        CATransaction.commit()
        trace("at \(Int(s.minX * scale)) \(Int(s.minY * scale)) \(Int(s.width * scale)) \(Int(s.height * scale))")
        // 还没摆进窗口时的大小是假的
        if window != nil, told != fit.size { told = fit.size; shown(fit.size, Clarity.span(engine.surface.size, scale: scale)) }
    }
    private func point(_ p: CGPoint?) {
        guard let p, clip.frame.contains(p) else { UIView.animate(withDuration: 0.25) { self.ring.alpha = 0 }; return }
        ring.center = p
        ring.layer.removeAllAnimations()
        ring.alpha = 0.95
    }
    func tapped(_ p: CGPoint, _ kind: TapKind) {
        if engine.mode == .trackpad { ocean?.ring(convert(p, to: ocean), kind); return }
        CATransaction.begin(); CATransaction.setDisableActions(true)
        mark.position = p
        mark.strokeColor = UIColor.white.cgColor
        mark.lineDashPattern = kind == .right ? [5, 4] : nil
        CATransaction.commit()
        let fade = CABasicAnimation(keyPath: "opacity"); fade.fromValue = 1; fade.toValue = 0
        let grow = CABasicAnimation(keyPath: "transform.scale"); grow.fromValue = kind == .drag ? 0.8 : 0.5; grow.toValue = kind == .drag ? 1.3 : 1.05
        let both = CAAnimationGroup(); both.animations = UIAccessibility.isReduceMotionEnabled ? [fade] : [fade, grow]; both.duration = 0.38
        both.timingFunction = CAMediaTimingFunction(name: .easeOut)
        mark.add(both, forKey: "tap")
    }

    private func all(_ touches: Set<UITouch>, except gone: Set<UITouch> = []) -> [Finger] {
        fingers.filter { !gone.contains($0.key) }.sorted { $0.value < $1.value }.map { Finger(id: $0.value, at: $0.key.location(in: self)) }
    }
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        // 两指同时落下也一根一根报，先一后二，和网页上的次序一样
        for t in touches {
            nextId += 1
            fingers[t] = nextId
            ripple(t)
            engine.began(all(touches))
        }
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        engine.moved(all(touches))
        for t in touches { ripple(t) }
    }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        for t in touches {
            if let id = fingers.removeValue(forKey: t) { ocean?.lift(id) }
            engine.ended(all(touches))
        }
    }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        keys.game?.releaseAll()
        for t in touches { if let id = fingers.removeValue(forKey: t) { ocean?.lift(id) } }
        engine.interrupt()
    }
    private func ripple(_ t: UITouch) {
        guard let ocean, let id = fingers[t], !clip.frame.contains(t.location(in: self)) || engine.mode == .direct else { return }
        ocean.touch(id, t.location(in: ocean))
    }
}

/** 系统输入法打到这里，选好词才发走。里面永远垫着一个看不见的字，删除键才有东西可删。 */
final class KeyField: UITextView, UITextViewDelegate {
    private static let seat = "\u{200b}"
    private static let revisionLimit = 2000
    private static let maxBackspaces = 200
    private var remote = ""
    private var sent = ""
    private var sealed = false
    let model: KeyModel
    var game: GameKeys? {
        didSet {
            guard oldValue !== game else { return }
            oldValue?.releaseAll()
            stopRepeat()
            endSegment()
            keyboardType = game == nil ? .default : .asciiCapable
            if isFirstResponder { reloadInputViews() }
        }
    }
    /** 正在拼、还没选好的字。 */
    var composing: (String) -> Void = { _ in }
    var opened: (Bool) -> Void = { _ in }
    private var resetting = false, repeating: Ticket?, held: UIKeyboardHIDUsage?
    private let clock: Clock

    init(model: KeyModel, clock: Clock) {
        self.model = model; self.clock = clock
        super.init(frame: .zero, textContainer: nil)
        delegate = self
        // 电脑那头自己会处理，手机上的「帮忙」只会打错
        autocorrectionType = .no; autocapitalizationType = .none; spellCheckingType = .no
        smartQuotesType = .no; smartDashesType = .no; smartInsertDeleteType = .no; inlinePredictionType = .no
        keyboardAppearance = .default
        returnKeyType = .default
        backgroundColor = .clear; tintColor = .clear; textColor = .clear
        isScrollEnabled = false
        inputAssistantItem.leadingBarButtonGroups = []; inputAssistantItem.trailingBarButtonGroups = []
        accessibilityLabel = L("keys.field")
        accessibilityIdentifier = "keyfield"
        model.beforeKey = { [weak self] in self?.endSegment() }
        endSegment()
    }
    required init?(coder: NSCoder) { fatalError() }

    func endSegment() {
        // 光标已经挪走，但输入法还没选完。留着原文作对照，提交时只能补字。
        if markedTextRange != nil { sealed = true; return }
        sent = ""
        remote = ""
        sealed = false
        guard text != Self.seat else { return }
        resetting = true
        text = Self.seat
        selectedRange = NSRange(location: 1, length: 0)
        resetting = false
    }
    override func becomeFirstResponder() -> Bool {
        let ok = super.becomeFirstResponder()
        if ok { endSegment(); opened(true) }
        return ok
    }
    override func resignFirstResponder() -> Bool {
        resetting = true
        let ok = super.resignFirstResponder()
        resetting = false
        // 没选完的词不发：人已经走了
        if ok { game?.releaseAll(); stopRepeat(); endSegment(); composing(""); opened(false) }
        return ok
    }
    override func deleteBackward() {
        if markedTextRange != nil || (!sent.isEmpty && !model.hasModifiers) { return super.deleteBackward() }
        model.key("Backspace")
    }
    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool { false }

    func textViewDidChange(_ v: UITextView) {
        guard !resetting else { return }
        if let r = markedTextRange { return composing(text(in: r) ?? "") }
        composing("")
        // 有的输入法直接删掉占位字，没有调用 deleteBackward。
        let raw = text ?? ""
        if raw.isEmpty && sent.isEmpty && !sealed { return model.key("Backspace") }
        let current = raw.hasPrefix(Self.seat) ? String(raw.dropFirst()) : raw
        guard current != sent || sealed else { return }
        // 按 Character 比较，组合表情只退一次。
        let common = zip(sent, current).prefix { $0 == $1 }.count
        let requested = sealed ? 0 : sent.count - common
        let added = String(current.dropFirst(common))
        sent = current
        let clear = sealed || current.utf16.count > Self.revisionLimit || raw.isEmpty
        // 大改写只更新输入法的基准。以后能退多少，仍按电脑上实际打出的字算。
        guard requested <= Self.maxBackspaces else {
            if clear { endSegment() }
            return
        }
        let backspaces = min(requested, remote.count)
        if clear { endSegment() }
        else {
            // 跳过改写后，新字可能和电脑上的末字组成一个表情。
            remote.removeLast(backspaces)
            remote += added
            while remote.utf16.count > Self.revisionLimit { remote.removeFirst() }
        }
        // 自动修正不能变成 ⌘⌫，也不能消耗下一次快捷键。
        for _ in 0..<backspaces { model.input(.key("Backspace")) }
        // 按本次新增的总长度判断，避免长粘贴或听写拆成大量消息触发限流。
        if game != nil && added.count > 32 { return model.text(added) }
        for (i, line) in added.components(separatedBy: "\n").enumerated() {
            if i > 0 { model.key("Enter") }
            for (j, part) in line.components(separatedBy: "\t").enumerated() {
                if j > 0 { model.key("Tab") }
                if game != nil && part.utf8.allSatisfy({ $0 < 128 }) {
                    for letter in part { model.text(String(letter)) }
                } else { model.text(part) }
            }
        }
    }

    // MARK: 外接键盘

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if let game {
            // 同批按下时先送修饰键，已处理的按键不再交给 UITextView 插入文字。
            let keys = presses.compactMap(\.key).sorted {
                GameKeys.isModifier($0.keyCode.rawValue) && !GameKeys.isModifier($1.keyCode.rawValue)
            }
            for key in keys { game.keyboardDown(key.keyCode, flags: key.modifierFlags) }
            let rest = presses.filter { $0.key == nil }
            if !rest.isEmpty { super.pressesBegan(rest, with: event) }
            return
        }
        var rest = Set<UIPress>()
        for p in presses {
            guard markedTextRange == nil, let k = p.key, let hit = KeyModel.hardware(k.keyCode, k.charactersIgnoringModifiers, k.modifierFlags) else { rest.insert(p); continue }
            model.key(hit.key, hit.mods)
            stopRepeat()
            held = k.keyCode
            again(hit.key, hit.mods, 420)
        }
        if !rest.isEmpty { super.pressesBegan(rest, with: event) }
    }
    override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if let game {
            for p in presses { if let key = p.key { game.keyboardUp(key.keyCode) } }
            let rest = presses.filter { $0.key == nil }
            if !rest.isEmpty { super.pressesEnded(rest, with: event) }
            return
        }
        if presses.contains(where: { $0.key?.keyCode == held }) { stopRepeat() }
        super.pressesEnded(presses, with: event)
    }
    override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        game?.releaseAll()
        stopRepeat()
        super.pressesCancelled(presses, with: event)
    }
    /** 系统不替我们连发，按住方向键要自己来。 */
    private func again(_ key: String, _ mods: [Mod], _ ms: Double) {
        repeating = clock.after(ms) { [weak self] in
            self?.model.key(key, mods)
            self?.again(key, mods, 45)
        }
    }
    private func stopRepeat() { repeating?.cancel(); repeating = nil; held = nil }
}

struct StageHost: UIViewRepresentable {
    let view: StageView
    var stage: CGRect, pad: CGRect, label: String, held: Bool
    /** 输入框和控制区并排放：控制区对旁白是一整块，装在里面的就找不到了。 */
    func makeUIView(context: Context) -> UIView {
        let box = UIView()
        view.frame = box.bounds
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.keys.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
        view.keys.alpha = 0.02
        box.addSubview(view.keys); box.addSubview(view)
        return box
    }
    func updateUIView(_ box: UIView, context: Context) {
        view.accessibilityLabel = label
        view.dim(held)
        view.arrange(stage: stage, pad: pad)
    }
}

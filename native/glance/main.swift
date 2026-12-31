import AppKit

private final class Hit: NSButton {
    override var acceptsFirstResponder: Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    // 文字与图形都在底图里，原生按钮负责按压、焦点和辅助操作。
    override func draw(_ dirtyRect: NSRect) {
        if isHighlighted {
            NSColor.labelColor.withAlphaComponent(0.12).setFill()
            NSBezierPath(roundedRect: bounds, xRadius: 13, yRadius: 13).fill()
        }
    }

    override var focusRingMaskBounds: NSRect { bounds }
    override func drawFocusRingMask() {
        NSBezierPath(roundedRect: bounds.insetBy(dx: 2, dy: 2), xRadius: 12, yRadius: 12).fill()
    }

    override func keyDown(with event: NSEvent) {
        switch event.keyCode {
        case 36, 76, 49:
            if !event.isARepeat { performClick(nil) }
        case 123, 126: window?.selectPreviousKeyView(self)
        case 124, 125: window?.selectNextKeyView(self)
        default: super.keyDown(with: event)
        }
    }
}

private final class Card: NSView {
    private var state: Glance
    var afterFirstDraw: (() -> Void)?
    private var drag: (start: CGPoint, origin: CGPoint)?
    private var buttons: [Part: Hit] = [:]
    private let options = NSMenu()

    override var isFlipped: Bool { true }
    override var mouseDownCanMoveWindow: Bool { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    init(_ initial: Glance) {
        state = initial
        super.init(frame: CGRect(origin: .zero, size: cardSize))
        for part in Part.allCases {
            let button = Hit(frame: part.rect)
            button.isBordered = false
            button.title = ""
            button.target = self
            button.action = #selector(pressed(_:))
            button.focusRingType = .exterior
            buttons[part] = button
            addSubview(button)
        }
        let order = Part.allCases.compactMap { buttons[$0] }
        for (i, button) in order.enumerated() { button.nextKeyView = order[(i+1) % order.count] }
        options.addItem(withTitle: initial.labels.remove, action: #selector(removeWidget), keyEquivalent: "").target = self
        menu = options
        refresh()
    }
    required init?(coder: NSCoder) { nil }

    func update(_ next: Glance) {
        guard state != next else { return }
        state = next
        refresh()
    }

    private func refresh() {
        appearance = NSAppearance(named: state.dark ? .darkAqua : .aqua)
        options.items.first?.title = state.labels.remove
        for (part, button) in buttons {
            let title = part.label(state)
            button.setAccessibilityLabel(title)
            button.toolTip = title
        }
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        Face(g: state).draw()
        afterFirstDraw?()
        afterFirstDraw = nil
    }

    @objc private func pressed(_ sender: Hit) {
        if sender === buttons[.more] {
            options.popUp(positioning: nil, at: CGPoint(x: sender.frame.minX, y: sender.frame.maxY), in: self)
        } else if sender === buttons[.new] { send(.new) }
        else if sender === buttons[.ask] { send(state.right) }
        else { send(.open) }
    }
    @objc private func removeWidget() { send(.remove) }

    // 按钮自己跟踪鼠标。只有在空白处按下，才开始按屏幕坐标拖动。
    override func mouseDown(with event: NSEvent) {
        guard let window else { return }
        drag = (window.convertPoint(toScreen: event.locationInWindow), window.frame.origin)
    }
    override func mouseDragged(with event: NSEvent) {
        guard let drag, let window else { return }
        let p = window.convertPoint(toScreen: event.locationInWindow)
        window.setFrameOrigin(CGPoint(x: drag.origin.x + p.x - drag.start.x, y: drag.origin.y + p.y - drag.start.y))
    }
    override func mouseUp(with event: NSEvent) {
        guard let drag else { return }
        self.drag = nil
        if window?.frame.origin != drag.origin { (window as? DesktopPanel)?.finishMove() }
    }
}

private final class DesktopPanel: NSPanel {
    private let position = Position(home: ProcessInfo.processInfo.environment["SHARK_HOME"])
    private let card: Card
    private var presentation = Presentation()
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    init(_ initial: Glance) {
        card = Card(initial)
        super.init(contentRect: card.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        isReleasedWhenClosed = false
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        hidesOnDeactivate = false
        isMovableByWindowBackground = false
        isMovable = false
        level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
        collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        contentView = card
        title = initial.labels.brand
        initialFirstResponder = card.subviews.first
        let screen = NSScreen.main?.visibleFrame ?? .zero
        let start = CGPoint(x: screen.maxX - cardSize.width - 24, y: screen.maxY - cardSize.height - 24)
        place(position.load() ?? start)
        NotificationCenter.default.addObserver(self, selector: #selector(reposition),
            name: NSApplication.didChangeScreenParametersNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(present),
            name: NSApplication.didFinishLaunchingNotification, object: nil)
    }

    @objc private func present() {
        guard !NSScreen.screens.isEmpty else { Darwin._exit(0) }
        // 首绘也可能发生在 orderFront 内部。回到事件队列后再确认窗口仍在屏幕上且能接收输入。
        card.afterFirstDraw = { [weak self] in
            DispatchQueue.main.async { self?.confirmDisplay() }
        }
        orderFrontRegardless()
        presentation.didOrder()
        display()
    }

    private func confirmDisplay() {
        let visible = isVisible && !isMiniaturized && !NSApp.isHidden && !card.isHiddenOrHasHiddenAncestor
        let hasScreen = screen != nil && NSScreen.screens.contains { $0.frame.intersects(frame) }
        let canRespond = NSApp.isRunning && !ignoresMouseEvents && card.window === self
        presentation.didDisplay(visible: visible, hasScreen: hasScreen, canRespond: canRespond)
    }

    func update(_ next: Glance) {
        if title != next.labels.brand { title = next.labels.brand }
        card.update(next)
    }
    private func place(_ p: CGPoint) {
        let point = Position.fit(p, screens: NSScreen.screens.map(\.visibleFrame))
        if frame.origin != point { setFrameOrigin(point) }
    }
    @objc private func reposition() { place(frame.origin) }
    func finishMove() {
        reposition()
        position.save(frame.origin)
    }
}

@main
private enum GlanceApp {
    @MainActor static func main() {
        var input = Input()
        let first = input.next()
        // 连续快照只需最新一份，不让主线程的待绘制队列随输入增长。
        let updates = AsyncStream<Glance>(bufferingPolicy: .bufferingNewest(1)) { sink in
            let source = input
            DispatchQueue.global(qos: .utility).async {
                var reader = source
                while true { sink.yield(reader.next()) }
            }
        }
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        guard !NSScreen.screens.isEmpty else { return }
        let panel = DesktopPanel(first)
        Task { @MainActor in
            for await state in updates { panel.update(state) }
        }
        app.run()
    }
}

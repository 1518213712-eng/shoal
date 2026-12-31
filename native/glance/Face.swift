import AppKit

private func color(_ hex: Int, _ alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: alpha)
}

enum Part: CaseIterable {
    case work, ask, new, more

    var rect: CGRect {
        switch self {
        case .work: return CGRect(x: 8, y: 69, width: 140, height: 86)
        case .ask: return CGRect(x: 160, y: 69, width: 140, height: 86)
        case .new: return CGRect(x: 224, y: 21, width: 34, height: 34)
        case .more: return CGRect(x: 262, y: 21, width: 34, height: 34)
        }
    }

    func label(_ g: Glance) -> String {
        let l = g.labels
        switch self {
        case .work: return [l.brand, g.idle, "\(l.work) \(g.work)", l.open].compactMap { $0 }.joined(separator: " · ")
        case .ask: return "\(l.ask) \(g.ask) · " + (g.ask > 0 ? l.pending : l.open)
        case .new: return l.new
        case .more: return l.remove + "…"
        }
    }
}

// 小窗和离屏预览使用同一套以左上角为原点的绘制坐标。
struct Face {
    let g: Glance
    private var dark: Bool { g.dark }
    private var ink: NSColor { color(dark ? 0xf0f5ff : 0x092f36) }
    private var soft: NSColor { color(dark ? 0xb7c9e6 : 0x385d64) }
    private var amber: NSColor { color(dark ? 0xffd05c : 0x914600) }
    private var accent: NSColor { color(dark ? 0x8cf5e6 : 0x00666a) }

    func draw() {
        let card = NSBezierPath(roundedRect: CGRect(origin: .zero, size: cardSize), xRadius: 22, yRadius: 22)
        NSGraphicsContext.saveGraphicsState()
        card.addClip()
        water()
        shark()
        text(g.labels.brand, 20, 38, g.idle == nil ? 112 : 58, 16, .semibold, ink)
        controls()
        color(dark ? 0xabc7ff : 0x0d5453, 0.21).setFill()
        CGRect(x: 154, y: 82, width: 1, height: 60).fill()
        metric(.work, g.work, g.labels.work)
        metric(.ask, g.ask, g.labels.ask)
        color(dark ? 0xffffff : 0x176e78, dark ? 0.29 : 0.16).setStroke()
        card.lineWidth = 1.5
        card.stroke()
        NSGraphicsContext.restoreGraphicsState()
    }

    private func text(_ s: String, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ size: CGFloat,
                      _ weight: NSFont.Weight, _ shade: NSColor, number: Bool = false) {
        let style = NSMutableParagraphStyle()
        style.lineBreakMode = .byTruncatingTail
        let font = number ? NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight)
                          : NSFont.systemFont(ofSize: size, weight: weight)
        let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: shade, .paragraphStyle: style]
        let height = ceil((s as NSString).size(withAttributes: attrs).height)
        (s as NSString).draw(in: CGRect(x: x, y: y - height/2, width: width, height: height + 1), withAttributes: attrs)
    }

    private func metric(_ part: Part, _ n: Int, _ label: String) {
        let x = part.rect.minX + 13, alert = part == .ask && n > 0
        let shade = alert ? amber : n > 0 ? ink : soft
        text(Glance.count(n), x - 1, 99, 116, 38, .semibold, shade, number: true)
        text(label, x, 135, 114, 13, .medium, alert ? amber : soft)
        let cx = part.rect.maxX - 18
        if alert {
            amber.setFill()
            NSBezierPath(ovalIn: CGRect(x: cx - 8, y: 83, width: 16, height: 16)).fill()
            line([(cx-1.5, 87.5), (cx+2, 91), (cx-1.5, 94.5)], color(dark ? 0x312100 : 0xffffff), 1.8)
        } else {
            line([(cx-2, 88), (cx+1, 91), (cx-2, 94)], soft, 1.6)
        }
    }

    private func line(_ points: [(CGFloat, CGFloat)], _ shade: NSColor, _ width: CGFloat) {
        let path = NSBezierPath()
        path.lineWidth = width
        path.lineCapStyle = .round
        path.lineJoinStyle = .round
        for (i, p) in points.enumerated() {
            let pt = CGPoint(x: p.0, y: p.1)
            if i == 0 { path.move(to: pt) } else { path.line(to: pt) }
        }
        shade.setStroke()
        path.stroke()
    }

    private func controls() {
        let plus = Part.new.rect, menu = Part.more.rect
        accent.setFill()
        NSBezierPath(ovalIn: plus.insetBy(dx: 2, dy: 2)).fill()
        let fg = color(dark ? 0x07102f : 0xffffff)
        let x = plus.midX, y = plus.midY
        line([(x-6,y), (x+6,y)], fg, 1.9)
        line([(x,y-6), (x,y+6)], fg, 1.9)
        ink.setFill()
        for d: CGFloat in [-5,0,5] {
            NSBezierPath(ovalIn: CGRect(x: menu.midX + d - 1.5, y: y-1.5, width: 3, height: 3)).fill()
        }
        if let idle = g.idle {
            text(idle, 82, 38, 48, 12, .medium, soft)
        }
    }

    // 珊瑚礁日色和深海夜色。水线按格取样，下面逐排淡出。
    private func water() {
        let base = color(dark ? 0x08132a : 0xeffbfa)
        let top = color(dark ? 0x183776 : 0x99e1df)
        let light = color(dark ? 0x8cf5e6 : 0xffffff)
        let rect = CGRect(origin: .zero, size: cardSize)
        base.setFill()
        rect.fill()
        NSGradient(starting: top, ending: base)?.draw(from: .zero, to: CGPoint(x: 0, y: 88), options: [])
        for i in 0..<77 {
            let f = CGFloat(i), x = f * 4
            let h = (3 * sin(f * 0.17) + 1.6 * cos(f * 0.53)).rounded() + 10
            color(dark ? 0x070f25 : 0xe0f8f5).setFill()
            CGRect(x: x, y: 0, width: 4, height: h).fill()
            light.withAlphaComponent(0.68).setFill()
            CGRect(x: x, y: h, width: 3.5, height: 1.5).fill()
            for j in 0..<13 {
                let k = CGFloat(j), beam = (1 + cos(f * 0.38 + k * 0.52 + sin(f * 0.28))) / 2
                let strength = (0.03 + 0.26 * pow(beam, 3)) * pow(1 - k/13, 2)
                light.withAlphaComponent(strength).setFill()
                CGRect(x: x, y: h + 2 + k * 4, width: 3.5, height: 3.5).fill()
            }
        }
    }

    // 由 ios/Widget/Water.swift 的经典鲨鱼姿态和 Fish.stamp 取样，体长 32 格。
    // 轮廓来自 ascii-sharks，MIT，版权 2026 drewdi，见 ios/Shoal/Licenses/ascii-sharks-LICENSE.txt。
    private static let pixels = [
        "................44..................",
        "...............44...................",
        "..............44....................",
        ".............445....................",
        "............555.....................",
        "...........5555.....................",
        "..........55555.....................",
        ".........555555..65.6............6..",
        ".....66666666666677777777766..6666..",
        "..6627777777777998888888888888666...",
        ".8878888888899999888666655..6688....",
        ".68888888888999777666.........6688..",
        "..6677777777777766.............66...",
        "....666666666665...............66...",
        ".......556666555................6...",
        ".........5555555.................6..",
        "..........5555555...................",
        "............555544..................",
        "...............44444................",
        "...................44...............",
    ]
    private func shark() {
        for (y, row) in Self.pixels.enumerated() {
            for (x, cell) in row.enumerated() {
                guard let n = cell.wholeNumberValue else { continue }
                accent.withAlphaComponent(0.2 + CGFloat(n) * 0.088).setFill()
                CGRect(x: CGFloat(137 + x*2), y: CGFloat(22 + y*2), width: 1.5, height: 1.5).fill()
            }
        }
    }
}

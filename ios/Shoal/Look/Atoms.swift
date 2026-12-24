import SwiftUI

// 输入框随键盘移动，气泡又在滚动。用同一坐标系取两端的位置。
struct SendAnchors: PreferenceKey {
    enum End { case input, bubble }
    static var defaultValue: [End: Anchor<CGRect>] { [:] }
    static func reduce(value: inout [End: Anchor<CGRect>], nextValue: () -> [End: Anchor<CGRect>]) {
        value.merge(nextValue()) { _, newer in newer }
    }
}

struct Atoms: View {
    let source: CGRect, target: CGRect
    let points: [CGPoint], start: Date
    @Environment(\.look) var look
    // 只抽样字的透明度，飞走的格子不保存正文。
    static func trace(_ text: String) -> [CGPoint] {
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: 280, height: 48), format: fmt).image { _ in
            (String(text.prefix(80)) as NSString).draw(
                in: CGRect(x: 0, y: 0, width: 280, height: 48),
                withAttributes: [.font: UIFont.preferredFont(forTextStyle: .body)])
        }
        guard let cg = image.cgImage, let data = cg.dataProvider?.data, let bytes = CFDataGetBytePtr(data),
            cg.bitsPerPixel == 32
        else { return [] }
        var result = [CGPoint]()
        for y in stride(from: 0, to: cg.height, by: 2) {
            for x in stride(from: 0, to: cg.width, by: 2) where bytes[y * cg.bytesPerRow + x * 4 + 3] > 60 {
                result.append(CGPoint(x: x, y: y))
            }
        }
        return Array(result.prefix(900))
    }
    var body: some View {
        TimelineView(.animation) { tick in
            Canvas { c, s in
                let elapsed = tick.date.timeIntervalSince(start)
                for (i, p) in points.enumerated() {
                    let t = min(1, max(0, (elapsed - 0.13 * p.x / 280) / 0.62))
                    let arc = sin(t * .pi)
                    let x = source.minX + p.x + (target.minX - source.minX) * t + arc * 35 * sin(Double(i))
                    let y = source.minY + p.y + (target.minY - source.minY) * t - arc * 55 * cos(Double(i) * 0.62)
                    c.opacity = min(1, (1 - t) * 8)
                    c.fill(Path(CGRect(x: x, y: y, width: 2, height: 2)), with: .color(look.ink))
                }
            }
        }.allowsHitTesting(false).accessibilityHidden(true)
    }
}

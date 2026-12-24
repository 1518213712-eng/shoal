import Foundation
import CoreGraphics

struct Crop {
    let id: Int
    let rect: CGRect

    init?(_ value: Any?) {
        guard let v = value as? [String: Any], let id = v["id"] as? Int,
              let x = v["x"] as? Double, let y = v["y"] as? Double,
              let w = v["w"] as? Double, let h = v["h"] as? Double,
              w > 0, h > 0, (x+w).isFinite, (y+h).isFinite else { return nil }
        self.id = id
        rect = CGRect(x:x, y:y, width:w, height:h)
    }
}

// 输入用全局点，sourceRect 用屏内点，编码器才用像素。先求交集，避免屏外部分挤偏落点。
struct Region {
    let global: CGRect
    let source: CGRect

    init?(display: CGRect, window: CGRect) {
        let visible = display.intersection(window)
        guard !visible.isEmpty, visible.width >= 1, visible.height >= 1 else { return nil }
        global = visible
        source = visible.offsetBy(dx:-display.minX, dy:-display.minY)
    }

    func pixels(_ scale: CGFloat) -> (width: Int, height: Int) {
        (Int((source.width * scale).rounded()), Int((source.height * scale).rounded()))
    }
}

func clamp(_ p: CGPoint, _ r: CGRect) -> CGPoint {
    CGPoint(x: min(max(p.x, r.minX), r.maxX-1), y: min(max(p.y, r.minY), r.maxY-1))
}

func position(_ x: CGFloat, _ y: CGFloat, in r: CGRect) -> CGPoint {
    clamp(CGPoint(x:r.minX+x*r.width, y:r.minY+y*r.height), r)
}

func relative(_ p: CGPoint, in r: CGRect) -> CGPoint? {
    guard r.contains(p) else { return nil }
    return CGPoint(x:(p.x-r.minX)/r.width, y:(p.y-r.minY)/r.height)
}

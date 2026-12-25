// App 里那片水是显卡一格格算出来的（Look/Sea.swift）。小组件不能用显卡，照同一套算法在这儿算好一张。
import SwiftUI
import simd

@MainActor enum Water2D {
    private static var kept = [String: CGImage]()
    static let sky = 18.0

    /** 全彩时垫在底下的水。一个点一个像素，和 App 里一样粗。 */
    static func sea(_ size: CGSize, _ look: Look) -> CGImage? {
        cached("sea\(look.hue)\(look.night)", size) { paint(size, look, bare: false) }
    }
    /** 着色、透明时系统只认深浅：留下水面那条线和水里的光，别的让给系统的底。 */
    static func light(_ size: CGSize) -> CGImage? {
        cached("light", size) { paint(size, Look(hue: .abyss, night: true), bare: true) }
    }
    private static func cached(_ name: String, _ size: CGSize, _ make: () -> CGImage?) -> CGImage? {
        let key = "\(name)\(Int(size.width))x\(Int(size.height))"
        if let old = kept[key] { return old }
        // 一次最多画几种大小，留太多不划算
        if kept.count > 3 { kept = [:] }
        let new = autoreleasepool { make() }
        kept[key] = new
        return new
    }

    private typealias V = SIMD3<Float>
    private static func fract(_ x: Float) -> Float { x - floor(x) }
    private static func fract(_ v: SIMD2<Float>) -> SIMD2<Float> { [fract(v.x), fract(v.y)] }
    private static func clamp(_ x: Float) -> Float { min(1, max(0, x)) }
    private static func smooth(_ a: Float, _ b: Float, _ x: Float) -> Float { let t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }
    private static func mix(_ a: V, _ b: V, _ t: Float) -> V { a + (b - a) * t }
    private static func h1(_ n: Float) -> Float { fract(sin(n) * 43758.5453) }
    private static func h2(_ p: SIMD2<Float>) -> SIMD2<Float> { fract([sin(p.x * 127.1 + p.y * 311.7) * 43758.5453, sin(p.x * 269.5 + p.y * 183.3) * 43758.5453]) }
    private static func n1(_ x: Float) -> Float { let i = floor(x); var f = fract(x); f = f * f * (3 - 2 * f); return h1(i) + (h1(i + 1) - h1(i)) * f }
    private static func web(_ p: SIMD2<Float>, _ t: Float) -> Float {
        let g = p.rounded(.down), f = p - g
        var a: Float = 8, b: Float = 8
        for y in -1...1 { for x in -1...1 {
            let o = SIMD2<Float>(Float(x), Float(y)), k = 6.2831 * h2(g + o)
            let s = SIMD2<Float>(0.5 + 0.4 * sin(t + k.x), 0.5 + 0.4 * cos(t * 1.17 + k.y)), d = simd_length(o + s - f)
            if d < a { b = a; a = d } else if d < b { b = d }
        } }
        return 1 - smooth(0, 0.26, b - a)
    }
    private static func bayer(_ x: Int, _ y: Int) -> Float {
        func cell(_ x: Int, _ y: Int) -> Float { Float(3 * y + 2 * x - 4 * x * y) }
        return (4 * cell(x & 1, y & 1) + cell(x >> 1 & 1, y >> 1 & 1) + 0.5) / 16
    }
    private static func hex(_ s: String) -> V { rgb(UInt32(s.dropFirst().prefix(6), radix: 16)!) }

    private static func paint(_ size: CGSize, _ look: Look, bare: Bool) -> CGImage? {
        let W = Int(size.width.rounded(.up)), H = Int(size.height.rounded(.up)), hue = look.hue.rawValue
        guard W > 0, H > 0, let above = Mobile.sky[hue]?[look.phase]?.map(hex), let wash = Mobile.wash[hue]?[look.phase]?.map(hex), let gap = Mobile.paint[hue]?[look.phase]?["gap"] else { return nil }
        let seam = hex(gap), dark = Float(UInt32(gap.dropFirst(7), radix: 16) ?? 255) / 255 * 0.46
        let w = Float(W), h = Float(H), sky = Float(Self.sky), night: Float = look.night ? 1 : 0, t: Float = 7.3
        let wave = Mobile.look.wave.self, cw = Mobile.look.cell[0], ch = Mobile.look.cell[1]
        let lit = look.hue == .ink ? (look.night ? V(0.56, 0.78, 0.84) : V(0.2, 0.42, 0.52)) : rgb(look.tint.lit)
        let stops: [Float] = [sky - 6, sky + 3, sky + 24, sky + 46, max(sky + 60, h * 0.34), h * 0.76, h]
        func edge(_ x: Float) -> Float {
            let a = Float(wave.high[0]) * sin(x * Float(wave.long[0]) + t * Float(wave.fast[0])), b = Float(wave.high[1]) * sin(x * Float(wave.long[1]) + t * Float(wave.fast[1]))
            let snap = Float(wave.snap)
            return sky - Float(wave.lift) + snap * ((Float(wave.base) + a + b) / snap).rounded()
        }
        /** 一格的颜色，和这一格有多亮。 */
        func cell(_ cx: Int, _ cy: Int) -> (V, Float) {
            let px = (Float(cx) + 0.5) * Float(cw), py = (Float(cy) + 0.5) * Float(ch), y = Float(cy * ch), top = edge(floor(Float(cx * cw) / 8) * 8)
            if y < top {
                let k = y / sky
                return (mix(mix(above[0], above[1], clamp(k / 0.6)), above[2], clamp((k - 0.6) / 0.4)), 0)
            }
            var base = wash[0]
            for i in 1..<7 { base = mix(base, wash[i], clamp((y - stops[i-1]) / max(1, stops[i] - stops[i-1]))) }
            let depth = clamp((py - sky) / (h - sky)), v = SIMD2<Float>(px - w * 0.8, py + h * 0.62), a = atan2(v.x, v.y)
            let shaft = pow(n1(a * 13 + t * 0.06) * 0.6 + n1(a * 31 - t * 0.1) * 0.4, 2.4) * exp(-depth * 2.3), z = 62 + 54 * depth, q = SIMD2<Float>(px, py)
            var net = web(q / z + SIMD2<Float>(t * 0.035, 0), t * 0.5) * 0.62 + web(q / (z * 0.58) + 7.3, t * 0.66) * 0.38
            net *= net
            let light = shaft * 0.95 + net * (0.75 * exp(-depth * 7) + 0.4 * smooth(0.62, 1, depth) + 0.07)
            let level = floor(min(light, 1) * 6 + bayer(cx, cy)) / 6
            // 字压在水上，光收着点
            base = mix(base, lit + night * base, level * (0.30 + 0.12 * night) * 0.62)
            var shine = level * 0.5
            if cx % 5 == 0, cy % 3 == 0 {
                let flow = sin(px * 0.011 - t * 0.5 + sin(py * 0.013 + t * 0.16) * 1.7) * 0.5 + 0.5
                base = mix(base, lit, 0.035 + flow * flow * flow * 0.1); shine += 0.08
            }
            if y < top + Float(ch) { base = mix(base, lit, 0.66 + 0.34 * pow(max(0, sin(px * 0.006 - t * 0.45)), 10)); shine = 1 }
            return (base, shine)
        }
        let cols = (W + cw - 1) / cw, rows = (H + ch - 1) / ch
        let cells = (0..<rows).flatMap { y in (0..<cols).map { cell($0, y) } }
        var bytes = [UInt8](repeating: 0, count: W * H * 4)
        for y in 0..<H { for x in 0..<W {
            let (color, shine) = cells[y / ch * cols + x / cw], line = x % cw == 0 || y % ch == 0, i = (y * W + x) * 4
            if bare {
                let a = UInt8(clamp(shine * (line ? 0.35 : 1) * 0.55) * 255)
                bytes[i] = a; bytes[i+1] = a; bytes[i+2] = a; bytes[i+3] = a
                continue
            }
            var c = color
            if line, Float(y) >= sky { c = mix(c, seam, dark) }
            for k in 0..<3 { bytes[i+k] = UInt8(clamp(c[k]) * 255) }
            bytes[i+3] = 255
        } }
        return image(&bytes, W, H)
    }

    /** 一条像素鲨鱼。和 App 里同一副骨架，一格三个像素，留一个像素的缝。 */
    static func shark(_ face: Face?, _ look: Look, length: Double, tilt: Double) -> CGImage? {
        let kind = face?.kind ?? .classic, solid = face.map { look.night ? $0.color : $0.day } ?? look.tint.lit
        return cached("fish\(kind)\(solid)\(tilt)\(look.night)", CGSize(width: length, height: length)) {
            let cols = Int(length * 1.12) + 2, rows = Int(length * 0.62) + 2, pitch = 4
            var fish = Fish()
            fish.length = length
            let nose = SIMD2<Double>(1.5, Double(rows) / 2 - sin(tilt) * length * 0.36)
            for i in fish.spine.indices {
                let d = Double(i) * length / Double(SharkKind.nodes - 1)
                fish.spine[i] = nose + [d * cos(tilt), d * sin(tilt) + sin(d * 0.16) * length * 0.03]
            }
            var ink = [Float](repeating: 0, count: cols * rows)
            fish.stamp(kind, beat: 1.1) { p, v in
                let x = Int(floor(p.x + 0.5)), y = Int(floor(p.y + 0.5))
                if x >= 0, x < cols, y >= 0, y < rows { ink[y * cols + x] = max(ink[y * cols + x], v) }
            }
            let W = cols * pitch, H = rows * pitch, skin = rgb(solid), top = look.night ? V(1, 1, 1) : V(0, 0, 0)
            var bytes = [UInt8](repeating: 0, count: W * H * 4)
            for y in 0..<H { for x in 0..<W where x % pitch != 0 && y % pitch != 0 {
                let v = ink[y / pitch * cols + x / pitch]
                guard v > 0 else { continue }
                let a = look.night ? v : 0.34 + v * 0.66, c = v > 0.94 ? mix(skin, top, look.night ? 0.4 : 0.24) : skin, i = (y * W + x) * 4
                for k in 0..<3 { bytes[i+k] = UInt8(clamp(c[k] * a) * 255) }
                bytes[i+3] = UInt8(clamp(a) * 255)
            } }
            return image(&bytes, W, H)
        }
    }
    private static func image(_ bytes: inout [UInt8], _ w: Int, _ h: Int) -> CGImage? {
        CGContext(data: &bytes, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?.makeImage()
    }
}

import Foundation
import simd

struct Profile {
    let w, pec, dorsal: [Double], tail: Double, head: [Double]?
    func width(_ s: Double) -> Double {
        for i in stride(from: 2, to: w.count, by: 2) where s <= w[i] {
            let k = (s - w[i-2]) / (w[i] - w[i-2])
            return w[i-1] + (w[i+1] - w[i-1]) * k*k*(3-2*k)
        }
        return w.last!
    }
    func shade(_ s: Double, _ r: Double, _ h: Double, _ fine: Bool) -> Double {
        if let head, s < head[1], r < head[0], s > (0.012 + r*0.12)*(r/head[0]) { return r > head[0]-0.03 ? 0.45 : 0.86 }
        if r <= h {
            if s > dorsal[0], s < dorsal[1], r < 0.024 { return 1 }
            if fine, head == nil, s > 0.07, s < 0.1, r > h*0.5 { return 0.18 }
            if fine, s > 0.19, s < 0.29, r > h*0.55, Int(s*40)%2 == 1 { return 0.5 }
            return 0.92 - 0.34*r/h
        }
        let out = (r-h*0.6)/pec[3]
        if out > 0, out < 1, s > pec[0]+(pec[2]-pec[0])*out*0.92, s < pec[1]+(pec[2]-pec[1])*out-0.05*sin(out * .pi) { return 0.6-0.16*out }
        if tail > 0, s > 0.86 {
            let up = r/tail
            if up < 1, s > 0.875+0.115*up, s < 0.95+0.055*up { return 0.62 }
        }
        return 0
    }
}

// 网页的脊背存在 Float32Array 里，采样时才升回双精度。
struct Fish {
    typealias Pool = Mobile.pool
    var spine = Array(repeating: SIMD2<Double>(), count: SharkKind.nodes)
    var length = 0.0
    mutating func pose(_ cols: Double, _ rows: Double, at: Double) {
        let side = cols > rows
        length = min(Double(Pool.max), max(Double(Pool.min), min(cols,rows)*Pool.length))
        let cx = cols * (side ? Pool.center : 0.5), cy = rows * (side ? 0.5 : Pool.wide)
        let a = min(cols * (side ? Pool.landscape : Pool.wide), 46), b = min(rows*Pool.high, a*0.42)
        func xy(_ k: Double) -> SIMD2<Double> { [cx + a*sin(k), cy + b*sin(2*k)] }
        var k = at, p = xy(k)
        for i in spine.indices {
            var left = i == 0 ? 0 : length/Double(spine.count-1)
            while left > 0 {
                k -= 0.012
                let q = xy(k)
                left -= simd_distance(p,q)
                p = q
            }
            spine[i] = SIMD2<Double>(SIMD2<Float>(p))
        }
    }
    /** 沿一条平缓的弧线横着过去。8 字的两头弯太急，快游时身子会散开。 */
    mutating func glide(_ length: Double, to head: Double, around c: SIMD2<Double>) {
        self.length = length
        func xy(_ x: Double) -> SIMD2<Double> { [c.x + x, c.y - 5*sin(x*0.06)] }
        var x = head, p = xy(x)
        for i in spine.indices {
            var left = i == 0 ? 0 : length/Double(spine.count-1)
            while left > 0 {
                x -= 0.25
                let q = xy(x)
                left -= simd_distance(p,q)
                p = q
            }
            spine[i] = p
        }
    }
    func stamp(_ kind: SharkKind, beat: Double, put: (SIMD2<Double>, Float) -> Void) {
        let shape = kind.profile, step = 0.5/length, reach = max(shape.pec[3]+0.09,shape.head?[0] ?? 0)
        var s = 0.0
        while s <= 1 {
            let at = s*Double(spine.count-1), i = min(spine.count-2, Int(at))
            let d = spine[i+1]-spine[i], normal = SIMD2(-d.y,d.x)/max(0.000001,simd_length(d))
            let sway = sin(beat-s*5)*(0.012+0.075*s*s)*length
            let p = spine[i]+d*(at-Double(i))+normal*sway
            let h = shape.width(s)
            var r = 0.0
            while r <= reach {
                let v = Float(shape.shade(s,r,h,length>28))
                if v > 0 {
                    put(p+normal*r*length,v)
                    if r > 0 { put(p-normal*r*length,v) }
                }
                r += step
            }
            s += step
        }
    }
}

import MetalKit
import SwiftUI
import simd

private typealias Pool = Mobile.pool
private struct Scene {
    var size, clock, look, bg, deep, mid, lit, accent: SIMD4<Float>
}

struct WaterScene: Equatable {
    struct Fish: Equatable { let id: String, face: String }
    enum Kind: Equatable { case home, arriving(busy: Bool), live }
    var kind = Kind.home
    var fish: [Fish] = []
    /** 鱼待的那一段：占高度的几分之几。 */
    var top: CGFloat = 0.05, bottom: CGFloat = 0.6
    /** 水面从哪儿开始。竖屏操作时从电脑画面的下沿开始，不然光都被画面挡住了。 */
    var surface: CGFloat = 0
    /** 整个被挡住了，不用画。 */
    var hidden = false
}

final class OceanView: MTKView, MTKViewDelegate {

    private static let pipeline: MTLRenderPipelineState? = {
        guard let device = MTLCreateSystemDefaultDevice(),
              let library = try? device.makeLibrary(source: oceanShader, options: nil) else { return nil }
        let d = MTLRenderPipelineDescriptor()
        d.vertexFunction = library.makeFunction(name: "waterVertex")
        d.fragmentFunction = library.makeFunction(name: "waterFragment")
        d.colorAttachments[0].pixelFormat = .bgra8Unorm
        return try? device.makeRenderPipelineState(descriptor: d)
    }()
    private var queue: MTLCommandQueue?
    private var time = 0.0, baked = 0.0, lastAt = 0.0, pace = 1.0
    private var at = Double.pi * Pool.start, beat = 0.0, open = -1.0
    private var fish = Fish()
    private var busy: Bool {
        if case let .arriving(b) = scene.kind { return b }
        return true
    }
    var scene = WaterScene() { didSet {
        guard scene != oldValue else { return }
        if case .arriving = scene.kind, oldValue.kind == .home { reset(); pace = busy ? 1 : 0 }
        wake()
    } }
    var tint = Tint.of(.abyss, night: true) { didSet { if tint != oldValue { wake() } } }
    var night = true { didSet { if night != oldValue { wake() } } }
    var calm = false { didSet { if calm != oldValue { wake() } } }
    var asleep = false { didSet { if asleep != oldValue { wake() } } }
    private var wcols = 0, wrows = 0, now: [Float] = [], was: [Float] = [], stir: Float = 0, sim = 0.0
    private var fingers: [Int: (at: CGPoint, old: CGPoint)] = [:]
    private let waveCell = CGFloat(Pool.pitch)
    private lazy var sample: Int? = {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-sample") { return UserDefaults.standard.integer(forKey: "sample") }
        #endif
        return nil
    }()
    init() {
        super.init(frame: .zero, device: MTLCreateSystemDefaultDevice())
        isOpaque = false
        backgroundColor = .clear
        clearColor = MTLClearColorMake(0,0,0,0)
        preferredFramesPerSecond = 30
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        queue = device?.makeCommandQueue()
        delegate = self
    }
    required init(coder: NSCoder) { fatalError() }
    func reset() {
        time = 0; baked = 0; lastAt = 0; at = .pi * Pool.start; pace = 1; beat = 0; open = -1; sim = 0
        now = Array(repeating: 0, count: wcols*wrows); was = now; stir = 0
        if wcols > 2 { fish.pose(Double(wcols),Double(wrows),at:at) }
        wake()
    }
    func part() {
        open = 0
        drop(CGPoint(x: CGFloat(wcols)*waveCell/2, y: CGFloat(wrows)*waveCell*0.4),7,1.6)
        wake()
    }
    // MARK: 手指

    func touch(_ id: Int, _ p: CGPoint) {
        guard !calm else { return }
        if var f = fingers[id] { f.at = p; fingers[id] = f } else {
            fingers[id] = (p, p)
            // 手指一落水面就有反应，不等认出是点还是滑
            drop(p, 2.2, 0.5)
        }
        wake()
    }
    func lift(_ id: Int) { fingers[id] = nil }
    func liftAll() { fingers = [:] }
    func ring(_ p: CGPoint, _ kind: TapKind) {
        guard !calm else { return }
        drop(p, kind == .drag ? 4 : 2.8, kind == .right ? -1.1 : 1.1)
        if kind == .right { drop(p, 5.5, 0.5) }
        wake()
    }
    private func drop(_ p: CGPoint, _ r: Float, _ power: Float) {
        guard wcols > 2, wrows > 2 else { return }
        let x = Float(p.x / waveCell), y = Float(p.y / waveCell)
        for j in stride(from:max(1,Int(y-r)),through:min(wrows-2,Int(y+r)),by:1) {
            for i in stride(from:max(1,Int(x-r)),through:min(wcols-2,Int(x+r)),by:1) {
                let d = hypot(Float(i) - x, Float(j) - y) / r
                if d < 1 { now[j * wcols + i] += power * (1 - d * d) }
            }
        }
        stir = max(stir, abs(power))
    }
    private func step() {
        guard stir >= 0.004 else { return }
        var most: Float = 0
        let c = wcols
        now.withUnsafeBufferPointer { n in
            was.withUnsafeMutableBufferPointer { w in
                for j in 1..<(wrows - 1) {
                    for i in (j * c + 1)..<(j * c + c - 1) {
                        let v = ((n[i - 1] + n[i + 1] + n[i - c] + n[i + c]) * 0.5 - w[i]) * 0.955
                        w[i] = v
                        if v > most { most = v }
                    }
                }
            }
        }
        swap(&now, &was)
        stir = most
        if most < 0.004 { for i in now.indices { now[i] = 0; was[i] = 0 } }
    }

    private var hiddenNow: Bool { asleep || scene.hidden || window == nil }
    private func wake() {
        if calm || hiddenNow {
            isPaused = true
            enableSetNeedsDisplay = true
            if calm, !hiddenNow { setNeedsDisplay() }
        } else {
            enableSetNeedsDisplay = false
            if isPaused { lastAt = 0; isPaused = false }
        }
    }
    override func didMoveToWindow() { super.didMoveToWindow(); wake() }

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {

        wake()
    }

    private func advance(_ dt: Double) {
        time += dt
        if time-baked >= (scene.kind == .live ? 0.1 : 0.09) { baked = time }
        for (id, f) in fingers {
            let dx = f.at.x - f.old.x, dy = f.at.y - f.old.y, d = Float(hypot(dx, dy) / waveCell)
            if d > 0.3 {
                let n = min(12, Int(ceil(d / 1.5))), power = min(0.34, 0.08 + d * 0.05)
                for k in 1...n { drop(CGPoint(x: f.old.x + dx * CGFloat(k) / CGFloat(n), y: f.old.y + dy * CGFloat(k) / CGFloat(n)), 1.9, power) }
                fingers[id]?.old = f.at
            }
        }

        sim += dt*60
        for _ in 0..<min(4,Int(sim)) { step() }
        sim -= floor(sim)
        if open >= 0 { open += dt; return }
        pace += ((busy ? 1 : 0)-pace)*min(1,dt*1.6)
        at += dt*Pool.pace*pace
        beat -= dt*Pool.beat*pace
        if scene.kind != .live {
            fish.pose(Double(wcols),Double(wrows),at:at)
            let p = fish.spine[SharkKind.nodes-2]
            if pace > 0.3, dt > 0 { drop(CGPoint(x:p.x*waveCell,y:p.y*waveCell),2.1,Float(0.05*pace)) }
        }
    }

    func draw(in view: MTKView) {
        guard !hiddenNow, bounds.width > 1, bounds.height > 1, let device, let pipeline = Self.pipeline,
              let commands = queue?.makeCommandBuffer(), let pass = currentRenderPassDescriptor, let drawable = currentDrawable else { return }
        let cols = max(3,Int(ceil(bounds.width/waveCell))), rows = max(3,Int(ceil(bounds.height/waveCell)))
        let clock = CACurrentMediaTime()
        if wcols != cols || wrows != rows {
            wcols = cols; wrows = rows
            now = Array(repeating:0,count:cols*rows); was = now; stir = 0
            advance(0)
            if let n = sample {
                for _ in 0..<min(60,max(0,n)) { advance(1.0/30) }
                if n > 60 { part(); for _ in 60..<n { advance(1.0/60) } }
            }
        } else if !calm && sample == nil { advance(lastAt == 0 ? 0 : min(0.15,clock-lastAt)) }
        lastAt = clock
        let fps = open >= 0 || !fingers.isEmpty ? (window?.screen.maximumFramesPerSecond ?? 60) : 30
        if preferredFramesPerSecond != fps { preferredFramesPerSecond = fps }
        let k = open < 0 ? -1 : 1-pow(1-min(1,open*1000/Double(Pool.partMs)),2.2)
        func color(_ c: UInt32) -> SIMD4<Float> { SIMD4(rgb(c)*255,0) }
        let pad = scene.kind == .live
        var uniforms = Scene(size: [Float(cols),Float(rows),Float(drawableSize.width/bounds.width*waveCell),night ? 1 : 0],
            clock: [Float(time),Float(baked),Float(k),k < 0 ? 0.98 : Float(max(0,1-k*2.4))],
            look: [Float(pad ? Pool.pad.top : Pool.opening.top), Float(pad ? Pool.pad.low : Pool.opening.low),
                   pad ? Float(Pool.pad.glow) : Float(Pool.opening.glow),1/Float(Pool.pitch)],
            bg: color(tint.bg),deep:color(tint.deep),mid:color(tint.mid),lit:color(tint.lit),accent:color(tint.accent))
        var ink = Array(repeating: SIMD4<Float>(),count:cols*rows)
        func stamp(_ f: Fish, _ kind: SharkKind, _ color: SIMD4<Float>) {
            f.stamp(kind,beat:beat) { p,v in
                let i = Int(floor(p.x+0.5)), j = Int(floor(p.y+0.5))
                guard i>=0, i<cols, j>=0, j<rows, ink[j*cols+i].w < v else { return }
                var pixel = color; pixel.w = v; ink[j*cols+i] = pixel
            }
        }
        if pad {
            for (index, member) in scene.fish.prefix(Pool.capacity).enumerated() {
                let face = Face.of(member.face)
                var f = Fish()
                let y = Double(rows)*(scene.top+(scene.bottom-scene.top)*(Double(index)+0.5)/Double(scene.fish.count))
                let phase = time*0.35+Double(index)*2
                let x = Double(cols)*(0.5+0.4*sin(phase))
                f.length = min(23,Double(cols)*0.28)
                for i in f.spine.indices {
                    let d = Double(i)*f.length/Double(f.spine.count-1)
                    f.spine[i] = [x-d*cos(phase), y-d*sin(phase)+sin(d*0.14+time)*2]
                }
                stamp(f,face.kind,color(night ? face.color : face.day))
            }
        } else {
            func blend(_ a: SIMD4<Float>, _ b: SIMD4<Float>, _ t: Float) -> SIMD4<Float> { a+(b-a)*t }
            let skin = blend(night ? uniforms.lit : uniforms.accent,uniforms.mid,night ? 0.12 : 0.18)
            stamp(fish,.classic,blend(skin,blend(uniforms.mid,uniforms.bg,0.25),Float((1-pace)*0.7)))
        }
        guard let waves = device.makeBuffer(bytes:now,length:now.count*4),
              let pixels = device.makeBuffer(bytes:ink,length:ink.count*16),
              let encoder = commands.makeRenderCommandEncoder(descriptor:pass) else { return }
        encoder.setRenderPipelineState(pipeline)
        encoder.setFragmentBytes(&uniforms,length:MemoryLayout<Scene>.stride,index:0)
        encoder.setFragmentBuffer(waves,offset:0,index:1)
        encoder.setFragmentBuffer(pixels,offset:0,index:2)
        encoder.drawPrimitives(type:.triangle,vertexStart:0,vertexCount:3)
        encoder.endEncoding()
        commands.present(drawable)
        commands.commit()
        if sample != nil || (pace < 0.02 && open < 0) { isPaused = true }
    }
}

struct WaterView: UIViewRepresentable {
    let ocean: OceanView
    var scene: WaterScene, tint: Tint, night: Bool, calm: Bool, asleep: Bool
    func makeUIView(context: Context) -> OceanView { ocean }
    func updateUIView(_ v: OceanView, context: Context) {
        v.tint = tint; v.night = night; v.calm = calm; v.asleep = asleep; v.scene = scene
    }
}

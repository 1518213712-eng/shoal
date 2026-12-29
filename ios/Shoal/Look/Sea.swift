import CoreMotion
import MetalKit
import SwiftUI

@Observable final class Light {
    @ObservationIgnored let panes = NSHashTable<LensMarker>.weakObjects()
    @ObservationIgnored weak var basin: Basin?
    var point = CGPoint(x: -500, y: -500)
    var strength = 0.0
    var roll = 0.0
    @ObservationIgnored var dragShift: CGFloat = 0
    @ObservationIgnored var wake: (() -> Void)?
    @ObservationIgnored var touched = CACurrentMediaTime() { didSet { wake?() } }
    var ring = 0.0
    var color: UInt32?
    let motion = CMMotionManager()
    func ripple(_ c: UInt32? = nil) {
        color = c
        ring = CACurrentMediaTime()
        touched = ring
    }
}
extension EnvironmentValues {
    @Entry var lamp = Light()
    @Entry var reading = "serif"
}
// 每帧读合成层的位置，拖动、弹簧反向时不经由下一次 SwiftUI 状态更新。
final class LensMarker: UIView {
    weak var light: Light?
    var radius: CGFloat = 0
    var pale = false
    var amount: CGFloat = 1
    override func layoutSubviews() {
        super.layoutSubviews()
        let outline = UIBezierPath(roundedRect: bounds, cornerRadius: radius)
        // 只投影边框，避免透明中心也被阴影染黑。
        let inset = CGFloat(Mobile.look.refract.bezel) / 2
        outline.append(UIBezierPath(roundedRect: bounds.insetBy(dx: inset, dy: inset),
                                    cornerRadius: max(0, radius - inset)).reversing())
        layer.shadowPath = outline.cgPath
    }
}

struct Lens: UIViewRepresentable {
    let radius: CGFloat
    let amount: CGFloat
    let pale: Bool
    @Environment(\.lamp) var lamp
    @Environment(\.look) var look
    func makeUIView(context: Context) -> LensMarker {
        let marker = LensMarker()
        marker.isUserInteractionEnabled = false
        return marker
    }
    func updateUIView(_ marker: LensMarker, context: Context) {
        if marker.light !== lamp {
            marker.light?.panes.remove(marker)
            marker.light = lamp
            lamp.panes.add(marker)
        }
        let band = CGFloat(Mobile.look.refract.bezel)
        marker.layer.shadowColor = UIColor(look.paint("drop")).cgColor
        marker.layer.shadowOffset = CGSize(width: 0, height: band * 0.6)
        marker.layer.shadowOpacity = 0.38
        marker.layer.shadowRadius = band
        guard marker.radius != radius || marker.amount != amount || marker.pale != pale else { return }
        marker.radius = radius
        marker.setNeedsLayout()
        marker.amount = amount
        marker.pale = pale
    }
    static func dismantleUIView(_ marker: LensMarker, coordinator: ()) {
        marker.light?.panes.remove(marker)
    }
}

struct Sea: UIViewRepresentable {
    @Environment(\.look) var look
    @Environment(\.lamp) var lamp
    @Environment(\.accessibilityReduceMotion) var calm
    @Environment(\.scenePhase) var phase
    var top: CGFloat, shift: CGFloat, faces: [String]
    var dimFish = false
    func makeUIView(context: Context) -> Basin { Basin(frame: .zero, device: MTLCreateSystemDefaultDevice()) }
    func updateUIView(_ v: Basin, context: Context) {
        v.configure(self)
    }
    static func dismantleUIView(_ v: Basin, coordinator: ()) {
        v.isPaused = true
        v.config?.lamp.motion.stopDeviceMotionUpdates()
    }
}
enum SeaMotion {
    static func fps(active: Bool, still: Bool, idle: Double, transition: Bool, maximum: Int, fish: Bool) -> Int {
        guard active, !still else { return 0 }
        if transition || idle < 0.9 { return maximum }
        guard idle < 5 else { return 0 }
        return min(maximum, fish ? 15 : 8)
    }
}

final class Basin: MTKView {
    var config: Sea?
    private var queue: MTLCommandQueue?, pipeline: MTLRenderPipelineState?
    private var lensPipeline: MTLRenderPipelineState?
    private var water: MTLTexture?
    private var lastBoxes = [SIMD4<Float>]()
    /** 上次看的时候，玻璃框都要去哪儿。 */
    private var goal = [SIMD4<Float>]()
    private var watch: CFRunLoopObserver?
    private var chase: CADisplayLink?
    private var movedAt = 0.0
    /** 水自己的钟。停着就不走，补画一帧和重新动起来时浪都不会跳。 */
    private var tide = CACurrentMediaTime().truncatingRemainder(dividingBy: 3600)
    private var drawnAt = 0.0
    private var gap = SIMD4<Float>.zero
    /** 最后一帧画着的玻璃和它们此刻真正的位置，测试用来对。 */
    var glass: (drawn: [SIMD4<Float>], real: [SIMD4<Float>]) { (lastBoxes, config.map { lenses($0.lamp) } ?? []) }
    var chasing: Bool { chase != nil }

    // 水停着时玻璃照样会动：位移和淡入淡出常常只改外层，玻璃框自己不排版，动画又交给了合成层，应用收不到一帧一帧的通知。
    // 主循环每转完一圈比一次它们要去哪儿，变了才跟着屏幕刷新追。没有事做时主循环不转，不花电。
    override func didMoveToWindow() {
        super.didMoveToWindow()
        if let watch { CFRunLoopRemoveObserver(CFRunLoopGetMain(), watch, .commonModes) }
        watch = nil
        rest()
        guard window != nil else { return }
        // 排在界面提交（2000000）之后，这一圈的排版已经落定。
        watch = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, true, 2_000_001) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.glance() }
        }
        CFRunLoopAddObserver(CFRunLoopGetMain(), watch, .commonModes)
    }
    private func glance() {
        guard isPaused, let s = config, s.phase == .active else { return }
        let next = lenses(s.lamp, settled: true)
        guard next != goal else { return }
        goal = next
        movedAt = CACurrentMediaTime()
        guard chase == nil else { return }
        chase = CADisplayLink(target: self, selector: #selector(follow))
        chase?.add(to: .main, forMode: .common)
    }
    @objc private func follow() {
        guard isPaused, let s = config, s.phase == .active else { return rest() }
        if lenses(s.lamp) != lastBoxes {
            let old = draws
            draw()
            // 系统没给画布、没画成的不算，免得一直追下去。
            if draws != old { movedAt = CACurrentMediaTime() }
        }
        if CACurrentMediaTime() - movedAt > 0.5 { rest() }
    }
    private func rest() {
        chase?.invalidate()
        chase = nil
    }
    private func wake() {
        guard let s = config, s.phase == .active, !s.calm, !ProcessInfo.processInfo.isLowPowerModeEnabled else { return }
        preferredFramesPerSecond = window?.screen.maximumFramesPerSecond ?? 60
        if isPaused { isPaused = false }
    }
    @objc private func powerChanged() {
        guard config?.phase == .active else { return }
        draw()
    }
    /** settled 是动画走完以后的位置，不带就是此刻屏幕上的。 */
    private func lenses(_ lamp: Light, settled: Bool = false) -> [SIMD4<Float>] {
        var result = [gap]
        let root = settled ? layer : layer.presentation() ?? layer
        for marker in lamp.panes.allObjects {
            guard marker.window === window, marker.amount > 0 else { continue }
            let surface = settled ? marker.layer : marker.layer.presentation() ?? marker.layer
            let box = surface.convert(surface.bounds, to: root)
            guard box.intersects(bounds), box.width > 1, box.height > 1 else { continue }
            var opacity = Float(marker.amount)
            var current: CALayer? = surface
            while let c = current {
                opacity *= c.opacity
                if c.isHidden { opacity = 0; break }
                current = c.superlayer
            }
            guard opacity > 0 else { continue }
            result.append(.init(Float(box.midX), Float(box.midY), Float(box.width/2), Float(box.height/2)))
            let scale = min(box.width / max(1, surface.bounds.width), box.height / max(1, surface.bounds.height))
            result.append(.init(Float(marker.radius * scale), opacity, marker.pale ? 1 : 0, 0))
            if result.count == 17 { break }
        }
        return result
    }
    private var lastTouch = 0.0
    private var flood = 0.0
    private var before = [SIMD4<Float>]()
    private var palette = [SIMD4<Float>]()
    private(set) var draws = 0
    override init(frame: CGRect, device: MTLDevice?) {
        super.init(frame: frame, device: device)
        isPaused = true
        NotificationCenter.default.addObserver(self, selector: #selector(powerChanged),
                                               name: .NSProcessInfoPowerStateDidChange, object: nil)
        autoResizeDrawable = false
        isUserInteractionEnabled = false
        guard let device else { return }
        queue = device.makeCommandQueue()
        do {
            let lib = try device.makeLibrary(source: seaShader, options: nil)
            let p = MTLRenderPipelineDescriptor()
            p.vertexFunction = lib.makeFunction(name: "plane")
            p.fragmentFunction = lib.makeFunction(name: "sea")
            p.colorAttachments[0].pixelFormat = colorPixelFormat
            pipeline = try device.makeRenderPipelineState(descriptor: p)
            p.fragmentFunction = lib.makeFunction(name: "refractWater")
            lensPipeline = try device.makeRenderPipelineState(descriptor: p)
        } catch { assertionFailure(String(describing: error)) }
    }
    required init(coder: NSCoder) { fatalError() }
    override func layoutSubviews() {
        super.layoutSubviews()
        if drawableSize != bounds.size {
            drawableSize = bounds.size
            let spec = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: colorPixelFormat,
                width: max(1, Int(ceil(bounds.width / CGFloat(Mobile.look.cell[0])))),
                height: max(1, Int(ceil(bounds.height / CGFloat(Mobile.look.cell[1])))), mipmapped: false)
            spec.usage = [.renderTarget, .shaderRead]
            water = device?.makeTexture(descriptor: spec)
            draw()
        }
    }
    func configure(_ s: Sea) {
        let l = s.look
        let old = config
        let changed =
            old?.look != l || old?.faces != s.faces || old?.top != s.top || old?.shift != s.shift || old?.calm != s.calm
            || old?.phase != s.phase || old?.dimFish != s.dimFish
        config = s
        if s.lamp.basin !== self {
            s.lamp.basin = self
            s.lamp.wake = { [weak self] in self?.wake() }
        }
        if !changed && (s.calm || lastTouch == s.lamp.touched) { return }
        lastTouch = s.lamp.touched
        if let old, old.look != l, !s.calm {
            flood = CACurrentMediaTime()
            before = palette
        }
        if old?.look != l || old?.faces != s.faces {
            let key = l.hue.rawValue
            let phase = l.phase
            if let code = Mobile.paint[key]?[phase]?["gap"], let n = UInt32(code.dropFirst(), radix:16) {
                gap = SIMD4(rgb(n >> 8), Float(n & 255)/255)
            }
            palette = (Mobile.sky[key]![phase]! + Mobile.wash[key]![phase]!).map {
                SIMD4(rgb(UInt32($0.dropFirst(), radix: 16)!), 1)
            }
            palette.append(SIMD4(rgb(l.tint.lit), 1))
            palette.append(SIMD4(rgb(l.tint.deep), 1))
            for f in s.faces.prefix(5) { palette.append(SIMD4(rgb(l.night ? Face.of(f).color : Face.of(f).day), 1)) }
        }
        if s.phase == .active {
            // 滑动时只更新下一帧的参数，避免在显示回调之外又同步提交一遍水面。
            if isPaused { draw() }
            else if old?.look != l { wake() }
        } else {
            isPaused = true
            s.lamp.motion.stopDeviceMotionUpdates()
        }
    }
    override func draw(_ rect: CGRect) { render() }
    private func render() {
        guard let s = config, bounds.width > 0, let pipeline, let buffer = queue?.makeCommandBuffer(),
            let pass = currentRenderPassDescriptor, let drawable = currentDrawable,
            let lensPipeline, let water
        else { return }
        let lamp = s.lamp
        let now = CACurrentMediaTime()
        let idle = now - lamp.touched
        let still = s.calm || ProcessInfo.processInfo.isLowPowerModeEnabled
        let change = still ? 1 : min(1, (now - flood) / 0.7)
        if !still, !isPaused { tide = (tide + min(0.1, now - drawnAt)).truncatingRemainder(dividingBy: 3600) }
        drawnAt = now
        let time = Float(tide)
        let rate = SeaMotion.fps(active: s.phase == .active, still: still, idle: idle, transition: change < 1,
                                 maximum: window?.screen.maximumFramesPerSecond ?? 60, fish: !s.faces.isEmpty)
        let stop = rate == 0
        if stop != isPaused {
            isPaused = stop
            // 可能正停在玻璃动到一半的时候，停下以后重新比一遍。
            goal = []
        }
        if !stop && rate != preferredFramesPerSecond { preferredFramesPerSecond = rate }
        if stop {
            lamp.motion.stopDeviceMotionUpdates()
        } else if lamp.motion.isDeviceMotionAvailable {
            if !lamp.motion.isDeviceMotionActive {
                lamp.motion.deviceMotionUpdateInterval = 0.1
                lamp.motion.startDeviceMotionUpdates()
            }
            let angle = min(12, max(-12, (lamp.motion.deviceMotion?.gravity.x ?? 0) * 20))
            if abs(angle - lamp.roll) > 0.5 { lamp.roll = angle }
        }
        let point = lamp.point
        let header: [SIMD4<Float>] = [
            .init(
                Float(bounds.width), Float(bounds.height), Float(s.top) + Float(Mobile.look.surface), Float((s.shift + lamp.dragShift) * 0.25)),
            .init(
                s.calm ? 0 : time, s.look.night ? 1 : 0,
                Float(min(5, s.faces.count)), s.look.hue == .ink ? 1 : 0),
            .init(
                Float(point.x), Float(point.y), still ? 0 : Float(lamp.strength) * Float(max(0, 1 - idle / 0.6)),
                still ? 999 : Float(now - lamp.ring) * Float(Mobile.look.ring.speed)),
            .init(rgb(lamp.color ?? s.look.tint.lit), 1),
        ]
        let fraction = Float(change * change * (3 - 2 * change))
        let fade = SIMD4<Float>(fraction, Float(palette.count), s.dimFish ? 0.2 : 1, 0)
        let boxes = lenses(lamp)
        lastBoxes = boxes
        var values = header + [fade] + palette + (change < 1 ? before : [])
        values[4].w = Float(boxes.count / 2)
        // 光网只算一次每格，玻璃按点采样，保留弯过来的格缝。
        let first = MTLRenderPassDescriptor()
        first.colorAttachments[0].texture = water
        first.colorAttachments[0].loadAction = .dontCare
        first.colorAttachments[0].storeAction = .store
        guard let enc = buffer.makeRenderCommandEncoder(descriptor: first) else { return }
        enc.setRenderPipelineState(pipeline)
        values.withUnsafeBytes { enc.setFragmentBytes($0.baseAddress!, length: $0.count, index: 0) }
        enc.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        enc.endEncoding()
        guard let second = buffer.makeRenderCommandEncoder(descriptor: pass) else { return }
        second.setRenderPipelineState(lensPipeline)
        second.setFragmentTexture(water, index: 0)
        values.withUnsafeBytes { second.setFragmentBytes($0.baseAddress!, length: $0.count, index: 0) }
        boxes.withUnsafeBytes { second.setFragmentBytes($0.baseAddress!, length: $0.count, index: 1) }
        second.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        second.endEncoding()
        buffer.present(drawable)
        buffer.commit()
        draws += 1
        #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-count"), stop || draws % 20 == 0 {
                try? Data(String(draws).utf8).write(to: URL.cachesDirectory.appending(path: "sea.count"), options: .atomic)
            }
        #endif
    }
}

private let seaShader = """
    #include <metal_stdlib>
    using namespace metal;
    vertex float4 plane(uint i [[vertex_id]]) { return float4(i==1?3.:-1.,i==2?3.:-1.,0,1); }
    float bayer(float2 c);
    constant float2 grid=float2(\(Mobile.look.cell[0]),\(Mobile.look.cell[1]));
    constant float bevel=\(Mobile.look.refract.bezel).;
    constant float ior=\(Mobile.look.refract.ior);
    float bend(float u){
      float t=1.-saturate(u);
      float a=atan(\(Mobile.look.refract.slope)*t*t/pow(max(.00001,1.-t*t*t),2./3.));
      return \(Mobile.look.refract.depth).*tan(a-asin(sin(a)/ior))/sqrt(ior*ior-1.);
    }
    fragment float4 refractWater(float4 pos [[position]],constant float4 *u [[buffer(0)]],
      constant float4 *lenses [[buffer(1)]],texture2d<float> water [[texture(0)]]){
      float2 p=pos.xy,normal=0.;
      float glass=0.,shift=0.,pale=0.,shine=0.;
      for(int i=0;i<int(u[4].w);++i){
        float4 box=lenses[2*i+1],style=lenses[2*i+2];
        float2 v=p-box.xy;
        float r=min(style.x,min(box.z,box.w));
        float2 d=abs(v)-box.zw+r;
        float2 n=max(d,0.);
        float h=r-length(n)-min(0.,max(d.x,d.y));
        // 复用边线距离，不为每次触摸重画整张渐变。
        shine=max(shine,style.y*saturate(1.-abs(h-.6))*u[2].z*saturate(1.-distance(pos.xy,u[2].xy)/\(Mobile.look.touch.reach).));
        h-=1.25;
        if(h<0.) continue;
        glass=max(glass,style.y);
        pale=max(pale,style.z*style.y);
        if(h<bevel){
          normal=sign(v)*(length(n)>.001?normalize(n):(d.x>d.y?float2(1,0):float2(0,1)));
          shift=bend(h/bevel)*style.y;
          p-=normal*shift;
          break;
        }
      }
      constexpr sampler soft(coord::pixel,address::clamp_to_edge,filter::linear);
      constexpr sampler crisp(coord::pixel,address::clamp_to_edge,filter::nearest);
      float2 at=p/grid;
      float3 col=water.sample(crisp,at).rgb;
      if(glass>0.){
        float3 light=water.sample(soft,at).rgb;
        float gray=dot(light,float3(.2126,.7152,.0722));
        col=mix(col,mix(float3(gray),light,\(Mobile.look.refract.saturate)),glass);
        // 格内沿用水面的有序抖动，格缝本身保持锐利。
        float grain=bayer(floor(at))-.5;
        col=mix(col,float3(.99),pale*.65);
        col+=mix(float3(.136+pale*.09),u[15].rgb*.187,u[1].y)*grain*glass;
        col+=shift/\(Mobile.look.refract.depth).*.14*u[15].rgb;
      }
      if(p.y>=u[0].z && any(fract(at)*grid<1.)){
        col=mix(col,lenses[0].rgb,lenses[0].a*mix(.46,.78,glass));
      }
      return float4(mix(col,float3(1.),shine*.55),1);
    }
    float h1(float n){return fract(sin(n)*43758.5453);}
    float2 h2(float2 p){return fract(sin(float2(dot(p,float2(127.1,311.7)),dot(p,float2(269.5,183.3))))*43758.5453);}
    float n1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h1(i),h1(i+1.),f);}
    float web(float2 p,float t){
     float2 g=floor(p),f=fract(p);float a=8.,b=8.;
     for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      float2 o=float2(x,y),k=6.2831*h2(g+o),s=.5+.4*float2(sin(t+k.x),cos(t*1.17+k.y));float d=length(o+s-f);
      if(d<a){b=a;a=d;}else if(d<b)b=d;
     }
     return 1.-smoothstep(0.,.26,b-a);
    }
    float cell2(float2 a){return 3.*a.y+2.*a.x-4.*a.x*a.y;}
    float bayer(float2 c){float2 a=fract(floor(c)/4.)*4.;return(4.*cell2(fmod(a,2.))+cell2(floor(a/2.))+.5)/16.;}
    fragment float4 sea(float4 pos [[position]],constant float4 *u [[buffer(0)]]) {
     float2 wh=u[0].xy,pt=pos.xy*grid;pt.x-=round(u[0].w);
     float sky=u[0].z,t=u[1].x,night=u[1].y,count=u[1].z,ink=u[1].w,x=floor(pt.x/8.)*8.,y=pt.y;
     float edge=sky-\(Mobile.look.wave.lift).+\(Mobile.look.wave.snap).*round((\(Mobile.look.wave.base).+\(Mobile.look.wave.high[0]).*sin(x*\(Mobile.look.wave.long[0])+t*\(Mobile.look.wave.fast[0]))+\(Mobile.look.wave.high[1]).*sin(x*\(Mobile.look.wave.long[1])+t*\(Mobile.look.wave.fast[1])))/\(Mobile.look.wave.snap).);
     constant float4 *skin=u+5;
     float far=length(max(u[2].xy,wh-u[2].xy));
     if(u[4].x<1. && distance(pt,u[2].xy)>u[4].x*far)skin+=int(u[4].y);
     float3 lit=skin[10].rgb;
     if(y<edge) return float4(mix(mix(skin[0].rgb,skin[1].rgb,saturate(y/sky/.6)),skin[2].rgb,saturate((y/sky-.6)/.4)),1);
     float stops[]={sky-6.,sky+3.,sky+24.,sky+46.,max(sky+60.,wh.y*.34),wh.y*.76,wh.y};
     float3 base=skin[3].rgb;
     for(int i=1;i<7;i++)base=mix(base,skin[3+i].rgb,saturate((y-stops[i-1])/max(1.,stops[i]-stops[i-1])));
     float2 cell=float2(\(Mobile.look.cell[0]),\(Mobile.look.cell[1])),c=floor(pt/cell),p=(c+.5)*cell,q=p;
     float depth=saturate((p.y-sky)/(wh.y-sky)),sum=0.; float3 tint=0.;
     float2 d=p-u[2].xy;float r=length(d)+.01,k=max(0.,1.-abs(r-u[2].w)/\(Mobile.look.ring.wide).)*max(0.,1.-u[2].w/\(Mobile.look.ring.reach).);
     q+=d/r*k*\(Mobile.look.ring.push).;sum+=k*k;tint+=u[3].rgb*k*k;
     float2 v=q-float2(wh.x*.8,-wh.y*.62);float a=atan2(v.x,v.y);
     float shaft=pow(n1(a*13.+t*.06)*.6+n1(a*31.-t*.1)*.4,2.4)*exp(-depth*2.3);
     float z=mix(62.,116.,depth),busy=min(1.,count*.3);
     float w=web(q/z+float2(t*.035,0.),t*.5)*.62+web(q/(z*.58)+7.3,t*.66)*.38;w*=w;
     float light=shaft*(.58+.6*busy)+w*(.75*exp(-depth*7.)+.4*smoothstep(.62,1.,depth)+.07)*(.6+.5*busy);
     light+=u[2].z*exp(-dot(d,d)/22000.)*(.1+.85*w);
     float hush=smoothstep(-2.,38.,p.x)*(1.-smoothstep(wh.x-38.,wh.x,p.x));
     // 主文区减弱直射光，面板内保留底部光网。
     hush*=1.-.60*smoothstep(.60,.91,depth);
     if(ink>0.)lit=night>0.?float3(.56,.78,.84):float3(.2,.42,.52);
     sum+=light;tint+=lit*light;
     for(int i=0;i<int(count);i++){
       float fishX=fract((float(i)+.5)/count+t*13./(wh.x+28.))*(wh.x+28.)-14.;
       float2 f=floor(pt/cell)-floor(float2(fishX,sky+38.+6.*sin(t+i))/cell);
       if((abs(f.x)<=1.&&abs(f.y)<=1.&&!(f.x==1.&&f.y==-1.))||
          (abs(f.x)==2.&&f.y==0.)||(f.x==-3.&&abs(f.y)==1.))
          base=mix(base,u[17+i].rgb,.82*u[4].z);
     }
     float lv=floor(min(sum,1.)*6.+bayer(c))/6.;
     float alpha=lv*mix(.30,.42,night)*(1.-.72*hush);
     base=mix(base,tint/max(.001,sum)+night*base,alpha);
     float flow=sin(pt.x*.011-t*.5+sin(y*.013+t*.16)*1.7)*.5+.5;
     if(fmod(c.x,5.)<1. && fmod(c.y,3.)<1.)base=mix(base,lit,(.035+flow*flow*flow*.1)*(1.-.72*hush));
     if(y<edge+\(Mobile.look.cell[1]).)base=mix(base,lit,.66+.34*pow(max(0.,sin(x*.006-t*.45)),10.));
     return float4(base,1);
    }
    """

// 灯只旁观手指，不能把抬手从触控板或批准按钮抢走。
struct LampObserver: UIViewRepresentable {
    let light: Light
    final class Host: UIView {
        var observer: Observer?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if let observer {
                observer.view?.removeGestureRecognizer(observer)
                window?.addGestureRecognizer(observer)
            }
        }
    }
    final class Observer: UIGestureRecognizer, UIGestureRecognizerDelegate {
        var light: Light?
        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            guard let light, let touch = touches.first else { return }
            light.point = touch.location(in: view)
            light.strength = 1
            light.ripple()
        }
        override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
            guard let light, let touch = touches.first else { return }
            light.point = touch.location(in: view)
            light.touched = CACurrentMediaTime()
        }
        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { finish() }
        override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { finish() }
        override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
        override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }
        private func finish() {
            state = .failed
            withAnimation(.easeOut(duration: Double(Mobile.look.touch.fade) / 1000)) { light?.strength = 0 }
        }
    }
    func makeUIView(context: Context) -> Host {
        let host = Host()
        let observer = Observer(target: nil, action: nil)
        observer.light = light
        observer.cancelsTouchesInView = false
        observer.delaysTouchesBegan = false
        observer.delaysTouchesEnded = false
        host.isUserInteractionEnabled = false
        host.observer = observer
        return host
    }
    func updateUIView(_ view: Host, context: Context) {}
}

#if DEBUG && targetEnvironment(simulator)
@MainActor final class FrameProbe: NSObject {
    static let shared = FrameProbe()
    var link: CADisplayLink?
    var start = 0.0, last = 0.0, cpu: UInt64 = 0
    var samples = [[Double]]()
    var event = "", count = [String: Int]()
    func begin(_ name: String) {
        guard ProcessInfo.processInfo.arguments.contains("-probe"), link == nil else { return }
        count[name, default: 0] += 1
        start = CACurrentMediaTime(); last = start
        cpu = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        event = name + "-" + String(count[name]!)
        samples = []
        link = CADisplayLink(target: self, selector: #selector(frame))
        link?.add(to: .main, forMode: .common)
    }
    @objc func frame() {
        let now = CACurrentMediaTime(), used = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
        samples.append([(now - last) * 1000, Double(used - cpu) / 1e6])
        last = now; cpu = used
        if now - start >= 0.7 {
            link?.invalidate(); link = nil
            try? JSONEncoder().encode(samples).write(to: URL.cachesDirectory.appending(path: event + ".json"))
        }
    }
}
#endif

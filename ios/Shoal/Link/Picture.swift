// 电脑画面：直连和中转两路，谁先有真画面就给谁看；换路、断线时把眼前这一帧垫着，中间不露黑底。
import AVFoundation
import CoreImage
import ImageIO
import Observation
import UIKit
import WebRTC

@MainActor @Observable final class Picture {
    /** 有没有东西可看（垫着的旧画面也算）。 */
    private(set) var preview: CGImage?
    private(set) var visible = false
    /** 看着的是垫着的旧画面：这时不许操作，免得对着旧图点下去。 */
    private(set) var held = false

    @ObservationIgnored let view = PictureView()
    @ObservationIgnored private let clock: Clock
    @ObservationIgnored private var queue: FrameQueue<[UInt8]>!
    @ObservationIgnored var relayDisplayed: () -> Void = {}
    @ObservationIgnored private var pendingVideo: CGSize?
    @ObservationIgnored private var preferred: Link?
    @ObservationIgnored var sized: (CGSize) -> Void = { _ in }

    init(clock: Clock) {
        self.clock = clock
        queue = FrameQueue(clock: clock) { [weak self] bytes, still, done in
            DispatchQueue.global(qos: .userInteractive).async {
                let image = Self.decode(bytes)
                DispatchQueue.main.async { MainActor.assumeIsolated {
                    if let image, still() { self?.show(image) }
                    done()
                } }
            }
        }
        view.video.first = { [weak self] size in self?.direct(size) }
    }
    nonisolated static func fits(_ width: Int, _ height: Int) -> Bool {
        (1...8192).contains(width) && (1...8192).contains(height) && width * height <= 25_165_824
    }
    nonisolated static func decode(_ bytes: [UInt8]) -> CGImage? {
        guard bytes.count <= SocketWire.messageLimit, bytes.starts(with: [0xff, 0xd8]),
              let s = CGImageSourceCreateWithData(Data(bytes) as CFData, nil),
              CGImageSourceGetType(s) as String? == "public.jpeg",
              let props = CGImageSourceCopyPropertiesAtIndex(s, 0, [kCGImageSourceShouldCache: false] as CFDictionary) as? [CFString: Any],
              let width = props[kCGImagePropertyPixelWidth] as? Int, let height = props[kCGImagePropertyPixelHeight] as? Int,
              fits(width, height) else { return nil }
        // 现在就解开，不留到上屏那一刻卡主线程
        return CGImageSourceCreateImageAtIndex(s, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
    }

    func previewLast() {
        if preferred == .direct, let buffer = view.video.lastFrame {
            let image = CIImage(cvPixelBuffer:buffer)
            let small = image.transformed(by:CGAffineTransform(scaleX:960/image.extent.width,y:960/image.extent.width))
            preview = CIContext().createCGImage(small,from:small.extent)
        } else if let still = view.stillFrame { preview = still }
    }
    func track(_ t: AnyObject?) {
        pendingVideo = nil
        view.video.track = t as? RTCVideoTrack
        if t == nil { hold(); queue.reset() }
    }
    func jpeg(_ bytes: [UInt8], ack: @escaping () -> Void) { queue.push(bytes, ack: ack) }
    func swap() {
        hold()
        queue.reset()
        pendingVideo = nil; preferred = nil
        view.video.track = nil
    }
    func link(_ l: Link?) {
        preferred = l
        view.prefer(l)
        if l == .direct {
            queue.reset()
            if let pendingVideo { direct(pendingVideo) }
        }
    }
    private func show(_ image: CGImage) {
        view.still(image)
        if preview == nil { preview = image }
        fresh()
        relayDisplayed()
        sized(CGSize(width: image.width, height: image.height))
    }
    private func direct(_ size: CGSize) {
        guard preferred == .direct else { pendingVideo = size; return }
        pendingVideo = nil
        view.live()
        if preview == nil { previewLast() }
        fresh()
        if size.width > 0 { sized(size) }
    }
    private func fresh() {
        if held { held = false }
        if !visible { visible = true }
    }
    func hold() {
        guard visible else { return }
        // 多久都留着，压暗、不许操作：回来看到的还是离开前的样子
        held = true
    }
    /** 上次离开时存的那一帧。 */
    func restore(_ jpeg: [UInt8]) {
        guard !visible, let image = Self.decode(jpeg) else { return }
        preview = image
        view.still(image)
        visible = true; held = true
    }
    /** 眼前这一帧，存起来下次先垫上。 */
    var frame: Data? {
        guard visible else { return nil }
        previewLast()
        return preview.flatMap { UIImage(cgImage:$0).jpegData(compressionQuality:0.7) }
    }
    func clear() {
        preview = nil
        held = false; visible = false
        pendingVideo = nil; preferred = nil
        view.video.track = nil
        queue.reset()
        view.wipe()
    }
    /** 演示用的静态画面。 */
    func demo(_ image: CGImage) { preview = image; view.still(image); visible = true; held = false }
}

/** 两层叠着：直连的视频，中转的图。 */
final class PictureView: UIView {
    let video = VideoLayer()
    private let image = CALayer()
    private let shade = UIView()
    private var showingVideo = false, preferred: Link?

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        clipsToBounds = true
        backgroundColor = .black
        image.contentsGravity = .resize
        image.minificationFilter = .trilinear
        layer.addSublayer(image)
        addSubview(video)
        video.isHidden = true
        shade.backgroundColor = .black; shade.alpha = 0
        addSubview(shade)
    }
    required init?(coder: NSCoder) { fatalError() }
    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin(); CATransaction.setDisableActions(true)
        image.frame = bounds
        CATransaction.commit()
        video.frame = bounds
        shade.frame = bounds
    }
    /** 断着的时候画面是旧的，压暗一点。 */
    func dim(_ on: Bool) {
        let a: CGFloat = on ? 0.55 : 0
        if shade.alpha != a { UIView.animate(withDuration: 0.3) { self.shade.alpha = a } }
    }
    var stillFrame: CGImage? { image.contents as! CGImage? }
    func still(_ i: CGImage) {
        CATransaction.begin(); CATransaction.setDisableActions(true)
        image.contents = i
        CATransaction.commit()
        if preferred != .direct || !showingVideo { showingVideo = false; video.isHidden = true }
    }
    func live() {
        showingVideo = true
        video.isHidden = false
    }
    func prefer(_ l: Link?) { preferred = l }
    /** 几百万像素不留着，马上还回去。 */
    func wipe() { image.contents = nil; video.isHidden = true; showingVideo = false }
}

/** 直连的视频。不用 WebRTC 自带的 RTCMTLVideoView：它在模拟器里画不出硬件解码的帧，只有黑底。
 系统的视频层两边都行，还不占我们的 GPU 时间。 */
final class VideoLayer: UIView {
    var first: (CGSize) -> Void = { _ in }
    override class var layerClass: AnyClass { AVSampleBufferDisplayLayer.self }
    private var sink: Sink?
    var lastFrame: CVPixelBuffer? { sink?.latest }
    // 屏幕移到窗口外时系统可能丢掉首帧，静止桌面不会立刻再发一帧。
    func reveal() { sink?.replay() }
    var track: RTCVideoTrack? {
        didSet {
            guard track !== oldValue else { return }
            if let sink { oldValue?.remove(sink) }
            sink = nil
            guard let track else { return }
            // 每条轨道有自己的接收器，上一条已排入主队列的回调不能唤醒新屏幕。
            let next = Sink()
            next.out = (layer as! AVSampleBufferDisplayLayer).sampleBufferRenderer
            next.seen = { [weak self, weak next] size in
                DispatchQueue.main.async { MainActor.assumeIsolated {
                    guard let next, self?.sink === next else { return }
                    self?.first(size)
                } }
            }
            sink = next
            track.add(next)
        }
    }
    init() {
        super.init(frame: .zero)
        let l = layer as! AVSampleBufferDisplayLayer
        l.videoGravity = .resize
    }
    required init?(coder: NSCoder) { fatalError() }

    /** 在 WebRTC 的解码线程上收帧，直接交给系统，不经过主线程。 */
    private final class Sink: NSObject, RTCVideoRenderer {
        var seen: (CGSize) -> Void = { _ in }
        var out: AVSampleBufferVideoRenderer?
        private let lock = NSLock()
        private var sample: CMSampleBuffer?
        var latest: CVPixelBuffer? { lock.withLock { sample.flatMap { CMSampleBufferGetImageBuffer($0) } } }
        func replay() {
            lock.withLock {
                if let sample,let out { out.enqueue(sample) }
            }
        }
        private var armed = true, last = CGSize.zero, format: CMVideoFormatDescription?, pool: CVPixelBufferPool?, poolSize = CGSize.zero
        func setSize(_ size: CGSize) {}
        func renderFrame(_ frame: RTCVideoFrame?) {
            guard let frame else { return }
            let size = CGSize(width: Int(frame.width), height: Int(frame.height))
            guard Picture.fits(Int(frame.width), Int(frame.height)), let pixels = (frame.buffer as? RTCCVPixelBuffer)?.pixelBuffer ?? copy(frame.buffer.toI420(), size), let sample = wrap(pixels), let out else { return }
            if out.status == .failed || out.requiresFlushToResumeDecoding { out.flush() }
            if lock.withLock({ out.enqueue(sample); self.sample = sample; let go = armed || size != last; armed = false; last = size; return go }) { seen(size) }
        }
        private func wrap(_ pixels: CVPixelBuffer) -> CMSampleBuffer? {
            if format.map({ !CMVideoFormatDescriptionMatchesImageBuffer($0, imageBuffer: pixels) }) ?? true { CMVideoFormatDescriptionCreateForImageBuffer(allocator: nil, imageBuffer: pixels, formatDescriptionOut: &format) }
            guard let format else { return nil }
            var time = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()), decodeTimeStamp: .invalid), sample: CMSampleBuffer?
            CMSampleBufferCreateReadyWithImageBuffer(allocator: nil, imageBuffer: pixels, formatDescription: format, sampleTiming: &time, sampleBufferOut: &sample)
            // 到了就放，不排队
            if let sample, let list = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true) as? [NSMutableDictionary] { list.first?[kCMSampleAttachmentKey_DisplayImmediately] = true }
            return sample
        }
        /** 软件解码出来的是三块分开的平面，系统要的是两块。 */
        private func copy(_ b: RTCI420BufferProtocol, _ size: CGSize) -> CVPixelBuffer? {
            if poolSize != size {
                poolSize = size; pool = nil
                CVPixelBufferPoolCreate(nil, nil, [kCVPixelBufferWidthKey: size.width, kCVPixelBufferHeightKey: size.height, kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pool)
            }
            var made: CVPixelBuffer?
            guard let pool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made) == kCVReturnSuccess, let p = made else { return nil }
            CVPixelBufferLockBaseAddress(p, []); defer { CVPixelBufferUnlockBaseAddress(p, []) }
            guard let y = CVPixelBufferGetBaseAddressOfPlane(p, 0), let uv = CVPixelBufferGetBaseAddressOfPlane(p, 1)?.assumingMemoryBound(to: UInt8.self) else { return nil }
            let ys = CVPixelBufferGetBytesPerRowOfPlane(p, 0), uvs = CVPixelBufferGetBytesPerRowOfPlane(p, 1), w = Int(b.width), cw = Int(b.chromaWidth)
            for r in 0..<Int(b.height) { memcpy(y + r * ys, b.dataY + r * Int(b.strideY), w) }
            for r in 0..<Int(b.chromaHeight) {
                let line = uv + r * uvs, u = b.dataU + r * Int(b.strideU), v = b.dataV + r * Int(b.strideV)
                for c in 0..<cw { line[c * 2] = u[c]; line[c * 2 + 1] = v[c] }
            }
            return p
        }
    }
}

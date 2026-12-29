// 电脑画面：直连和中转两路，谁先有真画面就给谁看；换路、断线时把眼前这一帧垫着，中间不露黑底。
import Accelerate
import AVFoundation
import CoreImage
import ImageIO
import Observation
import UIKit
import WebRTC

@MainActor @Observable final class Picture {
    /** 有没有东西可看（垫着的旧画面也算）。 */
    private(set) var preview: CGImage?
    @ObservationIgnored var visibilityChanged: () -> Void = {}
    private(set) var visible = false { didSet { if visible != oldValue { visibilityChanged() } } }
    /** 看着的是垫着的旧画面：这时不许操作，免得对着旧图点下去。 */
    private(set) var held = false { didSet { if held != oldValue { visibilityChanged() } } }
    /** 实际收到的画面多大，不是电脑屏幕多大。 */
    private(set) var size = CGSize.zero

    /** 画面在屏幕上占多少物理像素。空的是还在变，先拿源图直接贴。 */
    @ObservationIgnored private var target: CGSize?
    @ObservationIgnored private var fitTimer: Ticket?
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
            let target = self?.target
            DispatchQueue.global(qos: .userInteractive).async {
                // 原画一张解开有几十 MB，这个线程自己的池子不会马上清
                autoreleasepool {
                    let image = Self.decode(bytes), fine = image.flatMap { i in target.flatMap { Self.shrink(i, $0) } }
                    DispatchQueue.main.async { MainActor.assumeIsolated {
                        if let image, still() { self?.show(image, fine, for: target) }
                        done()
                    } }
                }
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

    /**
     缩到正好那么多像素。交给系统贴图时现缩的话，每个点只看源图里相邻的四个，3024 宽缩进竖屏会漏掉细线，字也断。
     源图不比要的大就返回空，直接贴源图。
     */
    nonisolated static func shrink(_ image: CGImage, _ size: CGSize) -> CGImage? {
        let w = Int(size.width), h = Int(size.height)
        guard w > 0, h > 0, w < image.width, h < image.height else { return nil }
        let space = image.colorSpace.flatMap { $0.model == .rgb && $0.supportsOutput ? $0 : nil } ?? CGColorSpace(name: CGColorSpace.sRGB)!
        guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return nil }
        c.interpolationQuality = .high
        c.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        return c.makeImage()
    }
    /** 视频的一帧，亮度和色彩两块各缩各的。系统的 VTPixelTransferSession 更省事，但它也只看相邻几个点，细线忽深忽浅。 */
    nonisolated static func shrink(_ from: CVPixelBuffer, into to: CVPixelBuffer) -> Bool {
        CVPixelBufferLockBaseAddress(from, .readOnly); CVPixelBufferLockBaseAddress(to, [])
        defer { CVPixelBufferUnlockBaseAddress(to, []); CVPixelBufferUnlockBaseAddress(from, .readOnly) }
        func plane(_ p: CVPixelBuffer, _ i: Int) -> vImage_Buffer {
            vImage_Buffer(data: CVPixelBufferGetBaseAddressOfPlane(p, i), height: vImagePixelCount(CVPixelBufferGetHeightOfPlane(p, i)),
                          width: vImagePixelCount(CVPixelBufferGetWidthOfPlane(p, i)), rowBytes: CVPixelBufferGetBytesPerRowOfPlane(p, i))
        }
        var y = plane(from, 0), uv = plane(from, 1), smallY = plane(to, 0), smallUV = plane(to, 1)
        return vImageScale_Planar8(&y, &smallY, nil, vImage_Flags(kvImageNoFlags)) == kvImageNoError
            && vImageScale_CbCr8(&uv, &smallUV, nil, vImage_Flags(kvImageNoFlags)) == kvImageNoError
    }
    /** 垫着看的、存下来的那张不用原画：几十 MB 一直占着没有用处。 */
    private static func small(_ image: CGImage) -> CGImage {
        let k = 1920 / CGFloat(max(image.width, image.height))
        return k < 1 ? shrink(image, CGSize(width: (CGFloat(image.width) * k).rounded(), height: (CGFloat(image.height) * k).rounded())) ?? image : image
    }

    /** 画面在屏幕上换了大小。变的时候先贴源图，停稳了再缩一张正好的。 */
    func shown(_ px: CGSize) {
        target = nil
        view.loose()
        fitTimer?.cancel()
        fitTimer = clock.after(Clarity.settle) { [weak self] in self?.settle(px) }
    }
    private func settle(_ px: CGSize) {
        target = px
        view.video.fit(px)
        guard let image = view.stillFrame else { return }
        DispatchQueue.global(qos: .userInitiated).async {
            let fine = Self.shrink(image, px)
            DispatchQueue.main.async { MainActor.assumeIsolated { [weak self] in
                guard let self, self.target == px, self.view.stillFrame === image else { return }
                self.view.still(image, fine)
            } }
        }
    }

    func previewLast() {
        if preferred == .direct, let buffer = view.video.lastFrame {
            let image = CIImage(cvPixelBuffer:buffer)
            let small = image.transformed(by:CGAffineTransform(scaleX:960/image.extent.width,y:960/image.extent.width))
            preview = CIContext().createCGImage(small,from:small.extent)
        } else if let still = view.stillFrame { preview = Self.small(still) }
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
    private func show(_ image: CGImage, _ fine: CGImage?, for px: CGSize?) {
        // 解这一张时画面又换了大小：缩好的那张作废，补一张
        view.still(image, px == target ? fine : nil)
        if px != target, let target { settle(target) }
        if preview == nil { preview = Self.small(image) }
        fresh()
        relayDisplayed()
        trace("jpeg \(image.width) \(image.height)")
        let now = CGSize(width: image.width, height: image.height)
        if size != now { size = now }
        sized(now)
    }
    private func direct(_ size: CGSize) {
        guard preferred == .direct else { pendingVideo = size; return }
        pendingVideo = nil
        view.live()
        if preview == nil { previewLast() }
        fresh()
        guard size.width > 0 else { return }
        if self.size != size { self.size = size }
        sized(size)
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
        size = .zero
        pendingVideo = nil; preferred = nil
        view.video.track = nil
        queue.reset()
        view.wipe()
    }
    /** 演示用的静态画面。 */
    func demo(_ image: CGImage) { preview = image; size = CGSize(width: image.width, height: image.height); view.still(image); visible = true; held = false }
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
        // 转屏的动画里外框是当场换大小的，视频慢慢变就会露出底下的黑
        video.frame = bounds
        shade.frame = bounds
        CATransaction.commit()
    }
    /** 断着的时候画面是旧的，压暗一点。 */
    func dim(_ on: Bool) {
        let a: CGFloat = on ? 0.55 : 0
        if shade.alpha != a { UIView.animate(withDuration: 0.3) { self.shade.alpha = a } }
    }
    private(set) var stillFrame: CGImage?
    /** fine 是按屏幕像素缩好的那张，没有就贴源图。 */
    func still(_ i: CGImage, _ fine: CGImage? = nil) {
        stillFrame = i
        CATransaction.begin(); CATransaction.setDisableActions(true)
        image.contents = fine ?? i
        CATransaction.commit()
        if preferred != .direct || !showingVideo { showingVideo = false; video.isHidden = true }
    }
    /** 正在放大缩小：两路都换回源图，放大的地方当场就看得见细处。 */
    func loose() {
        if let stillFrame, image.contents as! CGImage? !== stillFrame { still(stillFrame) }
        video.fit(nil)
    }
    func live() {
        showingVideo = true
        video.isHidden = false
    }
    func prefer(_ l: Link?) { preferred = l }
    /** 几百万像素不留着，马上还回去。 */
    func wipe() { image.contents = nil; stillFrame = nil; video.isHidden = true; showingVideo = false }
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
    /** 画面在屏幕上占多少物理像素；空的就按收到的原样贴。静止的桌面不会再来一帧，眼前这帧马上重贴。 */
    func fit(_ px: CGSize?) {
        guard px != target else { return }
        target = px
        guard let sink else { return }
        // 排着队来：放开和停稳前后脚到，颠倒了就停在没缩的那张上
        line.async { sink.fit(px) }
    }
    private var target: CGSize?
    private let line = DispatchQueue(label: "picture.fit", qos: .userInteractive)
    var track: RTCVideoTrack? {
        didSet {
            guard track !== oldValue else { return }
            if let sink { oldValue?.remove(sink) }
            sink = nil
            guard let track else { return }
            // 每条轨道有自己的接收器，上一条已排入主队列的回调不能唤醒新屏幕。
            let next = Sink()
            next.out = (layer as! AVSampleBufferDisplayLayer).sampleBufferRenderer
            next.fit(target)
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
        /** 收到的那帧，没缩过。 */
        private var source: CVPixelBuffer?, target: CGSize?
        var latest: CVPixelBuffer? { lock.withLock { source } }
        func replay() { lock.withLock { if let source { put(source) } } }
        func fit(_ px: CGSize?) {
            lock.withLock {
                guard px != target else { return }
                target = px
                if let source { put(source) }
            }
        }
        private var armed = true, last = CGSize.zero, format: CMVideoFormatDescription?, pool: CVPixelBufferPool?, poolSize = CGSize.zero
        private var fine: CVPixelBufferPool?, fineSize = CGSize.zero, fineKind: OSType = 0
        /** 在锁里叫。 */
        private func put(_ pixels: CVPixelBuffer) {
            guard let out, let sample = wrap(shrink(pixels) ?? pixels) else { return }
            if out.status == .failed || out.requiresFlushToResumeDecoding { out.flush() }
            out.enqueue(sample)
        }
        /** 和中转那路一样，缩到正好的像素再给系统。电脑按 fit 传来的本来就差不多大，多数时候不用缩。 */
        private func shrink(_ pixels: CVPixelBuffer) -> CVPixelBuffer? {
            guard let target, Int(target.width) < CVPixelBufferGetWidth(pixels), Int(target.height) < CVPixelBufferGetHeight(pixels) else { return nil }
            let kind = CVPixelBufferGetPixelFormatType(pixels)
            // 别的格式（10 位的）照原样给系统
            guard [kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, kCVPixelFormatType_420YpCbCr8BiPlanarFullRange].contains(kind) else { return nil }
            if fineSize != target || fineKind != kind {
                fineSize = target; fineKind = kind; fine = nil
                CVPixelBufferPoolCreate(nil, nil, [kCVPixelBufferWidthKey: target.width, kCVPixelBufferHeightKey: target.height, kCVPixelBufferPixelFormatTypeKey: kind, kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &fine)
            }
            var made: CVPixelBuffer?
            guard let fine, CVPixelBufferPoolCreatePixelBuffer(nil, fine, &made) == kCVReturnSuccess, let made, Picture.shrink(pixels, into: made) else { return nil }
            // 颜色怎么换算写在附件里，不带过去会偏色
            CVBufferPropagateAttachments(pixels, made)
            return made
        }
        func setSize(_ size: CGSize) {}
        func renderFrame(_ frame: RTCVideoFrame?) {
            guard let frame else { return }
            let size = CGSize(width: Int(frame.width), height: Int(frame.height))
            trace("video \(frame.width) \(frame.height)")
            guard Picture.fits(Int(frame.width), Int(frame.height)), let pixels = (frame.buffer as? RTCCVPixelBuffer)?.pixelBuffer ?? copy(frame.buffer.toI420(), size), out != nil else { return }
            if lock.withLock({ source = pixels; put(pixels); let go = armed || size != last; armed = false; last = size; return go }) { seen(size) }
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

/** 真后台联调用：带 -trace 启动时，收到的每张画面、发出去的 fit 都记到缓存目录，测试从模拟器外面读。正式版里什么都不剩。 */
@inline(__always) func trace(_ what: @autoclosure () -> String) {
    #if DEBUG && targetEnvironment(simulator)
    Trace.shared?.note(what())
    #endif
}
#if DEBUG && targetEnvironment(simulator)
final class Trace: @unchecked Sendable {
    static let shared = ProcessInfo.processInfo.arguments.contains("-trace") ? Trace() : nil
    private let line = DispatchQueue(label: "trace"), file: FileHandle?
    private init() {
        // 上轮断线后若没收到心跳通知，未消费的测试信号不能跟着下次启动。
        if probe { try? FileManager.default.removeItem(at: signal) }
        let at = URL.cachesDirectory.appending(path: "trace.txt")
        FileManager.default.createFile(atPath: at.path, contents: nil)
        file = try? FileHandle(forWritingTo: at)
    }
    private let signal = URL.cachesDirectory.appending(path: "test-input")
    private let probe = ProcessInfo.processInfo.arguments.contains("-lossProbe")
    func takeInput() -> Bool {
        guard probe else { return false }
        guard FileManager.default.fileExists(atPath: signal.path) else { return false }
        do { try FileManager.default.removeItem(at: signal); return true } catch { return false }
    }
    func note(_ what: String) {
        let at = Date().timeIntervalSince1970 * 1000
        line.async { [file] in try? file?.write(contentsOf: Data("\(Int(at)) \(what)\n".utf8)) }
    }
}
#endif

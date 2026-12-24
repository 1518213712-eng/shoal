import Foundation
import ScreenCaptureKit
import CoreImage

// 旧网页和 iPhone 仍用 Electron 的流。无光标流单独走 fd 3，避免大帧堵住输入回执。
@available(macOS 12.3, *)
final class Screen: NSObject, SCStreamOutput, SCStreamDelegate {
    private let queue = DispatchQueue(label: "screen.jpeg", qos: .userInteractive)
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let epoch: UInt32
    private var stream: SCStream?
    private var stopped = false
    private var last = Date.distantPast
    private let quality: String
    private let automatic: Bool
    private let cropped: Bool
    private var region: Region?
    private var scale: CGFloat = 1
    private var configured: CGRect?
    private var updating = false
    private var paused = false
    private var finish: DispatchWorkItem?
    private var latest: CIImage?

    init(_ id: CGDirectDisplayID, _ generation: UInt32, _ quality: String, _ initial: Region?) {
        region = initial
        cropped = initial != nil
        epoch = generation
        self.quality = quality
        automatic = quality == "auto"
        super.init()
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { [weak self] list, _ in
            guard let target = list?.displays.first(where: { $0.displayID == id }) else { return }
            DispatchQueue.main.async {
                guard let self = self, !self.stopped else { return }
                let filter = SCContentFilter(display: target, excludingWindows: [])
                if #available(macOS 14.0, *) {
                    self.scale = CGFloat(filter.pointPixelScale)
                } else if let mode = CGDisplayCopyDisplayMode(id), mode.width > 0 {
                    self.scale = CGFloat(mode.pixelWidth) / CGFloat(mode.width)
                }
                let config = self.configuration()
                if self.cropped && self.region == nil { return }
                let capture = SCStream(filter: filter, configuration: config, delegate: self)
                do { try capture.addStreamOutput(self, type: .screen, sampleHandlerQueue: self.queue) }
                catch { return }
                self.stream = capture
                self.updating = true
                capture.startCapture { [weak self] error in
                    DispatchQueue.main.async {
                        guard let self, !self.stopped, error == nil else { return }
                        self.updating = false
                        self.applyRegion()
                    }
                }
            }
        }
    }

    private func configuration() -> SCStreamConfiguration {
        let config = SCStreamConfiguration()
        config.showsCursor = false
        config.minimumFrameInterval = CMTime(value: 1, timescale: quality == "sharp" ? 30 : 60)
        config.queueDepth = 3
        if let region {
            configured = region.source
            config.sourceRect = region.source
            let size = region.pixels(scale)
            config.width = size.width
            config.height = size.height
        } else {
            let screen = displayBounds()
            let edge: CGFloat = quality == "smooth" ? 1280 : 1920
            let ratio = edge / max(screen.width, screen.height)
            config.width = max(2, Int(screen.width * ratio) & ~1)
            config.height = max(2, Int(screen.height * ratio) & ~1)
        }
        return config
    }

    func update(_ next: Region?) {
        guard cropped, !stopped else { return }
        region = next
        queue.async {
            self.finish?.cancel()
            self.latest = nil
            self.paused = true
        }
        applyRegion()
    }

    // 配置更新要串行，拖动期间只追最新的框。完全移出屏幕时不再送图。
    private func applyRegion() {
        guard cropped, !stopped, !updating, let stream, let region else { return }
        guard configured != region.source else {
            queue.async { self.paused = false }
            return
        }
        updating = true
        stream.updateConfiguration(configuration()) { [weak self] error in
            DispatchQueue.main.async {
                guard let self, !self.stopped else { return }
                if error != nil { self.lost(); return }
                self.updating = false
                self.applyRegion()
            }
        }
    }

    private func lost() {
        guard !stopped else { return }
        stop()
        print("{\"k\":\"screenLost\",\"epoch\":\(epoch)}")
        fflush(stdout)
    }

    func stop() {
        stopped = true
        stream?.stopCapture { _ in }
        stream = nil
        queue.async { self.paused = true; self.finish?.cancel(); self.finish = nil; self.latest = nil }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        DispatchQueue.main.async { self.lost() }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard !paused, let info = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo:Any]])?.first,
              info[.status] as? Int == SCFrameStatus.complete.rawValue,
              let buffer = sample.imageBuffer else { return }
        let image = CIImage(cvPixelBuffer: buffer)
        let moving = automatic && Date().timeIntervalSince(last) < 0.14
        last = Date()
        finish?.cancel()
        // 已取消的延时任务也会留到原定期限，不能让闭包各自扣住一块系统帧缓冲。
        latest = moving ? image : nil
        send(image, moving)
        if moving {
            // 留住原像素。停下以后系统不会再给一帧，不能把低分辨率图放大充数。
            let item = DispatchWorkItem { [weak self] in
                guard let self = self, let frame = self.latest else { return }
                self.send(frame, false)
                self.latest = nil
                self.finish = nil
            }
            finish = item
            queue.asyncAfter(deadline: .now() + .milliseconds(110), execute: item)
        }
    }

    private func send(_ image: CIImage, _ moving: Bool) {
        let scale = moving && !cropped ? min(1, 1280 / max(image.extent.width, image.extent.height)) : 1
        let frame = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        guard let jpeg = context.jpegRepresentation(of: frame, colorSpace: CGColorSpaceCreateDeviceRGB(),
             options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): moving ? 0.72 : 0.94]) else { return }
        var data = [epoch.bigEndian, UInt32(jpeg.count).bigEndian].withUnsafeBytes { Data($0) }
        data.append(jpeg)
        try? FileHandle(fileDescriptor: 3, closeOnDealloc: false).write(contentsOf: data)
    }
}

private var screen: AnyObject?
func stopFrames() {
    if #available(macOS 12.3, *) { (screen as? Screen)?.stop() }
    screen = nil
}
func startFrames(_ quality: String) {
    stopFrames()
    if #available(macOS 12.3, *), !dry, epoch > 0, CGPreflightScreenCaptureAccess() {
        screen = Screen(display, UInt32(epoch), quality, region)
    }
}
func updateFrames(_ region: Region?) {
    if #available(macOS 12.3, *) { (screen as? Screen)?.update(region) }
}

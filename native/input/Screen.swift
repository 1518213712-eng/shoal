import Foundation
import ScreenCaptureKit
import CoreImage
import IOKit.pwr_mgt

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
    /// 只在 queue 上读写：停了以后排着队的尾帧不再送。
    private var ended = false
    private var hold: IOPMAssertionID = 0
    private var finish: DispatchWorkItem?
    private var latest: CIImage?

    init(_ id: CGDirectDisplayID, _ generation: UInt32, _ quality: String) {
        epoch = generation
        self.quality = quality
        automatic = quality == "auto"
        super.init()
        // 有人在看，屏幕才不自己黑。没人看就由它黑，不替用户亮着。
        IOPMAssertionCreateWithName(kIOPMAssertPreventUserIdleDisplaySleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Shoal screen" as CFString, &hold)
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { [weak self] list, _ in
            let target = list?.displays.first(where: { $0.displayID == id })
            DispatchQueue.main.async {
                guard let self, !self.stopped else { return }
                // 屏幕黑着时常常列不出来或者起不来。悄悄收好就行：采集窗口等不到画面会自己报，下一句 display 从头再来。
                guard let target else { return self.stop() }
                let capture = SCStream(filter: SCContentFilter(display: target, excludingWindows: []), configuration: self.configuration(), delegate: self)
                do { try capture.addStreamOutput(self, type: .screen, sampleHandlerQueue: self.queue) }
                catch { return self.stop() }
                self.stream = capture
                capture.startCapture { [weak self] error in
                    if error != nil { DispatchQueue.main.async { self?.stop() } }
                }
            }
        }
    }

    private func configuration() -> SCStreamConfiguration {
        let config = SCStreamConfiguration()
        config.showsCursor = false
        config.minimumFrameInterval = CMTime(value: 1, timescale: quality == "sharp" ? 30 : 60)
        config.queueDepth = 3
        let screen = bounds()
        let edge: CGFloat = quality == "smooth" ? 1280 : 1920
        let ratio = edge / max(screen.width, screen.height)
        config.width = max(2, Int(screen.width * ratio) & ~1)
        config.height = max(2, Int(screen.height * ratio) & ~1)
        return config
    }

    private func lost() {
        guard !stopped else { return }
        stop()
        print("{\"k\":\"screenLost\",\"epoch\":\(epoch)}")
        fflush(stdout)
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        IOPMAssertionRelease(hold)
        stream?.stopCapture { _ in }
        stream = nil
        queue.async { self.ended = true; self.finish?.cancel(); self.finish = nil; self.latest = nil }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        DispatchQueue.main.async { self.lost() }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard !ended, let info = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo:Any]])?.first,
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
        let scale = moving ? min(1, 1280 / max(image.extent.width, image.extent.height)) : 1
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
        screen = Screen(display, UInt32(epoch), quality)
    }
}

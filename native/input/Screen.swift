import Foundation
import ScreenCaptureKit
import IOKit.pwr_mgt

// 旧网页和 iPhone 仍用 Electron 的流。无光标流单独走 fd 3，避免大帧堵住输入回执。
@available(macOS 12.3, *)
final class Screen: NSObject, SCStreamOutput, SCStreamDelegate {
    private let epoch: UInt32
    private var stream: SCStream?
    private var stopped = false
    private var hold: IOPMAssertionID = 0
    let frames: Frames

    init(_ id: CGDirectDisplayID, _ generation: UInt32, _ quality: String, _ still: Int) {
        epoch = generation
        frames = Frames(generation, quality, still) { try? FileHandle(fileDescriptor: 3, closeOnDealloc: false).write(contentsOf: $0) }
        super.init()
        // 有人在看，屏幕才不自己黑。没人看就由它黑，不替用户亮着。
        IOPMAssertionCreateWithName(kIOPMAssertPreventUserIdleDisplaySleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn), "Shoal screen" as CFString, &hold)
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { [weak self] list, _ in
            let target = list?.displays.first(where: { $0.displayID == id })
            DispatchQueue.main.async {
                guard let self, !self.stopped else { return }
                // 屏幕黑着时常常列不出来或者起不来。悄悄收好就行：采集窗口等不到画面会自己报，下一句 display 从头再来。
                guard let target else { return self.stop() }
                let capture = SCStream(filter: SCContentFilter(display: target, excludingWindows: []), configuration: self.configuration(id), delegate: self)
                do { try capture.addStreamOutput(self, type: .screen, sampleHandlerQueue: self.frames.queue) }
                catch { return self.stop() }
                self.stream = capture
                capture.startCapture { [weak self] error in
                    if error != nil { DispatchQueue.main.async { self?.stop() } }
                }
            }
        }
    }

    private func configuration(_ id: CGDirectDisplayID) -> SCStreamConfiguration {
        let config = SCStreamConfiguration()
        config.showsCursor = false
        config.minimumFrameInterval = CMTime(value: 1, timescale: 60)
        // Frames 会留着两张（最后一张、对方手里那张），系统手里仍要有三张能轮换。
        config.queueDepth = 5
        // Frames 要逐行比哪里变了，只认这种排法
        config.pixelFormat = kCVPixelFormatType_32BGRA
        // 一直按原生像素抓，发多大由 Frames 缩。这样手机放大、换清晰度都不用重开，静止时也补得出来。
        // 竖着摆的屏幕，mode 说的宽高还是横的，只拿它算一个点有几个像素。
        let mode = CGDisplayCopyDisplayMode(id), screen = bounds()
        let dots = mode.map { Double($0.pixelWidth) / Double(max(1, $0.width)) } ?? 2
        let size = Frames.size(Int((screen.width * dots).rounded()), Int((screen.height * dots).rounded()), 4096)
        config.width = size.0
        config.height = size.1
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
        frames.end()
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        DispatchQueue.main.async { self.lost() }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard let info = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo:Any]])?.first,
              info[.status] as? Int == SCFrameStatus.complete.rawValue,
              let buffer = sample.imageBuffer else { return }
        frames.take(buffer)
    }
}

private var screen: AnyObject?
func stopFrames() {
    if #available(macOS 12.3, *) { (screen as? Screen)?.stop() }
    screen = nil
}
func startFrames(_ quality: String, _ still: Int) {
    stopFrames()
    if #available(macOS 12.3, *), !dry, epoch > 0, CGPreflightScreenCaptureAccess() {
        screen = Screen(display, UInt32(epoch), quality, still)
    }
}
/// 手机要的清晰度变了，或者动的时候该发多大变了。不重开采集。
func adjustFrames(_ msg: Message) {
    guard msg["epoch"] as? Int == epoch else { return }
    let fit = (msg["quality"] as? String).flatMap { q in (msg["still"] as? Int).map { (q, $0) } }, edge = msg["edge"] as? Int
    if dry { return emit(["k":"frames", "quality":fit?.0 ?? "", "still":fit?.1 ?? 0, "edge":edge ?? 0, "gap":msg["gap"] as? Int ?? 0]) }
    guard #available(macOS 12.3, *), let frames = (screen as? Screen)?.frames else { return }
    if let fit { frames.fit(fit.0, fit.1) }
    if let edge { frames.pace(edge, msg["gap"] as? Int ?? 0) }
}

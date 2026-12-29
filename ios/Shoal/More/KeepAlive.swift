// 只在后台等提醒期间用无声音频维持连接，不打断其他应用。
import AVFoundation
import UIKit

enum PowerPolicy {
    static let limitBackground = true
    static let grace = 300_000.0

    static func listening(elapsed: Double, working: Bool, waiting: Bool, limited: Bool = limitBackground) -> Bool {
        !limited || elapsed < grace || working || waiting
    }

    static func preventLock(active: Bool, screen: Bool, live: Bool, frozen: Bool) -> Bool {
        active && screen && live && !frozen
    }
}

@MainActor final class KeepAlive {
    private var player: AVAudioPlayer?
    private var watch: Timer?
    private var marks = [NSObjectProtocol]()
    private var hold = UIBackgroundTaskIdentifier.invalid
    private(set) var on = false
    var playing: Bool { player?.isPlaying == true }

    /** 还在前台就要开：退到后台以后系统不一定让起。 */
    func start() {
        guard !on else { return }
        on = true
        let center = NotificationCenter.default
        func hear(_ name: Notification.Name,_ then: @escaping @MainActor (Notification) -> Void) {
            marks.append(center.addObserver(forName:name,object:nil,queue:.main) { note in MainActor.assumeIsolated { then(note) } })
        }
        hear(AVAudioSession.interruptionNotification) { [weak self] note in
            let began = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue
            if began { self?.wait() } else { self?.play() }
        }
        hear(AVAudioSession.routeChangeNotification) { [weak self] _ in self?.play() }
        hear(AVAudioSession.mediaServicesWereResetNotification) { [weak self] _ in self?.player = nil; self?.play() }
        play()
    }
    func stop() {
        guard on else { return }
        on = false
        watch?.invalidate(); watch = nil
        marks.forEach(NotificationCenter.default.removeObserver); marks = []
        player?.stop(); player = nil
        release()
        try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation)
    }
    private func play() {
        guard on, !playing else { return }
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback,mode:.default,options:.mixWithOthers)
            try session.setActive(true)
            let sound = try player ?? AVAudioPlayer(data:Self.silence)
            sound.numberOfLoops = -1
            player = sound
            if sound.play() {
                watch?.invalidate(); watch = nil
                release()
            }
        } catch {}
        if !playing { retry() }
    }
    // 只有打断结束通知可能丢失时才需要兜底。
    private func retry() {
        guard watch == nil else { return }
        watch = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.watch = nil; self?.play() }
        }
        watch?.tolerance = 10
    }
    /** 来电话了，声音停了：先借系统给的那点时间撑着，挂了就接着放。 */
    private func wait() {
        retry()
        guard hold == .invalid else { return }
        hold = UIApplication.shared.beginBackgroundTask { [weak self] in self?.release() }
    }
    private func release() {
        if hold != .invalid { UIApplication.shared.endBackgroundTask(hold); hold = .invalid }
    }
    /** 一秒全是零的单声道 WAV。 */
    static let silence: Data = {
        let rate: UInt32 = 8000, bytes = rate*2
        var d = Data()
        func put<T: FixedWidthInteger>(_ n: T) { withUnsafeBytes(of:n.littleEndian) { d.append(contentsOf:$0) } }
        d.append(Data("RIFF".utf8)); put(36+bytes); d.append(Data("WAVEfmt ".utf8))
        put(UInt32(16)); put(UInt16(1)); put(UInt16(1)); put(rate); put(rate*2); put(UInt16(2)); put(UInt16(16))
        d.append(Data("data".utf8)); put(bytes); d.append(Data(count:Int(bytes)))
        return d
    }()
}

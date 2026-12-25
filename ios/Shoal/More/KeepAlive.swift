// 开着「有事弹提醒」时，放到后台也不让系统把应用停掉：放一段没有声音的音频，别的应用照样出声。
import AVFoundation
import UIKit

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
        // 有的打断结束了不通知，隔一会儿自己看一眼。音频在响的时候这点计时不费什么
        watch = Timer.scheduledTimer(withTimeInterval:20,repeats:true) { [weak self] _ in MainActor.assumeIsolated { self?.play() } }
        watch?.tolerance = 10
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
            if sound.play() { release() }
        } catch {}
    }
    /** 来电话了，声音停了：先借系统给的那点时间撑着，挂了就接着放。 */
    private func wait() {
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

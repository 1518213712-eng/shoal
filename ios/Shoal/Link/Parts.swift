// 连接要用的几样外部东西，都留成接口：测试里换成假的，时间也由测试说了算。
import Foundation

@MainActor protocol Wire: AnyObject {
    var onOpen: () -> Void { get set }
    var onText: (String) -> Void { get set }
    var onData: ([UInt8]) -> Void { get set }
    var onClose: () -> Void { get set }
    var isOpen: Bool { get }
    func open()
    func send(_ text: String)
    func send(_ bytes: [UInt8])
    /** 只问一声那头还在不在。等允许的时候电脑不理任何消息，只有这一层会回。 */
    func probe(_ answer: @escaping (Bool) -> Void)
    func close()
}

@MainActor protocol Peer: AnyObject {
    var onPulse: (String) -> Void { get set }
    var onAnswer: (String) -> Void { get set }
    var onIce: (IceCandidate) -> Void { get set }
    /** arm 之后第一帧真的画面。 */
    var onFrame: () -> Void { get set }
    var onChannel: (Bool) -> Void { get set }
    var onHealth: (PeerHealth) -> Void { get set }
    var onTrack: (AnyObject) -> Void { get set }
    var channelOpen: Bool { get }
    func start(offer: String)
    func add(_ ice: IceCandidate)
    func arm()
    func motion(_ text: String) -> Bool
    func send(_ text: String) -> Bool
    func close()
}
enum PeerHealth { case up, shaky, failed }

protocol Ticket: AnyObject { func cancel() }
protocol Clock: AnyObject {
    /** 毫秒，手机睡着时也在走。 */
    var now: Double { get }
    func after(_ ms: Double, _ run: @escaping @MainActor () -> Void) -> Ticket
}

final class RealClock: Clock {
    private final class Item: Ticket {
        var work: DispatchWorkItem?
        func cancel() { work?.cancel(); work = nil }
    }
    var now: Double { Double(clock_gettime_nsec_np(CLOCK_MONOTONIC)) / 1e6 }
    func after(_ ms: Double, _ run: @escaping @MainActor () -> Void) -> Ticket {
        let item = Item(), work = DispatchWorkItem { MainActor.assumeIsolated(run) }
        item.work = work
        DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000, execute: work)
        return item
    }
}

/** 序号累计确认。忙时只留最新一张，上一张画完才往前确认，晚到的旧图盖不掉新屏幕。 */
@MainActor final class FrameQueue<T> {
    private typealias Item = (value: T, ack: () -> Void)
    private var current: Item?, pending: Item?, round = 0
    // 超时或换屏只能取消展示，ImageIO 仍可能在工作。等实际回调后才归还名额。
    private var decoding = Set<Int>()
    private var timer: Ticket?
    private let clock: Clock, timeout: Double
    /** 解完了叫 done；still 为假就别画了，已经有更新的。 */
    private let decode: (T, _ still: @escaping () -> Bool, _ done: @escaping () -> Void) -> Void

    init(clock: Clock, timeout: Double = 2400, decode: @escaping (T, @escaping () -> Bool, @escaping () -> Void) -> Void) {
        self.clock = clock; self.timeout = timeout; self.decode = decode
    }
    func push(_ value: T, ack: @escaping () -> Void) {
        pending = (value, ack)
        if current == nil { next() }
    }
    func reset() {
        let last = pending ?? current
        pending = nil; current = nil
        round += 1
        timer?.cancel()
        last?.ack()
    }
    private func next() {
        guard current == nil, decoding.count < 2, let item = pending else { return }
        pending = nil; current = item
        round += 1
        let mine = round
        decoding.insert(mine)
        let done = { [weak self] in
            guard let self, self.round == mine, self.current != nil else { return }
            self.timer?.cancel()
            self.round += 1
            self.current = nil
            item.ack()
            self.next()
        }
        // 系统把解码挂起来时也要腾出位置，不然电脑就停着不发了
        timer = clock.after(timeout, done)
        decode(item.value, { [weak self] in self?.round == mine && self?.pending == nil }) { [weak self] in
            guard let self, self.decoding.remove(mine) != nil else { return }
            done()
            self.next()
        }
    }
}

extension Peer { func motion(_ text: String) -> Bool { false } }

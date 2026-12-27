// 直连：电脑发 offer，这边答。画面交给 VideoLayer，操作走数据通道。
import Foundation
import WebRTC

// 遥控要的是快，不为了顺滑攒几帧再放。苹果这层接口只有这个旧入口，说明里写了要换，新的却没露出来；
// 隔一层协议调用，免得每次编译都为它报一遍。升级 WebRTC 时先来看这里。
private protocol Rush { static func set() }
private enum Trials: Rush {
    @available(*, deprecated) static func set() { RTCInitFieldTrialDictionary(["WebRTC-ForcePlayoutDelay": "min_ms:0,max_ms:0"]) }
}
@MainActor final class DirectPeer: NSObject, Peer {
    var onPulse: (String) -> Void = { _ in }
    var onAnswer: (String) -> Void = { _ in }, onIce: (IceCandidate) -> Void = { _ in }
    var onFrame: () -> Void = {}, onChannel: (Bool) -> Void = { _ in }
    var onHealth: (PeerHealth) -> Void = { _ in }, onTrack: (AnyObject) -> Void = { _ in }
    var channelOpen: Bool { dc?.readyState == .open }

    private static let factory: RTCPeerConnectionFactory = {
        (Trials.self as Rush.Type).set()
        RTCSetMinDebugLogLevel(.none)
        return RTCPeerConnectionFactory(encoderFactory: nil, decoderFactory: RTCDefaultVideoDecoderFactory())
    }()
    /** 建工厂要几十毫秒，等人点允许时先热好。 */
    static func warm() { _ = factory }

    private var pc: RTCPeerConnection?, dc: RTCDataChannel?, moves: RTCDataChannel?, track: RTCVideoTrack?
    private var pending: [RTCIceCandidate] = [], ready = false
    private let eye = Eye()
    private var monitor: Task<Void, Never>?

    init?(_ servers: [IceServer]) {
        super.init()
        let config = RTCConfiguration()
        config.iceServers = servers.map { RTCIceServer(urlStrings: [$0.urls]) }
        config.sdpSemantics = .unifiedPlan
        config.bundlePolicy = .maxBundle
        config.continualGatheringPolicy = .gatherContinually
        // 默认要两秒半没收到东西才说断开，这段时间画面是停的。说早了也不要紧：好了就接着用
        config.iceConnectionReceivingTimeout = 1500
        guard let pc = Self.factory.peerConnection(with: config, constraints: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil), delegate: self) else { return nil }
        self.pc = pc
        eye.seen = { [weak self] in DispatchQueue.main.async { MainActor.assumeIsolated { self?.onFrame() } } }
    }

    func start(offer: String) {
        pc?.setRemoteDescription(RTCSessionDescription(type: .offer, sdp: offer)) { [weak self] error in self?.main { me in
            guard error == nil, let pc = me.pc else { return me.onHealth(.failed) }
            me.ready = true
            for c in me.pending { pc.add(c) { _ in } }
            me.pending = []
            pc.answer(for: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)) { [weak me] answer, _ in me?.main { me in
                guard let answer, let pc = me.pc else { return me.onHealth(.failed) }
                pc.setLocalDescription(answer) { [weak me] error in me?.main { me in
                    if error == nil, me.pc != nil { me.onAnswer(answer.sdp) } else { me.onHealth(.failed) }
                } }
            } }
        } }
    }
    func add(_ ice: IceCandidate) {
        guard let index = UInt16(exactly: ice.sdpMLineIndex ?? 0), !ice.candidate.isEmpty else { return }
        let c = RTCIceCandidate(sdp: ice.candidate, sdpMLineIndex: Int32(index), sdpMid: ice.sdpMid)
        if ready { pc?.add(c) { _ in } } else { pending.append(c) }
    }
    func arm() { eye.arm() }
    func motion(_ text: String) -> Bool {
        guard let moves, moves.readyState == .open else { return false }
        if moves.bufferedAmount > 8192 { return true }
        return moves.sendData(RTCDataBuffer(data: Data(text.utf8), isBinary: false))
    }
    func send(_ text: String) -> Bool { dc?.sendData(RTCDataBuffer(data: Data(text.utf8), isBinary: false)) ?? false }
    func close() {
        monitor?.cancel(); monitor = nil
        track?.remove(eye)
        moves?.delegate = nil; moves?.close(); moves = nil
        dc?.delegate = nil; dc?.close()
        pc?.delegate = nil; pc?.close()
        track = nil; dc = nil; pc = nil
    }
    nonisolated private func main(_ run: @escaping @MainActor (DirectPeer) -> Void) {
        DispatchQueue.main.async { [weak self] in MainActor.assumeIsolated { if let self { run(self) } } }
    }

    /** 数着真的解出来的画面。连接通了不等于有画面。 */
    private final class Eye: NSObject, RTCVideoRenderer {
        var seen: () -> Void = {}
        private let lock = NSLock()
        private var armed = true
        func arm() { lock.withLock { armed = true } }
        func setSize(_ size: CGSize) {}
        func renderFrame(_ frame: RTCVideoFrame?) {
            guard frame != nil else { return }
            if lock.withLock({ let a = armed; armed = false; return a }) { seen() }
        }
    }
}

extension DirectPeer: RTCPeerConnectionDelegate, RTCDataChannelDelegate {
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didStartReceivingOn transceiver: RTCRtpTransceiver) {
        guard let track = transceiver.receiver.track as? RTCVideoTrack else { return }
        main { me in
            guard me.pc != nil, me.track == nil else { return }
            me.track = track
            track.add(me.eye)
            me.onTrack(track)
            // 原生接口没有浏览器的 onmute 通知。检查轨道和源状态，不按静止时长猜断流。
            me.monitor = Task { [weak me] in
                while !Task.isCancelled {
                    if track.readyState == .ended || track.source.state == .muted || track.source.state == .ended {
                        me?.onHealth(.failed)
                        return
                    }
                    try? await Task.sleep(for: .milliseconds(120))
                }
            }
        }
    }
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didOpen channel: RTCDataChannel) {
        // 通道由采集端按无序、零重传创建，输入和点击仍走可靠通道。
        if channel.label == "motion" {
            main { if $0.pc === pc { $0.moves = channel; channel.delegate = $0 } }
            return
        }
        guard channel.label == "input" else { return }
        main { me in
            guard me.pc != nil else { return }
            me.dc = channel
            channel.delegate = me
            if channel.readyState == .open { me.onChannel(true) }
        }
    }
    nonisolated func dataChannelDidChangeState(_ channel: RTCDataChannel) {
        let state = channel.readyState
        main { me in
            guard me.dc === channel else { return }
            if state == .open { me.onChannel(true) } else if state == .closed || state == .closing { me.onChannel(false) }
        }
    }
    nonisolated func dataChannel(_ channel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        guard !buffer.isBinary, buffer.data.count < 64, let value = String(data: buffer.data, encoding: .utf8) else { return }
        main { me in if channel === me.moves || channel === me.dc { me.onPulse(value) } }
    }
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didGenerate c: RTCIceCandidate) {
        let ice = IceCandidate(candidate: c.sdp, sdpMid: c.sdpMid, sdpMLineIndex: Int(c.sdpMLineIndex))
        main { $0.onIce(ice) }
    }
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCIceConnectionState) {
        switch state {
        case .failed, .closed: main { $0.onHealth(.failed) }
        case .disconnected: main { $0.onHealth(.shaky) }
        case .connected, .completed: main { $0.onHealth(.up) }
        default: break
        }
    }
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCPeerConnectionState) {
        // 断开和真的不行是两回事：Wi‑Fi 抖一下就会断开，多半过一会儿自己好
        if state == .failed || state == .closed { main { $0.onHealth(.failed) } } else if state == .disconnected { main { $0.onHealth(.shaky) } }
    }
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didRemove receiver: RTCRtpReceiver) {
        if receiver.track is RTCVideoTrack { main { $0.onHealth(.failed) } }
    }
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCSignalingState) {}
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didRemove stream: RTCMediaStream) { if !stream.videoTracks.isEmpty { main { $0.onHealth(.failed) } } }
    nonisolated func peerConnectionShouldNegotiate(_ pc: RTCPeerConnection) {}
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didChange state: RTCIceGatheringState) {}
    nonisolated func peerConnection(_ pc: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
}

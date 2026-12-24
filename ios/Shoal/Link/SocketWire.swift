import Foundation

/** 系统的 WebSocket。电脑那头核对 Origin 和 Host 一致，浏览器自己会带，这里要手动带上。 */
@MainActor final class SocketWire: NSObject, Wire {
    var onOpen: () -> Void = {}, onText: (String) -> Void = { _ in }, onData: ([UInt8]) -> Void = { _ in }, onClose: () -> Void = {}
    private(set) var isOpen = false
    // URLSession 交付拼好的整条消息，每条最多一张图，不跨消息拼包。
    nonisolated static let messageLimit = 8 << 20
    private let origin: String
    private var session: URLSession?, task: URLSessionWebSocketTask?
    private var sending = 0, closing = false, ended = false

    init(origin: String) { self.origin = origin }

    func open() {
        guard let url = PairLink.socket(origin) else { return fail() }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 60 * 60 * 24
        config.waitsForConnectivity = false
        config.httpShouldSetCookies = false
        config.connectionProxyDictionary = nil
        config.multipathServiceType = .none
        var request = URLRequest(url: url)
        request.setValue(origin, forHTTPHeaderField: "Origin")
        let session = URLSession(configuration: config, delegate: Relay(self), delegateQueue: .main)
        let task = session.webSocketTask(with: request)
        task.maximumMessageSize = Self.messageLimit
        self.session = session; self.task = task
        task.resume()
        listen(task)
    }
    private func listen(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            DispatchQueue.main.async { MainActor.assumeIsolated {
                guard let self, !self.ended, !self.closing else { return }
                switch result {
                case let .success(.string(s)): self.onText(s)
                case let .success(.data(d)): self.onData(Array(d))
                case .success: break
                case .failure: return self.fail()
                }
                self.listen(task)
            } }
        }
    }
    func send(_ text: String) { push(.string(text)) }
    func send(_ bytes: [UInt8]) { push(.data(Data(bytes))) }
    private func push(_ m: URLSessionWebSocketTask.Message) {
        guard let task, !closing, !ended else { return }
        sending += 1
        task.send(m) { [weak self] error in
            DispatchQueue.main.async { MainActor.assumeIsolated {
                guard let self else { return }
                self.sending -= 1
                if self.closing, self.sending == 0 { self.finish() } else if error != nil, !self.closing { self.fail() }
            } }
        }
    }
    func probe(_ answer: @escaping (Bool) -> Void) {
        guard let task, isOpen else { return answer(false) }
        var told = false
        let once = { (ok: Bool) in if !told { told = true; answer(ok) } }
        task.sendPing { error in DispatchQueue.main.async { once(error == nil) } }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { once(false) }
    }
    /** 刚交出去的「断开」「休息」要先走完，再关。 */
    func close() {
        guard !closing else { return }
        closing = true; isOpen = false
        if sending == 0 { return finish() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.finish() }
    }
    private func finish() {
        task?.cancel(with: .normalClosure, reason: nil)
        session?.finishTasksAndInvalidate()
        task = nil; session = nil
    }
    fileprivate func opened() { guard !closing, !ended else { return }; isOpen = true; onOpen() }
    fileprivate func fail() {
        guard !ended, !closing else { return }
        ended = true; isOpen = false
        finish()
        onClose()
    }

    /** URLSession 会一直抓着代理不放，中间隔一层。 */
    private final class Relay: NSObject, URLSessionWebSocketDelegate {
        // 系统把回调放在主线程队列上，这里只在主线程读写。
        nonisolated(unsafe) weak var wire: SocketWire?
        init(_ wire: SocketWire) { self.wire = wire }
        func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) { MainActor.assumeIsolated { wire?.opened() } }
        func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) { MainActor.assumeIsolated { wire?.fail() } }
        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) { MainActor.assumeIsolated { wire?.fail() } }
        // 口令绑在这个地址上，不跟着跳转走
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    }
}

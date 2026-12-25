import Foundation
import Network

struct Beacon {
    let id: String, address: String
    func matches(_ expected: String) -> Bool {
        id == expected && id.range(of:"^[a-f0-9]{32}$",options:.regularExpression) != nil &&
        address.hasPrefix("http://") && PairLink.socket(address) != nil
    }
}

@MainActor protocol Discovery: AnyObject {
    var denied: Bool { get }
    /** 空的是谁都行：配对时列出同一个 Wi‑Fi 里开着的。 */
    func find(_ ids: Set<String>?, done: @escaping ([Beacon]) -> Void)
    func stop()
}

@MainActor final class Nearby: NSObject, Discovery, @preconcurrency NetServiceDelegate {
    private var browser: NWBrowser?
    private var services = [NetService]()
    private var results = [Beacon]()
    private var completion: (([Beacon]) -> Void)?
    private(set) var denied = false

    func find(_ ids: Set<String>?, done: @escaping ([Beacon]) -> Void) {
        stop()
        #if targetEnvironment(simulator)
        // 模拟器仅用注入的发现替身，避免测试触碰真实局域网。
        return done([])
        #else
        guard ids?.isEmpty != true else { return done([]) }
        let type = "_shoal._tcp"
        let scan = NWBrowser(for:.bonjourWithTXTRecord(type:type,domain:"local."),using:.tcp)
        browser = scan
        completion = done
        scan.stateUpdateHandler = { [weak self, weak scan] state in
            DispatchQueue.main.async {
                guard let self, let scan, self.browser === scan else { return }
                switch state {
                case .waiting(.dns(-65570)), .failed(.dns(-65570)):
                    self.denied = true
                    self.finish()
                case .ready: self.denied = false
                default: break
                }
            }
        }
        scan.browseResultsChangedHandler = { [weak self, weak scan] entries, _ in
            DispatchQueue.main.async {
                guard let self, let scan, self.browser === scan else { return }
                for entry in entries {
                    guard case let .bonjour(txt) = entry.metadata, let id = txt["id"], ids?.contains(id) != false,
                          case let .service(name,_,domain,_) = entry.endpoint, name == id,
                          !self.services.contains(where: { $0.name == name }) else { continue }
                    let service = NetService(domain:domain,type:type+".",name:name)
                    self.services.append(service)
                    service.delegate = self
                    service.resolve(withTimeout:1.5)
                }
            }
        }
        scan.start(queue:.main)
        DispatchQueue.main.asyncAfter(deadline:.now()+2.2) { [weak self, weak scan] in
            if let scan, self?.browser === scan { self?.finish() }
        }
        #endif
    }
    func netServiceDidResolveAddress(_ sender: NetService) {
        guard services.contains(sender) else { return }
        for data in sender.addresses ?? [] {
            var host = [CChar](repeating:0,count:Int(NI_MAXHOST))
            let code = data.withUnsafeBytes { bytes in
                getnameinfo(bytes.baseAddress?.assumingMemoryBound(to:sockaddr.self),socklen_t(bytes.count),&host,socklen_t(host.count),nil,0,NI_NUMERICHOST)
            }
            guard code == 0 else { continue }
            let beacon = Beacon(id:sender.name,address:"http://\(String(cString:host)):\(sender.port)")
            if beacon.matches(sender.name) { results.append(beacon); break }
        }
    }
    private func finish() {
        let done = completion, found = results
        stop()
        done?(found)
    }
    func stop() {
        browser?.cancel()
        browser = nil
        services.forEach { $0.stop() }
        services = []
        results = []
        completion = nil
    }
}

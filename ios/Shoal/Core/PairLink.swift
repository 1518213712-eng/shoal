// 二维码里的网址：https://域名/#口令，或者同一个 Wi‑Fi 里的 http://私网地址:端口/#口令。
import Foundation

struct PairLink: Equatable {
    /** 协议加主机加端口。电脑那头核对它，差一个字符都不收。 */
    let origin: String
    let secret: [UInt8]

    enum Failure: Error, Equatable {
        /** 不是群游的网址。 */ case notShoal
        /** 是网址，但 # 后面没有口令。 */ case noSecret
        /** 口令坏了：不能悄悄改用记住的那把钥匙去连。 */ case badSecret
        /** 明文网址指向外面的网。 */ case notLocal
    }

    static func parse(_ raw: String) -> Result<PairLink, Failure> {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = s.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false)
        let origin: String
        switch address(String(parts[0])) {
        case let .success(found): origin = found
        case let .failure(why): return .failure(why)
        }
        guard parts.count == 2, !parts[1].isEmpty else { return .failure(.noSecret) }
        let hash = String(parts[1])
        guard hash.utf8.count == 22, let secret = B64.decode(hash), secret.count == 16, B64.encode(secret) == hash else { return .failure(.badSecret) }
        return .success(PairLink(origin: origin, secret: secret))
    }

    /** 只有地址，没有口令。手打的多半不带协议：私网的四段数字走明文，别的都走加密。 */
    static func address(_ raw: String, typed: Bool = false) -> Result<String, Failure> {
        var origin = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if typed, !origin.contains("://") { origin = (local(String(origin.prefix { $0 != ":" && $0 != "/" })) ? "http://" : "https://") + origin }
        if origin.hasSuffix("/") { origin.removeLast() }
        guard origin.utf8.allSatisfy({ $0 < 128 }) else { return .failure(.notShoal) }
        if origin.hasPrefix("http://"), !local(String(origin.dropFirst(7).prefix { $0 != ":" })) { return .failure(.notLocal) }
        if origin.hasPrefix("https://"), origin.hasSuffix(":443") { origin.removeLast(4) }
        return socket(origin) == nil ? .failure(.notShoal) : .success(origin)
    }

    /** 明文只许去私网的 IPv4，和电脑那头出码的范围一样。 */
    static func local(_ host: String) -> Bool {
        #if targetEnvironment(simulator)
        if host == "127.0.0.1" { return true }
        #endif
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        let p = parts.compactMap { UInt8($0) }
        guard p.count == 4, p.map(String.init).joined(separator: ".") == host else { return false }
        return p[0] == 10 || (p[0] == 192 && p[1] == 168) || (p[0] == 172 && (16...31).contains(p[1]))
    }

    // 钥匙串里也可能留着旧版本解析过的地址。只按网关的两种格式重建。
    static func socket(_ origin: String) -> URL? {
        if origin.hasPrefix("http://") {
            let pair = origin.dropFirst(7).split(separator: ":", omittingEmptySubsequences: false)
            guard pair.count == 2, local(String(pair[0])), let port = UInt16(pair[1]), port > 0, String(port) == pair[1] else { return nil }
        } else {
            guard origin.hasPrefix("https://") else { return nil }
            let host = origin.dropFirst(8), labels = host.split(separator: ".", omittingEmptySubsequences: false)
            guard host.utf8.count <= 253, labels.count >= 2,
                  labels.last?.contains(where: { $0.isLetter }) == true,
                  labels.allSatisfy({ label in
                      (1...63).contains(label.utf8.count) && label.first != "-" && label.last != "-" &&
                      label.utf8.allSatisfy { (97...122).contains($0) || (48...57).contains($0) || $0 == 45 }
                  }) else { return nil }
        }
        return URL(string: "ws" + origin.dropFirst(4) + "/p")
    }
    /** 给人看的：不带协议。 */
    static func host(_ origin: String) -> String { origin.components(separatedBy: "://").last ?? origin }
}

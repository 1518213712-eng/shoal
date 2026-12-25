// 不用扫码的配对：手机上显示 6 位数字，在电脑上输进去就连上。算法照 product/pair.ts，三端一样。
import CryptoKit
import Foundation

enum PairCode {
    /** 一个码能用多久，到点自己换一个。 */
    static let lasts = 300_000.0

    struct Half {
        let e: Ephemeral, n: [UInt8]
        init(_ e: Ephemeral = .init(), n: [UInt8] = randomBytes(16)) { self.e = e; self.n = n }
    }
    /** 电脑回的那一半。 */
    struct Down: Decodable {
        enum No: String, Decodable { case busy, expired, off }
        let pair: Int
        var e, n: String?, ok: Bool?, no: No?
        var half: (e: [UInt8], n: [UInt8])? {
            guard let e = e.flatMap(B64.decode), let n = n.flatMap(B64.decode), e.count == 32, n.count == 16 else { return nil }
            return (e, n)
        }
    }

    private static func hash(_ label: String, _ parts: [UInt8]...) -> [UInt8] {
        var h = SHA512()
        h.update(data: Array(label.utf8))
        for p in parts { h.update(data: p) }
        return Array(h.finalize().prefix(32))
    }
    /** 先交承诺，拿到电脑的公钥以后才亮出自己的：少了这一步，中间的人能一直换公钥，凑出一样的数字。 */
    static func commit(_ mine: Half) -> String { B64.encode(hash("sp1 pair commit", mine.e.publicKey, mine.n)) }

    static func settle(_ side: Side, _ mine: Half, e: [UInt8], n: [UInt8]) -> (code: String, key: [UInt8])? {
        guard let pub = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: e),
              let raw = try? mine.e.secret.sharedSecretFromKeyAgreement(with: pub) else { return nil }
        let own = mine.e.publicKey, phone = side == .phone
        let pe = phone ? own : e, me = phone ? e : own, pn = phone ? mine.n : n, mn = phone ? n : mine.n
        let number = hash("sp1 pair code", pe, me, pn, mn).prefix(6).reduce(UInt64(0)) { $0 << 8 | UInt64($1) } % 1_000_000
        let shared = SecretBox.hsalsa20(key: raw.withUnsafeBytes { Array($0) }, input: [UInt8](repeating: 0, count: 16))
        return (String(format: "%06d", Int(number)), hash("sp1 pair key", shared, pe, me, pn, mn))
    }
}

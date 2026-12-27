// 和 shared/secure.ts 逐字节对应：同一套握手、同一套帧。电脑那头用 tweetnacl，这里 Curve25519 和 SHA-512 用系统的，
// XSalsa20-Poly1305 系统没有，自己写。改这里必须重跑 ios/test.sh 里和 JS 的双向核对。
import CryptoKit
import Foundation
import Security

enum B64 {
    private static let abc = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".utf8)
    private static let back: [Int8] = {
        var t = [Int8](repeating: -1, count: 256)
        for (i, c) in abc.enumerated() { t[Int(c)] = Int8(i) }
        return t
    }()

    /** base64url，不带等号。 */
    static func encode(_ bytes: [UInt8]) -> String {
        var out: [UInt8] = []
        out.reserveCapacity(bytes.count * 4 / 3 + 3)
        var i = 0
        while i < bytes.count {
            let left = bytes.count - i
            let n = Int(bytes[i]) << 16 | (left > 1 ? Int(bytes[i + 1]) << 8 : 0) | (left > 2 ? Int(bytes[i + 2]) : 0)
            out.append(abc[n >> 18]); out.append(abc[(n >> 12) & 63])
            if left > 1 { out.append(abc[(n >> 6) & 63]) }
            if left > 2 { out.append(abc[n & 63]) }
            i += 3
        }
        return String(decoding: out, as: UTF8.self)
    }

    static func decode(_ s: String) -> [UInt8]? {
        let u = Array(s.utf8)
        guard u.count % 4 != 1 else { return nil }
        var out: [UInt8] = [], n = 0, bits = 0
        out.reserveCapacity(u.count * 3 / 4)
        for c in u {
            let v = back[Int(c)]
            guard v >= 0 else { return nil }
            n = (n << 6 | Int(v)) & 0xffffff
            bits += 6
            if bits >= 8 { bits -= 8; out.append(UInt8((n >> bits) & 255)) }
        }
        return out
    }
}

func randomBytes(_ count: Int) -> [UInt8] {
    var b = [UInt8](repeating: 0, count: count)
    // 拿不到随机数就不能继续：用可猜的钥匙连比连不上更糟
    precondition(SecRandomCopyBytes(kSecRandomDefault, count, &b) == errSecSuccess)
    return b
}

/** NaCl 的 secretbox：XSalsa20 加密，Poly1305 打标签，标签在前。 */
enum SecretBox {
    static let overhead = 16

    static func seal(_ plain: [UInt8], nonce: [UInt8], key: [UInt8]) -> [UInt8] {
        precondition(nonce.count == 24 && key.count == 32)
        let sub = hsalsa20(key: key, input: Array(nonce[0..<16])), tail = Array(nonce[16..<24])
        var out = [UInt8](repeating: 0, count: 32 + plain.count)
        out.replaceSubrange(32..., with: plain)
        salsa20(&out, key: sub, nonce: tail)
        let tag = poly1305(out[32...], key: Array(out[0..<32]))
        out.replaceSubrange(0..<32, with: tag)
        return out
    }

    static func open(_ box: ArraySlice<UInt8>, nonce: [UInt8], key: [UInt8]) -> [UInt8]? {
        guard box.count >= overhead, nonce.count == 24, key.count == 32 else { return nil }
        let sub = hsalsa20(key: key, input: Array(nonce[0..<16])), tail = Array(nonce[16..<24])
        let body = box.dropFirst(overhead)
        // 先验标签再解密，没验过的一个字节都不往外给
        var first = [UInt8](repeating: 0, count: 32)
        salsa20(&first, key: sub, nonce: tail)
        guard same(poly1305(body, key: first), box.prefix(overhead)) else { return nil }
        var out = [UInt8](repeating: 0, count: 32 + body.count)
        out.replaceSubrange(32..., with: body)
        salsa20(&out, key: sub, nonce: tail)
        out.removeFirst(32)
        return out
    }
    static func open(_ box: [UInt8], nonce: [UInt8], key: [UInt8]) -> [UInt8]? { open(box[...], nonce: nonce, key: key) }

    /** 常数时间：不因为前几位对了就多走几步。 */
    static func same(_ a: [UInt8], _ b: ArraySlice<UInt8>) -> Bool {
        guard a.count == b.count else { return false }
        var diff: UInt8 = 0
        for i in 0..<a.count { diff |= a[i] ^ b[b.startIndex + i] }
        return diff == 0
    }

    @inline(__always) private static func load(_ b: [UInt8], _ i: Int) -> UInt32 {
        UInt32(b[i]) | UInt32(b[i + 1]) << 8 | UInt32(b[i + 2]) << 16 | UInt32(b[i + 3]) << 24
    }
    @inline(__always) private static func rotl(_ v: UInt32, _ n: UInt32) -> UInt32 { v << n | v >> (32 - n) }
    @inline(__always) private static func quarter(_ x: UnsafeMutablePointer<UInt32>, _ a: Int, _ b: Int, _ c: Int, _ d: Int) {
        x[b] ^= rotl(x[a] &+ x[d], 7); x[c] ^= rotl(x[b] &+ x[a], 9); x[d] ^= rotl(x[c] &+ x[b], 13); x[a] ^= rotl(x[d] &+ x[c], 18)
    }
    @inline(__always) private static func rounds(_ x: UnsafeMutablePointer<UInt32>) {
        for _ in 0..<10 {
            quarter(x, 0, 4, 8, 12); quarter(x, 5, 9, 13, 1); quarter(x, 10, 14, 2, 6); quarter(x, 15, 3, 7, 11)
            quarter(x, 0, 1, 2, 3); quarter(x, 5, 6, 7, 4); quarter(x, 10, 11, 8, 9); quarter(x, 15, 12, 13, 14)
        }
    }
    private static let sigma: [UInt32] = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]

    static func hsalsa20(key: [UInt8], input: [UInt8]) -> [UInt8] {
        var x = [UInt32](repeating: 0, count: 16)
        for i in 0..<4 { x[i * 5] = sigma[i]; x[1 + i] = load(key, i * 4); x[11 + i] = load(key, 16 + i * 4); x[6 + i] = load(input, i * 4) }
        x.withUnsafeMutableBufferPointer { rounds($0.baseAddress!) }
        var out: [UInt8] = []
        for i in [0, 5, 10, 15, 6, 7, 8, 9] { for s in [0, 8, 16, 24] { out.append(UInt8(truncatingIfNeeded: x[i] >> UInt32(s))) } }
        return out
    }

    private static func salsa20(_ data: inout [UInt8], key: [UInt8], nonce: [UInt8]) {
        var base = [UInt32](repeating: 0, count: 16)
        for i in 0..<4 { base[i * 5] = sigma[i]; base[1 + i] = load(key, i * 4); base[11 + i] = load(key, 16 + i * 4) }
        base[6] = load(nonce, 0); base[7] = load(nonce, 4)
        var x = base
        let total = data.count
        data.withUnsafeMutableBufferPointer { d in
            x.withUnsafeMutableBufferPointer { xp in
                base.withUnsafeMutableBufferPointer { b in
                    var at = 0, block: UInt64 = 0
                    while at < total {
                        b[8] = UInt32(truncatingIfNeeded: block); b[9] = UInt32(truncatingIfNeeded: block >> 32)
                        for i in 0..<16 { xp[i] = b[i] }
                        rounds(xp.baseAddress!)
                        let n = min(64, total - at)
                        for i in 0..<16 { xp[i] = xp[i] &+ b[i] }
                        for i in 0..<n { d[at + i] ^= UInt8(truncatingIfNeeded: xp[i >> 2] >> UInt32((i & 3) * 8)) }
                        at += 64; block += 1
                    }
                }
            }
        }
    }

    /** 44/44/42 位三段，乘出来的进 128 位。 */
    static func poly1305(_ message: ArraySlice<UInt8>, key: [UInt8]) -> [UInt8] {
        func le64(_ i: Int) -> UInt64 { (0..<8).reduce(0) { $0 | UInt64(key[i + $1]) << UInt64($1 * 8) } }
        let m44: UInt64 = 0xfffffffffff, m42: UInt64 = 0x3ffffffffff
        let t0 = le64(0), t1 = le64(8)
        let r0 = t0 & 0xffc0fffffff, r1 = (t0 >> 44 | t1 << 20) & 0xfffffc0ffff, r2 = (t1 >> 24) & 0x00ffffffc0f
        let s1 = r1 * 20, s2 = r2 * 20
        var h0: UInt64 = 0, h1: UInt64 = 0, h2: UInt64 = 0
        message.withUnsafeBufferPointer { p in
            var at = 0
            while at < p.count {
                let n = min(16, p.count - at)
                var lo: UInt64 = 0, hi: UInt64 = 0
                for i in 0..<min(8, n) { lo |= UInt64(p[at + i]) << UInt64(i * 8) }
                if n > 8 { for i in 8..<n { hi |= UInt64(p[at + i]) << UInt64((i - 8) * 8) } }
                var top: UInt64 = 0
                if n == 16 { top = 1 << 40 } else if n >= 8 { hi |= 1 << UInt64((n - 8) * 8) } else { lo |= 1 << UInt64(n * 8) }
                h0 += lo & m44; h1 += (lo >> 44 | hi << 20) & m44; h2 += (hi >> 24) & m42 | top
                let d0 = UInt128(h0) * UInt128(r0) + UInt128(h1) * UInt128(s2) + UInt128(h2) * UInt128(s1)
                var d1 = UInt128(h0) * UInt128(r1) + UInt128(h1) * UInt128(r0) + UInt128(h2) * UInt128(s2)
                var d2 = UInt128(h0) * UInt128(r2) + UInt128(h1) * UInt128(r1) + UInt128(h2) * UInt128(r0)
                h0 = UInt64(truncatingIfNeeded: d0) & m44
                d1 += d0 >> 44
                h1 = UInt64(truncatingIfNeeded: d1) & m44
                d2 += d1 >> 44
                h2 = UInt64(truncatingIfNeeded: d2) & m42
                h0 += UInt64(truncatingIfNeeded: d2 >> 42) * 5
                h1 += h0 >> 44; h0 &= m44
                at += 16
            }
        }
        for _ in 0..<2 {
            h2 += h1 >> 44; h1 &= m44
            h0 += (h2 >> 42) * 5; h2 &= m42
            h1 += h0 >> 44; h0 &= m44
        }
        // 减一次模数，用掩码挑结果，不按数据分叉
        var g0 = h0 + 5, g1 = h1 + (g0 >> 44); g0 &= m44
        var g2 = h2 &+ (g1 >> 44) &- (1 << 42); g1 &= m44
        let keep = (g2 >> 63) &- 1
        g0 &= keep; g1 &= keep; g2 &= keep
        h0 = h0 & ~keep | g0; h1 = h1 & ~keep | g1; h2 = h2 & ~keep | g2
        let k0 = le64(16), k1 = le64(24)
        h0 += k0 & m44
        h1 += (k0 >> 44 | k1 << 20) & m44 + h0 >> 44; h0 &= m44
        h2 = (h2 + (k1 >> 24) & m42 + h1 >> 44) & m42; h1 &= m44
        let lo = h0 | h1 << 44, hi = h1 >> 20 | h2 << 24
        return (0..<8).map { UInt8(truncatingIfNeeded: lo >> UInt64($0 * 8)) } + (0..<8).map { UInt8(truncatingIfNeeded: hi >> UInt64($0 * 8)) }
    }
}

enum Side: String { case phone, mac }

struct Ephemeral {
    let secret: Curve25519.KeyAgreement.PrivateKey
    let publicKey: [UInt8]
    init(_ secret: Curve25519.KeyAgreement.PrivateKey = .init()) {
        self.secret = secret
        publicKey = Array(secret.publicKey.rawRepresentation)
    }
}

/** 握手的第一帧和回的那一帧：临时公钥 + 用口令封好的一小段 JSON。 */
struct Hello: Codable, Equatable {
    var v = 1
    let e: String, n: String, b: String

    private static func key(_ side: Side, _ psk: [UInt8], _ pub: [UInt8]) -> [UInt8] { derive("sp1 hello \(side.rawValue)", psk, pub) }

    static func seal(_ psk: [UInt8], _ side: Side, _ mine: Ephemeral, json: [UInt8]) -> Hello {
        let n = randomBytes(24)
        return Hello(e: B64.encode(mine.publicKey), n: B64.encode(n), b: B64.encode(SecretBox.seal(json, nonce: n, key: key(side, psk, mine.publicKey))))
    }
    func open(_ psk: [UInt8], _ side: Side) -> (key: [UInt8], json: [UInt8])? {
        guard v == 1, b.count <= 4096, let pub = B64.decode(e), pub.count == 32, let n = B64.decode(n), n.count == 24, let box = B64.decode(b),
              let plain = SecretBox.open(box, nonce: n, key: Self.key(side, psk, pub)) else { return nil }
        return (pub, plain)
    }
}

private func derive(_ label: String, _ parts: [UInt8]...) -> [UInt8] {
    var h = SHA512()
    h.update(data: Array(label.utf8))
    for p in parts { h.update(data: p) }
    return Array(h.finalize().prefix(32))
}

enum FrameKind { static let json: UInt8 = 0, jpeg: UInt8 = 1, /** 切成小块的图。 */ parcel: UInt8 = 2 }

/** 握手之后的加密通道：两个方向各一把钥匙，序号严格递增，重放、乱序、改过的都打不开。 */
final class Channel {
    private let out: [UInt8], inn: [UInt8]
    private var sent: UInt64 = 0, got: UInt64 = 0

    init?(_ side: Side, psk: [UInt8], mine: Ephemeral, theirs: [UInt8]) {
        guard let pub = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: theirs),
              let raw = try? mine.secret.sharedSecretFromKeyAgreement(with: pub) else { return nil }
        // nacl.box.before 就是交换结果再过一遍 HSalsa20
        let dh = SecretBox.hsalsa20(key: raw.withUnsafeBytes { Array($0) }, input: [UInt8](repeating: 0, count: 16))
        let a = side == .phone ? mine.publicKey : theirs, b = side == .phone ? theirs : mine.publicKey
        let up = derive("sp1 up", psk, dh, a, b), down = derive("sp1 down", psk, dh, a, b)
        out = side == .phone ? up : down
        inn = side == .phone ? down : up
    }

    /** 帧 = 1 字节类型 + 6 字节序号 + 密文。类型也算进 nonce，改了就打不开。 */
    func seal(_ kind: UInt8, _ body: [UInt8]) -> [UInt8] {
        sent += 1
        var head: [UInt8] = [kind]
        for i in (0..<6).reversed() { head.append(UInt8(truncatingIfNeeded: sent >> UInt64(i * 8))) }
        return head + SecretBox.seal(body, nonce: Self.nonce(head), key: out)
    }
    func open(_ frame: [UInt8]) -> (kind: UInt8, body: [UInt8])? {
        guard frame.count >= 7 + SecretBox.overhead else { return nil }
        let head = Array(frame[0..<7]), n = head.dropFirst().reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
        guard n > got, let body = SecretBox.open(frame[7...], nonce: Self.nonce(head), key: inn) else { return nil }
        got = n
        return (head[0], body)
    }
    private static func nonce(_ head: [UInt8]) -> [UInt8] { head + [UInt8](repeating: 0, count: 17) }
}

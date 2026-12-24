import CryptoKit
import XCTest
@testable import Shoal

final class SecureTests: XCTestCase {
    private func hex(_ s: String) -> [UInt8] { stride(from: 0, to: s.count, by: 2).map { i in UInt8(s.dropFirst(i).prefix(2), radix: 16)! } }

    /** NaCl 自带的那组标准答案。 */
    func testKnownAnswers() {
        let key = hex("1b27556473e985d462cd51197a9a46c76009549eac6474f206c4ee0844f68389"), nonce = hex("69696ee955b62b73cd62bda875fc73d68219e0036b7a0b37")
        let plain = hex("be075fc53c81f2d5cf141316ebeb0c7b5228c52a4c62cbd44b66849b64244ffce5ecbaaf33bd751a1ac728d45e6c61296cdc3c01233561f41db66cce314adb310e3be8250c46f06dceea3a7fa1348057e2f6556ad6b1318a024a838f21af1fde048977eb48f59ffd4924ca1c60902e52f0a089bc76897040e082f937763848645e0705")
        let box = hex("f3ffc7703f9400e52a7dfb4b3d3305d98e993b9f48681273c29650ba32fc76ce48332ea7164d96a4476fb8c531a1186ac0dfc17c98dce87b4da7f011ec48c97271d2c20f9b928fe2270d6fb863d51738b48eeee314a7cc8ab932164548e526ae90224368517acfeabd6bb3732bc0e9da99832b61ca01b6de56244a9e88d5f9b37973f622a43d14a6599b1f654cb45a74e355a5")
        XCTAssertEqual(SecretBox.seal(plain, nonce: nonce, key: key), box)
        XCTAssertEqual(SecretBox.open(box, nonce: nonce, key: key), plain)
    }
    func testEveryLengthRoundTripsAndEveryBitCounts() {
        let key = randomBytes(32), nonce = randomBytes(24)
        for n in [0, 1, 15, 16, 17, 31, 32, 33, 63, 64, 65, 127, 1000, 70_000] {
            let m = randomBytes(n), b = SecretBox.seal(m, nonce: nonce, key: key)
            XCTAssertEqual(b.count, n + 16)
            XCTAssertEqual(SecretBox.open(b, nonce: nonce, key: key), m, "\(n)")
        }
        let b = SecretBox.seal(Array("批准".utf8), nonce: nonce, key: key)
        for i in 0..<b.count * 8 { var bad = b; bad[i / 8] ^= 1 << (i % 8); XCTAssertNil(SecretBox.open(bad, nonce: nonce, key: key)) }
        XCTAssertNil(SecretBox.open([UInt8](b.dropLast()), nonce: nonce, key: key))
        XCTAssertNil(SecretBox.open([], nonce: nonce, key: key))
    }
    func testBase64() {
        XCTAssertNil(B64.decode("+/")); XCTAssertNil(B64.decode("a")); XCTAssertNil(B64.decode("a b="))
        for n in 0..<40 { let b = randomBytes(n), s = B64.encode(b); XCTAssertEqual(B64.decode(s), b); XCTAssertFalse(s.contains { "+/=".contains($0) }) }
    }

    private struct Pair { let id: String, phone: Channel, psk: [UInt8] }
    private func pair() throws -> Pair {
        let psk = randomBytes(16), mine = Ephemeral(), h = Hello.seal(psk, .phone, mine, json: encode(["name": "iPhone"]))
        let r = try ask(["op": "pair", "psk": B64.encode(psk), "hello": ["v": h.v, "e": h.e, "n": h.n, "b": h.b]])
        XCTAssertEqual(r["ok"] as? Bool, true)
        XCTAssertEqual((r["body"] as? JSON)?["name"] as? String, "iPhone")
        let back = try JSONDecoder().decode(Hello.self, from: Data(encode(XCTUnwrap(r["hello"] as? JSON))))
        let opened = try XCTUnwrap(back.open(psk, .mac))
        XCTAssertEqual(String(decoding: opened.json, as: UTF8.self), #"{"hi":"你好"}"#)
        // 口令错一个字、把电脑的回话当成手机的，都不认
        XCTAssertNil(back.open(randomBytes(16), .mac)); XCTAssertNil(back.open(psk, .phone))
        return try Pair(id: XCTUnwrap(r["id"] as? String), phone: XCTUnwrap(Channel(.phone, psk: psk, mine: mine, theirs: opened.key)), psk: psk)
    }
    private func js(_ p: Pair, open f: [UInt8]) throws -> [UInt8]? { let r = try ask(["op": "open", "id": p.id, "data": B64.encode(f)]); return (r["body"] as? String).flatMap(B64.decode) }
    private func js(_ p: Pair, seal b: [UInt8], kind: Int = 0) throws -> [UInt8] { try XCTUnwrap(B64.decode(XCTUnwrap(ask(["op": "seal", "id": p.id, "kind": kind, "body": B64.encode(b)])["data"] as? String))) }

    func testSwiftSealsJavaScriptOpens() throws {
        let p = try pair()
        for n in [0, 1, 32, 64, 5000] { let m = randomBytes(n); XCTAssertEqual(try js(p, open: p.phone.seal(0, m)), m) }
    }
    func testJavaScriptSealsSwiftOpens() throws {
        let p = try pair()
        for (n, k) in [(0, 0), (1, 1), (33, 0), (90_000, 1)] { let m = randomBytes(n), f = p.phone.open(try js(p, seal: m, kind: k)); XCTAssertEqual(f?.body, m); XCTAssertEqual(f?.kind, UInt8(k)) }
    }
    func testJavaScriptRefusesWrongTamperedReplayedAndOutOfOrder() throws {
        let h = Hello.seal(randomBytes(16), .phone, Ephemeral(), json: [123, 125])
        XCTAssertEqual(try ask(["op": "pair", "psk": B64.encode(randomBytes(16)), "hello": ["v": h.v, "e": h.e, "n": h.n, "b": h.b]])["ok"] as? Bool, false)
        let p = try pair(), a = p.phone.seal(0, [1]), b = p.phone.seal(0, [2]), c = p.phone.seal(0, [3])
        for i in [0, 3, 7, a.count - 1] { var bad = a; bad[i] ^= 1; XCTAssertNil(try js(p, open: bad), "\(i)") }
        // 序号只许往前：晚到的旧帧不认，跳过去的可以
        XCTAssertEqual(try js(p, open: b), [2]); XCTAssertNil(try js(p, open: b), "重放")
        XCTAssertNil(try js(p, open: a), "乱序"); XCTAssertEqual(try js(p, open: c), [3]); XCTAssertNil(try js(p, open: b), "再重放")
    }
    func testSwiftRefusesWrongTamperedReplayedAndOutOfOrder() throws {
        let p = try pair(), a = try js(p, seal: [1]), b = try js(p, seal: [2]), c = try js(p, seal: [3])
        for i in 0..<a.count { var bad = a; bad[i] ^= 128; XCTAssertNil(p.phone.open(bad), "\(i)") }
        XCTAssertEqual(p.phone.open(b)?.body, [2]); XCTAssertNil(p.phone.open(b), "重放")
        XCTAssertNil(p.phone.open(a), "乱序"); XCTAssertEqual(p.phone.open(c)?.body, [3]); XCTAssertNil(p.phone.open(b), "再重放")
        XCTAssertNil(p.phone.open([])); XCTAssertNil(p.phone.open([0, 0, 0]))
        // 自己发出去的绕一圈回来也不认
        XCTAssertNil(p.phone.open(p.phone.seal(0, [9])))
    }
    /** 对方给一个全零公钥，算出来的共同密钥谁都猜得到。 */
    func testRefusesZeroPublicKey() { XCTAssertNil(Channel(.phone, psk: randomBytes(16), mine: Ephemeral(), theirs: [UInt8](repeating: 0, count: 32))) }
}

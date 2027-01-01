import UIKit
import XCTest
@testable import Shoal

final class MessageTests: XCTestCase {
    func testVersionHint() {
        XCTAssertNil(versionHint("0.3.7", nil))
        XCTAssertNil(versionHint("0.3.7", "0.3.7"))
        XCTAssertNil(versionHint("0.3.7", "unknown"))
        XCTAssertEqual(versionHint("0.3.7", "0.3.10"), "请安装同版本的 App")
        XCTAssertEqual(versionHint("1.0.0", "0.9.9"), "请更新电脑版")
    }

    private func check(_ what: String, _ v: JSON) throws -> Bool { try XCTUnwrap(ask(["op": "check", "what": what, "value": v])["ok"] as? Bool) }

    func testEveryPhoneMessagePassesTheRealValidator() throws {
        let inputs: [InputMsg] = [.press("KeyW", down: true), .press("KeyW", down: false), .move(dx: 0.1, dy: -1), .to(x: 0, y: 1), .down(.left), .up(.right), .click(.left, n: 3), .scroll(dx: 0, dy: 0.5), .text("你好 🐟"), .key("Enter"), .key("c", mods: [.cmd, .shift]), .key("ArrowLeft", mods: Mod.allCases), .key("Space", mods: [.cmd])]
        for i in inputs { XCTAssertTrue(try check("input", i.json), "\(i)"); XCTAssertTrue(try check("phone", PhoneMsg.input(i).json)) }
        let all: [PhoneMsg] = [
            .answerSdp("v=0"), .ice(IceCandidate(candidate: "c", sdpMid: "0", sdpMLineIndex: 0, usernameFragment: "u")), .ice(IceCandidate(candidate: "c")), .relay, .ack(1), .look(display: "12", quality: .smooth), .look(display: nil, quality: .sharp), .look(display: nil, quality: nil), .fit(px: 320, quality: .auto), .fit(px: 16384, quality: .sharp), .fit(px: nil, quality: .smooth),
            .answer(id: "a", ok: true, picks: nil), .answer(id: "a", ok: false, picks: nil), .answer(id: "a", ok: true, picks: ["上面"]), .watch("t"), .watch(nil), .ping(1_790_000_000_000), .rest(tell: false), .rest(tell: true), .bye, .able, .got(3, at: 16384), .retry,
        ]
        for m in all { XCTAssertTrue(try check("phone", m.json), "\(m)") }
        XCTAssertTrue(try check("hello", ["name": "iPhone"])); XCTAssertTrue(try check("hello", ["name": "iPhone", "token": "t", "was": "dev"]))
        XCTAssertFalse(try check("phone", ["t": "ping", "at": 1, "extra": 1]), "校验器确实很严")
    }
    func testEveryHardwareAndStripKeyIsKnownToTheMac() throws {
        let codes: [UIKeyboardHIDUsage] = [.keyboardEscape, .keyboardTab, .keyboardUpArrow, .keyboardDownArrow, .keyboardLeftArrow, .keyboardRightArrow, .keyboardHome, .keyboardEnd, .keyboardPageUp, .keyboardPageDown, .keyboardDeleteForward]
        for c in codes { let k = try XCTUnwrap(MainActor.assumeIsolated { KeyModel.hardware(c, "", []) }); XCTAssertTrue(try check("input", InputMsg.key(k.key, mods: k.mods).json), k.key) }
        for k in ["Backspace", "Enter", "Space", "Escape", "Tab", "c", "v", "z"] { XCTAssertTrue(try check("input", InputMsg.key(k, mods: [.cmd]).json), k) }
    }
    func testParsesEveryMacMessage() throws {
        let list = try XCTUnwrap(ask(["op": "mac"])["list"] as? [String])
        XCTAssertEqual(list.count, 18)
        var seen: [String] = []
        for raw in list {
            switch try XCTUnwrap(MacMsg.parse(Array(raw.utf8)), raw) {
            case .wait: seen.append("wait")
            case let .ok(o): seen.append("ok"); XCTAssertEqual(o.keep?.secret, [UInt8](repeating: 7, count: 32)); XCTAssertEqual(o.water, "reef"); XCTAssertEqual(o.displays.first?.w, 1440); XCTAssertEqual(o.ice.first?.urls, "stun:stun.example.com")
            case let .displays(l, d): seen.append("displays"); XCTAssertEqual(l.first?.name, "外接"); XCTAssertEqual(d, "2")
            case let .no(w): seen.append(w.rawValue)
            case let .offer(s): seen.append("offer"); XCTAssertEqual(s, "v=0")
            case let .ice(c): seen.append("ice"); XCTAssertEqual(c, IceCandidate(candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: 0))
            case .applied: seen.append("applied")
            case let .look(d, w, h, l, _): seen.append("look"); XCTAssertEqual(d, "2"); XCTAssertEqual(w / h, 16 / 9, accuracy: 0.001); XCTAssertEqual(l, .direct)
            case let .perms(s, i): seen.append("perms"); XCTAssertTrue(s); XCTAssertFalse(i)
            case let .asks(l): seen.append("asks"); XCTAssertEqual(l[0].detail, "npm test -- 🐟"); XCTAssertEqual(l[0].why, "要跑"); XCTAssertTrue(l[1].isMulti && l[1].onMacOnly && l[1].isQuestion); XCTAssertEqual(l[1].options, [.init(title: "上面", why: "显眼", best: true), .init(title: "下面")])
            case let .board(t): seen.append("board"); XCTAssertEqual(t[0].more, 2); XCTAssertEqual(t[0].shown, .ask)
            case let .detail(t): seen.append("detail"); XCTAssertEqual(t.steps?.count, 2); XCTAssertNil(t.steps?[1].ok); XCTAssertEqual(t.all?[0].result, "好了"); XCTAssertEqual(t.last, "排好了")
            case let .cursor(x, y): seen.append("cursor"); XCTAssertEqual([x, y], [0.25, 0.75])
            case let .pong(at): seen.append("pong"); XCTAssertEqual(at, 1234)
            case let .route(r): seen.append("route"); XCTAssertEqual(r, Route(link: .relay, why: .lost, near: true))
            }
        }
        XCTAssertEqual(Set(seen).count, 18)
    }
    func testUnknownAndBrokenMessagesAreIgnored() {
        for raw in ["", "[]", "{}", #"{"t":"home","id":"x","key":"y"}"#, #"{"t":"look"}"#, #"{"t":"cursor","x":2,"y":0}"#, #"{"t":"no","why":"新的"}"#, #"{"t":"ok"}"#] { XCTAssertNil(MacMsg.parse(Array(raw.utf8)), raw) }
    }
    func testWatersMatchTheDesktop() throws {
        let r = try ask(["op": "waters"]), tints = try XCTUnwrap(r["tints"] as? [String: [String: [String: String]]])
        XCTAssertEqual(Set(tints.keys), Set(Hue.allCases.map(\.rawValue)))
        for h in Hue.allCases { for night in [true, false] {
            let mine = Tint.of(h, night: night), theirs = try XCTUnwrap(tints[h.rawValue]?[night ? "night" : "day"])
            for (k, v) in ["bg": mine.bg, "panel": mine.panel, "deep": mine.deep, "mid": mine.mid, "lit": mine.lit, "accent": mine.accent, "on": mine.on] {
                XCTAssertEqual(theirs[k]?.lowercased(), String(format: "#%06x", v), "\(h) \(night) \(k)")
            }
        } }
        XCTAssertEqual(r["hours"] as? [String], (0..<24).map { Water.hue(at: $0).rawValue })
    }
}

final class LinkTests: XCTestCase {
    private func parse(_ s: String) -> Result<PairLink, PairLink.Failure> { PairLink.parse(s) }
    private let code = B64.encode([UInt8](repeating: 3, count: 16))
    func testThreeKindsOfAddress() throws {
        XCTAssertEqual(try parse("https://abc-def.trycloudflare.com/#\(code)").get().origin, "https://abc-def.trycloudflare.com")
        XCTAssertEqual(try parse(" http://192.168.1.8:51234/#\(code)\n").get().origin, "http://192.168.1.8:51234")
        XCTAssertEqual(try parse("HTTPS://Shark.Example.com:443#\(code)").get(), PairLink(origin: "https://shark.example.com", secret: [UInt8](repeating: 3, count: 16)))
        XCTAssertEqual(PairLink.socket("https://a.com")?.absoluteString, "wss://a.com/p"); XCTAssertEqual(PairLink.socket("http://10.0.0.2:80")?.absoluteString, "ws://10.0.0.2:80/p")
    }
    /** 非空口令解不出 16 字节是坏码，不能当没有口令。 */
    func testBadCodesSayWhy() {
        let cases: [(String, PairLink.Failure)] = [("https://a.com/#not-a-pairing-code", .badSecret), ("https://a.com/", .noSecret), ("https://a.com/#  ", .noSecret), ("你好", .notShoal), ("ftp://a.com/#\(code)", .notShoal), ("https://a.com/x#\(code)", .notShoal), ("https://me:pw@a.com/#\(code)", .notShoal),
                                             ("http://example.com/#\(code)", .notLocal), ("http://172.32.0.1/#\(code)", .notLocal), ("http://169.254.1.1/#\(code)", .notLocal), ("http://192.168.1/#\(code)", .notLocal)]
        for (s, why) in cases { XCTAssertEqual(parse(s), .failure(why), s) }
    }
}

extension MessageTests {
    func testStrictOrigins() {
        for s in ["https://bad..test", "https://", "https://a.test:0", "https://u:p@a.test", "https://a.test/x", "https://a.test?x", "http://10.0.0.1:65536", "http://010.0.0.1:80", "http://8.8.8.8:80"] {
            XCTAssertNil(PairLink.socket(s))
            if case .success = PairLink.parse(s + "/#" + B64.encode(Array(repeating: 0, count: 16))) { XCTFail(s) }
        }
    }

    func testUnsafeNumbersDropped() {
        for n in ["NaN", "Infinity", "1e200", "-1", "0.5", "9223372036854775808"] {
            XCTAssertNil(MacMsg.parse(Array(#"{"t":"pong","at":\#(n)}"#.utf8)))
            XCTAssertNil(MacMsg.parse(Array(#"{"t":"rtc","ice":{"candidate":"x","sdpMLineIndex":\#(n)}}"#.utf8)))
        }
    }
}

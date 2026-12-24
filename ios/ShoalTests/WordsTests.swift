import XCTest
@testable import Shoal

@MainActor final class WordsTests: XCTestCase {
    private func table(_ lang: String) throws -> [String: String] { try XCTUnwrap(NSDictionary(contentsOf: XCTUnwrap(Bundle.main.url(forResource: "Localizable", withExtension: "strings", subdirectory: nil, localization: lang))) as? [String: String]) }
    func testBothLanguagesAreComplete() throws {
        let zh = try table("zh-Hans"), en = try table("en")
        XCTAssertEqual(Set(zh.keys), Set(en.keys)); XCTAssertGreaterThan(zh.count, 200)
        for (k, v) in zh { XCTAssertEqual(v.contains("{n}"), en[k]!.contains("{n}"), k); XCTAssertEqual(v.contains("{name}"), en[k]!.contains("{name}"), k); XCTAssertFalse(v.contains("！") || en[k]!.contains("!"), k) }
        for (k, v) in en { XCTAssertFalse(v.unicodeScalars.contains { (0x4e00...0x9fff).contains($0.value) }, k) }
    }
    func testEveryPhaseSaysWhatHappenedAndWhatNext() {
        for p in [Phase.connecting, .wait, .reconnecting, .away, .busy, .closed, .badSecret, .forgotten, .denied, .used, .expired] { for device in [false, true] {
            guard let s = Status.of(Snapshot(phase: p, usingDevice: device), picture: false) else { XCTFail("\(p)"); continue }
            XCTAssertFalse(s.title.hasPrefix("state.") || s.desc.hasPrefix("state."), "\(p)"); XCTAssertTrue(s.busy || s.action != nil, "\(p)")
        } }
        XCTAssertNil(Status.of(Snapshot(phase: .live), picture: true)); XCTAssertEqual(Status.of(Snapshot(phase: .connecting), picture: false)?.step, 1); XCTAssertEqual(Status.of(Snapshot(phase: .wait), picture: false)?.step, 2); XCTAssertEqual(Status.of(Snapshot(phase: .live), picture: false)?.step, 3)
        for p in [Phase.denied, .used, .expired, .forgotten, .badSecret] { XCTAssertEqual(Status.of(Snapshot(phase: p), picture: false)?.action, .rescan) }
        XCTAssertEqual(Status.of(Snapshot(phase: .closed, usingDevice: true), picture: false)?.action, .restart)
        XCTAssertNotNil(Status.of(Snapshot(phase: .live, screenAllowed: false), picture: true))
    }
    private func talk(_ id: String, _ s: TalkState, _ jobs: [Job] = []) -> Talk { Talk(id: id, project: "p", title: id, face: "claude", boss: "Claude", state: s, since: 0, jobs: jobs) }
    private func job(_ who: String, _ s: TalkState) -> Job { Job(who: who, face: who, name: who, title: who, state: s) }
    func testProgressOrder() {
        let list = [talk("a", .done), talk("b", .work), talk("c", .cut), talk("d", .ask), talk("e", .work, [job("codex", .ask)])], g = Progress.grouped(list)
        XCTAssertEqual(g.map(\.zone), [.ask, .work, .rest]); XCTAssertEqual(g.flatMap(\.talks).map(\.id), ["d", "e", "b", "a", "c"])
    }
    func testCrew() {
        XCTAssertEqual(Progress.crew([talk("a", .work, [job("codex", .work), job("grok", .done)]), talk("b", .done), talk("c", .ask)]).map(\.face), ["claude", "codex"])
        XCTAssertEqual(Progress.crew((0..<20).map { talk("\($0)", .work) }).count, 9)
    }
    func testTimes() { XCTAssertEqual(Progress.duration(0, now: 65_000), "01:05"); XCTAssertEqual(Progress.duration(0, now: 3_725_000), "1:02:05"); XCTAssertEqual(Progress.duration(9, now: 0), "00:00") }
    /** 不同项目里成员同名也不能串：对不上号就回电脑看。 */
    func testMatchingAsk() {
        var k = talk("k", .ask); k.now = "同名命令"; k = Talk(id: "k", project: "p", title: "k", face: "codex", boss: "Codex", state: .ask, now: "同名命令", since: 0, jobs: [])
        let old = Ask(id: "a", who: "Codex", title: "同名命令"); var other = old; other.talk = "other"; let here = Ask(id: "b", who: "Codex", title: "同名命令", talk: "k"), two = Ask(id: "two", who: "Codex", title: "同名命令")
        XCTAssertNil(k.ask(in: [other])); XCTAssertEqual(k.ask(in: [other, here]), here); XCTAssertNil(k.ask(in: [old, other])); XCTAssertEqual(k.ask(in: [old]), old); XCTAssertNil(k.ask(in: [old, two]))
    }
    func testHiddenCharactersAreShown() {
        XCTAssertEqual(plain("rm a\u{202e}b", code: true), "rm a⟨U+202E⟩b"); XCTAssertEqual(plain("👨‍👩‍👧", code: false), "👨‍👩‍👧"); XCTAssertEqual(plain("a\nb", code: true), "a\nb"); XCTAssertEqual(plain("--x", code: true), "-\u{2060}-\u{2060}x")
    }
    func testEveryFaceHasAnIcon() { for f in ["claude", "codex", "antigravity", "gemini", "opencode", "grok", "kimi", "qwen", "minimax", "workbuddy", "zcode", "zhipu", "doubao", "deepseek", "openrouter", "siliconflow", "没见过的"] { XCTAssertNotNil(UIImage(named: "face-\(Face.of(f).key)"), f) }; XCTAssertEqual((Bundle.main.object(forInfoDictionaryKey: "UIAppFonts") as? [String])?.count,2) }
}

@MainActor final class KeyTests: XCTestCase {
    private var out: [InputMsg] = []
    private func model() -> KeyModel { let k = KeyModel(); k.input = { [weak self] in self?.out.append($0) }; return k }
    func testSplitNeverCutsACharacter() {
        XCTAssertEqual(KeyModel.split(String(repeating: "a", count: 2000)).count, 1); XCTAssertEqual(KeyModel.split("短"), ["短"])
        let s = "a" + String(repeating: "🐟", count: 1500), parts = KeyModel.split(s)
        XCTAssertEqual(parts.joined(), s); XCTAssertTrue(parts.allSatisfy { $0.utf16.count <= 2000 })
    }
    func testModifiersOnceAndLocked() {
        let k = model(); k.tap(.cmd); k.text("C"); k.text("c"); XCTAssertEqual(out, [.key("c", mods: [.cmd]), .text("c")])
        out = []; k.tap(.shift); k.tap(.shift); k.key("ArrowLeft"); k.key("ArrowLeft"); XCTAssertEqual(out, [.key("ArrowLeft", mods: [.shift]), .key("ArrowLeft", mods: [.shift])]); k.tap(.shift); XCTAssertEqual(k.state(.shift), .off)
    }
    func testOnlyFinishedWordsAreSent() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let k = model(), field = KeyField(model: k, clock: FakeClock()), w = UIWindow(windowScene: scene); w.addSubview(field); w.makeKeyAndVisible()
        var composing = ""; field.composing = { composing = $0 }
        XCTAssertTrue(field.becomeFirstResponder())
        field.setMarkedText("ni hao", selectedRange: NSRange(location: 6, length: 0)); field.textViewDidChange(field)
        XCTAssertTrue(out.isEmpty); XCTAssertEqual(composing, "ni hao")
        field.setMarkedText("你好", selectedRange: NSRange(location: 2, length: 0)); field.unmarkText(); field.textViewDidChange(field)
        XCTAssertEqual(out, [.text("你好")]); XCTAssertEqual(composing, "")
        out = []; field.insertText("a"); field.insertText("\n"); field.deleteBackward(); field.deleteBackward()
        XCTAssertEqual(out, [.text("a"), .key("Enter"), .key("Backspace"), .key("Backspace")])
        out = []; field.setMarkedText("mei xuan wan", selectedRange: NSRange(location: 1, length: 0)); field.textViewDidChange(field); _ = field.resignFirstResponder(); XCTAssertTrue(out.isEmpty, "没选完的不发")
    }
    func testHardwareKeyboard() {
        func h(_ c: UIKeyboardHIDUsage, _ s: String, _ f: UIKeyModifierFlags) -> InputMsg? { KeyModel.hardware(c, s, f).map { .key($0.key, mods: $0.mods) } }
        XCTAssertEqual(h(.keyboardC, "c", .command), .key("c", mods: [.cmd])); XCTAssertEqual(h(.keyboardLeftArrow, "", [.alternate, .shift]), .key("ArrowLeft", mods: [.alt, .shift])); XCTAssertEqual(h(.keyboardDeleteOrBackspace, "", .command), .key("Backspace", mods: [.cmd]))
        XCTAssertNil(h(.keyboardA, "a", [])); XCTAssertNil(h(.keyboardA, "A", .shift)); XCTAssertNil(h(.keyboardO, "ø", .alternate)); XCTAssertNil(h(.keyboardReturnOrEnter, "\r", []))
    }
}

@MainActor final class FrameTests: XCTestCase {
    func testSlowDecodeKeepsOnlyTheLatest() {
        var painted: [Int] = [], acks: [Int] = [], done: [() -> Void] = []
        let q = FrameQueue<Int>(clock: FakeClock()) { n, still, finish in done.append { if still() { painted.append(n) }; finish() } }
        for n in 1...3 { q.push(n) { acks.append(n) } }; XCTAssertEqual(acks, [])
        done.removeFirst()(); XCTAssertEqual(acks, [1]); done.removeFirst()(); XCTAssertEqual(painted, [3]); XCTAssertEqual(acks, [1, 3])
    }
    func testResetReleasesAndOldCallbacksDie() {
        var painted: [Int] = [], acks: [Int] = [], late: (() -> Void)?
        let q = FrameQueue<Int>(clock: FakeClock()) { n, still, finish in let run = { if n != 3, still() { painted.append(n) }; finish() }; if n == 1 { late = run } else { run() } }
        for n in 1...2 { q.push(n) { acks.append(n) } }; q.reset(); for n in 3...4 { q.push(n) { acks.append(n) } }; late?()
        XCTAssertEqual(acks, [2, 3, 4]); XCTAssertEqual(painted, [4])
    }
    func testHungDecodeIsSkipped() {
        let clock = FakeClock(); var painted: [Int] = [], acks: [Int] = [], late: (() -> Void)?
        let q = FrameQueue<Int>(clock: clock, timeout: 1200) { n, still, finish in let run = { if still() { painted.append(n) }; finish() }; if n == 1 { late = run } else { run() } }
        for n in 1...2 { q.push(n) { acks.append(n) } }; clock.pass(1300); XCTAssertEqual(acks, [1, 2]); late?(); XCTAssertEqual(painted, [2]); XCTAssertEqual(clock.waiting, 0)
    }
}

extension FrameTests {
    func testDecodePixelLimit() {
        XCTAssertTrue(Picture.fits(6016, 3384))
        XCTAssertTrue(Picture.fits(6144, 4096))
        XCTAssertFalse(Picture.fits(8192, 8192))
        XCTAssertFalse(Picture.fits(Int.max, 2))
        XCTAssertNil(Picture.decode([255, 216, 255, 217]))
    }

    func testBadTimesStayBlank() {
        for n in [Double.nan, .infinity, -.infinity, .greatestFiniteMagnitude, -1] {
            XCTAssertEqual(Progress.duration(n, now: 0), "")
            XCTAssertEqual(Progress.ago(0, now: n), "")
        }
    }

    func testDecodeBoundAcrossResets() {
        var checks: [() -> Bool] = []
        let q = FrameQueue<Int>(clock: FakeClock()) { _, still, _ in checks.append(still) }
        for n in 1...20 { q.push(n) {}; q.reset() }
        XCTAssertLessThanOrEqual(checks.count, 2)
        XCTAssertFalse(checks.contains { $0() })
    }
    func testReadingFaces() throws {
        for suffix in ["Regular","SemiBold"] {
            let font = try XCTUnwrap(UIFont(name:"ShoalSerif-"+suffix,size:17))
            let text = NSAttributedString(string:"群游",attributes:[.font:font])
            XCTAssertEqual(text.size().width,34,accuracy:0.1)
        }
    }
}

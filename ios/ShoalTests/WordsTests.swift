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
        for p in [Phase.connecting, .wait, .reconnecting, .away, .busy, .closed, .badSecret, .denied, .used, .expired] { for device in [false, true] {
            guard let s = Status.of(Snapshot(phase: p, usingDevice: device), picture: false) else { XCTFail("\(p)"); continue }
            XCTAssertFalse(s.title.hasPrefix("state.") || s.desc.hasPrefix("state."), "\(p)"); XCTAssertTrue(s.busy || s.action != nil, "\(p)")
        } }
        XCTAssertNil(Status.of(Snapshot(phase: .live), picture: true)); XCTAssertEqual(Status.of(Snapshot(phase: .connecting), picture: false)?.step, 1); XCTAssertEqual(Status.of(Snapshot(phase: .wait), picture: false)?.step, 2); XCTAssertEqual(Status.of(Snapshot(phase: .live), picture: false)?.step, 3)
        for p in [Phase.denied, .used, .expired, .badSecret] { XCTAssertEqual(Status.of(Snapshot(phase: p), picture: false)?.action, .pair) }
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
    private func commit(_ field: KeyField, _ value: String) {
        field.text = "\u{200b}" + value
        field.textViewDidChange(field)
    }
    private func replay() -> String {
        var mac = "原文"
        for event in out {
            switch event {
            case let .text(s): mac += s
            case .key("Backspace", mods: []):
                XCTAssertGreaterThan(mac.count, 2)
                if !mac.isEmpty { mac.removeLast() }
            default: XCTFail("意外的输入 \(event)")
            }
        }
        return mac
    }
    func testRepeatedNotificationAndRealRepetition() {
        let field = KeyField(model: model(), clock: FakeClock())
        commit(field, "你好")
        field.textViewDidChange(field)
        commit(field, "你好")
        XCTAssertEqual(out, [.text("你好")])
        commit(field, "你好你好")
        XCTAssertEqual(out, [.text("你好"), .text("你好")])
    }
    func testCandidateAndDictationRevisions() {
        let field = KeyField(model: model(), clock: FakeClock())
        for value in ["h", "he", "hel", "hello", "hello "] { commit(field, value) }
        XCTAssertEqual(out, [.text("h"), .text("e"), .text("l"), .text("lo"), .text(" ")])
        XCTAssertEqual(replay(), "原文hello ")
        for value in ["hello there", "hello their", "hello 🧑🏽‍💻", "hello 👋", "你好，世界", "你好", ""] {
            commit(field, value)
            XCTAssertEqual(replay(), "原文" + value)
        }
    }
    func testCorrectionDoesNotUseModifiersButDeleteDoes() {
        let k = model(), field = KeyField(model: k, clock: FakeClock())
        commit(field, "abc🧑🏽‍💻")
        k.tap(.cmd)
        commit(field, "abc")
        XCTAssertEqual(out, [.text("abc🧑🏽‍💻"), .key("Backspace")])
        XCTAssertEqual(k.state(.cmd), .once)
        field.deleteBackward()
        XCTAssertEqual(out.last, .key("Backspace", mods: [.cmd]))
        XCTAssertEqual(k.state(.cmd), .off)
        XCTAssertEqual(field.text, "\u{200b}")
        out = []
        for _ in 0..<12 { field.deleteBackward() }
        field.text = ""; field.textViewDidChange(field); field.textViewDidChange(field)
        XCTAssertEqual(out, Array(repeating: .key("Backspace"), count: 13))
    }
    func testKeyboardKeepsContextUntilDeleteAndReturn() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let field = KeyField(model: model(), clock: FakeClock()), w = UIWindow(windowScene: scene)
        w.addSubview(field); w.makeKeyAndVisible()
        XCTAssertTrue(field.becomeFirstResponder())
        defer { _ = field.resignFirstResponder() }
        for c in "hel" { field.insertText(String(c)) }
        XCTAssertEqual(field.text, "\u{200b}hel")
        commit(field, "hello")
        field.insertText(" ")
        XCTAssertEqual(replay(), "原文hello ")
        field.deleteBackward()
        XCTAssertEqual(replay(), "原文hello")
        field.insertText("\n")
        XCTAssertEqual(out.last, .key("Enter"))
        XCTAssertEqual(field.text, "\u{200b}")
    }
    func testKeysEndRevisions() {
        let k = model(), field = KeyField(model: k, clock: FakeClock())
        commit(field, "a\nb\tc")
        XCTAssertEqual(out, [.text("a"), .key("Enter"), .text("b"), .key("Tab"), .text("c")])
        XCTAssertEqual(field.text, "\u{200b}")
        out = []
        commit(field, "前"); k.key("ArrowLeft")
        commit(field, "后"); k.key("v", [.cmd])
        k.tap(.cmd); k.tap(.cmd)
        commit(field, "C"); commit(field, "C")
        XCTAssertEqual(out, [.text("前"), .key("ArrowLeft"), .text("后"), .key("v", mods: [.cmd]),
                             .key("c", mods: [.cmd]), .key("c", mods: [.cmd])])
        XCTAssertEqual(field.text, "\u{200b}")
    }
    func testMarkedWordSurvivesCursorChange() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let k = model(), field = KeyField(model: k, clock: FakeClock()), w = UIWindow(windowScene: scene)
        w.addSubview(field); w.makeKeyAndVisible()
        XCTAssertTrue(field.becomeFirstResponder())
        defer { _ = field.resignFirstResponder() }
        field.insertText("前")
        let draft = String(repeating: "ni", count: 20)
        field.setMarkedText(draft, selectedRange: NSRange(location: draft.utf16.count, length: 0))
        field.textViewDidChange(field)
        k.key("Tab")
        XCTAssertNotNil(field.markedTextRange)
        XCTAssertEqual(field.text, "\u{200b}前" + draft)
        field.setMarkedText("你", selectedRange: NSRange(location: 1, length: 0))
        field.unmarkText(); field.textViewDidChange(field)
        XCTAssertEqual(out, [.text("前"), .key("Tab"), .text("你")])
        XCTAssertEqual(field.text, "\u{200b}")
    }
    func testBoundedRevisionAndLongCommit() {
        let field = KeyField(model: model(), clock: FakeClock())
        commit(field, String(repeating: "a", count: 199) + "🧑🏽‍💻")
        commit(field, "b")
        XCTAssertEqual(out.filter { $0 == .key("Backspace") }.count, 200)
        XCTAssertEqual(replay(), "原文b")
        let long = "b" + String(repeating: "🐟", count: 1500)
        commit(field, long)
        XCTAssertEqual(field.text, "\u{200b}")
        XCTAssertEqual(Array(out.suffix(2)), KeyModel.split(String(long.dropFirst())).map(InputMsg.text))
        commit(field, "新")
        XCTAssertEqual(replay(), "原文" + long + "新")
    }
    func testLongDictation() {
        let field = KeyField(model: model(), clock: FakeClock())
        let part = String(repeating: "语", count: 119)
        let phrase = "新" + part
        for value in ["旧" + part, phrase, phrase + phrase, String(repeating: phrase, count: 3), String(repeating: phrase, count: 3) + "。"] {
            commit(field, value)
            XCTAssertEqual(replay(), "原文" + value)
            XCTAssertEqual(field.text, "\u{200b}" + value)
        }
    }
    func testVoiceKeyboardReplacement() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let field = KeyField(model: model(), clock: FakeClock()), w = UIWindow(windowScene: scene)
        w.addSubview(field); w.makeKeyAndVisible()
        XCTAssertTrue(field.becomeFirstResponder())
        defer { _ = field.resignFirstResponder() }
        for n in [5, 120] {
            let draft = String(repeating: "初", count: n), final = draft + "。"
            field.insertText(draft)
            if field.text.hasSuffix(draft) { for _ in draft { field.deleteBackward() } }
            field.insertText(final)
            XCTAssertEqual(replay(), "原文" + final)
            field.endSegment(); out = []
        }
    }
    func testVoiceKeyboardMarkedDraft() throws {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let field = KeyField(model: model(), clock: FakeClock()), w = UIWindow(windowScene: scene)
        w.addSubview(field); w.makeKeyAndVisible()
        XCTAssertTrue(field.becomeFirstResponder())
        defer { _ = field.resignFirstResponder() }
        for n in [5, 120, 2001] {
            let draft = String(repeating: "初", count: n), final = draft + "。"
            field.setMarkedText(draft, selectedRange: NSRange(location: n, length: 0))
            field.textViewDidChange(field)
            XCTAssertTrue(out.isEmpty)
            XCTAssertEqual(field.text, "\u{200b}" + draft)
            field.setMarkedText(final, selectedRange: NSRange(location: n+1, length: 0))
            field.unmarkText(); field.textViewDidChange(field)
            XCTAssertEqual(replay(), "原文" + final)
            field.endSegment(); out = []
        }
    }
    func testSkippedRevisionLimitsLaterDeletes() {
        let field = KeyField(model: model(), clock: FakeClock())
        let old = String(repeating: "旧", count: 200) + "🇨", new = String(repeating: "新", count: 220)
        commit(field, old); commit(field, new)
        XCTAssertEqual(out, [.text(old)])
        commit(field, new + "。")
        XCTAssertEqual(out, [.text(old), .text("。")])
        commit(field, new)
        commit(field, new + "🇳")
        XCTAssertEqual(replay(), "原文" + old + "🇳")
        for n in (0...220).reversed() { commit(field, String(new.prefix(n))) }
        XCTAssertEqual(replay(), "原文")
    }
    func testHistoryUTF16Boundary() {
        let field = KeyField(model: model(), clock: FakeClock())
        let full = String(repeating: "🐟", count: 1000)
        commit(field, full)
        XCTAssertEqual(field.text, "\u{200b}" + full)
        commit(field, full + "。")
        field.textViewDidChange(field)
        XCTAssertEqual(field.text, "\u{200b}")
        XCTAssertEqual(replay(), "原文" + full + "。")
    }
    func testRemoteActionsEndRevisions() {
        let m = AppModel(store: MemoryStore(), available: { false })
        m.keys.input = { [weak self] in self?.out.append($0) }
        var snap = Snapshot(phase: .live, origin: "test")
        m.changed(snap)
        func check(_ action: () -> Void) {
            out = []
            commit(m.field, "旧")
            action()
            XCTAssertEqual(m.field.text, "\u{200b}")
            commit(m.field, "新")
            XCTAssertEqual(out, [.text("旧"), .text("新")])
            m.field.endSegment()
        }
        check { m.engine.hooks.input(.click(.left, n: 1)) }
        check { m.engine.hooks.input(.down(.left)) }
        check { m.engine.hooks.input(.move(dx: 0.1, dy: 0.2)) }
        check { snap.display = "2"; m.changed(snap) }
        check { snap.phase = .reconnecting; m.changed(snap); snap.phase = .live; m.changed(snap) }
        check { m.closeKeys() }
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

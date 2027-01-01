import SwiftUI
import XCTest
@testable import Shoal

@MainActor final class GameKeysTests: XCTestCase {
    func testEveryCell() {
        let letters = [["KeyW","KeyA"], ["KeyW"], ["KeyW","KeyD"], ["KeyA"], [], ["KeyD"], ["KeyS","KeyA"], ["KeyS"], ["KeyS","KeyD"]]
        let arrows = [["ArrowUp","ArrowLeft"], ["ArrowUp"], ["ArrowUp","ArrowRight"], ["ArrowLeft"], [], ["ArrowRight"], ["ArrowDown","ArrowLeft"], ["ArrowDown"], ["ArrowDown","ArrowRight"]]
        for i in 0..<9 {
            XCTAssertEqual(GameKeys.direction(i, arrows: false), letters[i])
            XCTAssertEqual(GameKeys.direction(i, arrows: true), arrows[i])
        }
    }

    func testSlidingAndSharedKeys() {
        let game = GameKeys(clock: FakeClock()), a = NSObject(), b = NSObject()
        let one = GameKeys.Source.touch(ObjectIdentifier(a)), two = GameKeys.Source.touch(ObjectIdentifier(b))
        var out: [InputMsg] = []
        game.input = { out.append($0) }
        game.update(one, ["KeyW"])
        game.move(one, ["KeyW", "KeyD"])
        game.update(two, ["KeyW"])
        game.move(one, ["KeyW", "KeyA"])
        XCTAssertEqual(out, [.press("KeyW", down:true), .press("KeyD", down:true), .press("KeyD", down:false), .press("KeyA", down:true)])
        game.end(one)
        XCTAssertEqual(out.last, .press("KeyA", down:false))
        XCTAssertEqual(game.held, ["KeyW"])
        game.update(one, ["Space"])
        XCTAssertEqual(game.held, ["Space", "KeyW"])
        game.end(two)
        XCTAssertEqual(out.last, .press("KeyW", down:false))
        game.move(one, [])
        XCTAssertEqual(out.last, .press("Space", down:false))
        XCTAssertTrue(game.held.isEmpty)
    }

    func testEachLeaseLasts500Milliseconds() {
        let clock = FakeClock(), game = GameKeys(clock: clock)
        var out: [InputMsg] = []
        game.input = { out.append($0) }
        game.update(.voice, ["KeyW"])
        clock.pass(200)
        game.update(.keyboard(7), ["KeyD"])
        clock.pass(299)
        XCTAssertEqual(out.count, 2)
        clock.pass(1)
        XCTAssertEqual(out.count, 3)
        XCTAssertEqual(out.last, .press("KeyW", down:true))
        clock.pass(200)
        XCTAssertEqual(out.count, 4)
        XCTAssertEqual(out.last, .press("KeyD", down:true))
        game.end(.voice)
        clock.pass(1000)
        XCTAssertEqual(Array(out.suffix(3)), [.press("KeyW", down:false), .press("KeyD", down:true), .press("KeyD", down:true)])
        game.releaseAll()
        clock.pass(1500)
        XCTAssertEqual(out.count, 8)
        XCTAssertEqual(clock.waiting, 0)
    }

    func testPressWireAndCapability() throws {
        for down in [true, false] {
            let bytes = encode(PhoneMsg.input(.press("KeyW", down: down)).json)
            let decoded = try JSONSerialization.jsonObject(with: Data(bytes)) as? NSDictionary
            let expected: JSON = ["t":"input", "e":["k":"press", "code":"KeyW", "down":down] as JSON]
            XCTAssertEqual(decoded, expected as NSDictionary)
        }
        for flag in [nil, false, true] as [Bool?] {
            var ok: JSON = ["t":"ok", "token":"test", "mac":"Mac", "displays":[], "display":"1", "ice":[]]
            ok["press"] = flag
            guard case let .ok(msg) = MacMsg.parse(encode(ok)) else { return XCTFail() }
            XCTAssertEqual(msg.press == true, flag == true)
        }
    }

    func testPadLeavesPictureAndSafeAreaFree() throws {
        let game = GameKeys(clock: FakeClock())
        let pad = GamePadView(game: game)
        XCTAssertTrue(pad.isMultipleTouchEnabled)
        for width: CGFloat in [375, 390, 430] {
            for side in [false, true] {
                let size = side ? CGSize(width: 812, height: width) : CGSize(width: width, height: 812)
                let edges = side ? EdgeInsets(top: 0, leading: 54, bottom: 21, trailing: 54) : EdgeInsets(top: 48, leading: 0, bottom: 34, trailing: 0)
                let frame = LiveFrame(full: size, insets: edges, side: side, mode: .direct, typing: false, keyboard: 0, ratio: 1.6, game: true)
                pad.frame = CGRect(origin: .zero, size: size)
                pad.arrange(frame, arrows: false, look: Look())
                XCTAssertFalse(pad.point(inside: CGPoint(x: frame.stage.midX, y: frame.stage.midY), with: nil))
                let caps = pad.subviews.filter { $0.isAccessibilityElement }
                XCTAssertEqual(caps.count, 15)
                for cap in caps {
                    let rect = cap.frame
                    XCTAssertGreaterThanOrEqual(rect.minX, edges.leading)
                    XCTAssertLessThanOrEqual(rect.maxX, side ? frame.stage.maxX : width)
                    XCTAssertLessThanOrEqual(rect.maxY, side ? width - edges.bottom : frame.barTop)
                    if !side { XCTAssertGreaterThanOrEqual(rect.minY, frame.stage.maxY) }
                    XCTAssertTrue(pad.point(inside: CGPoint(x: rect.midX, y: rect.midY), with: nil))
                    XCTAssertFalse(caps.contains { $0 !== cap && $0.frame.intersects(rect) })
                }
                let w = try XCTUnwrap(caps.first { $0.accessibilityIdentifier == "direction.1" })
                let d = try XCTUnwrap(caps.first { $0.accessibilityIdentifier == "direction.5" })
                XCTAssertGreaterThanOrEqual(d.frame.midX - w.frame.midX, 48)
                XCTAssertGreaterThanOrEqual(d.frame.midY - w.frame.midY, 48)
                XCTAssertTrue(pad.point(inside: CGPoint(x: w.frame.midX, y: w.frame.maxY + 1), with: nil))
            }
        }
    }

    func testGameTextBatchLimit() {
        let model = KeyModel(), clock = FakeClock()
        let field = KeyField(model: model, clock: clock)
        field.game = GameKeys(clock: clock)
        var out: [InputMsg] = []
        model.input = { out.append($0) }
        for count in [10, 32, 33, 600, 4200] {
            field.endSegment()
            out.removeAll()
            let text = String(repeating: "a", count: count)
            field.text = text
            field.textViewDidChange(field)
            let expected = count <= 32 ? Array(repeating: "a", count: count) : KeyModel.split(text)
            XCTAssertEqual(out, expected.map(InputMsg.text))
            if count == 600 { XCTAssertEqual(out, [.text(text)]) }
        }
    }

    func testCommandWithoutLetterUp() {
        let clock = FakeClock(), game = GameKeys(clock: clock)
        var out: [InputMsg] = []
        game.input = { out.append($0) }
        game.keyboardDown(.keyboardLeftGUI)
        game.keyboardDown(.keyboardC)
        XCTAssertEqual(out, [.press("MetaLeft", down: true), .press("KeyC", down: true), .press("KeyC", down: false)])
        game.keyboardUp(.keyboardLeftGUI)
        XCTAssertEqual(out.last, .press("MetaLeft", down: false))
        XCTAssertTrue(game.held.isEmpty)
        clock.pass(1500)
        XCTAssertEqual(out.count, 4)
        XCTAssertEqual(clock.waiting, 0)
        game.keyboardDown(.keyboardC, flags: .command)
        XCTAssertTrue(game.held.isEmpty)
    }

    func testCommandClearsOnlyKeyboardLetters() {
        let clock = FakeClock(), game = GameKeys(clock: clock), finger = NSObject()
        let source = GameKeys.Source.touch(ObjectIdentifier(finger))
        game.update(source, ["KeyW"])
        game.keyboardDown(.keyboardW)
        game.keyboardDown(.keyboardA)
        game.keyboardDown(.keyboardLeftShift)
        game.keyboardDown(.keyboardRightGUI)
        game.keyboardDown(.keyboardC)
        var out: [InputMsg] = []
        game.input = { out.append($0) }
        game.keyboardUp(.keyboardRightGUI)
        XCTAssertEqual(game.held, ["KeyW", "ShiftLeft"])
        XCTAssertFalse(out.contains(.press("KeyW", down: false)))
        game.keyboardUp(.keyboardLeftShift)
        out.removeAll()
        clock.pass(500)
        XCTAssertEqual(out, [.press("KeyW", down: true)])
        game.end(source)
        XCTAssertEqual(out.last, .press("KeyW", down: false))
        XCTAssertTrue(game.held.isEmpty)
    }

    func testKeyboardModes() {
        let model = KeyModel(), clock = FakeClock()
        let field = KeyField(model: model, clock: clock)
        field.game = GameKeys(clock: clock)
        XCTAssertEqual(field.keyboardType, .asciiCapable)
        XCTAssertEqual(field.autocapitalizationType, .none)
        XCTAssertEqual(field.autocorrectionType, .no)
        XCTAssertEqual(field.inlinePredictionType, .no)
        XCTAssertEqual(field.smartQuotesType, .no)
        var out: [InputMsg] = []
        model.input = { out.append($0) }
        field.text = "wasd"
        field.textViewDidChange(field)
        XCTAssertEqual(out, ["w","a","s","d"].map(InputMsg.text))
        field.game = nil
        XCTAssertEqual(field.keyboardType, .default)
        field.text = "中文"
        field.textViewDidChange(field)
        XCTAssertEqual(out.last, .text("中文"))
        XCTAssertEqual(GameKeys.physical(.keyboardW), "KeyW")
        XCTAssertEqual(GameKeys.physical(.keyboard1), "Digit1")
        XCTAssertEqual(GameKeys.physical(.keyboardLeftShift), "ShiftLeft")
        XCTAssertEqual(GameKeys.physical(.keyboardUpArrow), "ArrowUp")
        XCTAssertEqual(GameKeys.physical(.keyboardEscape), "Escape")
        XCTAssertEqual(GameKeys.physical(.keyboardSpacebar), "Space")
    }

    func testInterruptionsReleaseImmediately() {
        let m = AppModel(store: MemoryStore(), available: { false })
        let saved = (m.settings.gameKeys, m.settings.gameArrows)
        defer { m.settings.gameKeys = saved.0; m.settings.gameArrows = saved.1 }
        m.snap.press = true
        m.settings.gameKeys = true
        m.screenOpen = true
        let pad = GamePadView(game: m.game)
        var out: [InputMsg] = []
        m.game.acceptsInput = { true }
        m.game.input = { out.append($0) }
        func check(_ why: String, _ stop: () -> Void) {
            out = []
            m.game.update(.voice, ["KeyW"])
            m.game.update(.keyboard(7), ["KeyD"])
            stop()
            m.game.move(.voice, ["KeyA"])
            XCTAssertEqual(out, [.press("KeyW", down:true), .press("KeyD", down:true), .press("KeyD", down:false), .press("KeyW", down:false)], why)
            XCTAssertTrue(m.game.held.isEmpty, why)
        }
        check("触摸中断") { pad.touchesCancelled([], with: nil) }
        check("转屏") { m.side.toggle() }
        check("切方向") { m.switchDirections() }
        check("关闭") { m.toggleGame() }
        check("离开画面") { m.screenOpen = false }
        check("锁屏") { m.locked = true }
        check("系统中断") { m.scene(.inactive) }
        check("后台") { m.scene(.background) }
    }
}

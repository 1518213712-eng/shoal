// 联调：真的应用、真的握手、真的画面，对面是 ios/tests/gateway.ts。用 ios/test.sh 跑。
import XCTest

typealias Msg = [String: Any]

class Flow: XCTestCase {
    var app: XCUIApplication!
    private var base = ""
    override func setUpWithError() throws {
        continueAfterFailure = false
        guard let b = ProcessInfo.processInfo.environment["SHOAL_GATE"] else { throw XCTSkip("没有假网关，用 ios/test.sh 跑") }
        base = b
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-noresume", "YES", "-mode.tall", "trackpad"]
    }
    @discardableResult func ctl(_ op: String, _ more: Msg = [:]) -> Msg {
        var r = URLRequest(url: URL(string: base + "/ctl")!); r.httpMethod = "POST"; r.httpBody = try! JSONSerialization.data(withJSONObject: more.merging(["op": op]) { $1 })
        let wait = DispatchSemaphore(value: 0); var out: Msg = [:]
        URLSession.shared.dataTask(with: r) { d, _, _ in out = d.flatMap { try? JSONSerialization.jsonObject(with: $0) as? Msg } ?? [:]; wait.signal() }.resume()
        XCTAssertEqual(wait.wait(timeout: .now() + 10), .success, op)
        return out
    }
    /** 等到网关那边看见某件事。返回等了多久。 */
    @discardableResult func until(_ what: String, _ seconds: Double = 15, file: StaticString = #filePath, line: UInt = #line, _ ok: (Msg) -> Bool) -> Double {
        let from = Date()
        while Date().timeIntervalSince(from) < seconds { if ok(ctl("state")) { let t = Date().timeIntervalSince(from); print("联调：\(what) \(String(format: "%.1f", t)) 秒"); return t }; usleep(80_000) }
        XCTFail("没等到：\(what)", file: file, line: line); return seconds
    }
    func n(_ s: Msg, _ k: String) -> Int { s[k] as? Int ?? -1 }
    func list(_ s: Msg, _ k: String) -> [Msg] { s[k] as? [Msg] ?? [] }
    func see(_ e: XCUIElement, _ seconds: Double = 12, file: StaticString = #filePath, line: UInt = #line) { XCTAssertTrue(e.waitForExistence(timeout: seconds), "\(e)", file: file, line: line) }
    func showScreen() {
        let screen = app.buttons["screen"]
        see(screen,25)
        screen.tap()
        see(app.buttons["chat"])
    }
    func status(has s: String, _ seconds: Double = 15, file: StaticString = #filePath, line: UInt = #line) {
        let e = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'status' AND label CONTAINS %@", s)).firstMatch
        see(e, seconds, file: file, line: line)
    }
    /** 画面那一块真的有东西：假桌面是深底白字，全黑就是没画出来。 */
    func lit(_ what: String, file: StaticString = #filePath, line: UInt = #line) {
        var bright = 0
        for _ in 0..<20 {
            guard let i = XCUIScreen.main.screenshot().image.cgImage else { continue }
            let w = 200, h = w * i.height / i.width; var px = [UInt8](repeating: 0, count: w * h)
            CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
            bright = px[(w * (h * 17 / 100))..<(w * (h * 36 / 100))].filter { $0 > 90 }.count
            if bright > 12 { return }
            usleep(200_000)
        }
        XCTFail("\(what)：画面是黑的，亮点只有 \(bright)", file: file, line: line)
    }
    var pad: XCUICoordinate { app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.62)) }

    /** 从首页粘贴网址，一直到电脑那边弹出「允许」。 */
    func pair(block: Bool) {
        app.launch()
        see(app.buttons["paste"])
        let link = ctl("fresh", ["block": block])["link"] as! String
        see(app.buttons["paste"]); app.buttons["paste"].tap()
        let url = app.descendants(matching: .any)["url"].firstMatch
        see(url); url.tap(); url.typeText(link)
        app.buttons["connect"].tap()
        see(app.staticTexts[Mobile.remote.zh.stateWaitTitle]); until("等允许") { $0["stage"] as? String == "asking" }
    }
    func clean(file: StaticString = #filePath, line: UInt = #line) { XCTAssertEqual(ctl("state")["wrong"] as? [String], [], "电脑不认的消息", file: file, line: line) }
}

/** 画面和操作。 */
final class PictureFlow: Flow {
    func testRelayThenDirectThenInput() {
        pair(block: true)
        // 等允许时切出去再回来：连接一断码就作废了，所以不能重连
        XCUIDevice.shared.press(.home); sleep(3); app.activate(); sleep(1)
        XCTAssertEqual(n(ctl("state"), "connections"), 1); XCTAssertEqual(ctl("state")["void"] as? Bool, false)
        ctl("allow")
        let t = until("直连不通，改要中转") { n($0, "relays") == 1 }
        XCTAssertGreaterThan(t, 1.5)
        showScreen(); status(has: "中转"); lit("中转"); until("中转的画面一张张确认") { n($0, "acks") >= 4 }
        XCTAssertTrue(app.buttons["keyboard"].isHittable)
        pad.tap(); until("中转时轻点") { list($0, "inputs").contains { $0["k"] as? String == "click" && $0["via"] as? String == "ws" } }

        ctl("unblock")
        until("直连通了切回去", 20) { $0["link"] as? String == "direct" }; status(has: "直连")
        lit("直连"); let before = list(ctl("state"), "inputs").count
        pad.tap(); until("直连时轻点") { list($0, "inputs").dropFirst(before).contains { $0["k"] as? String == "click" && $0["b"] as? String == "left" && $0["via"] as? String == "rtc" } }
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.6)).press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.6)))
        until("滑动移动鼠标") { list($0, "inputs").contains { $0["k"] as? String == "move" } }
        pad.press(forDuration: 0.6); until("按住松手是右键") { list($0, "inputs").contains { $0["k"] as? String == "click" && $0["b"] as? String == "right" } }

        app.buttons["mode"].tap(); sleep(1)
        let mid = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        mid.press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.42)))
        until("触屏模式滑动是滚动") { list($0, "inputs").contains { $0["k"] as? String == "scroll" } }
        mid.tap(); until("触屏模式点哪儿是哪儿") { list($0, "inputs").contains { m in m["k"] as? String == "to" && abs((m["x"] as? Double ?? 0) - 0.5) < 0.03 } }

        app.buttons["keyboard"].tap(); see(app.keyboards.firstMatch); sleep(1)
        let field = app.textViews["keyfield"]; see(field); field.typeText("你好，群游🦈\n")
        until("中文和回车到电脑") { s in let i = list(s, "inputs"); return i.compactMap { $0["s"] as? String }.joined() == "你好，群游🦈" && i.contains { $0["key"] as? String == "Enter" } }
        app.buttons["Command"].tap(); field.typeText("c")
        until("快捷键条") { list($0, "inputs").contains { $0["key"] as? String == "c" && $0["mods"] as? [String] == ["cmd"] } }
        app.buttons["hidekeys"].tap(); sleep(1)

        app.buttons["display"].tap(); until("切屏") { list($0, "looks").last?["display"] as? String == "2" }
        until("切屏后又有画面", 20) { $0["link"] as? String != "" && $0["display"] as? String == "2" }
        clean()
        app.buttons["more"].tap(); app.buttons["断开连接"].tap(); see(app.buttons["scan"]); until("说了再见") { n($0, "byes") == 1 }
    }
    func testDirectFirst() {
        pair(block: false); ctl("allow")
        until("直连出画面") { $0["link"] as? String == "direct" }; showScreen(); status(has: "直连"); lit("直连")
        XCTAssertEqual(n(ctl("state"), "relays"), 0, "直连来得及就不要中转"); XCTAssertEqual(n(ctl("state"), "jpegs"), 0); clean()
    }
}

/** 断线、后台、记住的电脑、批准。 */
final class StayFlow: Flow {
    func testBackgroundDropRememberAndRelaunch() {
        pair(block: false); ctl("allow", ["keep": true]); until("出画面") { $0["link"] as? String == "direct" }; showScreen(); status(has: "直连")
        XCUIDevice.shared.press(.home); until("切后台告诉电脑先歇着") { n($0, "rests") == 1 }; sleep(3)
        let looks = list(ctl("state"), "looks").count
        app.activate(); until("回来马上要画面") { list($0, "looks").count > looks }; status(has: "直连")
        XCTAssertEqual(n(ctl("state"), "connections"), 1, "没断就不重连")

        ctl("drop"); until("断了自己接回来，用记住的钥匙") { list($0, "hellos").count == 2 && list($0, "hellos").last?["device"] as? Bool == true }
        status(has: "直连"); XCTAssertTrue(app.buttons["keyboard"].exists)

        XCUIDevice.shared.press(.home); sleep(1); ctl("drop"); sleep(2)
        app.activate(); until("后台里断了，回来直接接上") { list($0, "hellos").count == 3 }; status(has: "直连"); lit("回来以后")

        app.terminate(); app.launch()
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "label == '连接 测试的 Mac'")).firstMatch
        see(row); row.tap()
        until("重开应用，点一下就连") { list($0, "hellos").count == 4 && list($0, "hellos").last?["device"] as? Bool == true }; showScreen(); status(has: "直连"); clean()
    }
    func testApprovalsAndProgress() {
        pair(block: false); ctl("allow"); see(app.buttons["sidebar"],25)
        let up = NSPredicate(format: "exists == false"); expectation(for: up, evaluatedWith: app.keyboards.firstMatch); waitForExpectations(timeout: 5)
        func card(_ id: String, _ more: Msg) -> Msg { ["id": id, "who": "Codex", "title": "装一个日期库", "talk": "t1", "project": "天气"].merging(more) { $1 } }
        let allow = app.descendants(matching: .any)["allow"].firstMatch
        func answers() -> [Msg] { list(ctl("state"), "answers") }

        ctl("asks", ["list": [card("short", ["detail": "npm install date-fns"])]]); see(allow); sleep(1)
        XCTAssertEqual(allow.label, "允许一次"); allow.tap(); until("短的，看全了，允许") { list($0, "answers").contains { $0["id"] as? String == "short" && $0["ok"] as? Bool == true } }

        let long = (1...200).map { "echo 第\($0)步" }.joined(separator: " && ")
        ctl("asks", ["list": [card("long", ["detail": long])]]); see(allow); sleep(1)
        XCTAssertEqual(allow.label, "先看完整内容"); allow.tap(); sleep(1)
        XCTAssertEqual(allow.label, "继续往下看"); XCTAssertEqual(answers().count, 1, "没看完不能批")
        for _ in 0..<20 where allow.label == "继续往下看" { allow.tap(); usleep(900_000) }
        XCTAssertEqual(allow.label, "允许一次"); XCTAssertEqual(answers().count, 1); sleep(1)
        // 手按着的时候内容换了：这一下不算
        allow.tap(); until("长的看完再允许") { list($0, "answers").count == 2 }

        ctl("asks", ["list": [card("q", ["question": true, "desktopOnly": true, "title": "放哪儿", "options": [["title": "上面"], ["title": "下面"]]])]]); see(allow); sleep(1)
        XCTAssertEqual(allow.label, "看选项"); allow.tap(); sleep(1)
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'option' AND label == '下面'")).firstMatch.tap()
        until("单选") { list($0, "answers").last?["picks"] as? [String] == ["下面"] }
        ctl("asks", ["list": [card("m", ["question": true, "desktopOnly": true, "multi": true, "title": "哪几样", "options": [["title": "一"], ["title": "二"], ["title": "三"]]])]]); see(allow); sleep(1); allow.tap(); sleep(1)
        for t in ["三", "一"] { app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'option' AND label == %@", t)).firstMatch.tap(); usleep(300_000) }
        sleep(1); XCTAssertEqual(allow.label, "确认选好的 2 项"); allow.tap(); until("多选，按电脑的次序") { list($0, "answers").last?["picks"] as? [String] == ["一", "三"] }
        ctl("asks", ["list": [card("no", [:])]]); let deny = app.descendants(matching: .any)["deny"].firstMatch; see(deny); sleep(1); deny.tap()
        until("拒绝") { list($0, "answers").last?["id"] as? String == "no" && list($0, "answers").last?["ok"] as? Bool == false }

        let job: Msg = ["who": "codex", "face": "codex", "name": "Codex", "title": "装日期库", "state": "work"]
        ctl("talks", ["list": [["id": "t1", "project": "天气", "title": "能看七天的天气", "face": "claude", "boss": "Claude", "state": "work", "now": "运行 npm test", "since": 1_790_000_000_000, "jobs": [job]]]])
        app.buttons["sidebar"].tap(); let row = app.buttons["talk"].firstMatch; see(row); row.tap()
        until("点开才要详情") { ($0["watches"] as? [Any])?.last as? String == "t1" }; see(app.staticTexts["排好了"])
        showScreen(); app.buttons["chat"].tap(); see(app.staticTexts["排好了"]); clean()
    }
}

final class LookTour: XCTestCase {
    @MainActor func testTour() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo","arrival","-water","abyss","-AppleLanguages","(zh-Hans)","-AppleLocale","zh_CN"]
        app.launch()
        func xy(_ x: Double,_ y: Double) -> XCUICoordinate { app.coordinate(withNormalizedOffset:.init(dx:x,dy:y)) }
        func tap(_ id: String) {
            let e = app.descendants(matching:.any)[id].firstMatch
            XCTAssertTrue(e.waitForExistence(timeout:12),id)
            e.tap()
        }
        XCTAssertTrue(app.buttons["sidebar"].waitForExistence(timeout:20))
        sleep(2)
        xy(0.03,0.25).press(forDuration:0.15,thenDragTo:xy(0.8,0.25),withVelocity:.slow,thenHoldForDuration:0.2)
        XCTAssertTrue(app.buttons["computer"].waitForExistence(timeout:4))
        sleep(1)
        xy(0.94,0.2).tap()
        let add = app.descendants(matching:.any)["add"].firstMatch
        XCTAssertTrue(add.waitForExistence(timeout:5))
        add.coordinate(withNormalizedOffset:.init(dx:0.5,dy:0.5)).press(forDuration:0.6,thenDragTo:xy(0.4,0.845),withVelocity:.slow,thenHoldForDuration:0.35)
        sleep(1)
        let model = app.descendants(matching:.any)["model"].firstMatch
        XCTAssertTrue(model.waitForExistence(timeout:5))
        model.coordinate(withNormalizedOffset:.init(dx:0.5,dy:0.5)).press(forDuration:0.6,thenDragTo:xy(0.36,0.76),withVelocity:.slow,thenHoldForDuration:0.3)
        sleep(1)
        let field = app.descendants(matching:.any)["draft"].firstMatch
        field.tap()
        field.typeText("Add sunrise times")
        tap("submit")
        sleep(1)
        tap("sidebar")
        tap("settings")
        tap("water.reef")
        sleep(1)
        tap("done")
        tap("computer")
        sleep(2)
    }
}

final class LookProbe: XCTestCase {
    @MainActor func testFrames() {
        let app = XCUIApplication()
        app.launchArguments = ["-demo","compose","-probe","-AppleLanguages","(zh-Hans)","-AppleLocale","zh_CN"]
        app.launch()
        func xy(_ x: Double,_ y: Double) -> XCUICoordinate { app.coordinate(withNormalizedOffset:.init(dx:x,dy:y)) }
        XCTAssertTrue(app.buttons["sidebar"].waitForExistence(timeout:10))
        sleep(1)
        xy(0.03,0.25).press(forDuration:0.15,thenDragTo:xy(0.8,0.25),withVelocity:.fast,thenHoldForDuration:0.1)
        XCTAssertTrue(app.buttons["computer"].waitForExistence(timeout:4))
        xy(0.94,0.2).tap()
        sleep(1)
        xy(0.5,0.51).press(forDuration:0.05,thenDragTo:xy(0.5,0.23))
        sleep(1)
        app.descendants(matching:.any)["model"].firstMatch.tap()
        sleep(1)
    }
}

final class LookActions: XCTestCase {
    @MainActor func testModelAndTitle() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "compose", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        func tap(_ id: String) {
            let button = app.descendants(matching: .any)[id].firstMatch
            XCTAssertTrue(button.waitForExistence(timeout: 8), id)
            button.tap()
        }
        tap("model")
        tap("reasoning")
        tap("backToOptions")
        tap("modelChoice.0")
        tap("title")
        tap("全部的活")
        XCTAssertTrue(app.buttons["done"].waitForExistence(timeout: 5))
        tap("done")
        tap("sidebar")
        tap("computer")
        tap("timer")
        XCTAssertTrue(app.buttons["定时唤醒"].waitForExistence(timeout: 5))
    }
}

final class ThirdTour: XCTestCase {
    @MainActor func testPages() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "arrival", "-tour", "-water", "abyss", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        func tap(_ id: String) {
            let item = app.descendants(matching: .any)[id].firstMatch
            XCTAssertTrue(item.waitForExistence(timeout: 10), id)
            item.tap()
        }
        tap("sidebar")
        XCTAssertTrue(app.buttons["computer"].waitForExistence(timeout: 6))
        app.coordinate(withNormalizedOffset: .init(dx: 0.95, dy: 0.25)).tap()
        tap("model")
        tap("modelChoice.1")
        tap("job.j0")
        tap("done")
        tap("allow")
        tap("sidebar")
        tap("computerEntry")
        tap("done")
        tap("transfer")
        tap("done")
        tap("settings")
        tap("water.reef")
        tap("done")
        tap("浅色")
        sleep(2)
    }
}

#if DEBUG && targetEnvironment(simulator)
final class SideProbe: XCTestCase {
    @MainActor func testSide() {
        let app = XCUIApplication()
        app.launchArguments = ["-demo","compose","-probe","-AppleLanguages","(zh-Hans)","-AppleLocale","zh_CN"]
        app.launch()
        func xy(_ x: Double,_ y: Double) -> XCUICoordinate { app.coordinate(withNormalizedOffset:.init(dx:x,dy:y)) }
        _ = app.wait(for: .runningForeground, timeout: 10)
        sleep(2)
        xy(0.03,0.25).press(forDuration:0.15,thenDragTo:xy(0.8,0.25),withVelocity:.fast,thenHoldForDuration:0.1)
        sleep(1)
        xy(0.94,0.2).tap()
        sleep(1)
        xy(0.03,0.25).press(forDuration:0.15,thenDragTo:xy(0.8,0.25),withVelocity:.fast,thenHoldForDuration:0.1)
        sleep(1)
        xy(0.94,0.2).tap()
        sleep(1)
        func tap(_ id: String) {
            let v = app.descendants(matching: .any)[id].firstMatch
            XCTAssertTrue(v.waitForExistence(timeout: 5), id)
            v.tap()
            sleep(1)
        }
        tap("model")
        tap("reasoning")
        xy(0.91,0.25).tap()
        sleep(1)
        xy(0.5,0.54).press(forDuration:0.05,thenDragTo:xy(0.5,0.22))
        sleep(1)
        tap("draft")
        app.typeText("abcdefghi")
        sleep(1)
        xy(0.97,0.25).press(forDuration:0.15,thenDragTo:xy(0.15,0.25),withVelocity:.fast,thenHoldForDuration:0.1)
        sleep(1)
    }
}
final class FourthTour: XCTestCase {
    @MainActor func testTour() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo","compose","-AppleLanguages","(zh-Hans)","-AppleLocale","zh_CN"]
        app.launch()
        func xy(_ x: Double, _ y: Double) -> XCUICoordinate {
            app.coordinate(withNormalizedOffset: .init(dx: x, dy: y))
        }
        func tap(_ id: String) {
            let v = app.descendants(matching: .any)[id].firstMatch
            XCTAssertTrue(v.waitForExistence(timeout: 5), id)
            v.tap()
        }
        for _ in 0..<2 {
            xy(0.03,0.25).press(forDuration:0.15,thenDragTo:xy(0.8,0.25),withVelocity:.fast,thenHoldForDuration:0.1)
            XCTAssertTrue(app.buttons["computer"].waitForExistence(timeout: 5))
            xy(0.95,0.2).tap()
        }
        tap("model")
        tap("modelChoice.1")
        xy(0.5,0.54).press(forDuration:0.05,thenDragTo:xy(0.5,0.22))
        xy(0.97,0.25).press(forDuration:0.15,thenDragTo:xy(0.15,0.25),withVelocity:.fast,thenHoldForDuration:0.1)
        tap("more")
        tap("窗口")
        tap("fitWindow")
        tap("window.2")
        sleep(2)
    }
}
#endif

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
        XCTAssertFalse(app.buttons["game"].exists)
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
    func testSavingApproval() {
        pair(block:false); ctl("allow"); see(app.buttons["sidebar"],25)
        ctl("talks", ["list":[["id":"t1","project":"天气","title":"七天预报","face":"claude","boss":"Claude","state":"work","since":1_790_000_000_000,"jobs":[]]]])
        let allow = app.descendants(matching:.any)["allow"].firstMatch
        let menu = app.buttons["不再问…"]
        for id in ["saving-wake","saving-timeout"] {
            let row: Msg = ["id":id,"talk":"t1","who":"Codex","title":"核对七天预报","area":"天气","detail":String(repeating:"npm test -- forecast ",count:32)]
            ctl("asks",["list":[row]])
            see(menu); sleep(1); menu.tap()
            let option = app.buttons.matching(NSPredicate(format:"label BEGINSWITH '本项目始终允许'")).firstMatch
            see(option); option.tap()
            let confirm = app.descendants(matching:.any)["确认允许"].firstMatch
            see(confirm); sleep(1); confirm.tap()
            until("等电脑收下") { list($0,"answers").last?["keep"] as? String == "always" && list($0,"answers").last?["id"] as? String == id }
            if id == "saving-wake" {
                XCUIDevice.shared.press(.home); sleep(1); app.activate()
            } else { sleep(4) }
            see(app.staticTexts["正在处理"],5)
            XCTAssertFalse(allow.exists || menu.exists || app.descendants(matching:.any)["deny"].firstMatch.exists)
            let more = app.descendants(matching:.any)["moreLines"].firstMatch
            see(more); more.tap()
            XCTAssertEqual(list(ctl("state"),"answers").filter { $0["id"] as? String == id }.count,1)
            ctl("asks",["list":[row]])
            see(app.staticTexts["没存上，请再选一次"]); see(allow)
        }
    }
    func testUnknownApprovalResult() {
        pair(block:false); ctl("allow"); see(app.buttons["sidebar"],25)
        ctl("talks", ["list":[["id":"t1","project":"天气","title":"七天预报","face":"claude","boss":"Claude","state":"work","since":1_790_000_000_000,"jobs":[]]]])
        ctl("asks",["list":[["id":"lost","talk":"t1","who":"Codex","title":"检查预报"]]])
        let allow = app.descendants(matching:.any)["allow"].firstMatch
        see(allow); sleep(1); allow.tap()
        see(app.staticTexts["还没收到结果，可以再点一次"],7); see(allow)
        XCTAssertEqual(list(ctl("state"),"answers").count,1)
    }
    func testRememberApproval() {
        pair(block:false); ctl("allow"); see(app.buttons["sidebar"],25)
        ctl("talks", ["list":[["id":"t1","project":"天气","title":"七天预报","face":"claude","boss":"Claude","state":"work","since":1_790_000_000_000,"jobs":[]]]])
        for (i,key) in ["talk","always"].enumerated() {
            let id = "keep-\(i)"
            ctl("asks",["list":[["id":id,"talk":"t1","who":"Codex","title":"核对第\(i+1)项","area":"天气（工作/天气）","task":"打包"]]])
            let menu = app.buttons["不再问…"]
            let target = app.buttons["approvalTarget"]
            see(menu); see(target)
            XCTAssertEqual(target.label,"天气（工作/天气）")
            menu.tap()
            let name = key == "talk" ? "这段对话里都允许" : "本项目始终允许"
            let option = app.buttons.matching(NSPredicate(format:"label BEGINSWITH %@",name)).firstMatch
            see(option); option.tap()
            let confirm = app.descendants(matching:.any)["确认允许"].firstMatch
            see(confirm)
            XCTAssertEqual(target.label,"天气（工作/天气）")
            XCTAssertEqual(list(ctl("state"),"answers").count,i)
            sleep(1); confirm.tap()
            until("只答按下的那一条") { state in
                let rows = list(state,"answers")
                return rows.count == i+1 && rows.last?["id"] as? String == id && rows.last?["keep"] as? String == key
            }
        }
    }
    func testApprovalsAndProgress() {
        pair(block: false); ctl("allow"); see(app.buttons["sidebar"],25)
        let up = NSPredicate(format: "exists == false"); expectation(for: up, evaluatedWith: app.keyboards.firstMatch); waitForExpectations(timeout: 5)
        func card(_ id: String, _ more: Msg) -> Msg { ["id": id, "who": "Codex", "title": "装一个日期库", "talk": "t1", "project": "天气"].merging(more) { $1 } }
        let allow = app.descendants(matching: .any)["allow"].firstMatch
        func answers() -> [Msg] { list(ctl("state"), "answers") }

        let job: Msg = ["who": "codex", "face": "codex", "name": "Codex", "title": "装日期库", "state": "work"]
        ctl("talks", ["list": [["id": "t1", "project": "天气", "title": "能看七天的天气", "face": "claude", "boss": "Claude", "state": "work", "now": "运行 npm test", "since": 1_790_000_000_000, "jobs": [job]]]])
        ctl("asks", ["list": [card("short", ["detail": "npm install date-fns"])]]); see(allow); sleep(1)
        XCTAssertEqual(allow.label, "允许一次"); allow.tap(); until("短的，看全了，允许") { list($0, "answers").contains { $0["id"] as? String == "short" && $0["ok"] as? Bool == true } }

        let long = (1...200).map { "echo 第\($0)步" }.joined(separator: " && ")
        ctl("asks", ["list": [card("long", ["detail": long])]]); see(allow); sleep(1)
        XCTAssertEqual(allow.label, "允许一次")
        XCTAssertTrue(app.buttons["moreLines"].exists)
        allow.tap(); until("长命令只点一次") { list($0, "answers").count == 2 }
        ctl("asks", ["list": [card("read", ["detail": long])]]); see(allow); sleep(1)
        app.buttons["moreLines"].tap(); sleep(1)
        XCTAssertEqual(answers().count,2)
        XCTAssertEqual(allow.label,"允许一次")
        allow.tap(); until("展开后不必滚到底") { list($0,"answers").count == 3 }

        ctl("asks", ["list": [card("q", ["question": true, "desktopOnly": true, "title": "放哪儿", "options": [["title": "上面"], ["title": "下面"]]])]]); see(allow); sleep(1)
        XCTAssertEqual(allow.label, "看选项"); allow.tap(); sleep(1)
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'option' AND label == '下面'")).firstMatch.tap()
        until("单选") { list($0, "answers").last?["picks"] as? [String] == ["下面"] }
        ctl("asks", ["list": [card("m", ["question": true, "desktopOnly": true, "multi": true, "title": "哪几样", "options": [["title": "一"], ["title": "二"], ["title": "三"]]])]]); see(allow); sleep(1); allow.tap(); sleep(1)
        for t in ["三", "一"] { app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'option' AND label == %@", t)).firstMatch.tap(); usleep(300_000) }
        sleep(1); XCTAssertEqual(allow.label, "确认选好的 2 项"); allow.tap(); until("多选，按电脑的次序") { list($0, "answers").last?["picks"] as? [String] == ["一", "三"] }
        ctl("asks", ["list": [card("no", [:])]]); let deny = app.descendants(matching: .any)["deny"].firstMatch; see(deny); sleep(1); deny.tap()
        until("拒绝") { list($0, "answers").last?["id"] as? String == "no" && list($0, "answers").last?["ok"] as? Bool == false }

        app.buttons["sidebar"].tap(); let row = app.buttons["talk"].firstMatch; see(row); row.tap()
        until("点开才要详情") { ($0["watches"] as? [Any])?.last as? String == "t1" }; see(app.staticTexts["排好了"])
        showScreen(); app.buttons["chat"].tap(); see(app.staticTexts["排好了"]); clean()
    }
}

final class LookTour: XCTestCase {
    @MainActor func testSettingsVersions() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "arrival", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        func tap(_ id: String) {
            let item = app.descendants(matching: .any)[id].firstMatch
            XCTAssertTrue(item.waitForExistence(timeout: 15))
            item.tap()
        }
        // arrival 先显示对话，再送第一帧桌面。等入场结束，避免点中还在移动的侧栏按钮。
        XCTAssertTrue(app.buttons["sidebar"].waitForExistence(timeout: 15))
        sleep(2)
        tap("sidebar")
        tap("settings")
        tap("浅色")
        app.swipeUp()
        app.swipeUp()
        sleep(1)
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.lifetime = .keepAlways
        add(shot)
        for id in ["version.app", "version.mac"] {
            XCTAssertTrue(app.descendants(matching: .any)[id].firstMatch.waitForExistence(timeout: 5))
        }
        tap("done")
    }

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
        XCTAssertTrue(app.buttons["锁屏"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["解锁"].exists)
    }
    @MainActor func testProjectOverviewAndLanes() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "compose", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        func item(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
        func tap(_ id: String, line: UInt = #line) {
            XCTAssertTrue(item(id).waitForExistence(timeout: 8), id, line: line)
            item(id).tap()
        }
        // 已有的对话：总控只能看，想换就新开一段；点别处不会跳走。
        tap("boss")
        XCTAssertTrue(item("live").waitForExistence(timeout: 5))
        XCTAssertTrue(item("新开一段").exists)
        app.coordinate(withNormalizedOffset: .init(dx: 0.9, dy: 0.2)).tap()
        XCTAssertTrue(item("crumb").waitForExistence(timeout: 5))
        // 分工开的是面板，还在这一段。
        tap("lanes")
        XCTAssertTrue(item("lanesMode").waitForExistence(timeout: 5))
        XCTAssertFalse(item("lanesApply").isEnabled)
        // 已有的对话当场就能换，正在做的说清楚什么时候算数。
        XCTAssertTrue(item("lanesBusy").exists)
        app.buttons["单独"].tap(); XCTAssertTrue(item("lanesApply").waitForNonExistence(timeout: 5)); app.buttons["分工"].firstMatch.tap()
        XCTAssertTrue(item("lanesApply").waitForExistence(timeout: 5))
        func shot(_ name: String) {
          sleep(1)
          let picture = XCTAttachment(screenshot: app.screenshot())
          picture.name = name
          picture.lifetime = .keepAlways
          add(picture)
        }
        tap("slot.small.0"); shot("分工-改成员"); tap("换成员"); shot("分工-换成员"); tap("Grok")
        XCTAssertTrue(item("lanesApply").isEnabled)
        tap("lanesReset"); XCTAssertFalse(item("lanesApply").isEnabled)
        tap("slot.small.0"); tap("模型"); tap("由总控决定"); tap("lanesApply")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier == 'lanes' AND label CONTAINS '已调整'")).firstMatch.waitForExistence(timeout: 5))
        // 点项目到总览，点对话才进对话，顶上的项目名回得来。
        tap("sidebar")
        app.buttons.matching(NSPredicate(format: "identifier == 'project' AND label CONTAINS '天气小站'")).firstMatch.tap()
        XCTAssertTrue(item("overview").waitForExistence(timeout: 5))
        XCTAssertFalse(item("crumb").exists)
        tap("overviewTalk"); tap("crumb")
        XCTAssertTrue(item("overview").waitForExistence(timeout: 5))
        tap("sidebar")
        app.buttons.matching(NSPredicate(format: "identifier == 'project' AND label CONTAINS '读书笔记'")).firstMatch.tap()
        XCTAssertTrue(item("empty").waitForExistence(timeout: 5))
        // 新对话里分工还能选，点了就算数。
        tap("draft"); tap("lanes")
        XCTAssertTrue(app.buttons["单独"].waitForExistence(timeout: 5)); app.buttons["单独"].tap()
        XCTAssertTrue(item("lanesSolo").waitForExistence(timeout: 5)); tap("done")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier == 'lanes' AND label CONTAINS '单独'")).firstMatch.waitForExistence(timeout: 5))
    }
}

#if targetEnvironment(simulator)
/** 对着 ios/tests/far-gateway.ts 的假电脑，专看对话这一页：换分工、发送、切对话、点头、附件、横屏。 */
final class TalkFlow: PhoneCase {
    func testQuota() {
        app.launchArguments += ["-demo","sidebar"]
        app.launch()
        tap("quota")
        tap("quota-refresh")
        let updated = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "14%")).firstMatch
        see(updated)
        tap("back")
        see(item("quota"))
    }
    override func setUpWithError() throws { try super.setUpWithError(); app.launchArguments += ["-nudged", "NO", "-notify", "NO"] }
    override func tearDown() { XCUIDevice.shared.orientation = .portrait }
    private func shot(_ name: String) { ctl("shot", ["name": name]) }
    private func open(_ title: String) {
        tap("sidebar"); let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'talk' AND label CONTAINS %@", title)).firstMatch
        see(row); row.tap()
    }
    private func sends() -> [[String: Any]] { ctl("log")["sends"] as? [[String: Any]] ?? [] }
    private func mode(_ id: String) -> String? { (ctl("log")["modes"] as? [String: String])?[id] }
    private func lanes(_ word: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "identifier == 'lanes' AND label CONTAINS %@", word)).firstMatch }

    func testSwitchInPlace() {
        pair(); open("雨天的图标"); see(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 1 条'")).firstMatch)
        tap("draft"); tap("lanes"); see(item("lanesMode")); sleep(1); shot("switch-before"); XCTAssertFalse(item("lanesBusy").exists)
        // 改了没应用，切过去再切回来还在。
        tap("slot.small.0"); tap("推理强度"); tap("中"); XCTAssertTrue(item("lanesApply").isEnabled)
        app.buttons["单独"].tap(); until("存成单独") { ($0["modes"] as? [String: String])?["b"] == "solo" }
        see(item("lanesSolo")); sleep(1); shot("switch-solo")
        ctl("state", ["talk": "b", "is": "work"]); see(item("lanesBusy"))
        app.buttons["分工"].firstMatch.tap(); until("存成分工") { ($0["modes"] as? [String: String])?["b"] == "split" }
        see(item("lanesApply")); XCTAssertTrue(item("lanesApply").isEnabled, "没应用的调整丢了"); sleep(1); shot("switch-busy")
        // 没存上：拨回去，原位说，能再点。
        ctl("pace", ["refuse": "1"]); app.buttons["单独"].tap(); see(item("lanesUnsaved")); see(item("lanesApply")); sleep(1); shot("switch-unsaved")
        XCTAssertEqual(mode("b"), "split"); ctl("pace")
        tap("lanesApply"); XCTAssertTrue(item("lanesApply").waitForNonExistence(timeout: 8)); see(lanes("已调整"))
        tap("lanes"); app.buttons["单独"].tap(); until("再点一次") { ($0["modes"] as? [String: String])?["b"] == "solo" }; tap("done"); see(lanes("单独"))
        // 去别的对话、重开 App，再切回来，调过的还在。
        open("首页改成"); open("雨天的图标"); tap("draft"); see(lanes("单独"))
        XCUIDevice.shared.press(.home); sleep(2); app.terminate(); app.launchArguments = Self.words + ["-clip", "NO"]; app.launch()
        see(item("draft"), 10); tap("draft"); see(lanes("单独")); tap("lanes"); see(item("lanesMode")); app.buttons["分工"].firstMatch.tap()
        until("切回分工") { ($0["modes"] as? [String: String])?["b"] == "split" }; tap("done"); see(lanes("已调整"))
        XCTAssertEqual(ctl("log")["wrong"] as? [String], [])
    }
    func testSending() {
        pair(); open("首页改成"); see(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 59 条'")).firstMatch)
        ctl("pace", ["slow": "3500"]); tap("draft"); item("draft").typeText("slow one"); tap("submit")
        see(item("sending"), 2); XCTAssertTrue(app.staticTexts["slow one"].exists); shot("send-going")
        until("收到") { ($0["sends"] as? [Any])?.count == 1 }; XCTAssertTrue(item("sending").waitForNonExistence(timeout: 5)); sleep(1)
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label == 'slow one'")).count, 1, "不能摆两个")
        ctl("pace", ["refuse": "1"]); tap("draft"); item("draft").typeText("second one"); tap("submit")
        see(item("unsent")); sleep(1); shot("send-failed"); XCTAssertFalse(item("latest").exists, "到最新压住了按钮 \(item("latest").value ?? "")"); XCTAssertEqual(sends().count, 1)
        ctl("pace"); tap("resend"); until("重发到了") { ($0["sends"] as? [Any])?.count == 2 }; XCTAssertTrue(item("unsent").waitForNonExistence(timeout: 5))
        ctl("pace", ["refuse": "1"]); tap("draft"); item("draft").typeText("third one"); tap("submit"); see(item("reclaim")); tap("reclaim")
        XCTAssertEqual(item("draft").value as? String, "third one"); XCTAssertFalse(item("unsent").exists)
        XCTAssertEqual(ctl("log")["wrong"] as? [String], [])
    }
    func testOpeningAndNewChat() {
        pair(); open("首页改成"); see(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 59 条'")).firstMatch)
        ctl("pace", ["lag": "14000"]); open("雨天的图标"); see(item("fetching"), 3); shot("open-going")
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 59 条'")).firstMatch.exists, "旧对话还在屏上")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'title' AND label CONTAINS '雨天的图标'")).firstMatch.exists)
        tap("draft"); item("draft").typeText("carry me"); XCTAssertFalse(item("submit").isEnabled); ctl("pace")
        see(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 1 条'")).firstMatch); XCTAssertTrue(item("submit").isEnabled)
        // 写到一半想换总控：新开一段，字带过去，还能换项目。
        tap("boss"); tap("新开一段"); see(item("newIn")); XCTAssertEqual(item("draft").value as? String, "carry me")
        tap("where"); tap("读书笔记"); XCTAssertTrue(app.staticTexts["在「读书笔记」里新开"].waitForExistence(timeout: 5)); XCTAssertEqual(item("draft").value as? String, "carry me"); sleep(1); shot("new-chat")
        ctl("pace", ["slow": "2500"]); tap("submit"); see(item("sending"), 2); shot("new-going")
        until("新开的到了") { ($0["sends"] as? [[String: Any]])?.last?["project"] as? String == "q" }; see(app.staticTexts["carry me"])
        ctl("pace", ["shut": "1"]); open("首页改成"); see(app.buttons["重试"]); sleep(1); shot("open-failed")
        ctl("pace"); app.buttons["重试"].tap(); see(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 59 条'")).firstMatch)
    }
    func testAskWhileTyping() {
        pair(); open("首页改成"); see(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 59 条'")).firstMatch)
        tap("draft"); item("draft").typeText("half"); ctl("ask", ["id": "k1"]); see(item("waiting")); sleep(1); shot("ask-typing")
        XCTAssertGreaterThanOrEqual(item("waiting").frame.height, 43.9); XCTAssertFalse(item("allow").exists)
        tap("waiting"); see(item("allow")); XCTAssertEqual(item("draft").value as? String, "half"); sleep(1); shot("ask-card")
        tap("allow"); if item("allow").waitForExistence(timeout: 1), item("allow").label != "允许一次" { sleep(1); tap("allow") }
        until("点了头") { ($0["answers"] as? [Any])?.count == 1 }
        see(item("nudge")); sleep(1); shot("nudge"); tap("nudgeNo"); XCTAssertTrue(item("nudge").waitForNonExistence(timeout: 4))
    }
    /** 输入框上面看得见几条正文。 */
    private func reading() -> Bool {
        let low = item("draft").frame.minY
        return app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 '")).allElementsBoundByIndex.contains { $0.exists && $0.frame.minY < low - 20 && $0.frame.maxY > 30 }
    }
    func testLatestArchiveAndButtons() {
        pair(); open("首页改成"); see(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 59 条'")).firstMatch)
        let copy = app.buttons.matching(identifier: "copyReply").allElementsBoundByIndex.last!
        XCTAssertGreaterThanOrEqual(copy.frame.height, 43.9); XCTAssertGreaterThanOrEqual(copy.frame.width, 43.9)
        app.swipeDown(); app.swipeDown(); see(item("latest")); sleep(1); XCTAssertTrue(reading()); shot("latest"); tap("latest"); XCTAssertTrue(item("latest").waitForNonExistence(timeout: 5))
        tap("title"); tap("归档"); see(item("unarchive")); shot("archived"); tap("unarchive")
        see(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 59 条'")).firstMatch); XCTAssertFalse(item("unarchive").exists)
        // 画面最左边也归电脑，只有顶上那一段能滑回来。
        tap("screen"); see(app.buttons["chat"]); sleep(1)
        func swipe(_ y: Double) { app.coordinate(withNormalizedOffset: .init(dx: 0.02, dy: y)).press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.8, dy: y))) }
        swipe(0.3); sleep(1); XCTAssertTrue(app.buttons["chat"].isHittable, "画面左缘被返回手势抢走了"); swipe(0.65); sleep(1); XCTAssertTrue(app.buttons["chat"].isHittable)
        swipe(0.09); XCTAssertTrue(item("draft").waitForExistence(timeout: 4)); sleep(1); XCTAssertTrue(item("draft").isHittable)
    }
    func testPhotosAndLandscape() {
        pair(); open("首页改成"); see(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 59 条'")).firstMatch)
        tap("draft"); tap("add"); tap("照片")
        let photos = app.scrollViews.images.matching(NSPredicate(format: "label CONTAINS '照片' OR label CONTAINS 'Photo'")); see(photos.firstMatch, 20); sleep(1)
        photos.element(boundBy: 0).tap(); photos.element(boundBy: 1).tap()
        let add = app.buttons.matching(NSPredicate(format: "label IN {'添加', '完成', 'Add', 'Done'}")).firstMatch; see(add); add.tap()
        let done = NSPredicate(format: "count == 2"); wait(for: [expectation(for: done, evaluatedWith: app.descendants(matching: .any).matching(identifier: "attached"))], timeout: 25); sleep(1); shot("photos"); XCTAssertFalse(item("latest").exists, "加完照片没跟到底")
        item("attached").tap(); sleep(1); XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "attached").count, 2, "点图不能删")
        let cross = app.buttons.matching(identifier: "detach").firstMatch; XCTAssertGreaterThanOrEqual(cross.frame.width, 43.9); cross.tap(); sleep(1)
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "attached").count, 1)
        // 横屏打字：只留一行，对话还看得见。
        XCUIDevice.shared.orientation = .landscapeLeft; sleep(2); shot("side-idle"); tap("draft"); item("draft").typeText("side"); sleep(1); shot("side-typing"); XCTAssertFalse(item("latest").exists, "转横屏没跟到底")
        XCTAssertLessThan(item("draft").frame.height, 60); XCTAssertFalse(item("model").exists)
        XCTAssertTrue(reading(), "看不到对话")
        tap("add"); sleep(1); shot("side-more"); see(item("模型"))
    }
}
#endif

final class ThirdTour: XCTestCase {
    @MainActor func testPages() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-demo", "arrival", "-tour", "-water", "abyss", "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        app.launch()
        /** 盖在底下的那几层也在元素树里，只认点得到的那个。 */
        func find(_ query: XCUIElementQuery, _ seconds: Double = 10) -> XCUIElement? {
            let end = Date() + seconds
            repeat {
                if let item = query.allElementsBoundByIndex.first(where: { $0.exists && $0.isHittable }) { return item }
                usleep(150_000)
            } while Date() < end
            return nil
        }
        func all(_ id: String) -> XCUIElementQuery { app.descendants(matching: .any).matching(identifier: id) }
        func said(_ words: String) -> XCUIElementQuery { app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", words)) }
        func tap(_ id: String, _ line: UInt = #line) {
            guard let item = find(all(id)) else { return XCTFail(id, line: line) }
            item.tap()
        }
        func see(_ id: String, _ line: UInt = #line) { XCTAssertNotNil(find(all(id)), id, line: line) }
        tap("sidebar")
        XCTAssertTrue(app.buttons["computer"].waitForExistence(timeout: 6))
        app.coordinate(withNormalizedOffset: .init(dx: 0.95, dy: 0.25)).tap()
        tap("model")
        tap("modelChoice.1")
        tap("job.j0")
        tap("done")
        tap("allow")
        // 子页一次退一层：按钮和左缘右滑都行，头一层才有「完成」。
        func swipe() { app.coordinate(withNormalizedOffset: .init(dx: 0.004, dy: 0.5)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.8, dy: 0.5)), withVelocity: .fast, thenHoldForDuration: 0) }
        tap("title"); tap("全部的活"); tap("job.j0"); see("back")
        find(app.buttons.matching(NSPredicate(format: "label CONTAINS 'week.tsx'")))?.tap(); see("fileMore")
        tap("back"); see("stopJob")
        swipe(); see("done"); XCTAssertNil(find(all("back"), 0))
        tap("done"); see("sidebar")
        tap("title"); tap("改过的文件"); tap("changedFile"); see("fileMore")
        XCTAssertTrue(said("新增 ").firstMatch.waitForExistence(timeout: 5))
        find(app.buttons.matching(NSPredicate(format: "label == '原文'")))?.tap()
        XCTAssertTrue(said("新增 ").firstMatch.waitForNonExistence(timeout: 5))
        tap("fileMore"); see("存到文件"); tap("复制")
        swipe(); see("changedFile"); swipe(); see("sidebar")
        tap("sidebar")
        tap("computerEntry")
        // 换到另一台，再换回来。
        func here(_ name: String) { XCTAssertNotNil(find(app.buttons.matching(NSPredicate(format: "identifier == 'thisMac' AND label BEGINSWITH %@", name))), name) }
        here("MacBook Pro"); tap("otherMac"); tap("sidebar"); tap("computerEntry"); here("工作室的 Mac")
        tap("otherMac"); tap("sidebar"); tap("computerEntry"); here("MacBook Pro")
        tap("done")
        tap("shelf")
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
        // 手感：菜单、侧栏的长按、底边上滑
        func item(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
        func gone(_ id: String, _ why: String, line: UInt = #line) { XCTAssertTrue(item(id).waitForNonExistence(timeout: 3), why, line: line) }
        // 回没回主屏幕看有没有图标，app.state 不准。快慢是拿系统的设置试出来的，再快系统不认。
        // 模拟器不理会推迟手势，哪一页推迟看 TouchTests
        let icon = XCUIApplication(bundleIdentifier: "com.apple.springboard").icons["群游"].firstMatch
        func home() -> Bool {
            xy(0.5,0.999).press(forDuration:0.05,thenDragTo:xy(0.5,0.3),withVelocity:XCUIGestureVelocity(1000),thenHoldForDuration:0)
            sleep(2)
            return icon.exists
        }
        app.launch(); sleep(2)
        let model = item("model"); XCTAssertTrue(model.waitForExistence(timeout: 5))
        let at = model.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
        at.press(forDuration: 0.02, thenDragTo: at.withOffset(.init(dx: -90, dy: 0)), withVelocity: .fast, thenHoldForDuration: 0.1)
        XCTAssertFalse(item("modelChoice.0").waitForExistence(timeout: 1), "横滑是在滚动")
        item("model").tap()
        XCTAssertTrue(item("modelChoice.0").waitForExistence(timeout: 3), "轻点抬手就开")
        xy(0.9,0.2).tap(); gone("modelChoice.0", "点空白关掉")
        item("model").press(forDuration: 0.6)
        XCTAssertTrue(item("modelChoice.0").waitForExistence(timeout: 3), "按住再抬手，菜单留着")
        xy(0.9,0.2).tap(); gone("modelChoice.0", "点空白关掉")
        let title = item("title"); title.tap()
        let rename = item("改名"); XCTAssertTrue(rename.waitForExistence(timeout: 3))
        let row = xy(rename.frame.midX / app.frame.width, rename.frame.midY / app.frame.height)
        xy(0.9,0.9).tap(); gone("改名", "点空白关掉")
        title.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5)).press(forDuration: 0.5, thenDragTo: row, withVelocity: .slow, thenHoldForDuration: 0.2)
        gone("归档", "滑到一行抬手就选中")
        XCTAssertTrue(app.textFields.firstMatch.waitForExistence(timeout: 3), "选中的是改名")
        app.launch(); sleep(2)
        tap("sidebar")
        let talk = item("talk"); XCTAssertTrue(talk.waitForExistence(timeout: 5))
        talk.press(forDuration: 1)
        XCTAssertTrue(item("归档").waitForExistence(timeout: 3), "长按出菜单")
        sleep(1)
        XCTAssertTrue(item("归档").exists && item("search").exists, "抬手不会顺带打开那段")
        xy(0.5,0.9).tap(); gone("归档", "点空白关掉")
        let from = talk.coordinate(withNormalizedOffset: .init(dx: 0.8, dy: 0.5))
        from.press(forDuration: 0.05, thenDragTo: from.withOffset(.init(dx: -130, dy: 0)))
        XCTAssertTrue(item("归档").waitForExistence(timeout: 3), "左滑出菜单")
        sleep(1)
        XCTAssertTrue(item("归档").exists, "抬手不会顺带打开那段")
        xy(0.5,0.9).tap(); gone("归档", "点空白关掉")
        tap("search"); XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 3), "打开就能打字")
        app.typeText("zzzz"); XCTAssertTrue(item("searchNote").waitForExistence(timeout: 3))
        tap("searchClear"); gone("searchNote", "清掉就回到全部")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "清掉还能接着打")
        app.launch(); sleep(2)
        XCTAssertTrue(home(), "对话页一次就回主屏幕")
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
        tap("锁屏")
        sleep(2)
    }
}
#endif

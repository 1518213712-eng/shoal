#if targetEnvironment(simulator)
import UIKit
import XCTest

/** 指挥那头的电脑，点手机上的东西。far 对着假电脑，real 对着真后台。 */
class PhoneCase: XCTestCase {
    var app: XCUIApplication!, base = ""
    let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    /** 环境变量里那头在哪儿。 */
    class var env: String { "SHOAL_FAR" }
    /** 手机上要填的地址。 */
    var address: String { base }
    override func setUpWithError() throws {
        continueAfterFailure = false
        guard let b = ProcessInfo.processInfo.environment[Self.env] else { throw XCTSkip("没有电脑，用 ios/test.sh 跑") }
        base = b
        app = XCUIApplication()
        app.launchArguments = Self.words + ["-noresume", "YES", "-clip", "NO", "-mode.tall", "trackpad"]
    }
    static let words = ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    @discardableResult func ctl(_ what: String, _ more: [String: String] = [:]) -> [String: Any] {
        var u = URLComponents(string: base + "/ctl")!
        u.queryItems = [URLQueryItem(name: "do", value: what)] + more.map { URLQueryItem(name: $0, value: $1) }
        // 正文里的加号不转义，那头会读成空格
        u.percentEncodedQuery = u.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        let wait = DispatchSemaphore(value: 0); var out: [String: Any] = [:]
        // 首次读取记录、录像、相册等会等 simctl 启动。这里的等待不参与 App 的切路计时。
        let timeout: Double = ["eye", "trace", "roll", "dark", "photo", "album", "pb"].contains(what) ? 75 : 20
        let request = URLRequest(url: u.url!, timeoutInterval: timeout)
        URLSession.shared.dataTask(with: request) { d, _, _ in out = d.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]; wait.signal() }.resume()
        XCTAssertEqual(wait.wait(timeout: .now() + timeout), .success, what)
        return out
    }
    func until(_ what: String, _ seconds: Double = 15, file: StaticString = #filePath, line: UInt = #line, _ ok: ([String: Any]) -> Bool) {
        let from = Date()
        while Date().timeIntervalSince(from) < seconds { if ok(ctl("log")) { return }; usleep(100_000) }
        XCTFail("没等到：\(what)", file: file, line: line)
    }
    func item(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
    func see(_ e: XCUIElement, _ seconds: Double = 12, file: StaticString = #filePath, line: UInt = #line) { XCTAssertTrue(e.waitForExistence(timeout: seconds), "\(e)", file: file, line: line) }
    func tap(_ id: String, file: StaticString = #filePath, line: UInt = #line) { let e = item(id); see(e, file: file, line: line); e.tap() }
    func away(_ seconds: UInt32) { XCUIDevice.shared.press(.home); sleep(seconds); app.activate() }
    func keepShot(_ name: String) { let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); shot.name = name; shot.lifetime = .keepAlways; add(shot) }

    /** 填地址，屏幕上出数字，到「电脑」上输进去。 */
    func pair() {
        // 上一条配过的不算，每条都从头来
        ctl("new"); app.launch()
        tap("paste"); let url = item("url"); see(url); url.tap(); url.typeText(address); tap("connect")
        enter()
        see(item("draft"))
    }
    /** 把手机上显示的数字输到电脑上。 */
    func enter() {
        let code = item("code"); see(code)
        let ready = NSPredicate(format: "label MATCHES '[0-9]{6}'")
        XCTAssertEqual(XCTWaiter().wait(for: [expectation(for: ready, evaluatedWith: code)], timeout: 10), .completed)
        let back = ctl("code", ["v": code.label])
        XCTAssertTrue(back["ok"] as? Bool == true || back["name"] != nil, "电脑没认这个码")
    }
}

/** 对着 ios/tests/far-gateway.ts 那台假电脑：配对码、回来不换页、解锁、中转站、剪贴板、提醒。 */
final class ReturnFlow: PhoneCase {
    /** 停在第一段对话的中间，写了一半。 */
    private func settle() -> (label: String, y: CGFloat) {
        tap("sidebar"); let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'talk' AND label CONTAINS '首页改成'")).firstMatch
        see(row); row.tap()
        let last = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 59 条'")).firstMatch
        see(last); sleep(1)
        for _ in 0..<3 { app.swipeDown() }
        sleep(1)
        let field = item("draft"); field.tap(); field.typeText("half a sentence")
        sleep(1)
        return mark()
    }
    private func mark() -> (label: String, y: CGFloat) {
        let all = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第 '")).allElementsBoundByIndex
        let e = all.first { $0.frame.minY > 150 && $0.isHittable } ?? all[0]
        return (e.label, e.frame.minY)
    }
    private func same(_ at: (label: String, y: CGFloat), _ round: Int, file: StaticString = #filePath, line: UInt = #line) {
        for id in ["arriving", "code", "scan"] { XCTAssertFalse(item(id).exists, "第 \(round) 次出现了 \(id)", file: file, line: line) }
        XCTAssertEqual(item("draft").value as? String, "half a sentence", "第 \(round) 次草稿变了", file: file, line: line)
        let e = app.staticTexts.matching(NSPredicate(format: "label == %@", at.label)).firstMatch
        XCTAssertTrue(e.exists, "第 \(round) 次那一条不见了", file: file, line: line)
        XCTAssertEqual(e.frame.minY, at.y, accuracy: 1.5, "第 \(round) 次滚动位置变了", file: file, line: line)
    }
    private func rounds(_ what: String, _ n: Int = 10, _ one: (Int) -> Void) {
        pair(); let at = settle(), before = ctl("log")["connections"] as? Int ?? 0
        for i in 1...n {
            print("联调进度：\(what) \(i)/\(n)")
            one(i); same(at, i); usleep(1_200_000); same(at, i)
        }
        until("接回来了") { $0["online"] as? Bool == true }
        let log = ctl("log")
        print("联调：\(what) \(n) 次，重连 \((log["connections"] as? Int ?? 0) - before) 次，草稿和位置没变")
        XCTAssertEqual(log["wrong"] as? [String], [])
    }

    // MARK: 回来不换页

    func testHistoryWhileStreaming() {
        pair(); ctl("history"); tap("sidebar")
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'talk' AND label CONTAINS '雨天的图标'")).firstMatch
        see(row); row.tap()
        see(app.staticTexts["始流"])
        let older = app.buttons["更早的消息"]
        for page in 2...4 {
            for _ in 0..<12 {
                if older.exists && older.isHittable { break }
                app.swipeDown(velocity: .fast)
            }
            XCTAssertTrue(older.isHittable)
            older.tap()
            until("翻到第 \(page) 页") { ($0["pages"] as? [String])?.count == page }
        }
        for _ in 0..<4 where !app.staticTexts["编号 0"].isHittable { app.swipeDown() }
        see(app.staticTexts["编号 0"])
        XCTAssertFalse(older.exists)
        XCTAssertEqual(ctl("log")["pages"] as? [String], ["m83", "m43", "m3", "m0"])
        for _ in 0..<25 {
            if app.staticTexts["始流流流流"].exists { break }
            app.swipeUp(velocity: .fast)
        }
        see(app.staticTexts["始流流流流"])
    }
    func testAwayFiveSeconds() { rounds("切走 5 秒") { _ in away(5) } }
    func testAwayThirtySeconds() { rounds("切走 30 秒") { _ in away(30) } }
    /** 单数次在眼前断，双数次在后台断；断开以后关一会儿再开。 */
    func testDropped() {
        rounds("电脑断开再开") { i in
            if i % 2 == 1 { ctl("down"); sleep(2); ctl("up") }
            else { XCUIDevice.shared.press(.home); sleep(1); ctl("down"); sleep(3); ctl("up"); app.activate() }
        }
    }
    /** 断得久了才说一声，接上以后自己收起来，断着时错过的那条补上。 */
    func testQuietLineThenRelaunchFromTheCache() {
        pair(); let at = settle()
        ctl("down"); XCTAssertFalse(app.staticTexts["正在接上"].exists)
        see(app.staticTexts["正在接上"], 9); same(at, 1)
        ctl("up"); XCTAssertTrue(app.staticTexts["正在接上"].waitForNonExistence(timeout: 14)); same(at, 2)

        // 从系统里划掉再打开，电脑还关着：直接是上次那一页，内容、草稿、位置都是存着的
        XCUIDevice.shared.press(.home); sleep(2); ctl("down"); app.terminate()
        app.launchArguments = Self.words + ["-clip", "NO"]; app.launch()
        see(item("draft"), 6); XCTAssertFalse(item("arriving").exists)
        XCTAssertEqual(item("draft").value as? String, "half a sentence")
        see(app.staticTexts.matching(NSPredicate(format: "label == %@", at.label)).firstMatch, 4)
        see(app.staticTexts["正在接上"], 9)
        ctl("up"); XCTAssertTrue(app.staticTexts["正在接上"].waitForNonExistence(timeout: 14))
        // 电脑不认了：直接给配对码
        ctl("forget"); see(item("code"), 14); see(app.staticTexts["电脑不认这台设备了，重新配对一次就好"])
    }

    // MARK: 项目总览和分工

    private func project(_ name: String) {
        tap("sidebar")
        let row = app.buttons.matching(NSPredicate(format: "identifier == 'project' AND label CONTAINS %@", name)).firstMatch
        see(row); row.tap()
    }
    func testOverviewStaysPut() {
        pair(); project("天气小站")
        see(item("overview")); XCTAssertEqual(item("overview").label, "天气小站")
        let field = item("draft"); field.tap(); field.typeText("half a sentence")
        away(3); see(item("overview")); XCTAssertEqual(field.value as? String, "half a sentence")
        // 从系统里划掉再打开，还是这一页。
        XCUIDevice.shared.press(.home); sleep(2); app.terminate()
        app.launchArguments = Self.words + ["-clip", "NO"]; app.launch()
        see(item("overview"), 8); XCTAssertEqual(item("draft").value as? String, "half a sentence")
        keepShot("总览")
        // 对话里的字各归各的，顶上的项目名点一下就回来。
        app.buttons.matching(NSPredicate(format: "identifier == 'overviewTalk' AND label CONTAINS '首页改成'")).firstMatch.tap()
        see(item("crumb")); XCTAssertNotEqual(item("draft").value as? String, "half a sentence")
        tap("crumb"); see(item("overview")); XCTAssertEqual(item("draft").value as? String, "half a sentence")
        project("读书笔记"); see(item("empty")); XCTAssertNotEqual(item("draft").value as? String, "half a sentence")
    }
    func testLanesReachTheMac() {
        pair(); project("天气小站")
        app.buttons.matching(NSPredicate(format: "identifier == 'overviewTalk' AND label CONTAINS '雨天的图标'")).firstMatch.tap()
        see(item("crumb")); tap("draft"); tap("lanes")
        tap("slot.small.0"); tap("推理强度"); tap("中"); tap("lanesApply")
        // 电脑收下才关面板，按钮上写着调过了。
        XCTAssertTrue(item("lanesApply").waitForNonExistence(timeout: 8))
        XCTAssertEqual((ctl("log")["calls"] as? [String])?.filter { $0 == "talk.plan" }.count, 1)
        let button = app.buttons.matching(NSPredicate(format: "identifier == 'lanes' AND label CONTAINS '已调整'")).firstMatch
        see(button); button.tap()
        tap("lanesReset"); tap("lanesApply"); XCTAssertTrue(item("lanesApply").waitForNonExistence(timeout: 8))
        XCTAssertTrue(button.waitForNonExistence(timeout: 8)); see(item("lanes"))
    }
    /** 电脑还是 0.3.4：分工那一格说清楚要更新电脑，发话照常，它不认识的一样都不发。 */
    func testOldMacSaysUpdate() {
        ctl("old", ["on": "1"]); addTeardownBlock { self.ctl("old") }
        pair(); project("天气小站")
        app.buttons.matching(NSPredicate(format: "identifier == 'overviewTalk' AND label CONTAINS '雨天的图标'")).firstMatch.tap()
        see(item("crumb")); tap("draft"); tap("lanes")
        let note = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '换分工和单独要先更新电脑上的群游'")).firstMatch
        see(note); sleep(1); keepShot("老电脑-分工"); XCTAssertFalse(item("lanesMode").exists)
        app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.2)).tap(); XCTAssertTrue(note.waitForNonExistence(timeout: 5))
        tap("draft"); item("draft").typeText("still works"); tap("submit")
        until("发到了") { ($0["sends"] as? [[String: Any]])?.last?["text"] as? String == "still works" }
        XCTAssertTrue(item("sending").waitForNonExistence(timeout: 8)); XCTAssertFalse(item("resend").exists)
        see(app.staticTexts["still works"]); keepShot("老电脑-发出")
        XCTAssertEqual(ctl("log")["wrong"] as? [String], [])
    }

    // MARK: 点亮、解锁

    func testLightAndUnlock() {
        pair(); tap("screen"); ctl("mac", ["dark": "1", "locked": "1"])
        see(app.staticTexts["屏幕熄着"]); XCTAssertTrue(app.buttons["点亮"].exists && app.buttons["解锁"].exists)
        app.buttons["点亮"].tap(); see(app.staticTexts["已锁屏"]); XCTAssertEqual(ctl("log")["dark"] as? Bool, false)
        app.buttons["解锁"].tap()
        let pass = app.secureTextFields["macPassword"]; see(pass); pass.tap(); pass.typeText("nope\n")
        see(app.staticTexts["密码不对"]); XCTAssertEqual(ctl("log")["locked"] as? Bool, true)
        pass.tap(); pass.typeText("swordfish\n")
        XCTAssertTrue(pass.waitForNonExistence(timeout: 8)); XCTAssertEqual(ctl("log")["locked"] as? Bool, false)
        XCTAssertTrue(app.staticTexts["已锁屏"].waitForNonExistence(timeout: 5))
        ctl("mac", ["lost": "1"]); see(app.staticTexts["画面断了，正在接"]); ctl("mac"); XCTAssertTrue(app.staticTexts["画面断了，正在接"].waitForNonExistence(timeout: 8))
        tap("more"); see(app.buttons["锁屏"]); XCTAssertTrue(app.buttons["熄屏"].exists); XCTAssertFalse(app.buttons["点亮"].exists || app.buttons["解锁"].exists)
        XCTAssertEqual(ctl("log")["wrong"] as? [String], [])
    }

    // MARK: 中转站、剪贴板

    func testShelf() {
        pair(); ctl("tray", ["name": "Forecast.jpg"]); ctl("tray", ["name": "big.bin", "size": "3000000"])
        tap("sidebar"); let entry = item("shelf"); see(entry)
        XCTAssertEqual(entry.value as? String, "2"); entry.tap()
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "shelfItem").count, 2); sleep(1); tap("done")
        see(entry); XCTAssertNotEqual(entry.value as? String, "2", "看过就没")
        entry.tap(); app.buttons.matching(NSPredicate(format: "label CONTAINS 'big.bin'")).firstMatch.tap()
        tap("look"); sleep(4)
        // 预览是系统的页面，关掉回来
        let bar = app.navigationBars.firstMatch; see(bar)
        // 系统预览的工具栏按钮会随系统版本换位置，优先按关闭动作查找。
        let close = bar.buttons.matching(NSPredicate(format: "label IN {'完成', '关闭', 'Done', 'Close'}")).firstMatch
        if close.exists { close.tap() }
        else { bar.buttons.allElementsBoundByIndex.min { $0.frame.minX < $1.frame.minX }?.tap() }
        XCTAssertTrue(bar.waitForNonExistence(timeout: 8))
        tap("dropItem"); until("删掉了") { ($0["tray"] as? [Any])?.count == 1 }
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "shelfItem").count, 1)
    }
    /** 别处复制的，回来那一刻对一次；电脑上复制的直接到手机上。 */
    func testClipboard() {
        app.launchArguments = Self.words + ["-noresume", "YES", "-mode.tall", "trackpad"]
        pair(); until("对过一次") { ($0["calls"] as? [String])?.contains("clip.now") == true }
        XCUIDevice.shared.press(.home); sleep(1)
        ctl("pb", ["text": "别的应用里复制的"])
        app.activate()
        until("到电脑上了") { $0["clip"] as? String == "别的应用里复制的" }
        // 手机上原来就有别的没对过的，刚连上时会先送一次，所以只数后来的
        func puts() -> Int? { (ctl("log")["calls"] as? [String])?.filter { $0 == "clip.put" }.count }
        let before = puts()
        ctl("copy", ["text": "电脑上新复制的"]); sleep(2)
        let field = item("draft"); field.tap(); field.press(forDuration: 1.2)
        let paste = app.menuItems["粘贴"]; see(paste); paste.tap()
        XCTAssertTrue((field.value as? String ?? "").contains("电脑上新复制的"))
        XCTAssertNotNil(before); XCTAssertEqual(puts(), before, "电脑推来的不倒回去")
    }

    // MARK: 提醒

    /** 系统给后台的那点时间早过了，连接还在：说明静音那段声音撑住了。 */
    func testNoticeAfterAMinuteInBackground() {
        pair(); tap("sidebar"); tap("notice")
        // 上一回跑完开关还开着，再点就关了
        let on = item("notify"); see(on); if on.value as? String != "1" { on.tap() }
        let allow = board.buttons["允许"]; if allow.waitForExistence(timeout: 6) { allow.tap() }
        see(item("tryNotify")); tap("done")
        XCUIDevice.shared.press(.home); until("告诉电脑有事说一声") { ($0["rests"] as? [Bool])?.last == true }
        sleep(60); XCTAssertEqual(ctl("log")["online"] as? Bool, true, "在后台断了")
        let n = ctl("log")["connections"] as? Int ?? 0
        ctl("drop"); until("后台自己接回去", 12) { $0["online"] as? Bool == true && $0["connections"] as? Int == n + 1 }
        // 弹过的编号应用一直记着，每回得换一个
        let id = UUID().uuidString
        for _ in 0..<2 { ctl("note", ["id": id, "title": "图标都换好了", "body": "雨天的图标换成新的", "talk": "b"]) }
        let banner = board.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '图标都换好了'")).firstMatch
        see(banner, 8)
        keepShot("banner")
        banner.tap()
        see(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '雨天的图标换成新的'")).firstMatch)
        XCTAssertFalse(item("arriving").exists)
        XCTAssertEqual(ctl("log")["wrong"] as? [String], [])
    }
}
#endif

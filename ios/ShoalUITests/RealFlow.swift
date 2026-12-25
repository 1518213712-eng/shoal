#if targetEnvironment(simulator)
import XCTest

/** 对着真后台（tools/try/stage.ts --door）走一遍：配对、断线、点亮解锁、中转站、断开和移除、提醒。用 ios/test.sh real 跑。 */
final class RealFlow: PhoneCase {
    override class var env: String { "SHOAL_REAL" }
    override var address: String { ProcessInfo.processInfo.environment["SHOAL_REAL_DOOR"]! }
    private func remote() -> [String: Any] { ctl("log")["remote"] as? [String: Any] ?? [:] }
    private func devices() -> [[String: Any]] { remote()["devices"] as? [[String: Any]] ?? [] }
    private var online: Bool { remote()["phone"] != nil }
    private func api(_ name: String, _ arg: [String: Any] = [:]) -> [String: Any] {
        ctl("api", ["name": name, "arg": String(decoding: try! JSONSerialization.data(withJSONObject: arg), as: UTF8.self)])
    }
    private func screen(_ to: String) { ctl("stage", ["what": "screen", "to": to]) }
    private func door(_ to: String) { ctl("stage", ["what": "door", "to": to]) }
    private func talk(_ title: String) -> [String: Any]? { (ctl("log")["talks"] as? [[String: Any]])?.first { $0["title"] as? String == title } }
    private func shelfRow(_ name: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "identifier == 'shelfItem' AND label CONTAINS %@", name)).firstMatch }
    /** 每条都从配对码走起，先让电脑忘掉上一条配过的。 */
    override func pair() {
        for d in devices() { _ = api("remote.forget", ["id": d["id"] as! String]) }
        super.pair()
    }
    override func tearDown() { door("on"); screen("on"); super.tearDown() }

    // MARK: 1、2 配对，切走和断线都不换页

    func testPairThenStay() {
        pair()
        until("电脑上记住了") { _ in self.devices().count >= 1 && self.online }
        tap("sidebar")
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'talk' AND label CONTAINS '重构七天预报卡片与接口'")).firstMatch
        see(row); row.tap(); sleep(3)
        for _ in 0..<2 { app.swipeDown() }
        sleep(2)
        let field = item("draft"); field.tap(); field.typeText("half a sentence"); sleep(1)
        let anchor = mark(); keepShot("real-stay")
        func same(_ what: String) {
            for id in ["arriving", "code", "scan"] { XCTAssertFalse(item(id).exists, "\(what) 出现了 \(id)") }
            XCTAssertEqual(item("draft").value as? String, "half a sentence", "\(what) 草稿变了")
            let e = app.staticTexts.matching(NSPredicate(format: "label == %@", anchor.label)).firstMatch
            XCTAssertTrue(e.exists, "\(what) 那一条不见了")
            XCTAssertEqual(e.frame.minY, anchor.y, accuracy: 1.5, "\(what) 滚动位置变了")
        }
        for i in 1...5 { away(5); same("第 \(i) 次切走"); usleep(1_200_000); same("第 \(i) 次切走") }
        for i in 1...5 {
            if i % 2 == 1 { door("cut") } else { door("off"); sleep(4); same("第 \(i) 次断着"); door("on") }
            same("第 \(i) 次断线"); until("接回来", 14) { _ in self.online }; usleep(800_000); same("第 \(i) 次断线")
        }
        print("联调：真后台 切走 5 次、断线 5 次，草稿和位置没变")
    }
    private func mark() -> (label: String, y: CGFloat) {
        let all = app.staticTexts.allElementsBoundByIndex.filter { $0.label.count > 8 && $0.frame.minY > 200 && $0.frame.maxY < 480 && $0.isHittable }
        XCTAssertFalse(all.isEmpty, "屏幕中间没有字")
        return (all[0].label, all[0].frame.minY)
    }

    // MARK: 3 点亮、解锁

    func testLightAndUnlock() {
        pair(); tap("screen"); screen("asleep")
        see(app.staticTexts["屏幕熄着"]); XCTAssertTrue(app.buttons["点亮"].exists && app.buttons["解锁"].exists); keepShot("real-asleep")
        app.buttons["点亮"].tap(); see(app.staticTexts["已锁屏"]); XCTAssertFalse(app.buttons["点亮"].exists)
        app.buttons["解锁"].tap()
        let pass = app.secureTextFields["macPassword"]; see(pass); pass.tap(); pass.typeText("nope\n")
        see(item("unlockWhy")); XCTAssertEqual(item("unlockWhy").label, "密码不对")
        pass.tap(); pass.typeText("demo\n")
        XCTAssertTrue(pass.waitForNonExistence(timeout: 10)); XCTAssertTrue(app.staticTexts["已锁屏"].waitForNonExistence(timeout: 6))
        screen("dark"); see(app.staticTexts["屏幕熄着"]); XCTAssertTrue(app.buttons["点亮"].exists); XCTAssertFalse(app.buttons["解锁"].exists)
        app.buttons["点亮"].tap(); XCTAssertTrue(app.staticTexts["屏幕熄着"].waitForNonExistence(timeout: 8))
        XCTAssertTrue(online)
    }

    // MARK: 4 中转站

    func testShelf() {
        pair(); let photo = ctl("photo")["hash"] as! String; tap("sidebar"); tap("shelf")
        // 头一回开相册，系统要建一会儿索引
        tap("addPhotos"); let first = app.images.matching(identifier: "PXGGridLayout-Info").firstMatch; see(first, 30); sleep(2); first.tap()
        let add = app.buttons.matching(NSPredicate(format: "label IN {'添加', 'Add', '完成', 'Done'}")).firstMatch; see(add); add.tap()
        var here = false; let from = Date()
        while !here, Date().timeIntervalSince(from) < 25 { here = ctl("has", ["hash": photo])["yes"] as? Bool == true; usleep(300_000) }
        keepShot("real-shelf-photo"); XCTAssertTrue(here, "后台存的那张和手机上的不一样，或者没收到：\(ctl("has", ["hash": photo]))")
        let words = "手机放的一段字 " + UUID().uuidString
        ctl("pb", ["text": words]); let paste = app.buttons.matching(NSPredicate(format: "label IN {'粘贴', 'Paste'}")).firstMatch; see(paste); paste.tap()
        var got = false; let start = Date()
        while !got, Date().timeIntervalSince(start) < 15 { got = (api("tray.list")["items"] as? [[String: Any]])?.contains { $0["text"] as? String == words } == true; usleep(300_000) }
        XCTAssertTrue(got, "后台没收到那段字")

        let name = "真后台放的\(Int.random(in: 1000...9999)).jpg"
        let put = ctl("put", ["name": name])["hash"] as? String ?? ""; XCTAssertFalse(put.isEmpty); see(shelfRow(name), 6); keepShot("real-shelf")
        shelfRow(name).tap()
        let save = app.buttons["存到照片"].firstMatch; see(save); save.tap()
        // 头一回存，系统会问一句。那句「已存到照片」一两秒就收，两样一起盯
        let allow = board.buttons.matching(NSPredicate(format: "label IN {'允许', '好', '允许添加'}")).firstMatch
        let done = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '已存到照片'")).firstMatch
        var saved = false; let tapped = Date()
        while !saved, Date().timeIntervalSince(tapped) < 15 { if done.exists { saved = true } else if allow.exists { allow.tap() } }
        XCTAssertTrue(saved, "没说存好"); XCTAssertEqual(ctl("album", ["hash": put])["yes"] as? Bool, true, "相册里没有这一张，或者不一样")
    }

    // MARK: 5 断开、移除

    func testStopThenForget() {
        pair(); until("连着") { _ in self.online }
        _ = api("remote.stop")
        let status = item("arriving"); see(status, 10); keepShot("real-closed")
        for _ in 0..<8 { sleep(1); XCTAssertFalse(online, "自己又连回去了"); XCTAssertFalse(item("draft").exists) }
        // 说明页上点一下才回来
        tap("act"); see(item("draft"), 14); until("连回来") { _ in self.online }
        for d in devices() { _ = api("remote.forget", ["id": d["id"] as! String]) }
        see(item("code"), 14); see(app.staticTexts["电脑不认这台设备了，重新配对一次就好"]); XCTAssertEqual(devices().count, 0)
    }

    // MARK: 6 提醒

    func testNotice() {
        pair(); tap("sidebar"); tap("notice")
        let on = item("notify"); see(on); if on.value as? String != "1" { on.tap() }
        let allow = board.buttons["允许"]; if allow.waitForExistence(timeout: 6) { allow.tap() }
        see(item("tryNotify")); tap("done")
        XCUIDevice.shared.press(.home)
        until("放到后台还连着") { _ in (self.remote()["phone"] as? [String: Any])?["idle"] as? Bool == true }
        sleep(12)
        let project = talk("首页布局重排")!["project"] as! String
        let sent = api("talk.send", ["project": project, "to": "new", "mode": "split", "boss": "claude", "model": "claude-opus-5-5", "effort": "high", "perm": "ask", "text": "小卡片放哪儿，问我"])
        let id = sent["talk"] as? String; XCTAssertNotNil(id, "\(sent)")
        // 标题是后台自己起的，等它把这段问出来
        let banner = board.descendants(matching: .any).matching(NSPredicate(format: "identifier CONTAINS 'NotificationShortLookView' OR label CONTAINS '七天的卡片放在哪儿'")).firstMatch
        see(banner, 25); keepShot("real-banner"); banner.tap()
        see(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '七天的卡片放在哪儿'")).firstMatch)
        see(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '小卡片放哪儿，问我'")).firstMatch)
        XCTAssertFalse(item("arriving").exists)
    }

    // MARK: 小组件：数对得上，应用没开着点进去也落到对应页

    func testWidget() {
        pair(); screen("asleep")
        let project = talk("首页布局重排")!["project"] as! String
        let id = api("talk.send", ["project": project, "to": "new", "mode": "split", "boss": "claude", "model": "claude-opus-5-5", "effort": "high", "perm": "ask", "text": "小卡片放哪儿，问我"])["talk"] as? String
        XCTAssertNotNil(id)
        until("问出来了", 30) { l in (l["talks"] as? [[String: Any]])?.contains { $0["id"] as? String == id && $0["state"] as? String == "wait" } == true }
        sleep(1); _ = widget(wide: true); sleep(12)
        let line = board.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES '在做 [0-9]+，等你 [1-9][0-9]*'")).firstMatch
        see(line, 20); print("联调：小组件上写着 \(line.label)"); keepShot("real-widget")
        func cold(_ name: String) { app.terminate(); sleep(1); let e = widget(wide: true); e.coordinate(withNormalizedOffset: name == "new" ? CGVector(dx: 0.5, dy: 0.82) : CGVector(dx: 0.83, dy: 0.82)).tap(); XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10), name) }
        let off = app.staticTexts.matching(NSPredicate(format: "label IN {'屏幕熄着', '已锁屏'}")).firstMatch
        cold("screen"); see(off, 20); keepShot("real-widget-screen")
        cold("new"); see(item("draft"), 20); sleep(2)
        XCTAssertTrue(item("draft").isHittable); XCTAssertFalse(off.isHittable); keepShot("real-widget-new")
        app.terminate(); sleep(1); widget(wide: false).tap()
        see(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '七天的卡片放在哪儿'")).firstMatch, 20); keepShot("real-widget-ask")
        // 卡片哪一页都看得见，底下那段也得是它
        see(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '小卡片放哪儿，问我'")).firstMatch)
    }
}
#endif

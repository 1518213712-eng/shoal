#if targetEnvironment(simulator)
import XCTest

/** 对着真后台（tools/try/stage.ts --door）走一遍：配对、断线、点亮解锁、中转站、断开和移除、提醒、清晰度。用 ios/test.sh real 跑。 */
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
    override func tearDown() { door("on"); screen("on"); if eyed { ctl("eye", ["on": "0"]) }; super.tearDown() }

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

    // MARK: 7 清晰度：测试画面从真的发送规则、真的采集页来，手机收到什么从它自己的记录里读

    private struct Note { let t: Int, what: String, a: [String]; var size: [Int] { a.compactMap(Int.init) }; var frame: Bool { what == "video" || what == "jpeg" } }
    private static let native = [3024, 1964]
    private var eyed: Bool { app?.launchArguments.contains("-trace") == true }
    private func look(_ from: Int = 0) -> (notes: [Note], feed: [Note], now: Int) {
        let r = ctl("trace", ["from": "\(from)"]), read = { (k: String) in (r[k] as? [[String: Any]] ?? []).map { Note(t: $0["t"] as? Int ?? 0, what: $0["what"] as? String ?? "", a: $0["a"] as? [String] ?? []) } }
        return (read("trace"), read("feed").filter { $0.t >= from }, r["now"] as? Int ?? 0)
    }
    @discardableResult private func waitFrame(_ what: String, from: Int, _ seconds: Double = 12, _ ok: (Note) -> Bool) -> Note? {
        let began = Date()
        while Date().timeIntervalSince(began) < seconds { if let n = look(from).notes.first(where: { $0.frame && ok($0) }) { return n }; usleep(100_000) }
        XCTFail("没等到：\(what)，收到过 \(Set(look(from).notes.filter(\.frame).map(\.size)))，那头在发 \(ctl("encoder"))"); return nil
    }
    private func pick(_ name: String) { tap("more"); tap("清晰度"); see(item("live")); tap(name); XCTAssertTrue(item("live").waitForNonExistence(timeout: 4)) }
    private func clarity(relay: Bool) {
        let way = relay ? "中转" : "直连", kind = relay ? "jpeg" : "video", native = Self.native
        app.launchArguments += ["-trace", "-clarity", "auto"]; ctl("eye", ["on": "1", "cut": relay ? "1" : "0"])
        pair(); tap("screen"); see(item("chat"))
        until("\(way)有画面", 25) { _ in (self.remote()["phone"] as? [String: Any])?["link"] as? String == (relay ? "relay" : "direct") }
        waitFrame("第一张", from: 0) { $0.what == kind }; sleep(3)
        let opened = look().notes, fit = opened.last { $0.what == "fit" }, last = opened.last(where: \.frame)
        XCTAssertNotNil(fit, "连上没发 fit"); let px = Int(fit?.a.first ?? "") ?? 0
        XCTAssertEqual(px, Int((app.frame.width * UIScreen.main.scale).rounded()), accuracy: 1)
        // 后台按 fit 算：留四分之一余量，取到 64 的倍数。fit 到之前已经发了 1920 的，眼前那张更清楚，电脑不重发
        XCTAssertTrue(look().feed.contains { $0.what == "fit" }, "后台没把 fit 交给助手")
        XCTAssertTrue([1920, max(1280, (px * 5 / 4 + 63) / 64 * 64)].contains(last?.size.first ?? 0), "后台没按 fit 给，fit \(px)，画面 \(last?.size ?? [])")
        print("清晰度：\(way)连上 → fit \(fit?.a.joined(separator: " ") ?? "")，收到 \(last?.a.joined(separator: "×") ?? "")")

        // 触屏模式整块都是画面，两根手指才都落在上面
        tap("mode"); usleep(800_000); var from = look().now
        for _ in 0..<6 {
            let now = look().notes.last { $0.what == "fit" }.flatMap { $0.size.first } ?? px
            if now >= px * 27 / 10 { break }
            app.pinch(withScale: max(2, 3 / (CGFloat(now) / CGFloat(px)) / 0.55), velocity: 3); usleep(500_000)
        }
        let full = waitFrame("放大后原生尺寸", from: from) { $0.size == native }
        let asked = look(from).notes.first { $0.what == "fit" && ($0.size.first ?? 0) * 5 / 4 >= native[0] }, big = look(from).notes.last { $0.what == "fit" }?.size.first ?? 0
        // 手指停稳 150 毫秒才说，等的这一下也算进去
        let took = (full?.t ?? .max / 2) - (asked?.t ?? 0) + 150
        print("清晰度：\(way)放大 \(String(format: "%.1f", Double(big) / Double(px))) 倍（fit \(big)）→ 停手 \(took) 毫秒后收到 3024×1964"); XCTAssertLessThan(took, 1500)

        // 中转每次补图后至少休息一秒，延长观察时间，仍须收到至少四张原生图。
        let blinkSeconds = relay ? 8 : 3
        sleep(1); from = look().now; ctl("blink", ["on": "1"]); usleep(useconds_t(blinkSeconds * 1_000_000 + 300_000)); ctl("blink", ["on": "0"])
        let blinks = look(from).notes.filter(\.frame)
        print("清晰度：\(way)光标闪 \(blinkSeconds) 秒 → 收到 \(blinks.count) 张，尺寸 \(Set(blinks.map { $0.a.joined(separator: "×") }).sorted())")
        XCTAssertGreaterThanOrEqual(blinks.count, 4)
        if relay {
            var last = from + 500
            for blink in blinks {
                XCTAssertLessThanOrEqual(blink.t - last, 3000)
                last = blink.t
            }
            XCTAssertLessThanOrEqual(from + 8000 - last, 3000)
        }
        XCTAssertTrue(blinks.allSatisfy { $0.size == native })

        sleep(1); from = look().now; ctl("want", ["v": "scroll"]); sleep(3); ctl("want", ["v": "still"]); sleep(3)
        let rolled = look(from), stop = rolled.feed.last { $0.what == "still" }?.t ?? 0, moving = rolled.notes.filter { $0.frame && $0.t < stop }
        let sharp = rolled.notes.first { $0.frame && $0.t >= stop && $0.size == native }
        print("清晰度：\(way)滚动 3 秒收到 \(moving.count) 张，尺寸 \(Set(moving.map { $0.a.joined(separator: "×") }).sorted()) → 停下 \((sharp?.t ?? 0) - stop) 毫秒后回到 3024×1964")
        XCTAssertGreaterThan(moving.count, 10); XCTAssertNotNil(sharp, "停下没回到原生"); XCTAssertEqual(rolled.notes.last(where: \.frame)?.size, native)

        // 桌面一动不动时电脑一张图都不发，不能当成画面停了去重开
        from = look().now; sleep(24); var quiet = look(from)
        print("清晰度：\(way)静止 24 秒 → 收到 \(quiet.notes.filter(\.frame).count) 张，重开采集 \(quiet.feed.filter { $0.what == "start" }.count) 次，手机要求重开 \(quiet.notes.filter { $0.what == "look" }.count) 次")
        XCTAssertEqual(quiet.feed.filter { $0.what == "start" }.count, 0, "静止时重开了采集")

        from = look().now; let place = look().notes.last { $0.what == "at" }?.a; ctl("roll")
        for (name, word, size) in [("流畅", "smooth", relay ? [1100, 820] : [1280]), ("清晰", "sharp", [3024]), ("自动", "auto", [3024])] {
            let at = look().now; pick(name)
            // 自动和清晰这时一样大，画面没变就不再发，看最后那张就行
            if word != "auto" { waitFrame("换成\(name)", from: at) { size.contains($0.size[0]) } }; sleep(1)
            let notes = look().notes, got = notes.last(where: \.frame)!; XCTAssertTrue(size.contains(got.size[0]), "\(name) \(got.size)")
            tap("more"); tap("清晰度"); let line = item("live"); see(line); let words = line.label
            ctl("shot", ["name": "real-\(kind)-\(word)"]); app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap(); usleep(500_000)
            print("清晰度：\(way)换成\(name) → \(notes.last { $0.what == "fit" }!.a.joined(separator: " "))，收到 \(got.a.joined(separator: "×"))，菜单写着「\(words)」")
            XCTAssertTrue(words.contains("\(got.size[0]) × \(got.size[1])"), words)
            XCTAssertEqual(notes.last { $0.what == "fit" }?.a, ["\(big)", word]); XCTAssertEqual(notes.last { $0.what == "at" }?.a, place, "放大的位置动了")
        }
        let s = UIScreen.main.scale, dark = ctl("dark", ["area": "\(Int(app.frame.width * s)):\(Int(100 * s)):0:\(Int(130 * s))"]), low = dark["darkest"] as? Double ?? 0, high = dark["brightest"] as? Double ?? 255
        quiet = look(from); let starts = quiet.feed.filter { $0.what == "start" }.count
        print("清晰度：\(way)换三档录了 \(dark["frames"] ?? 0) 帧，最暗 \(low)、最亮 \(high)，重开采集 \(starts) 次，位置 \(place ?? [])")
        XCTAssertGreaterThan(dark["frames"] as? Int ?? 0, 5); XCTAssertGreaterThan(low, high * 0.8, "有黑帧"); XCTAssertEqual(starts, 0); XCTAssertEqual(quiet.notes.filter { $0.what == "look" }.count, 0)
    }
    private func startPicture(detour: Bool) {
        app.launchArguments += ["-trace", "-clarity", "auto"]
        if detour { app.launchArguments.append("-lossProbe") }
        XCTAssertNil(ctl("eye", ["on": "1"])["error"])
        if detour { XCTAssertNil(ctl("detour")["error"]) }
        pair(); tap("screen"); see(item("chat"))
        waitFrame("直连画面", from: 0, 30) { $0.what == "video" }
        until("已走直连", 20) { _ in (self.remote()["phone"] as? [String: Any])?["link"] as? String == "direct" }
    }

    private func checkHistory() throws {
        tap("chat"); see(item("draft")); tap("sidebar")
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'talk' AND label CONTAINS '重构七天预报卡片与接口'")).firstMatch
        see(row); row.tap()
        see(app.staticTexts["联调编号 44"])
        let older = app.buttons["更早的消息"]
        for _ in 0..<12 {
            if older.exists && older.isHittable { break }
            app.swipeDown(velocity: .fast)
        }
        XCTAssertTrue(older.isHittable)
        see(app.staticTexts["联调编号 5"])
        older.tap()
        XCTAssertTrue(older.waitForNonExistence(timeout: 8))
        for _ in 0..<5 where !app.staticTexts["联调编号 0"].isHittable { app.swipeDown() }
        see(app.staticTexts["联调编号 0"])
        // 两版都靠界面验收。每屏与上一屏留有重叠，逐个核对页缝和所有可见行。
        func rows(_ node: XCUIElementSnapshot) -> [Int] {
            if node.elementType == .staticText, node.label.hasPrefix("联调编号 "),
               let n = Int(node.label.dropFirst(5)) { return [n] }
            return node.children.flatMap(rows)
        }
        var last = -1
        for _ in 0..<24 {
            let page = rows(try app.snapshot())
            let first = try XCTUnwrap(page.first)
            XCTAssertLessThanOrEqual(first, last + 1)
            XCTAssertEqual(page, Array(first..<(first + page.count)))
            last = try XCTUnwrap(page.last)
            if last == 44 { break }
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.68))
            start.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.32)), withVelocity: .slow, thenHoldForDuration: 0.15)
        }
        XCTAssertEqual(last, 44)
        print("联调：长对话 45 条，向前翻一页，编号连续无重复")
    }

    func testCompatibility() throws {
        until("演示对话已就绪") { _ in self.talk("重构七天预报卡片与接口") != nil }
        XCTAssertNil(ctl("history")["error"])
        startPicture(detour: false)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.62)).tap()
        tap("keyboard"); see(app.keyboards.firstMatch)
        let field = app.textViews["keyfield"]; see(field); field.typeText("abc")
        until("点击和文字按序到达") { _ in self.ctl("hits")["hits"] as? String == "clickabc" }
        tap("hidekeys")
        door("off"); until("连接已断") { _ in !self.online }
        let at = look().now
        door("on")
        let frame = waitFrame("重连后重新看到画面", from: at, 30) { $0.what == "video" }
        XCTAssertTrue(online)
        XCTAssertEqual(ctl("hits")["hits"] as? String, "clickabc")
        try checkHistory()
        XCTAssertEqual(ctl("hits")["hits"] as? String, "clickabc")
        print("联调：配对、直连画面、点击和文字各一次，重新开门后到直连画面 \((frame?.t ?? 0) - at) ms")
    }

    func testDirectRecovery() throws {
        startPicture(detour: true)
        var relays = [Int](), returns = [Int]()
        for i in 1...3 {
            sleep(2)
            let broken = ctl("break")
            let at = try XCTUnwrap(broken["at"] as? Int)
            XCTAssertGreaterThan(broken["packets"] as? Int ?? 0, 0)
            let jpeg = try XCTUnwrap(waitFrame("中转画面", from: at) { $0.what == "jpeg" })
            let video = try XCTUnwrap(waitFrame("恢复直连画面", from: jpeg.t, 25) { $0.what == "video" })
            sleep(1)
            let notes = look(at).notes
            let relay = try XCTUnwrap(notes.first { $0.what == "relay" })
            let direct = try XCTUnwrap(notes.first { $0.what == "direct" && $0.t >= relay.t })
            let input = try XCTUnwrap(notes.first { $0.what == "input" })
            XCTAssertLessThan(input.t, relay.t)
            XCTAssertEqual(ctl("hits")["hits"] as? String, String(repeating: "clickDUabc", count: i))
            relays.append(relay.t - at); returns.append(direct.t - relay.t)
            print("联调：第 \(i) 轮输入 +\(input.t - at) ms，切中转 \(relay.t - at) ms，再回直连 \(direct.t - relay.t) ms，首帧 \(jpeg.t - at)/\(video.t - jpeg.t) ms，单击、Shift 按下和松开、文字各一次")
        }
        XCTAssertLessThanOrEqual(relays.sorted()[1], 1500)
        XCTAssertLessThanOrEqual(returns.sorted()[1], 5000)
    }
    func testShortLoss() throws {
        startPicture(detour: true)
        for i in 1...3 {
            sleep(2)
            let broken = ctl("break", ["short":"1"])
            let at = try XCTUnwrap(broken["at"] as? Int)
            XCTAssertGreaterThan(broken["packets"] as? Int ?? 0, 0)
            sleep(2)
            let video = try XCTUnwrap(waitFrame("短断后直连画面", from: at + 1000) { $0.what == "video" })
            let notes = look(at).notes
            let input = try XCTUnwrap(notes.first { $0.what == "input" })
            XCTAssertLessThan(input.t - at, 1000)
            XCTAssertFalse(notes.contains { $0.what == "relay" || $0.what == "jpeg" })
            let result = ctl("hits")
            XCTAssertGreaterThan(result["dropped"] as? Int ?? 0, 0)
            XCTAssertEqual(result["hits"] as? String, String(repeating: "clickDUabc", count: i))
            print("联调：第 \(i) 轮短断一秒，输入 +\(input.t - at) ms，恢复后 \(video.t - at - 1000) ms 收到直连画面，未切中转")
        }
    }
    func testClarityDirect() { clarity(relay: false) }
    func testClarityRelay() { clarity(relay: true) }

    // MARK: 小组件：数对得上，应用没开着点进去也落到对应页

    func testWidgetApproval() throws {
        pair()
        // 同一台测试后台还留着通知流程和小组件提问流程的题目，先结束它们。
        for row in ctl("log")["talks"] as? [[String:Any]] ?? [] {
            if row["asking"] as? Bool == true, let id = row["id"] as? String {
                _ = api("talk.stop",["talk":id])
            }
        }
        let project = try XCTUnwrap(talk("首页布局重排")?["project"] as? String)
        let id = try XCTUnwrap(api("talk.send", ["project":project, "to":"new", "mode":"solo", "boss":"claude", "model":"claude-opus-5-5", "effort":"high", "perm":"ask", "text":"修改七天卡片"])["talk"] as? String)
        defer { _ = api("talk.stop",["talk":id]) }
        until("等批准",30) { log in
            (log["talks"] as? [[String:Any]])?.contains { $0["id"] as? String == id && $0["asking"] as? Bool == true } == true
        }
        sleep(1); _ = widget(wide:true)
        let line = board.descendants(matching:.any).matching(NSPredicate(format:"label MATCHES '[0-9]+ 在做 · [1-9][0-9]* 条等你确认'")).firstMatch
        see(line,30); print("联调：小组件上写着 \(line.label)")
    }

    func testWidget() {
        pair(); screen("asleep")
        let project = talk("首页布局重排")!["project"] as! String
        let id = api("talk.send", ["project": project, "to": "new", "mode": "split", "boss": "claude", "model": "claude-opus-5-5", "effort": "high", "perm": "ask", "text": "小卡片放哪儿，问我"])["talk"] as? String
        XCTAssertNotNil(id)
        // 提问已经送到时，对话摘要仍可能是 work，按本次对话的待答项判断。
        until("问出来了", 30) { l in (l["talks"] as? [[String: Any]])?.contains { $0["id"] as? String == id && $0["asking"] as? Bool == true } == true }
        // 装过组件时也要等到 20 秒后的提醒触发后台摘要刷新。
        sleep(1); _ = widget(wide: true); sleep(23)
        let line = board.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES '[0-9]+ 在做 · [1-9][0-9]* 条等你回答'")).firstMatch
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

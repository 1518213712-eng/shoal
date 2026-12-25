#if targetEnvironment(simulator)
import XCTest

/** 清晰度：对着报 crisp 的假电脑（far-gateway.ts --crisp），看它收到的 fit，拍测试图放大前后。 */
final class CrispFlow: PhoneCase {
    private var fits: [[String: Any]] { ctl("log")["fits"] as? [[String: Any]] ?? [] }
    private func px(_ f: [String: Any]?) -> Int { f?["px"] as? Int ?? 0 }
    private func tell(_ what: String) { print("联调：\(what) → " + (fits.last.map { "fit px=\(px($0)) quality=\($0["quality"] ?? "")" } ?? "没有")) }
    private func shot(_ name: String) { usleep(900_000); ctl("shot", ["name": name]) }
    private func open(relay: Bool) {
        // 上一条测试留下的应用会自己重连一次，配好对才开始数
        pair(); connections = ctl("log")["connections"] as? Int ?? 0; if relay { ctl("block", ["on": "1"]) }
        tap("screen"); see(item("chat"))
        until("有画面", 25) { $0["link"] as? String == (relay ? "relay" : "direct") && !(($0["fits"] as? [Any] ?? []).isEmpty) }
        sleep(relay ? 2 : 4)
    }
    private func pick(_ name: String, sees note: String) {
        tap("more"); tap("清晰度"); see(app.staticTexts[note]); tap(name)
        XCTAssertTrue(app.staticTexts[note].waitForNonExistence(timeout: 4))
    }
    private func walk(relay: Bool) {
        let way = relay ? "中转" : "直连", tag = relay ? "relay" : "direct"
        open(relay: relay); tell("\(way)连上"); let first = px(fits.last), n = fits.count
        XCTAssertEqual(n, 1, "连上只说一次"); XCTAssertEqual(fits.last?["quality"] as? String, "auto")
        XCTAssertEqual(first, Int((app.frame.width * CGFloat(UIScreen.main.scale)).rounded()), accuracy: 1)
        shot("pattern-\(tag)-1x")

        // 没放大时传原来的像素：缩进竖屏全靠手机这边
        pick("清晰", sees: "一直传电脑原来的像素，更费流量"); until("换成清晰") { $0["size"] as? Int == 3024 }; sleep(2); shot("pattern-\(tag)-1x-sharp")
        pick("自动", sees: "动起来先求顺，停下来补成原画"); let base = fits.count
        // 触控板模式下两根手指会跨在画面和触控板上，不算数；触屏模式整块都是画面
        tap("mode"); usleep(600_000); var pinches = 0
        while px(fits.last) < first * 27 / 10, pinches < 6 {
            // 两指张开的实际倍数大约只有给它的 0.55
            let now = Double(px(fits.last)) / Double(first); app.pinch(withScale: CGFloat(max(2, 3 / now / 0.55)), velocity: 3); pinches += 1; usleep(500_000)
        }
        let zoomed = fits, big = px(zoomed.last); tell("\(way)放大 \(String(format: "%.1f", Double(big) / Double(first))) 倍")
        print("联调：\(way)捏了 \(pinches) 次，发了 \(zoomed.count - base) 句"); XCTAssertGreaterThan(big, first * 5 / 2); XCTAssertLessThanOrEqual(zoomed.count, base + pinches, "捏着的时候不连着发")
        shot("pattern-\(tag)-zoom")

        let starts = ctl("log")["starts"] as? Int, status = item("status")
        for (name, word, note, long) in [("流畅", "smooth", "省流量，字会糊一点", 1280), ("清晰", "sharp", "一直传电脑原来的像素，更费流量", 3024), ("自动", "auto", "动起来先求顺，停下来补成原画", min(big, 3024))] {
            let before = fits.count; pick(name, sees: note)
            until("换成\(name)") { ($0["fits"] as? [[String: Any]])?.last?["quality"] as? String == word }
            XCTAssertFalse(status.label.contains("正在"), status.label); XCTAssertEqual(fits.count, before + 1)
            tell("\(way)换成\(name)"); XCTAssertEqual(px(fits.last), big, "放大位置没丢")
            // 菜单里那行跟着实际收到的变
            tap("more"); tap("清晰度"); let line = item("live"); see(line)
            let got = NSPredicate(format: "label CONTAINS %@", "\(long) ×"); XCTAssertEqual(XCTWaiter().wait(for: [expectation(for: got, evaluatedWith: line)], timeout: 10), .completed, line.label)
            print("联调：\(way)\(name)时菜单写着「\(line.label)」"); if name != "自动" { shot("menu-\(tag)-\(word)") }
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap(); usleep(500_000)
            if name != "自动" { shot("pattern-\(tag)-zoom-\(word)") }
        }
        XCTAssertEqual(ctl("log")["starts"] as? Int, starts, "换档不重开采集")

        XCUIDevice.shared.orientation = .landscapeLeft; sleep(2); tell("\(way)转成横屏"); shot("pattern-\(tag)-side")
        XCUIDevice.shared.orientation = .portrait; sleep(2); tell("\(way)转回竖屏")
        XCTAssertGreaterThan(fits.count, zoomed.count + 3)
        away(2); let after = fits.count; until("回到前台再说一次") { ($0["fits"] as? [Any])?.count ?? 0 > after || after > zoomed.count + 5 }; tell("\(way)回到前台")
        XCTAssertEqual(ctl("log")["wrong"] as? [String], []); XCTAssertEqual(ctl("log")["connections"] as? Int ?? 0, connections, "没有重连")
    }
    private var connections = 0
    override func tearDown() { XCUIDevice.shared.orientation = .portrait }

    func testDirect() { walk(relay: false) }
    func testRelay() { walk(relay: true) }
    /** 特大字号一屏放不下，要能滑到最后一行。 */
    func testLargestType() {
        for (code, side) in [("zh", false), ("en", true)] {
            app.launchArguments = ["-demo", "clarity", "-water", "abyss", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
                + (side ? ["-side"] : []) + (code == "zh" ? Self.words : ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"])
            app.launch(); let line = item("live"); see(line); sleep(2)
            for _ in 0..<3 { app.swipeUp() }
            XCTAssertTrue(line.isHittable, line.label); XCTAssertLessThanOrEqual(line.frame.maxY, app.frame.maxY); XCTAssertLessThanOrEqual(line.frame.maxX, app.frame.maxX)
            print("联调：特大字号滑到底，看得见「\(line.label)」"); shot("menu-\(code)-max-end" + (side ? "-side" : ""))
        }
    }
    /** 4096 宽、几 MB 一张，连着来。 */
    func testLargeStills() {
        open(relay: true); let sent = { (s: [String: Any]) in (s["sent"] as? Int ?? 0, s["acked"] as? Int ?? 0, s["big"] as? Int ?? 0) }
        let from = sent(ctl("log")).0; ctl("big", ["n": "12"])
        until("十二张都确认了", 100) { let s = sent($0); return s.2 > 0 && s.0 >= from + 12 && s.1 >= s.0 }
        XCTAssertGreaterThan(sent(ctl("log")).2, 4 << 20)
        let end = sent(ctl("log")); print("联调：4096×2304，一张 \(String(format: "%.1f", Double(end.2) / 1_048_576)) MB，发了 \(end.0) 张，确认到第 \(end.1) 张")
        XCTAssertEqual(ctl("log")["connections"] as? Int ?? 0, connections, "没有断线"); XCTAssertEqual(ctl("log")["wrong"] as? [String], [])
    }
}
#endif

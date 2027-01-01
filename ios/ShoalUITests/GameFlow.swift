import XCTest

@MainActor final class GameFlow: PhoneCase {
    override func tearDown() { XCUIDevice.shared.orientation = .portrait }

    private func open(_ language: String, _ appearance: String) {
        app.launchArguments += ["-language", language, "-appearance", appearance, "-gameKeys", "NO", "-gameArrows", "NO"]
        pair()
        tap("screen")
        see(item("game"))
        XCTAssertEqual(item("game").label, language == "zh" ? "游戏键" : "Game keys")
        tap("game")
        see(item("direction.1"), 25)
    }

    private func inputs(_ log: [String: Any], _ kind: String) -> [[String: Any]] {
        (log["inputs"] as? [[String: Any]] ?? []).filter { $0["k"] as? String == kind }
    }

    func testPlay() {
        open("zh", "light")
        let w = item("direction.1")
        w.press(forDuration: 1.2)
        until("W 按下、续期、松开") {
            let hits = self.inputs($0, "press")
            return hits.count >= 3 && hits.allSatisfy { $0["code"] as? String == "KeyW" }
                && hits.dropLast().allSatisfy { $0["down"] as? Bool == true } && hits.last?["down"] as? Bool == false
        }
        item("direction.2").press(forDuration: 1.5)
        until("右上同时按下 W 和 D") {
            let hits = self.inputs($0, "press").suffix(4)
            return Set(hits.prefix(2).compactMap { $0["code"] as? String }) == ["KeyW", "KeyD"]
                && hits.prefix(2).allSatisfy { $0["down"] as? Bool == true }
                && hits.suffix(2).allSatisfy { $0["down"] as? Bool == false }
        }
        tap("arrows")
        w.tap()
        until("上箭头") { self.inputs($0, "press").last?["code"] as? String == "ArrowUp" }
        tap("wasd")
        func point(_ x: Double, _ y: Double) -> XCUICoordinate {
            app.coordinate(withNormalizedOffset: .init(dx: x, dy: y))
        }
        point(0.4, 0.53).tap()
        until("点击") { !self.inputs($0, "click").isEmpty }
        point(0.25, 0.55).press(forDuration: 0.05, thenDragTo: point(0.65, 0.55))
        until("移动") { !self.inputs($0, "point").isEmpty }
        tap("mode")
        sleep(1)
        point(0.5, 0.51).press(forDuration: 0.05, thenDragTo: point(0.5, 0.34))
        until("滚动") { !self.inputs($0, "scroll").isEmpty }
        app.pinch(withScale: 2.5, velocity: 3)
        tap("more")
        tap("还原到整屏")
        tap("keyboard")
        see(app.keyboards.firstMatch)
        XCTAssertFalse(w.exists)
        for letter in ["w", "a", "s", "d"] {
            let key = app.keys[letter]
            see(key)
            key.tap()
            until("逐字收到小写字母") { self.inputs($0, "text").last?["s"] as? String == letter }
        }
        XCTAssertEqual(inputs(ctl("log"), "text").compactMap { $0["s"] as? String }, ["w", "a", "s", "d"])
        tap("hidekeys")
        see(w)
        tap("game")
        XCTAssertTrue(w.waitForNonExistence(timeout: 5))
        tap("keyboard")
        see(app.keyboards.firstMatch)
        app.textViews["keyfield"].typeText("中文输入")
        until("恢复中文输入") { self.inputs($0, "text").compactMap { $0["s"] as? String }.joined().hasSuffix("中文输入") }
    }

    private func pictures(_ language: String, _ appearance: String) {
        open(language, appearance)
        for (angle, name) in [(UIDeviceOrientation.portrait, "竖屏"), (.landscapeLeft, "横屏")] {
            XCUIDevice.shared.orientation = angle
            sleep(2)
            see(item("direction.1"))
            XCTAssertTrue(item("Space").isHittable)
            ctl("shot", ["name": "\(language)-\(appearance)-\(name)"])
        }
    }
    func testChineseDay() { pictures("zh", "light") }
    func testChineseNight() { pictures("zh", "dark") }
    func testEnglishDay() { pictures("en", "light") }
    func testEnglishNight() { pictures("en", "dark") }
}

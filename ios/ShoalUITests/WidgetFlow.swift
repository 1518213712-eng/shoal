#if targetEnvironment(simulator)
import XCTest

extension PhoneCase {
    /** 主屏幕上摆着的那几个，中号的宽。 */
    private func placed(wide: Bool) -> XCUIElement? {
        board.descendants(matching: .any).matching(NSPredicate(format: "label IN {'群游', 'Shoal'} AND value IN {'小组件', 'Widget'}")).allElementsBoundByIndex.first { $0.isHittable && ($0.frame.width > 250) == wide && $0.frame.width > 120 }
    }
    /** 从系统的「添加小组件」里真的加上去。 */
    private func place(wide: Bool) {
        board.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.79)).press(forDuration: 2.2)
        let edit = board.buttons.matching(NSPredicate(format: "label IN {'编辑', 'Edit'}")).firstMatch; see(edit, 6); let zh = edit.label == "编辑"; edit.tap()
        let plus = board.buttons.matching(NSPredicate(format: "label IN {'添加小组件', 'Add Widget'}")).firstMatch; see(plus, 6); plus.tap()
        let search = board.searchFields.firstMatch; see(search, 10); search.tap(); search.typeText(zh ? "群游\n" : "Shoal\n"); sleep(2)
        let mine = board.descendants(matching: .any).matching(NSPredicate(format: "label IN {'群游', 'Shoal'}")).allElementsBoundByIndex.last { $0.isHittable }
        XCTAssertNotNil(mine); mine?.tap(); sleep(2)
        if wide { board.swipeLeft(); sleep(1) }
        board.buttons.matching(NSPredicate(format: "label CONTAINS '添加小组件' OR label CONTAINS 'Add Widget'")).allElementsBoundByIndex.last?.tap(); sleep(2)
        XCUIDevice.shared.press(.home); sleep(2)
    }
    /** 回到摆着小组件的那一页，没摆过就先摆上。 */
    func widget(wide: Bool) -> XCUIElement {
        XCUIDevice.shared.press(.home); sleep(1)
        for _ in 0..<3 { if let e = placed(wide: wide) { return e }; board.swipeLeft(); sleep(1) }
        XCUIDevice.shared.press(.home); sleep(1); place(wide: wide)
        for _ in 0..<3 { if let e = placed(wide: wide) { return e }; board.swipeLeft(); sleep(1) }
        XCTFail("没摆上"); return board
    }
}
#endif

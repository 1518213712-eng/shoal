// 批准前的几道核对，一条都不能少（规则照 phone/src/asks.ts）：
// 内容没露全先展开、刚露面的那一下不算、滑动中不算、按下和抬起之间内容变了不算、连续点不算、一张只答一次。
// 只管判断，不碰界面。
import Foundation

@MainActor final class AskGate {
    enum Button: Equatable {
        case allow, deny, more, choice([UInt8])
        static func pick(_ title: String) -> Self { .choice(Array(title.utf8)) }
    }
    enum Move: Equatable { case nothing, expand, fold, scrollOn, toggled, answer(ok: Bool, picks: [String]?) }
    /** 「允许」那个位置现在是什么意思。 */
    enum Face: Equatable { case choose, confirmPicked(Int), pickSome, onMac, answerOnMac, review, readOn, allow }

    /** 刚露面的这一会儿，手指多半是冲着别处去的。 */
    static let fresh = 460.0
    /** 展开和批准共用一个位置，连点两下不能一下看、一下批。 */
    static let review = 500.0
    static let still = 150.0, twice = 750.0, between = 850.0

    struct Card {
        var ask: Ask
        var open = false
        var shownAt: Double, openedAt = -1e9
        var picked = Set<[UInt8]>()
        /** 收着的时候有东西没露全；展开以后下面还有没看到的。都由界面量了告诉这里，没量过就当没看全。 */
        var clipped = true, below = true
        var answered = false
    }
    private struct Press { let id: String, ask: Ask, button: Button, face: Face, at: Double }

    private(set) var cards: [Card] = []
    private(set) var front: String?
    private let clock: Clock
    private var press: Press?
    private var movedAt = -1e9, moving = false, tappedAt = -1e9, answeredAt = -1e9

    init(clock: Clock) { self.clock = clock }

    func card(_ id: String) -> Card? { cards.first { $0.ask.id == id } }
    private func change(_ id: String, _ f: (inout Card) -> Void) { if let i = cards.firstIndex(where: { $0.ask.id == id }) { f(&cards[i]) } }

    struct Update { var fresh = false, first = false, gone = false }
    /** 电脑给的新列表。返回有没有新冒出来的、正看着的那条是不是自己没了。 */
    @discardableResult func update(_ asks: [Ask], live: Bool) -> Update {
        guard live else { press = nil; cards = []; front = nil; return Update() }
        let was = front, wasAt = cards.firstIndex { $0.ask.id == was }, old = cards
        var out = Update(first: cards.isEmpty)
        // 滑到一半卡片全没了，不会再有人来报「停了」：新的一叠从头算
        if cards.isEmpty { moving = false }
        cards = asks.map { ask in
            guard var c = old.first(where: { $0.ask.id == ask.id }) else { out.fresh = true; return Card(ask: ask, shownAt: clock.now) }
            if c.ask != ask {
                if press?.id == ask.id { press = nil }
                // 同一个编号换了内容：看过的不作数，从头再看
                c = Card(ask: ask, shownAt: clock.now)
            }
            return c
        }
        if let was, let gone = old.first(where: { $0.ask.id == was }), !gone.answered, !cards.contains(where: { $0.ask.id == was }) { out.gone = true }
        if let was, cards.contains(where: { $0.ask.id == was }) { return out }
        focus(cards.isEmpty ? nil : cards[min(max(0, wasAt ?? 0), cards.count - 1)].ask.id)
        return out
    }
    /** 换到哪一张了。刚换的这一下不算。 */
    func focus(_ id: String?) {
        guard id != front else { return }
        press = nil
        front = id
        if let id { change(id) { $0.shownAt = self.clock.now } }
    }
    /** 重新露面（转屏、键盘收起、面板关掉、从后台回来）。 */
    func reveal() {
        press = nil
        for i in cards.indices { cards[i].shownAt = clock.now }
    }
    func moved() {
        movedAt = clock.now
        if let press, ticks(press.id, press.button) { return }
        press = nil
    }
    /** 多选里勾一项只是记下，还要再点确认才算回答。列表刚停稳、位置轻轻一挪都照样算，不然小屏上滚一下再点会白点。 */
    private func ticks(_ id: String, _ button: Button) -> Bool {
        if case .choice = button { return card(id)?.ask.isMulti == true }
        return false
    }
    func scrolling(_ on: Bool) {
        guard on != moving else { return }
        moving = on
        moved()
        press = nil
    }
    func measured(_ id: String, clipped: Bool) { change(id) { $0.clipped = clipped } }
    func scrolled(_ id: String, below: Bool) { change(id) { $0.below = below } }

    func face(_ c: Card) -> Face {
        if c.ask.options != nil { return !c.open ? .choose : c.picked.isEmpty ? .pickSome : .confirmPicked(c.picked.count) }
        if c.ask.isQuestion { return .answerOnMac }
        if c.ask.onMacOnly { return .onMac }
        if !c.open { return c.clipped ? .review : .allow }
        return c.below ? .readOn : .allow
    }
    func enabled(_ c: Card, _ b: Button) -> Bool {
        guard b == .allow else { return true }
        return switch face(c) { case .pickSome, .onMac, .answerOnMac: false; default: true }
    }
    /** 单选题点选项就是回答，展开以后底下不用再摆按钮。 */
    func showsAllow(_ c: Card) -> Bool { !(c.ask.options != nil && c.open && !c.ask.isMulti) }
    func showsDeny(_ c: Card) -> Bool { !c.ask.isQuestion || (c.ask.options != nil && c.ask.isMulti && c.open) }

    private func settled(_ at: Double) -> Bool { !moving && at - movedAt > Self.still }

    func down(_ id: String, _ button: Button) {
        press = nil
        guard front == id, let c = card(id), ticks(id, button) ? !moving : settled(clock.now) else { return }
        press = Press(id: id, ask: c.ask, button: button, face: face(c), at: clock.now)
    }
    func cancel() { press = nil }

    /** 抬起来了。voice 是旁白或外接键盘点的，没有按下这一步，其余规矩一样。 */
    func up(_ id: String, _ button: Button, voice: Bool = false) -> Move {
        let p = press, now = clock.now
        press = nil
        guard front == id, let c = card(id), !c.answered else { return .nothing }
        let kind = face(c)
        if !voice || p != nil {
            // 按下到抬起之间换了内容，这一下是冲着上一条去的
            guard let p, p.id == id, p.ask == c.ask, p.button == button, p.face == kind else { return .nothing }
        }
        if button == .allow, kind == .readOn { tappedAt = now; return .scrollOn }
        if button == .more { tappedAt = now; return flip(id, !c.open) }
        if button == .allow, kind == .review || kind == .choose { tappedAt = now; return flip(id, true) }

        // 从按下算，长按到保护期结束也不能放行。连续补点时重新计时
        let start = p?.at ?? now, before = tappedAt
        let toggling = ticks(id, button)
        if !toggling { tappedAt = now }
        guard toggling ? !moving : settled(now), start - c.shownAt >= Self.fresh, start - c.openedAt >= Self.review, start - before >= Self.twice, start - answeredAt >= Self.between else { return .nothing }

        switch button {
        case let .choice(bytes):
            guard c.open, let choice = c.ask.options?.first(where: { $0.title.utf8.elementsEqual(bytes) }) else { return .nothing }
            if !c.ask.isMulti { return answer(id, true, [choice.title]) }
            change(id) { if !$0.picked.insert(bytes).inserted { $0.picked.remove(bytes) } }
            return .toggled
        case .deny: return showsDeny(c) ? answer(id, false, nil) : .nothing
        case .allow:
            switch kind {
            case .allow: return answer(id, true, nil)
            case .confirmPicked:
                // 按电脑给的次序回，不按点的次序
                return answer(id, true, c.ask.options?.map(\.title).filter { c.picked.contains(Array($0.utf8)) })
            default: return .nothing
            }
        case .more: return .nothing
        }
    }
    @discardableResult func flip(_ id: String, _ open: Bool) -> Move {
        guard let c = card(id), c.open != open else { return .nothing }
        change(id) { $0.open = open; $0.below = true; if open { $0.openedAt = self.clock.now } }
        return open ? .expand : .fold
    }
    private func answer(_ id: String, _ ok: Bool, _ picks: [String]?) -> Move {
        answeredAt = clock.now
        change(id) { $0.answered = true }
        return .answer(ok: ok, picks: picks)
    }
}

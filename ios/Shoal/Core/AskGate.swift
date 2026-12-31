// 批准前的几道核对，一条都不能少（规则照 phone/src/asks.ts）：
// 刚露面的那一下不算、滑动中不算、按下和抬起之间内容变了不算、连续点不算、一张只答一次。
// 只管判断，不碰界面。
import Foundation

@MainActor final class AskGate {
    enum Button: Equatable {
        case allow, deny, more, keep(String), choice([UInt8])
        static func pick(_ title: String) -> Self { .choice(Array(title.utf8)) }
    }
    enum Move: Equatable { case nothing, expand, fold, toggled, answer(ok: Bool, picks: [String]?) }
    /** 「允许」那个位置现在是什么意思。 */
    enum Face: Equatable { case choose, confirmPicked(Int), pickSome, onMac, answerOnMac, allow }

    /** 刚露面的这一会儿，手指多半是冲着别处去的。 */
    static let fresh = 320.0
    /** 展开时按钮可能移动，挡住连点。 */
    static let review = 300.0
    static let still = 120.0

    // 一张卡只认这一份发送记录。收起、切页、切后台只移除视图。
    final class Delivery {
        enum Retry { case notSent, unknown, notSaved }
        var retry: Retry?
        var failed: Bool { retry != nil }
        var ask: Ask
        var sentAt = -1e9
        var answered = false, allowed = false
        init(_ ask: Ask) { self.ask = ask }
        func record(_ ok: Bool, at: Double, sent: Bool) {
            allowed = ok; sentAt = at; answered = sent; retry = sent ? nil : .notSent
        }
        func fail(_ reason: Retry = .notSent) { answered = false; retry = reason }
    }
    private var deliveries = [String:Delivery]()
    func delivery(_ ask: Ask) -> Delivery {
        if let d = deliveries[ask.id], d.ask.sameContent(as:ask) {
            if ask.busy == true {
                d.answered = false
                d.retry = nil
            } else if d.ask.busy == true { d.fail(.notSaved) }
            d.ask = ask
            return d
        }
        let d = Delivery(ask)
        deliveries[ask.id] = d
        return d
    }
    private var resuming = false
    func awaitRefresh() { resuming = true }
    func received(_ asks: [Ask]) {
        deliveries = deliveries.filter { id,_ in asks.contains { $0.id == id } }
        for ask in asks where ask.busy == true || deliveries[ask.id] != nil {
            let d = delivery(ask)
            if resuming && (d.answered || d.retry == .unknown) { d.fail() }
        }
        resuming = false
    }
    struct Card {
        var ask: Ask
        var open = false
        var shownAt: Double, openedAt = -1e9
        var picked = Set<[UInt8]>()
        /** 收着的时候有东西没露全；展开以后下面还有没看到的。都由界面量了告诉这里，没量过就当没看全。 */
        var clipped = true, below = true
        let delivery: Delivery
        var answered: Bool { delivery.answered }
        var failed: Bool { delivery.failed }
        var allowed: Bool { delivery.allowed }
        var sentAt: Double { delivery.sentAt }
        var keep: String?
        var number = 0
        var preview = ""
    }
    private struct Press { let id: String, ask: Ask, button: Button, face: Face, at: Double }

    private(set) var cards: [Card] = []
    private(set) var front: String?
    private let clock: Clock
    private var press: Press?
    private var movedAt = -1e9, moving = false, tappedAt = -1e9

    init(clock: Clock) { self.clock = clock }

    func card(_ id: String) -> Card? { cards.first { $0.ask.id == id } }
    private func change(_ id: String, _ f: (inout Card) -> Void) { if let i = cards.firstIndex(where: { $0.ask.id == id }) { f(&cards[i]) } }

    private var expandedTalks = Set<String>()
    func prefersExpanded(_ ask: Ask) -> Bool {
        !ask.isQuestion && !ask.onMacOnly && expandedTalks.contains(ask.talk ?? "")
    }
    private var previous: [String:(Int,String)] = [:]
    // 切页再看同一条沿用原编号和预览。发送状态只随电脑发来的名单变化。
    private var paused: [String:Card] = [:]
    func retain(_ asks:[Ask]) {
        for c in cards { paused[c.ask.id] = c }
        if !resuming { paused = paused.filter { _,c in asks.contains { $0.sameContent(as:c.ask) } } }
    }
    private func make(_ ask: Ask) -> Card {
        var c = Card(ask:ask,shownAt:clock.now,delivery:delivery(ask))
        if let prior = paused[ask.id], prior.ask.sameContent(as:ask) {
            c.number = prior.number; c.preview = prior.preview; c.open = prior.open
            return c
        }
        let key = ask.talk ?? ""
        let (number,last) = previous[key] ?? (0,"")
        c.number = number+1
        let common = zip(last,ask.title).prefix { $0 == $1 }.count
        c.preview = common > 24 && last != ask.title && !ask.title.contains(where: \.isNewline) ? "…" + ask.title.dropFirst(common-10) : ask.title
        if previous.count > 64, let stale = previous.keys.first { previous.removeValue(forKey:stale) }
        previous[key] = (c.number,ask.title)
        return c
    }
    #if DEBUG && targetEnvironment(simulator)
    func demoState(_ id:String, _ state:String) {
        if state == "sending" { card(id)?.delivery.record(true,at:clock.now,sent:true) }
        if state == "failed" { card(id)?.delivery.fail() }
    }
    #endif
    func timeout(_ id: String, sentAt: Double) {
        guard let d = deliveries[id], d.answered, d.sentAt == sentAt else { return }
        d.fail(.unknown)
    }
    func ready(_ c: Card) -> Bool {
        clock.now - c.shownAt >= Self.fresh && clock.now - c.openedAt >= Self.review && clock.now - tappedAt >= Self.review
    }
    struct Update { var fresh = false, first = false, gone = false }
    /** 电脑给的新列表。返回有没有新冒出来的、正看着的那条是不是自己没了。 */
    @discardableResult func update(_ asks: [Ask], live: Bool) -> Update {
        guard live else { press = nil; cards = []; front = nil; return Update() }
        let was = front, wasAt = cards.firstIndex { $0.ask.id == was }, old = cards
        var out = Update(first: cards.isEmpty)
        // 滑到一半卡片全没了，不会再有人来报「停了」：新的一叠从头算
        if cards.isEmpty { moving = false }
        cards = asks.map { ask in
            guard var c = old.first(where: { $0.ask.id == ask.id }) else { out.fresh = true; return make(ask) }
            if c.ask != ask {
                if press?.id == ask.id { press = nil }
                if c.ask.sameContent(as:ask) {
                    c.ask = ask
                    c.keep = nil
                } else {
                    // 同一个编号换了内容：看过的不作数，从头再看
                    c = make(ask)
                }
            }
            return c
        }
        if let was, let gone = old.first(where: { $0.ask.id == was }), !gone.answered, gone.ask.busy != true, !cards.contains(where: { $0.ask.id == was }) { out.gone = true }
        if let was, cards.contains(where: { $0.ask.id == was }) { return out }
        focus(cards.isEmpty ? nil : cards[min(max(0, wasAt ?? 0), cards.count - 1)].ask.id)
        return out
    }
    /** 换到哪一张了。刚换的这一下不算。 */
    func focus(_ id: String?) {
        guard id != front else { return }
        press = nil
        front = id
        tappedAt = -1e9; moving = false
        if let id { change(id) { $0.shownAt = self.clock.now } }
    }
    /** 重新露面（转屏、键盘收起、面板关掉、从后台回来）。 */
    func reveal() {
        press = nil
        moving = false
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
    func measured(_ id: String, clipped: Bool) {
        guard let c = card(id) else { return }
        if c.clipped != clipped { press = nil }
        let reveal = clipped && prefersExpanded(c.ask)
        change(id) { $0.clipped = clipped; if reveal { $0.open = true } }
    }
    func scrolled(_ id: String, below: Bool) { change(id) { $0.below = below } }

    func face(_ c: Card) -> Face {
        if c.ask.options != nil { return !c.open ? .choose : c.picked.isEmpty ? .pickSome : .confirmPicked(c.picked.count) }
        if c.ask.isQuestion { return .answerOnMac }
        if c.ask.onMacOnly { return .onMac }
        return .allow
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
        if button == .more { tappedAt = now; return flip(id, !c.open) }
        guard c.ask.busy != true else { return .nothing }
        if button == .allow, kind == .choose { tappedAt = now; return flip(id, true) }

        // 从按下算，保护期内补点不延长等待。
        let start = p?.at ?? now, before = tappedAt
        let toggling = ticks(id, button)

        guard toggling ? !moving : settled(now), start - c.shownAt >= Self.fresh, start - c.openedAt >= Self.review, start - before >= Self.review else { return .nothing }

        change(id) { $0.keep = nil }
        switch button {
        case let .keep(scope):
            guard kind == .allow, c.ask.area != nil, !c.ask.isQuestion, ["talk","always"].contains(scope) else { return .nothing }
            change(id) { $0.keep = scope }
            return .answer(ok:true,picks:nil)
        case let .choice(bytes):
            guard c.open, let choice = c.ask.options?.first(where: { $0.title.utf8.elementsEqual(bytes) }) else { return .nothing }
            if !c.ask.isMulti { return .answer(ok:true,picks:[choice.title]) }
            change(id) { if !$0.picked.insert(bytes).inserted { $0.picked.remove(bytes) } }
            return .toggled
        case .deny: return showsDeny(c) ? .answer(ok:false,picks:nil) : .nothing
        case .allow:
            switch kind {
            case .allow: return .answer(ok:true,picks:nil)
            case .confirmPicked:
                // 按电脑给的次序回，不按点的次序
                return .answer(ok:true,picks:c.ask.options?.map(\.title).filter { c.picked.contains(Array($0.utf8)) })
            default: return .nothing
            }
        case .more: return .nothing
        }
    }
    @discardableResult func flip(_ id: String, _ open: Bool) -> Move {
        guard let c = card(id), c.open != open else { return .nothing }
        press = nil
        if let talk = c.ask.talk, !c.ask.isQuestion && !c.ask.onMacOnly {
            if open { expandedTalks.insert(talk) } else { expandedTalks.remove(talk) }
        }
        change(id) { $0.open = open; $0.below = true; $0.openedAt = self.clock.now }
        return open ? .expand : .fold
    }
}

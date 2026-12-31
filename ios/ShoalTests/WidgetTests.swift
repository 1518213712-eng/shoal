import XCTest
@testable import Shoal

@MainActor final class WidgetTests: XCTestCase {
    private var folder: URL!
    private var file: URL { folder.appending(path: "glance.json") }
    private var box: UserDefaults!
    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        box = UserDefaults(suiteName: "widget-tests"); box.removePersistentDomain(forName: "widget-tests")
    }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }
    private func glance(_ work: Int, at: Date = Date(timeIntervalSince1970: 1_000_000)) -> Glance {
        Glance(mac: "Mac", work: work, ask: 0, rows: [.init(id: "a", face: "claude", name: "Claude", title: "T", since: 1)], talk: nil, water: "abyss", night: nil, lang: "zh", at: at)
    }
    private func profile(_ groups: [String]) throws -> Data {
        let plist = try PropertyListSerialization.data(fromPropertyList: ["Entitlements": ["com.apple.security.application-groups": groups]], format: .xml, options: 0)
        return Data([0x30, 0x82, 0, 1]) + plist + Data([0xff, 0, 0x31])
    }

    // MARK: 找共用的文件夹

    func testWidgetWaitingLabels() {
        var g = glance(1)
        g.ask = 1
        g.question = false
        XCTAssertEqual(g.waiting(en:false),"条等你确认")
        g.question = true
        XCTAssertEqual(g.waiting(en:false),"条等你回答")
    }

    func testBackgroundSummaryKeepsQuestionAndSkipsBusy() {
        let a = Ask(id:"a",who:"x",title:"",talk:"a",question:true,notice:"one")
        let b = Ask(id:"b",who:"x",title:"",talk:"b",question:true,notice:"two")
        let busy = Ask(id:"c",who:"x",title:"",talk:"c",notice:"saving",busy:true)
        var cards = WidgetAsks([busy,a,b])
        cards.received(DeskCall(id:"two",kind:"ask",title:"",talk:"b"))
        cards.reconcile(["b","a","c"])
        let (count, first) = WidgetAsks.summary(cards)
        XCTAssertEqual(count,2)
        XCTAssertEqual(first?.question,true)
        XCTAssertEqual(first?.notice,"one")
        cards.reconcile(["b","c"])
        XCTAssertEqual(WidgetAsks.summary(cards).first?.notice,"two")
        cards.reconcile(["c"])
        XCTAssertEqual(WidgetAsks.summary(cards).first?.busy,true)
        cards.reconcile([])
        XCTAssertEqual(WidgetAsks.summary(cards).count,0)
    }

    func testBackgroundNoticeAfterDeskSummary() {
        for body in ["1 条等你回答","1 question to answer","1 条等你确认"] {
            var cards = WidgetAsks()
            cards.reconcile(["a"])
            let note = DeskCall(id:"one",kind:"ask",title:"",body:body,talk:"a")
            cards.received(note)
            cards.received(note)
            cards.reconcile(["a"])
            let (count, first) = WidgetAsks.summary(cards)
            XCTAssertEqual(count,1)
            XCTAssertEqual(first?.notice,"one")
            XCTAssertEqual(first?.question,body != "1 条等你确认")
        }
    }

    func testGroupsComeFromBothSides() throws {
        let app = folder.appending(path: "Shoal.app"), widget = app.appending(path: "PlugIns/ShoalWidget.appex")
        try FileManager.default.createDirectory(at: widget, withIntermediateDirectories: true)
        XCTAssertEqual(Common.bundles(app)?.widget.lastPathComponent, "ShoalWidget.appex")
        XCTAssertEqual(Common.bundles(widget)?.app.lastPathComponent, "Shoal.app")
        XCTAssertEqual(Common.groups(app), [])
        // 签名工具改过名字的在前，描述文件里的在后
        try (["ALTAppGroups": ["group.shoal.TEAM"]] as NSDictionary).write(to: app.appending(path: "Info.plist"))
        try profile(["group.z", "group.shoal.TEAM"]).write(to: app.appending(path: "embedded.mobileprovision"))
        try profile(["group.other", "group.z", "group.shoal.TEAM"]).write(to: widget.appending(path: "embedded.mobileprovision"))
        XCTAssertEqual(Common.groups(app), ["group.shoal.TEAM", "group.z", "group.shoal.TEAM"])
        XCTAssertEqual(Common.shared(Common.groups(app), Common.groups(widget)), ["group.shoal.TEAM", "group.z"])
        // 只有一边有的不算
        XCTAssertEqual(Common.shared(["group.a"], ["group.b"]), [])
        XCTAssertEqual(Common.profile(Data("不是描述文件".utf8)), [])
        XCTAssertEqual(Common.profile(Data("<?xml </plist>".utf8)), [])
        try FileManager.default.removeItem(at: app.appending(path: "PlugIns"))
        XCTAssertNil(Common.bundles(app), "去掉小组件的那份包")
    }

    // MARK: 什么时候写

    func testOrdinaryChangesWaitFiveMinutes() {
        let clock = FakeClock(); var reloads = 0, work = 0, last = -Double.infinity, gap = Double.infinity
        let feed = Feed(clock: clock, file: file, box: box) { reloads += 1; gap = min(gap, clock.now - last); last = clock.now }
        feed.read = { ("o", self.glance(work, at: Date(timeIntervalSince1970: clock.now / 1000))) }
        // 开在前面时怎么变都不写
        for _ in 0..<50 { work += 1; feed.touched(); clock.pass(1000) }
        XCTAssertEqual(feed.writes, 0)
        feed.leave(); XCTAssertEqual(feed.writes, 1); XCTAssertEqual(Glance.load(file)?.work, 50)
        // 一小时里每 5 秒变一次
        for _ in 0..<720 { work += 1; feed.touched(); clock.pass(5000) }
        XCTAssertEqual(feed.writes, reloads); XCTAssertLessThanOrEqual(feed.writes, 13); XCTAssertGreaterThanOrEqual(gap, 300_000)
        clock.pass(300_000); XCTAssertEqual(Glance.load(file)?.work, work, "最后那次变化不能丢")
        print("联调：后台一小时变 720 次，写 \(feed.writes) 次，刷新 \(reloads) 次，最短隔 \(Int(gap / 1000)) 秒")
    }
    func testNothingChangedDoesNotRefresh() {
        let clock = FakeClock(); var reloads = 0, known = true
        let feed = Feed(clock: clock, file: file, box: box) { reloads += 1 }
        feed.read = { known ? ("o", self.glance(1, at: Date(timeIntervalSince1970: clock.now / 1000))) : nil }
        feed.leave()
        for _ in 0..<240 { feed.touched(); clock.pass(1000) }
        XCTAssertEqual(reloads, 1)
        clock.pass(60 * 60_000); XCTAssertEqual(reloads, 1)
        // 连不上了就不再说它是新的
        known = false; let at = Glance.load(file)?.at
        clock.pass(3 * 60 * 60_000); XCTAssertEqual(Glance.load(file)?.at, at); XCTAssertEqual(reloads, 1)
        feed.back(); clock.pass(3 * 60 * 60_000); XCTAssertEqual(reloads, 1)
    }
    func testApprovalAndCompletionSkipDelay() {
        let clock = FakeClock()
        let feed = Feed(clock: clock, file: file, box: box) {}
        var now = glance(2)
        feed.read = { ("o", now) }
        feed.leave()
        now.ask = 1; feed.touched()
        XCTAssertEqual(Glance.load(file)?.ask, 1)
        now.work = 1; feed.touched()
        XCTAssertEqual(Glance.load(file)?.work, 1)
        now.at = .now; feed.touched()
        XCTAssertEqual(feed.writes, 3)
        XCTAssertEqual(clock.waiting, 0)
    }

    func testWidgetKeepsQuestionWhenLeaving() {
        let feed = Feed(clock:FakeClock(), file:file, box:box) {}
        var now = glance(1)
        now.ask = 1
        now.question = true
        var localHide = false
        feed.read = { localHide ? nil : ("o",now) }
        feed.touched()
        localHide = true
        feed.leave()
        XCTAssertEqual(Glance.load(file)?.question,true)
        localHide = false
        now.question = false
        feed.touched()
        XCTAssertEqual(Glance.load(file)?.question,false)
    }

    func testRemovedMacLeavesNothing() {
        let feed = Feed(clock: FakeClock(), file: file, box: box) {}
        var kept = true
        feed.read = { kept ? ("o", self.glance(1)) : nil }; feed.keeps = { _ in kept }
        feed.touched(); feed.leave(); XCTAssertNotNil(Glance.load(file))
        feed.back(); kept = false; feed.touched(); XCTAssertNil(Glance.load(file))
    }
    func testNoSharedFolderIsQuiet() {
        let feed = Feed(clock: FakeClock(), file: nil, box: box) { XCTFail("没地方写就不该刷新") }
        feed.read = { ("o", self.glance(1)) }
        feed.touched(); feed.leave(); feed.back(); XCTAssertEqual(feed.writes, 0)
    }

    // MARK: 旧了怎么说

    func testAgeIsHonest() {
        let g = glance(2), list = Moment.plan(g, from: g.at)
        func age(_ minutes: Double) -> Moment.Age { list.last { $0.date <= g.at.addingTimeInterval(minutes * 60) }!.age }
        XCTAssertEqual(age(4.9), .fresh); XCTAssertEqual(age(5), .minutes(5)); XCTAssertEqual(age(59.5), .minutes(50)); XCTAssertEqual(age(60), .old); XCTAssertEqual(age(6000), .old)
        XCTAssertEqual(list.map(\.date), list.map(\.date).sorted())
        // 隔了很久才排的，头一条就是旧的
        XCTAssertEqual(Moment.plan(g, from: g.at.addingTimeInterval(7200)).first?.age, .old)
        var tide = g; tide.water = "tide"
        XCTAssertGreaterThan(Moment.plan(tide, from: g.at).count, list.count)
    }
    func testProcessingGlance() throws {
        let old = Glance(mac:"Mac",work:0,ask:1,rows:[],talk:"t1",notice:"n",water:nil,night:nil,lang:"zh",at:Date())
        var data = try XCTUnwrap(JSONSerialization.jsonObject(with:JSONEncoder().encode(old)) as? [String:Any])
        data["busy"] = true
        let busy = try JSONDecoder().decode(Glance.self,from:JSONSerialization.data(withJSONObject:data))
        XCTAssertFalse(old.same(busy))
        XCTAssertEqual(busy.waiting(en:false),"条正在处理")
        XCTAssertEqual(busy.approvalURL,old.approvalURL)
    }
    @MainActor func testLockScreenApproval() throws {
        let route = Launch()
        let g = Glance(mac:"Mac",work:0,ask:1,rows:[],talk:"t1",notice:"second",water:nil,night:nil,lang:"zh",at:Date())
        route.open(try XCTUnwrap(g.approvalURL))
        XCTAssertEqual(route.pending,.notice(kind:"ask",talk:"t1",origin:nil))
        XCTAssertEqual(route.noticeID,"second")
        route.open(try XCTUnwrap(URL(string:"shoal://talk?id=t1&ask=1")))
        XCTAssertNil(route.noticeID)
    }
    func testLinks() {
        XCTAssertEqual(Destination(url: URL(string: "shoal://talk?id=t-1&ask=1")!), .notice(kind: "ask", talk: "t-1", origin: nil))
        XCTAssertEqual(Destination(url: URL(string: "shoal://talk?id=t-1")!), .notice(kind: "work", talk: "t-1", origin: nil))
        XCTAssertNil(Destination(url: URL(string: "shoal://talk")!)); XCTAssertNil(Destination(url: URL(string: "https://talk?id=1")!))
    }
}

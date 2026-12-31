import XCTest
import CryptoKit
@testable import Shoal

@MainActor final class DeskTests: XCTestCase {
    func testQuotaRefresh() async throws {
        let a = Desktop.Member(id:"a", name:"A", face:"a", ready:true, models:[])
        var api = Desktop.Member(id:"b", name:"B", face:"b", ready:true, models:[])
        api.kind = "api"
        var busy = Desktop.Member(id:"busy", name:"C", face:"c", ready:true, models:[])
        busy.refreshing = true
        let hidden = Desktop.Member(id:"hidden", name:"D", face:"d", ready:false, state:"missing", models:[])
        let rows = QuotaBoard([a,api,busy,hidden,a]).rows
        let batch = QuotaRefresh()
        var sent = [[String:String]]()
        await batch.run(rows) { arg in
            XCTAssertTrue(batch.busy(rows))
            await batch.run(rows) { _ in XCTFail("重复刷新") }
            sent.append(try JSONDecoder().decode([String:String].self, from: JSONEncoder().encode(arg)))
            if arg.id == a.id { throw CancellationError() }
        }
        XCTAssertEqual(sent,[["id":"a"],["id":"b"]])
        XCTAssertFalse(batch.failed)
        XCTAssertFalse(batch.busy(rows))
        api.refreshing = true
        XCTAssertTrue(batch.busy([a,api]))
        batch.sync(rows)
        XCTAssertFalse(batch.busy([a,api]))
        await batch.run(rows) { _ in throw CancellationError() }
        XCTAssertTrue(batch.failed)
        let skipped = QuotaRefresh()
        await skipped.run([busy]) { _ in XCTFail("应跳过正在刷新的成员") }
        XCTAssertFalse(skipped.failed)
    }
    func testQuotaFormats() throws {
        let cal = Calendar.current
        let now = try XCTUnwrap(cal.date(from:.init(year:2026,month:12,day:30,hour:9)))
        let times = try [0,1,2,7,9].map { day in
            quotaTime(try XCTUnwrap(cal.date(byAdding:.day,value:day,to:now)).timeIntervalSince1970*1000,now:now)
        }
        XCTAssertEqual(times, Language.shared.code == "en" ? ["09:00","tomorrow at 09:00","Fri 09:00","Jan 6","Jan 8"] : ["09:00","明天 09:00","周五 09:00","1月6日","1月8日"])
        XCTAssertFalse(staleReading(1, latest:1800000))
        XCTAssertTrue(staleReading(1, latest:1800001))
        XCTAssertEqual(tokenCount(13000,en:true),"13K")
        XCTAssertEqual(tokenCount(240000000,en:true),"240M")
        if Language.shared.code != "en" {
            XCTAssertEqual(tokenCount(13000),"1.3 万")
            XCTAssertEqual(tokenCount(240000000),"2.4 亿")
        }
    }
    func testSearchExcerpt() {
        let hit = SearchExcerpt("## 标题\n| --- |\n```js\n" + String(repeating:"正文", count:80) + "**Codex**\n```","codex")
        XCTAssertEqual(hit.match,"Codex")
        XCTAssertLessThan(hit.before.count,8)
        XCTAssertFalse(hit.plain.contains("|"))
        XCTAssertFalse(hit.plain.contains("js"))
        XCTAssertEqual(SearchExcerpt("**标题**","标题").plain,"标题")
    }
    func testQuotaReadings() throws {
        let old = try JSONDecoder().decode(Desktop.self, from: Data(#"{"mac":{"name":"","os":"","app":""},"lang":"zh","night":true,"projects":[],"talks":[],"members":[{"id":"a","face":"openai","ready":true,"name":"Codex","models":[]}]}"#.utf8))
        XCTAssertNil(old.quota)
        var m = try XCTUnwrap(old.members.first)
        XCTAssertEqual(m.quotaValue, "—")
        XCTAssertFalse(m.quotaSpeech.contains("0%"))
        m.wins = [.init(name:.five,left:88), .init(name:.week,left:12,reset:123456789,guess:true)]
        XCTAssertTrue(m.quotaSpeech.contains("12%"))
        XCTAssertTrue(m.quotaSpeech.contains(Language.shared.code == "en" ? "Expected" : "预计"))
        let zero = Desktop.Member(id:"b", name:"Claude", face:"claude", ready:true, wins:[.init(name:.day,left:0)], models:[])
        let off = Desktop.Member(id:"c",name:"Grok",face:"xai",ready:false,models:[])
        let board = QuotaBoard([off,m,zero])
        XCTAssertEqual(board.subs.map { $0.id }, ["b","a","c"])
        XCTAssertTrue(board.summary.contains(Language.shared.code == "en" ? "used up" : "用完了"))
        XCTAssertFalse(quotaPercent(0.01) == "0%")
    }
    func testSendIDNegotiation() throws {
        let link = DeskLink(clock: FakeClock())
        link.send = { _ in true }
        var attempts = SendAttempts()
        var request = message()
        for flag: Bool? in [true, nil, true, false] {
            link.start([.desk], language: "zh")
            XCTAssertFalse(link.supportsSendID)
            var desk: JSON = ["mac": ["name":"test", "os":"mac", "app":"test"], "lang":"zh",
                              "night":false, "projects":[], "talks":[], "members":[]]
            desk["sendId"] = flag
            link.receive(Data(encode(["t":"back", "n":1, "ok":true, "data":desk])))
            XCTAssertTrue(link.opened)
            attempts.prepare(&request, supported: link.supportsSendID)
            let wire = try object(JSONEncoder().encode(request))
            XCTAssertEqual(wire.keys.contains("sid"), flag == true)
            link.disconnect()
        }
    }

    private func message(_ text: String = "hello", boss: String = "a", talk: String = "t") -> TalkSend {
        TalkSend(project:"p", to:.same, talk:talk, mode:.solo, boss:boss, model:"m",
                 effort:.medium, perm:.ask, text:text)
    }

    func testSendIDRetryAndCompletion() throws {
        var attempts = SendAttempts()
        func send(_ input: TalkSend) throws -> String {
            var request = input
            attempts.prepare(&request, supported:true)
            return try XCTUnwrap(request.sid)
        }
        let original = try send(message())
        XCTAssertNotNil(original.range(of:"^[A-Za-z0-9_-]{16,64}$", options:.regularExpression))
        XCTAssertEqual(try send(message()), original)
        let data = try JSONEncoder().encode(Place(attempts:attempts))
        attempts = try XCTUnwrap(JSONDecoder().decode(Place.self, from:data).attempts)
        XCTAssertEqual(try send(message()), original)
        XCTAssertNotEqual(try send(message(talk:"other")), original)
        let edited = try send(message("edited"))
        XCTAssertNotEqual(edited, original)
        var file = message("edited")
        file.files = ["file"]
        let attached = try send(file)
        XCTAssertNotEqual(attached, edited)
        var changed = message("edited", boss:"b")
        changed.files = file.files
        let redirected = try send(changed)
        XCTAssertNotEqual(redirected, attached)
        attempts.clear(changed.talk)
        XCTAssertNotEqual(try send(changed), redirected)
    }

    func testPathName() {
        XCTAssertEqual(pathName("/tmp/a/up/0f8fad5b-d9cb-469f-a165-70867728950e-IMG 2041.jpeg"), "IMG 2041.jpeg")
        XCTAssertEqual(pathName("/tmp/a/notes.md"), "notes.md")
        XCTAssertEqual(pathName("src/home/WeekCard.tsx"), "src/home/WeekCard.tsx")
    }
    private func object(_ data: Data) throws -> JSON {
        try XCTUnwrap(JSONSerialization.jsonObject(with:data) as? JSON)
    }
    private func oracle(_ link: DeskLink, long: Bool = false) throws {
        let names = try XCTUnwrap(ask(["op":"desk-reset","long":long])["methods"] as? [String])
        XCTAssertTrue(names.contains(Methods.jobs.name))
        link.send = { [weak link] data in
            do {
                let m = try self.object(data)
                XCTAssertTrue(names.contains(m["do"] as? String ?? ""))
                XCTAssertEqual(try ask(["op":"check","what":"phone","value":m])["ok"] as? Bool,true)
                let reply = try ask(["op":"desk","msg":m])
                link?.receive(Data(encode(reply)))
                return true
            } catch { XCTFail("oracle"); return false }
        }
        link.start(Set(Capability.allCases),language:"en")
    }
    /** 点提醒或小组件冷启动：人已经去了那段，「打开电脑」的回执才到，不能又翻回原来那段。 */
    func testTappedThreadSurvivesTheOpeningReply() throws {
        let link = DeskLink(clock:FakeClock())
        try oracle(link)
        let own = link.send
        var held = [Data](), asked = [String]()
        link.send = { held.append($0); if let m = try? JSONSerialization.jsonObject(with:$0) as? JSON, let id = (m["arg"] as? JSON)?["id"] as? String { asked.append(id) }; return true }
        XCTAssertEqual(link.recent.thread,"a")
        link.open("zh"); link.page("b")
        XCTAssertEqual(asked,["b"])
        _ = own(held[0])
        XCTAssertEqual(asked,["b","b"],"回执到了，该接着要人点的那段")
        link.page("a",older:true)
        XCTAssertEqual(asked,["b","b"],"还没到那段，不翻旧的")
    }
    func testCourseAndOldRows() throws {
        let row: JSON = ["id":"j","who":"a","face":"claude","name":"A","title":"X","state":"work"]
        let old = try JSONDecoder().decode(DeskTalk.Work.self,from:Data(encode(row)))
        XCTAssertNil(old.from); XCTAssertNil(old.trail)
        var rich = row
        rich["from"] = 1000; rich["to"] = 2500
        rich["trail"] = ["every":1,"k":1,"n":"90","at":1]
        rich["now"] = "x"; rich["effort"] = "high"
        let work = try JSONDecoder().decode(DeskTalk.Work.self,from:Data(encode(rich)))
        XCTAssertEqual(work.trail?.n,"90"); XCTAssertEqual(work.from,1000)
        XCTAssertEqual(work.to,2500); XCTAssertEqual(work.now,"x"); XCTAssertEqual(work.effort,.high)
    }
    func testRestoreKeepsPushesWhileWaiting() throws {
        let link = DeskLink(clock: FakeClock())
        try oracle(link)
        var calls = [Data]()
        link.send = { calls.append($0); return true }
        link.page("a", restoring: true)
        let n = try XCTUnwrap(try object(calls[0])["n"])
        func push(_ p: JSON) { link.receive(Data(encode(["t":"push","p":p]))) }
        for id in ["41","43"] {
            push(["t":"item","thread":"a","item":["id":id,"t":"say","at":1,"text":"new"]])
        }
        push(["t":"item-gone","thread":"a","id":"42"])
        let rows: [JSON] = ["40","41","42"].map { ["id":$0,"t":"say","at":1,"text":"old"] }
        let page: JSON = ["items":rows,"more":true]
        link.receive(Data(encode(["t":"back","n":n,"ok":true,"data":page])))
        XCTAssertEqual(link.recent.items.suffix(3).map(\.id), ["40","41","43"])
        XCTAssertEqual(link.recent.items.suffix(2).compactMap(\.text), ["new","new"])
    }

    func testRestoreMovesHistoryItemToTail() throws {
        let link = DeskLink(clock: FakeClock())
        try oracle(link)
        link.page("a", older: true)
        let ids = (4...42).map(String.init) + ["0"]
        let rows: [JSON] = ids.map { ["id":$0,"t":"say","at":1,"text":"new"] }
        link.send = { [weak link] bytes in
            guard let call = try? JSONSerialization.jsonObject(with: bytes) as? JSON,
                  let n = call["n"] else { return false }
            let page: JSON = ["items":rows,"more":true]
            link?.receive(Data(encode(["t":"back","n":n,"ok":true,"data":page])))
            return true
        }
        link.page("a", restoring: true)
        XCTAssertEqual(link.recent.items.map(\.id), ["1","2","3"] + ids)
        XCTAssertEqual(link.recent.items.last?.text, "new")
        XCTAssertEqual(link.recent.cursor, "1")
        XCTAssertFalse(link.recent.more)
    }
    func testLongThreadWhileStreaming() throws {
        let link = DeskLink(clock: FakeClock())
        try oracle(link, long: true)
        for page in 1...11 {
            if page > 1 { link.page("a", older: true) }
            let pushes = try XCTUnwrap(ask(["op":"drain"])["list"] as? [JSON])
            for m in pushes { link.receive(Data(encode(m))) }
            let recent = link.recent
            XCTAssertEqual(recent.items.map(\.id), (max(0, 403 - page * 40)..<403).map(String.init))
            XCTAssertEqual(recent.items.last?.text, "🐟" + String(repeating: "x", count: page))
            XCTAssertEqual(recent.more, page < 11)
        }
    }
    func testSessionPagesPushAndUpload() async throws {
        let clock = FakeClock(), link = DeskLink(clock:clock)
        try oracle(link)
        XCTAssertNil(link.lastError)
        XCTAssertEqual(link.recent.desk?.talks.first?.id,"a")
        XCTAssertEqual(link.recent.items.count,40)
        XCTAssertTrue(link.recent.more)
        link.page("a",older:true)
        XCTAssertEqual(link.recent.items.count,43)
        XCTAssertFalse(link.recent.more)
        let list = try XCTUnwrap(ask(["op":"push","p":["t":"add","thread":"a","id":"42","from":2,"text":"x"]])["list"] as? [JSON])
        XCTAssertEqual(list.count,1)
        for m in list { link.receive(Data(encode(m))); link.receive(Data(encode(m))) }
        XCTAssertEqual(link.recent.items.last?.text?.utf16.count,3)
        let bytes = Data(repeating:255,count:400000), file = try staging("file.bin")
        defer { unstage(file) }
        try bytes.write(to:file)
        let path = try await ParcelStream(link).send(file)
        XCTAssertTrue(try Data(contentsOf:URL(fileURLWithPath:path)) == bytes)
    }
    func testNumberTimeoutDisconnectAndLock() throws {
        let clock = FakeClock(), link = DeskLink(clock:clock)
        var sent = [JSON](), failures = [DeskError]()
        link.send = { sent.append(try! self.object($0)); return true }
        link.start([.desk,.power],language:"zh")
        link.open("en")
        XCTAssertEqual(sent.compactMap { $0["n"] as? Int },[1,2])
        XCTAssertEqual((sent.last?["arg"] as? JSON)?["lang"] as? String,"en")
        for t in [10.0,100,200] {
            link.request(Methods.power,Empty(),timeout:t) { if case .failure(let e) = $0 { failures.append(e as! DeskError) } }
        }
        clock.pass(11); link.disconnect(); clock.pass(20000)
        XCTAssertEqual(failures,[.timeout,.disconnected,.disconnected])
        link.start([.desk],language:"zh")
        XCTAssertEqual(sent.last?["n"] as? Int,1)
        let cache = RecentCache(folder:FileManager.default.temporaryDirectory.appending(path:UUID().uuidString))
        defer { cache.erase() }
        let key = [UInt8](repeating:1,count:32)
        try cache.save(Recent(thread:"privateThread",items:[.init(id:"1",at:1,t:.say,text:"privateText")]),origin:"a",secret:key)
        XCTAssertNil(try Data(contentsOf:cache.file("a")).range(of:Data("privateText".utf8)))
        XCTAssertNil(cache.load(origin:"b",secret:key))
        XCTAssertNil(cache.load(origin:"a",secret:Array(repeating:2,count:32)))
        XCTAssertEqual(cache.load(origin:"a",secret:key)?.items.count,1)
    }
    func testPointOracleAndCorrection() throws {
        let clock = FakeClock(), p = PointerSession(clock)
        p.begin(5,local:true,display:Display(id:"1",name:"a",w:100,h:50))
        let move = try XCTUnwrap(p.encode(.move(dx:0.2,dy:1)))
        XCTAssertEqual(move.y,0.98)
        p.report(.init(x:0.71,y:0.98,seq:1,epoch:5,shape:.hand)); clock.pass(18)
        let click = try XCTUnwrap(p.encode(.click(.left,n:1)))
        clock.pass(200); XCTAssertEqual(p.at.x,click.x)
        let down = p.encode(.down(.left)), drag = p.encode(.move(dx:0.01,dy:0))
        XCTAssertEqual(drag?.after,down?.seq)
        let events = [move,click,down,drag,p.encode(.up(.left)),p.end(cancel:false,settle:true),p.encode(.scroll(dx:0,dy:0.01)),p.encode(.scroll(dx:0,dy:0.02)),p.end(cancel:false,settle:false)]
        for e in events {
            let o = try object(JSONEncoder().encode(XCTUnwrap(e)))
            XCTAssertEqual(try ask(["op":"check","what":"input","value":o])["ok"] as? Bool,true)
        }
        XCTAssertEqual(events.suffix(3).compactMap { $0?.phase },[.begin,.change,.end])
        XCTAssertGreaterThan(events.last??.vy ?? 0,0)
    }
    func testNewAndLegacyWires() throws {
        let clock = FakeClock(), mac = FakeMac(), peer = FakePeer()
        let c = RemoteClient(vault:Vault(MemoryStore()),clock:clock,dial:mac.dial,makePeer:{ _ in peer })
        let link = PairLink(origin:"https://a.example.com",secret:mac.psk!)
        c.connect(link); mac.ok(mac.wire)
        XCTAssertNil(mac.wire.last("call"))
        c.disconnect(); c.connect(link)
        let w = mac.wire
        w.say(["t":"ok","token":"tok","mac":"A","displays":[],"display":"1","ice":[],"can":["desk","point","future"]])
        XCTAssertEqual(w.last("call")?["do"] as? String,"desk.open")
        XCTAssertNil(w.last("look")); c.eyes(true)
        XCTAssertEqual(w.last("look")?["quality"] as? String,"auto")
        w.say(["t":"rtc","sdp":["type":"offer","sdp":"v=0"]]); peer.up()
        w.say(["t":"look","display":"1","w":100,"h":100,"link":"direct","epoch":8,"local":true])
        c.input(.move(dx:0.1,dy:0)); c.input(.click(.left,n:1))
        XCTAssertEqual(peer.motions.count,1); XCTAssertEqual(peer.sent.filter { $0 != "shoal:frame-ready" }.count,1)
        let click = try object(Data(XCTUnwrap(peer.sent.last).utf8))
        XCTAssertEqual(click["k"] as? String,"click"); XCTAssertEqual(click["x"] as? Double,0.6)
        w.say(["t":"push","p":["t":"away","do":"sleep"]])
        XCTAssertEqual(c.snap.away,.sleep)
        w.say(["t":"push","p":["t":"away","do":"sleep","undo":true]])
        XCTAssertNil(c.snap.away)
        w.say(["t":"no","why":"moved"])
        clock.pass(60000); XCTAssertTrue(c.stopped); XCTAssertEqual(c.snap.phase,.moved)
    }
}

extension DeskTests {
    func testLanguageAndPalettesWithoutDialing() {
        let old = Language.shared.code
        defer { Language.shared.code = old }
        let m = AppModel(demo:Demo(.home,water:"abyss"),store:MemoryStore(),available:{ false })
        let before = m.settings.language
        defer { m.settings.language = before }
        m.settings.language = "en"; m.updateLanguage()
        XCTAssertEqual(L("state.wait.title"),Mobile.remote.en.stateWaitTitle)
        XCTAssertEqual(T("水色"),"Water"); XCTAssertEqual(L("settings.title"),"Settings")
        m.settings.language = "zh"; m.updateLanguage()
        XCTAssertEqual(L("settings.title"),"设置")
        m.settings.language = ""; m.snap.lang = "en"; m.updateLanguage()
        XCTAssertEqual(m.client.language,"en")
        XCTAssertTrue(m.client.stopped)
    }
    func testPointDropsOnlyTheLastTwitch() {
        let clock = FakeClock(), g = GestureEngine(clock:clock)
        var inputs = [InputMsg](), settled = false
        g.hooks.input = { inputs.append($0) }
        g.endInput = { cancelled, end in settled = !cancelled && end }
        g.pointing = true
        g.layout(stage:CGRect(x:0,y:0,width:400,height:250),pad:CGRect(x:0,y:250,width:400,height:400))
        func f(_ x:Double) -> [Finger] { [Finger(id:1,at:CGPoint(x:x,y:300))] }
        g.began(f(100)); g.moved(f(106)); XCTAssertTrue(inputs.isEmpty)
        clock.pass(20); g.moved(f(108)); g.moved(f(109)); g.ended([])
        clock.pass(50); XCTAssertTrue(settled); XCTAssertEqual(inputs.count,1)
        guard case let .move(dx,_) = inputs.first else { return XCTFail() }
        XCTAssertLessThan(dx,0.002)
    }
}

@MainActor final class RealDeskTests: XCTestCase {
    private func frames() throws -> JSON {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "Frames", withExtension: "json"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? JSON)
    }
    private func decode<R: Decodable>(_ type: R.Type, _ value: Any?) throws -> R {
        let data = try JSONSerialization.data(withJSONObject: XCTUnwrap(value))
        return try JSONDecoder().decode(type, from: data)
    }

    func testWireVariants() throws {
        let base = try frames()
        func variant(_ value: Any, _ mode: Int, _ key: String = "") -> Any {
            if let row = value as? JSON {
                var copy = row
                for (k,v) in row { copy[k] = variant(v, mode, k) }
                if mode == 1 {
                    for k in ["why","by","task","on","model","effort","efforts","wins","from","hold","pair","more","count","trail","live","used","options","detail","now","cut","ok","out","font","water"] {
                        if k != "more" || row["items"] == nil { copy.removeValue(forKey: k) }
                    }
                }
                if mode == 2 { copy["future"] = ["v": 1] }
                if mode == 3 && row["state"] != nil { copy["state"] = "future" }
                return copy
            }
            if let rows = value as? [Any] {
                var copy = rows.map { variant($0,mode) }
                if mode == 3 {
                    if key == "efforts" { copy.append("future") }
                    else if key == "push" { copy.append(["t":"push","p":["t":"future"]]) }
                    else if key == "wins" { copy.append(["name":"future","left":0]) }
                    else { copy.append(["id":"other","t":"future","verb":"future"]) }
                }
                return copy
            }
            return value
        }
        for mode in 0...3 {
            let data = try XCTUnwrap(variant(base,mode) as? JSON)
            let desk = try decode(Desktop.self, data["desk"])
            let jobs = try decode(Methods.Jobs.self, data["jobs"])
            let page = try decode(Page.self, data["page"])
            XCTAssertEqual(desk.talks.count,60)
            XCTAssertEqual(desk.projects.count,8)
            XCTAssertEqual(desk.members.count,6)
            XCTAssertEqual(desk.members[0].models.count,1)
            if mode != 1 {
                XCTAssertEqual(desk.members[0].wins?.count,3)
                XCTAssertEqual(desk.members[0].models[0].efforts,[.low,.high])
            }
            XCTAssertEqual(jobs.jobs.count,12)
            XCTAssertEqual(page.items.count,17)
            XCTAssertEqual(Set(page.items.map(\.t)).count,9)
            XCTAssertEqual(Set(page.items.compactMap { $0.note?.k }).count,7)
            XCTAssertEqual(Set(page.items.flatMap { $0.list ?? [] }.map(\.verb)).count,7)
            XCTAssertEqual(try decode(Methods.Changes.self,data["files"]).files.count,4)
            guard case .asks(let asks) = MacMsg.parse(encode(try XCTUnwrap(data["review"] as? JSON))) else { return XCTFail() }
            XCTAssertEqual(asks.count,7)
            if mode != 1 { XCTAssertEqual(asks[2].options?.count,2) }
            let pushes = try XCTUnwrap(data["push"] as? [JSON])
            XCTAssertEqual(Set(pushes.compactMap { try? decode(DeskPush.self,$0["p"]).t }).count,9)
            if mode == 0 {
                XCTAssertEqual(asks[0].heading,"Compile")
                XCTAssertEqual(asks[0].sender,"Claude")
                XCTAssertEqual(asks[1].heading,"Index")
                XCTAssertNil(asks[4].sender)
                XCTAssertEqual(asks[4].heading,"Project 0")
                XCTAssertTrue(desk.projects.allSatisfy { $0.at != nil })
            }
            if mode == 3 {
                XCTAssertTrue(desk.talks.allSatisfy { !$0.canStop && $0.state == .unknown })
                XCTAssertTrue(jobs.jobs.allSatisfy { !$0.running && $0.state == .unknown && $0.status == nil })
            } else {
                XCTAssertEqual(Set(desk.talks.map(\.state)).count,5)
                XCTAssertEqual(Set(jobs.jobs.map(\.state)).count,4)
            }
        }
    }

    func testRawBoundaryAndJobSubscription() throws {
        let base = try frames()
        let unknown: JSON = ["t":"future","id":"raw","at":0]
        let badNote: JSON = ["t":"note","id":"n","at":0,"note":["k":"future"]]
        let empty: JSON = ["more":true,"items":[unknown,badNote]]
        let next: JSON = ["more":false,"items":[["id":"start","t":"say","at":1,"text":"x"]]]
        let link = DeskLink(clock:FakeClock())
        var requests = [String]()
        link.send = { [weak link] bytes in
            guard let call = try? JSONSerialization.jsonObject(with: bytes) as? JSON,
                  let n = call["n"], let arg = call["arg"] as? JSON else { return false }
            let id = arg["id"] as? String ?? ""
            let before = arg["before"] as? String ?? ""
            requests.append(id + before)
            let page = before == "raw" ? next : empty
            let value: Any = id.isEmpty ? base["desk"]! : page
            link?.receive(Data(encode(["t":"back","n":n,"ok":true,"data":value])))
            return true
        }
        link.start([.desk], language:"zh")
        XCTAssertTrue(link.recent.items.isEmpty)
        XCTAssertEqual(link.recent.cursor,"raw")
        link.page("a0",older:true)
        XCTAssertEqual(link.recent.items.first?.id,"start")
        link.watchJob("s11")
        XCTAssertEqual(link.jobPage?.find("start"),.earlier)
        link.watchJob("s11",older:true)
        XCTAssertEqual(link.jobPage?.find("start"),.show)
        XCTAssertEqual(link.jobPage?.items.first?.id,"start")
        func send(_ p: JSON) { link.receive(Data(encode(["t":"push","p":p]))) }
        send(["t":"future"])
        send(["t":"add","thread":"s11","id":"start","from":1,"text":"y"])
        XCTAssertEqual(link.jobPage?.items.first?.text,"xy")
        XCTAssertEqual(link.recent.items.first?.text,"x")
        let revision = link.revision
        send(["t":"step","thread":"s11","id":"x","step":["id":"1","verb":"edit","at":0,"what":"a"]])
        XCTAssertGreaterThan(link.revision,revision)
        link.watchJob(nil)
        XCTAssertNil(link.jobPage)
        XCTAssertEqual(requests.suffix(4),["a0raw","s11","s11raw","a0"])
        XCTAssertEqual(link.recent.items.first?.text,"x")
    }

    func testSearchChildHistoryAndAuthors() throws {
        let data = try frames()
        let hit = try XCTUnwrap(decode(SearchResults.self, data["search"]).hits.first)
        let jobs = try decode(Methods.Jobs.self,data["jobs"]).jobs
        let job = try XCTUnwrap(jobs.first { $0.id == hit.sub })
        XCTAssertEqual(hit.talk,"a0")
        XCTAssertEqual(job.thread,"s11")
        var child = Recent(thread: job.thread)
        child.prepend(try decode(Page.self,data["child"]))
        XCTAssertEqual(child.items.count,40)
        XCTAssertEqual(child.find(hit.item),.earlier)
        child.prepend(try decode(Page.self,data["older"]))
        XCTAssertEqual(child.items.count,49)
        XCTAssertEqual(child.find(hit.item),.show)
        XCTAssertFalse(child.more)
        let members = try decode(Desktop.self,data["desk"]).members
        let full = try decode(Page.self,data["full"]).items
        let replies = full.filter { $0.t == .say }
        XCTAssertEqual(replies.count,2)
        XCTAssertEqual(members.name(replies.first?.by),"Claude")
        let assignee = try XCTUnwrap(jobs.first { $0.thread == "s5" })
        XCTAssertEqual(members.name(replies.last?.by ?? assignee.name),"Codex")
    }

    func testPresentation() throws {
        let data = try frames()
        var desk = try decode(Desktop.self,data["desk"])
        let page = try decode(Page.self,data["page"])
        let jobs = try decode(Methods.Jobs.self,data["jobs"]).jobs
        let old = Language.shared.code
        defer { Language.shared.code = old }
        Language.shared.code = "zh"
        XCTAssertEqual(desk.members.first?.remaining,0)
        XCTAssertEqual(desk.members.model("m-v3","codex"),"Atlas Three")
        let labels = page.items.compactMap { $0.note?.label(desk.members) }
        XCTAssertTrue(labels.contains("更早的 37 条没有读进来"))
        XCTAssertTrue(labels.contains("Kimi 额度已用尽，已由 Codex 接替"))
        XCTAssertTrue(labels.contains("总控调整为 Claude · Atlas Three，推理强度高"))
        XCTAssertEqual(page.items.first { $0.t == .end }?.ending,"耗时 1 小时 3 分，派发 5 项任务，修改 2 个文件")
        XCTAssertNil(DeskItem(id:"e",at:0,t:.end,ms:500).ending)
        var memo = try XCTUnwrap(page.items.first { $0.t == .memo })
        XCTAssertTrue(memo.on == true)
        memo.on = nil
        XCTAssertEqual(memo.memory,"未记入共同记忆")
        memo.on = true
        XCTAssertTrue(memo.memory.hasPrefix("已记入共同记忆："))
        let statuses = jobs.batch(["j1","j2","j3","j6","j5"])
        XCTAssertEqual(statuses.compactMap(\.status).prefix(3), ["发生错误","已手动停止","额度已用尽"])
        XCTAssertTrue(statuses[3].status?.hasPrefix("等待额度恢复") == true)
        XCTAssertFalse(statuses[3].running)
        XCTAssertEqual(statuses[4].status,"已交回")
        XCTAssertNotEqual(jobs.first { $0.id == "j0" }?.state,.done)
        XCTAssertEqual(jobs.batch(["j1","j5","j2","j1"]).map(\.id),["j1","j2","j5"])
        XCTAssertEqual(Recent(items:page.items).orderedItems.first?.note?.k,.older)
        XCTAssertFalse(page.items.first { $0.t == .steps }?.list?[2].out?.contains("\u{1B}") ?? true)
        XCTAssertEqual(memo.on,true)
        let picked = try XCTUnwrap(page.items.first { $0.t == .picked })
        XCTAssertEqual(desk.members.name(picked.who),"Codex")
        XCTAssertNotNil(picked.ask)
        XCTAssertNotNil(picked.text)
        XCTAssertEqual(page.items.first { $0.t == .steps }?.cut,true)
        XCTAssertEqual(page.items.first { $0.t == .steps }?.list?[2].ok,false)
        XCTAssertEqual(Effort.allCases.map(\.title),["低","中","高","很高","最高","Ultra","Persistent"])
        let now = Date()
        XCTAssertNotEqual(moment(now.addingTimeInterval(86400).timeIntervalSince1970 * 1000,now:now),moment(now.timeIntervalSince1970 * 1000,now:now))
        var talk = desk.talks[0]
        XCTAssertEqual(talk.totals.summary,"1 已交回 · 1 在做 · 5 等你确认 · 1 等额度 · 4 没做完")
        XCTAssertEqual(talk.more,8)
        XCTAssertNotNil(talk.from)
        XCTAssertTrue(talk.canStop)
        XCTAssertFalse(talk.waiting)
        XCTAssertTrue(desk.talks.contains { $0.waiting && $0.canStop })
        XCTAssertFalse(desk.talks.contains { $0.state == .cut && $0.waiting })
        talk.count = .init(back:2,work:6,ask:1,held:1,lost:2)
        XCTAssertEqual(talk.interrupted,7)
        XCTAssertEqual(talk.totals.summary,"2 已交回 · 6 在做 · 1 等你确认 · 1 等额度 · 2 没做完")
        XCTAssertNil(desk.blocker)
        desk.members = []
        XCTAssertEqual(desk.blocker?.0,"电脑上还没有能用的 AI")
        desk.members = [.init(id:"a",name:"Claude",face:"claude",ready:false,state:"login",models:[])]
        XCTAssertEqual(desk.blocker?.0,"Claude 要在电脑上重新登录")
        desk.projects = []
        XCTAssertEqual(desk.blocker?.0,"先在电脑上建一个项目")
        Language.shared.code = "en"
        XCTAssertEqual(counted("修改 {n} 个文件",2),"modified 2 files")
    }

    func testFileBatchAndOriginalError() async throws {
        let link = DeskLink(clock:FakeClock())
        link.start([.files],language:"zh")
        var methods = [String]()
        link.send = { [weak link] data in
            guard let request = try? JSONSerialization.jsonObject(with: data) as? JSON,
                  let n = request["n"], let op = request["do"] as? String else { return false }
            methods.append(op)
            var back: JSON = ["t":"back","n":n,"ok":false,"error":"电脑原话"]
            if op == "file.look" {
                let arg = request["arg"] as? JSON
                XCTAssertEqual(arg?["paths"] as? [String],["a.ts","b.ts"])
                let list: [Any] = [NSNull(),["path":"/project/b.ts","size":1,"kind":"file"]]
                back["ok"] = true
                back["data"] = ["list":list]
            }
            link?.receive(Data(encode(back)))
            return true
        }
        let paths = try await link.existing(["a.ts","b.ts"], project:"p")
        XCTAssertEqual(paths,["b.ts":"/project/b.ts"])
        do {
            _ = try await link.call(Methods.file,.init(talk:"a0",path:"photo.png",want:.image))
            XCTFail()
        } catch DeskError.remote(let text) { XCTAssertEqual(text,"电脑原话") }
        XCTAssertEqual(methods,["file.look","desk.file"])
    }

    func testReviewAndFiles() throws {
        var card = Ask(id:"a",who:"Codex",title:"x",project:"P",by:.init(name:"Claude",face:"claude"))
        XCTAssertNil(card.sender)
        XCTAssertEqual(card.heading,"P")
        card.task = "X"
        XCTAssertEqual(card.sender,"Claude")
        XCTAssertEqual(card.heading,"X")
        let files = try decode(FileList.self,["list":[["kind":"future"],["kind":"image","path":"x","size":1]]])
        XCTAssertEqual(files.list.count,2)
        XCTAssertNil(files.list[0])
        XCTAssertEqual(files.list[1]?.path,"x")
        XCTAssertEqual(prose("`src/a.ts`\n\n> `src/b.ts` and `src/a.ts`").paths,["src/a.ts","src/b.ts"])
        XCTAssertEqual(FileReader.kind("photo.png",original:true),.image)
    }
}

@MainActor final class JobCacheTests: XCTestCase {
    private final class Counts {
        var jobs = 0, files = 0
    }

    private func job(_ id: String, _ state: TalkState) -> DeskTalk.Work {
        .init(id: id, who: "w", face: "", name: "", title: "", state: state)
    }

    private func talk(_ id: String, _ size: Int) -> DeskTalk {
        .init(id: id, project: "", title: "", face: "", boss: "", who: "", perm: .ask,
              state: .done, since: 0, jobs: (0..<min(4,size)).map { job(id + String($0), .done) },
              more: max(0,size - 4), count: .init(back: size))
    }

    private func gateway(_ clock: FakeClock, size: Int) -> (DeskLink, Counts) {
        let link = DeskLink(clock: clock), counts = Counts()
        link.arm([.desk, .files])
        link.send = { [weak link] data in
            do {
                let msg = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? JSON)
                let arg = try XCTUnwrap(msg["arg"] as? JSON)
                let id = try XCTUnwrap(arg["talk"] as? String)
                var result: JSON
                if msg["do"] as? String == Methods.jobs.name {
                    counts.jobs += 1
                    let start = (arg["before"] as? String).flatMap { Int($0.dropFirst(id.count)) }.map { $0 + 1 } ?? 0
                    let end = min(start + 40, size)
                    let rows = (start..<end).map { self.job(id + String($0), .done) }
                    result = ["jobs": try JSONSerialization.jsonObject(with: JSONEncoder().encode(rows)), "more": end < size]
                } else {
                    XCTAssertEqual(msg["do"] as? String, Methods.changes.name)
                    counts.files += 1
                    result = ["files": []]
                }
                link?.receive(Data(encode(["t":"back", "n":msg["n"]!, "ok":true, "data":result])))
                return true
            } catch { XCTFail("gateway"); return false }
        }
        return (link, counts)
    }

    private func push(_ talk: DeskTalk, _ link: DeskLink) throws {
        let row = try JSONSerialization.jsonObject(with: JSONEncoder().encode(talk))
        link.receive(Data(encode(["t":"push", "p":["t":"talk", "talk":row]])))
    }

    func testHundredPushesInOneMinute() async throws {
        let clock = FakeClock()
        let (link, counts) = gateway(clock, size: 218)
        var row = talk("a", 218)
        link.watchDetails(row, active: true)
        let first = try await link.allJobs("a")
        XCTAssertEqual(first.count, 218)
        XCTAssertEqual(counts.jobs, 6)
        for i in 0..<100 {
            clock.pass(600)
            let state: TalkState = [.ask, .cut, .done, .work][i % 4]
            row.jobs[0] = job("a0", state)
            row.count = .init(back: state == .done ? 218 : 217, work: state == .work ? 1 : 0,
                              ask: state == .ask ? 1 : 0, lost: state == .cut ? 1 : 0)
            try push(row, link)
            XCTAssertEqual(link.cachedJobs(row).first?.state, state)
            _ = try await link.allJobs("a")
            await Task.yield()
        }
        XCTAssertEqual(counts.jobs, 6)
        XCTAssertLessThanOrEqual(counts.files, 7)
        XCTAssertGreaterThan(counts.files, 1)
    }

    func testReconnectSwitchAndBackground() async throws {
        let clock = FakeClock()
        let (link, counts) = gateway(clock, size: 8)
        let a = talk("a", 8), b = talk("b", 8)
        link.watchDetails(a, active: true)
        async let one = link.allJobs("a")
        async let two = link.allJobs("a")
        _ = try await (one, two)
        XCTAssertEqual(counts.jobs, 1)
        link.disconnect()
        clock.pass(11_000)
        link.arm([.desk, .files])
        link.watchDetails(a, active: true)
        _ = try await link.allJobs("a")
        XCTAssertEqual(counts.jobs, 2)
        link.watchDetails(b, active: true)
        _ = try await link.allJobs("b")
        XCTAssertEqual(link.cachedJobs(b).last?.id, "b7")
        XCTAssertEqual(link.cachedJobs(a).last?.id, "a7")
        link.watchDetails(b, active: false)
        clock.pass(20_000)
        try push(b, link)
        await Task.yield()
        XCTAssertEqual(counts.jobs, 3)
        link.watchDetails(b, active: true)
        _ = try await link.allJobs("b")
        XCTAssertEqual(counts.jobs, 4)
        _ = try await link.allJobs("b", force: true)
        XCTAssertEqual(counts.jobs, 5)
    }
}

extension JobCacheTests {
    func testMissingStatusSchedulesOneRepairAndPushWinsOverPage() async throws {
        let clock = FakeClock()
        let (link, counts) = gateway(clock, size: 8)
        var row = talk("a", 8)
        link.watchDetails(row, active: true)
        row.jobs[0] = job("a0", .ask)
        row.count = .init(back: 7, ask: 1)
        try push(row, link)
        let rows = try await link.allJobs("a")
        XCTAssertEqual(rows.first?.state, .ask)
        row.count = .init(back: 6, ask: 2)
        try push(row, link)
        clock.pass(9_999)
        await Task.yield()
        XCTAssertEqual(counts.jobs, 1)
        clock.pass(1)
        for _ in 0..<50 where counts.jobs < 2 { await Task.yield() }
        XCTAssertEqual(counts.jobs, 2)
        link.watchDetails(nil, active: false)
    }

    func testIdleTalkSkipsFiles() async throws {
        let clock = FakeClock()
        let (link, counts) = gateway(clock, size: 0)
        let row = talk("a", 0)
        link.watchDetails(row, active: true)
        _ = try await link.allJobs("a")
        clock.pass(20_000)
        try push(row, link)
        await Task.yield()
        XCTAssertEqual(counts.files, 0)
    }
}

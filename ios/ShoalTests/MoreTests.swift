import UIKit
import XCTest
import CryptoKit
@testable import Shoal

@MainActor private final class FakeDiscovery: Discovery {
    var denied = false
    var answers = [Beacon]()
    var searches = 0
    func find(_ ids: Set<String>, done: @escaping ([Beacon]) -> Void) {
        searches += 1
        done(answers)
    }
    func stop() {}
}

@MainActor final class MoreTests: XCTestCase {
    private let near = String(repeating:"a",count:32)
    private let key = DeviceKey(id:"dev",key:B64.encode(Array(repeating:5,count:32)))
    private let old = "http://192.168.1.2:1234", new = "http://192.168.1.3:5678"

    func testOrderIDAndImpostor() async {
        let clock = FakeClock(), discovery = FakeDiscovery(), vault = Vault(MemoryStore())
        let fixed = FakeMac(), imposter = FakeMac()
        let mac = Mac(origin:"https://test.example.org",name:"Mac",device:key,added:.now,near:near,local:old)
        fixed.devices[key.id] = key.secret
        imposter.devices[key.id] = Array(repeating:4,count:32)
        vault.remember(mac)
        discovery.answers = [Beacon(id:String(repeating:"b",count:32),address:"http://192.168.1.4:7890"),Beacon(id:near,address:new)]
        var attempts = [String]()
        let client = RemoteClient(vault:vault,clock:clock,dial:{ url in
            attempts.append(url)
            return (url == mac.origin ? fixed : imposter).dial(url)
        },makePeer:{ _ in nil })
        client.discovery = discovery
        client.connect(mac)
        XCTAssertEqual(attempts,[old,new,mac.origin])
        XCTAssertEqual(client.snap.phase,.live)
        XCTAssertEqual(vault.mac(mac.origin)?.local,old)
        XCTAssertEqual(fixed.wire.hello["kind"] as? String,"app")
        XCTAssertTrue(imposter.wires.allSatisfy { $0.got.isEmpty })
        XCTAssertFalse(Beacon(id:near,address:"http://8.8.8.8:53").matches(near))
    }

    func testBarkAndWake() async {
        for bad in ["http://host/key","https://a:x@host/key","ftp://host/abc","https://a.org/","https://a.org/k?x=y"] {
            XCTAssertNil(Methods.Bark.parse(bad,encryption:""))
        }
        XCTAssertEqual(Methods.Bark.parse("https://example.com/api/key",encryption:"")?.server,"https://example.com/api")
        XCTAssertNotNil(Methods.Bark.parse("key",encryption:"0123456789abcdef"))
        XCTAssertNil(Methods.Bark.parse("key",encryption:"short"))
        let target = Mac(origin:old,name:"Mac",device:key,added:.now,near:near)
        let helper = Mac(origin:new,name:"Peer",device:.init(id:"p",key:key.key),added:.now,capabilities:["wake"])
        var away = helper
        away.asleep = true
        XCTAssertEqual(Wake.helpers(for:target,among:[target,helper,away]),[helper])
        XCTAssertEqual(Wake.duration,30)
        XCTAssertNotEqual(Wake.missing(target,sent:true),Wake.missing(target,sent:false))
        XCTAssertTrue(Shortcuts().items(Snapshot()).isEmpty)
    }

    private func checkWindowsAndFiles(_ client: RemoteClient) async throws {
        let desk = client.desk
        let list = try await desk.call(Methods.windows, Empty())
        let id = try XCTUnwrap(list.list.first?.id)
        let thumb = try await desk.call(Methods.thumb, .init(id: id))
        XCTAssertNotNil(UIImage(data: try XCTUnwrap(Data(base64Encoded: thumb.image ?? ""))))
        _ = try await desk.call(Methods.focus, .init(id: id))
        XCTAssertEqual(desk.window?.id, id)
        XCTAssertEqual(client.snap.screen, CGSize(width: 800, height: 600))
        let fit = try await desk.call(Methods.fit, .init(id: id, w: 402, h: 874))
        XCTAssertEqual(desk.window?.fitted, true)
        XCTAssertEqual(fit.w, 402)
        XCTAssertEqual(fit.h, 874)
        try checkCorners(client, CGSize(width: 402, height: 874))
        _ = try await desk.call(Methods.back, Empty())
        XCTAssertNil(desk.window)
        try checkCorners(client, CGSize(width: 1440, height: 900))
        _ = try await desk.call(Methods.focus, .init(id: id))
        _ = try await desk.call(Methods.thumb, .init(id: 8))
        XCTAssertNil(desk.window)
        XCTAssertTrue(desk.gone)
        XCTAssertEqual(client.snap.screen, CGSize(width: 1440, height: 900))
        let draft = try await desk.call(Methods.unsay, .init(talk: "a", item: "b"))
        XCTAssertEqual(draft.text, "queued")
        XCTAssertEqual(draft.files, ["Weather.swift"])
        let files = try await desk.call(Methods.changes, .init(talk: "a"))
        XCTAssertEqual(files.more, true)
        let path = try XCTUnwrap(files.files.first?.path)
        for original in [false, true] {
            let data = try await desk.call(Methods.file, .init(talk: "a", path: path, want: FileReader.kind(path, original: original)))
            XCTAssertEqual(data.text, original ? "7" : "+ 7")
            XCTAssertEqual(data.cut, !original)
        }
        XCTAssertEqual(FileReader.scale(1.15), 1.15)
        XCTAssertEqual(FileReader.scale(0.85), 0.85)
        XCTAssertEqual(FileReader.scale(4), 3)
        XCTAssertEqual(FileReader.scale(0), 0.8)
    }

    private func checkCorners(_ client: RemoteClient, _ size: CGSize) throws {
        XCTAssertEqual(client.snap.screen, size)
        let w = size.width, h = size.height
        let clock = FakeClock(), engine = GestureEngine(clock: clock)
        engine.setScreen(client.snap.screen)
        engine.pointing = true
        let pad = CGRect(x: 0, y: 600, width: 402, height: 200)
        let pointer = client.pointer
        var worst = 0.0
        for mode in [ControlMode.direct, .trackpad] {
            pointer.direct = mode == .direct
            engine.setMode(mode)
            engine.layout(stage: CGRect(x: 0, y: 50, width: 402, height: 530), pad: pad)
            for (x,y) in [(0.0,0.0),(w-1,0),(0,h-1),(w-1,h-1),(w/2,h/2)] {
                var hit: CGPoint?
                engine.hooks.input = { e in
                    if let p = pointer.encode(e), case .click = e { hit = CGPoint(x: p.x*w, y: p.y*h) }
                }
                let r = engine.surface
                var point = CGPoint(x: r.minX + r.width*(x+0.1)/w, y: r.minY + r.height*(y+0.1)/h)
                if mode == .trackpad {
                    _ = pointer.encode(.to(x: x/w, y: y/h))
                    point = CGPoint(x: pad.midX, y: pad.midY)
                }
                clock.pass(900)
                engine.began([Finger(id: 1, at: point)])
                clock.pass(50)
                engine.ended([])
                let at = try XCTUnwrap(hit)
                worst = max(worst, hypot(at.x-x, at.y-y))
                XCTAssertLessThanOrEqual(worst, 1)
            }
        }
        print("联调：Window taps", Int(w), Int(h), "max", worst)
    }

    func testGatewayPairMoveResumeAndDownload() async throws {
        guard let host = ProcessInfo.processInfo.environment["SHOAL_MORE"] else { throw XCTSkip("用 test.sh unit 运行") }
        func get(_ path: String) async throws -> JSON {
            let data = try await URLSession.shared.data(from:URL(string:host+path)!).0
            return try JSONSerialization.jsonObject(with:data) as! JSON
        }
        let start = try await get("/pair"), link = try PairLink.parse(start["link"] as! String).get()
        let vault = Vault(MemoryStore()), discovery = FakeDiscovery()
        let client = RemoteClient(vault:vault,clock:RealClock(),dial:{ SocketWire(origin:$0) },makePeer:{ _ in nil })
        let next = start["second"] as! String
        discovery.answers = [.init(id:start["near"] as! String,address:next)]
        client.discovery = discovery
        client.connect(link)
        defer { client.disconnect() }
        for _ in 0..<160 {
            if client.snap.phase == .live && vault.macs.first?.local == next { break }
            try await Task.sleep(for:.milliseconds(50))
        }
        XCTAssertEqual(vault.macs.first?.local,next)
        XCTAssertEqual(vault.macs.first?.near,discovery.answers.first?.id)
        guard client.snap.phase == .live else { return XCTFail("未重新连上") }
        let desk = client.desk
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false)
        defer { try? FileManager.default.removeItem(at:dir) }
        let src = dir.appendingPathComponent("test.bin"), dest = dir.appendingPathComponent("out.bin")
        let bytes = Data(repeating:197,count:5*1024*1024)
        try bytes.write(to:src)
        let stream = ParcelStream(desk)
        var pauses = 0
        stream.waiting = { pauses += 1 }
        _ = try await stream.send(src)
        XCTAssertEqual(pauses,1)
        _ = try await desk.call(Methods.write,.text("sample"))
        let clip = try await desk.call(Methods.read,Empty())
        XCTAssertTrue(clip.text == "sample")
        try await stream.receive(XCTUnwrap(clip.files?.first),to:dest)
        XCTAssertTrue(try Data(contentsOf:dest) == bytes)
        _ = try await desk.call(Methods.bark,.init(key:"fake"))
        let keys: [Reminder] = [.ask,.done,.cut,.quota,.battery]
        for count in 1...5 {
            _ = try await desk.call(Methods.reminders,.init(on:Array(keys.prefix(count))))
            let state = try await desk.call(Methods.notify,Empty())
            XCTAssertEqual(state.on,Array(keys.prefix(count)))
        }
        _ = try await desk.call(Methods.test,Empty())
        _ = try await desk.call(Methods.off,Empty())
        let jobs = try await desk.allJobs("a")
        XCTAssertEqual(jobs.count,100)
        XCTAssertEqual(jobs.first?.id,"j99")
        try await checkWindowsAndFiles(client)
        let result = try await get("/stats")
        XCTAssertEqual(result["pages"] as? Int,3)
        XCTAssertGreaterThan(result["resumed"] as? Int ?? 0,2400000)
        XCTAssertEqual(result["connections"] as? Int,3)
    }
}

@MainActor private final class Receiver {
    let clock = FakeClock()
    lazy var link = DeskLink(clock:clock)
    var hash = SHA256()
    var buffered = [(Int,JSON)]()
    var at = 0, peak = 0, inquiries = 0, drops = 0, largest = 0
    var bad = false, lose = false, restart = false, stall = false, missing = false
    init() {
        link.start([.files,.clip],language:"en")
        link.send = { [weak self] data in
            guard let self, let request = try? JSONSerialization.jsonObject(with:data) as? JSON,
                  let arg = request["arg"] as? JSON, let n = request["n"] as? Int else { return false }
            switch request["do"] as? String {
            case "desk.put.at":
                self.inquiries += 1
                self.answer(n,["at":self.at])
            case "desk.put.drop":
                self.drops += 1
                self.answer(n,[:])
            case "file.get":
                self.answer(n,["data":"YQ==","last":true,"sum":"invalid"])
            case "desk.put":
                if self.stall { return true }
                let chunk = Data(base64Encoded:arg["data"] as! String)!
                let last = arg["last"] as? Bool == true
                self.largest = max(chunk.count,self.largest)
                if self.lose && self.at >= ParcelStream.block*4 {
                    self.lose = false
                    if self.restart { self.hash = SHA256(); self.at = 0 }
                    self.link.disconnect()
                    Task { self.link.start([.files,.clip],language:"en") }
                    return true
                }
                XCTAssertEqual(arg["from"] as? Int,self.at)
                self.hash.update(data:chunk)
                self.at += chunk.count
                self.buffered.append((n,last ? ["path":"ok","sum":self.bad ? "bad":self.hash.finalize().hex] : [:]))
                self.peak = max(self.peak,self.buffered.count)
                if last || self.buffered.count == 4 {
                    for (i,reply) in self.buffered.reversed() {
                        if self.missing && i == 2 { self.missing = false; continue }
                        self.answer(i,reply)
                        self.answer(i,reply)
                    }
                    self.buffered = []
                }
            default: return false
            }
            return true
        }
    }
    func answer(_ n:Int,_ data:JSON) {
        link.receive(Data(encode(["t":"back","n":n,"ok":true,"data":data])))
    }
}

extension MoreTests {
    private func sparse(_ count: Int) throws -> URL {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try Data().write(to:file)
        let handle = try FileHandle(forWritingTo:file)
        try handle.truncate(atOffset:UInt64(count))
        try handle.close()
        return file
    }
    func testWindowBoundReorderedDuplicateAndDisconnect() async throws {
        for restart in [false,true] {
            let file = try sparse(restart ? 2*1024*1024:12*1024*1024+31)
            defer { try? FileManager.default.removeItem(at:file) }
            let peer = Receiver()
            peer.lose = true
            peer.restart = restart
            let stream = ParcelStream(peer.link)
            let path = try await stream.send(file)
            XCTAssertEqual(path,"ok")
            XCTAssertEqual(peer.inquiries,1)
            XCTAssertEqual(peer.peak,4)
            XCTAssertEqual(peer.largest,ParcelStream.block)
        }
    }
    func testLostReplyResumesWithoutRepeatingBytes() async throws {
        let file = try sparse(6*ParcelStream.block)
        defer { try? FileManager.default.removeItem(at:file) }
        let peer = Receiver()
        peer.missing = true
        let task = Task { try await ParcelStream(peer.link).send(file) }
        while peer.missing { await Task.yield() }
        peer.clock.pass(16000)
        let path = try await task.value
        XCTAssertEqual(path,"ok")
        XCTAssertEqual(peer.inquiries,1)
        XCTAssertEqual(peer.at,6*ParcelStream.block)
    }
    func testSizeCancellationAndChecksum() async throws {
        let tooBig = try sparse(ParcelStream.limit+1), small = try sparse(3)
        let out = small.appendingPathExtension("part")
        defer { for url in [tooBig,small,out] { try? FileManager.default.removeItem(at:url) } }
        let peer = Receiver(), stream = ParcelStream(peer.link)
        do { _ = try await stream.send(tooBig); XCTFail() } catch CarryError.size {}
        do { try await stream.receive(.init(name:"x",size:1,ref:"r"),to:out); XCTFail() } catch CarryError.mismatch {}
        XCTAssertFalse(FileManager.default.fileExists(atPath:out.path))
        peer.bad = true
        do { _ = try await stream.send(small); XCTFail() } catch CarryError.mismatch {}
        XCTAssertEqual(peer.drops,1)
        peer.stall = true
        let task = Task { try await stream.send(small) }
        while peer.clock.waiting == 0 { await Task.yield() }
        task.cancel()
        do { _ = try await task.value; XCTFail() } catch is CancellationError {}
        XCTAssertEqual(peer.drops,2)
        peer.link.disconnect()
    }
    func testNotificationAddress() async {
        XCTAssertEqual(Destination(url:URL(string:"shoal://notify?kind=ask&id=A&talk=t1")!),.notice(kind:"ask",id:"A",talk:"t1"))
        XCTAssertNil(Destination(url:URL(string:"shoal://notify?kind=lock")!))
    }
}

extension MoreTests {
    func testWakeSequenceAndDeadline() async {
        let target = Mac(origin:old,name:"Mac",device:key,added:.now,nets:["test"])
        let helper = Mac(origin:new,name:"Peer",device:.init(id:"p",key:key.key),added:.now,capabilities:["wake"])
        let wake = Wake(), start = ContinuousClock.now
        var events = [String](), time = start
        await wake.drive(target,[helper],connect:{ events.append("direct") },live:{ false },relay:{ mac,nets,_ in
            XCTAssertEqual(wake.step,.relay(mac.name))
            XCTAssertEqual(nets,["test"])
            events.append("relay")
            return true
        },retry:{ events.append("retry") },stop:{ events.append("timeout") },now:{ time },pause:{ time = time.advanced(by:$0) })
        XCTAssertEqual(events,["direct","relay","retry","timeout"])
        XCTAssertEqual(start.duration(to:time),.seconds(30))
        XCTAssertEqual(wake.step,.failed(Wake.missing(target,sent:true)))
        await wake.drive(target,[helper],connect:{},live:{ true },relay:{ _,_,_ in XCTFail(); return false },retry:{ XCTFail() },stop:{ XCTFail() },pause:{ _ in })
        XCTAssertNil(wake.step)
    }
}

extension MoreTests {
    func testLargeFileUsesBoundedMemory() async throws {
        let count = 48 * 1024 * 1024
        let file = try sparse(count)
        defer { try? FileManager.default.removeItem(at:file) }
        let peer = Receiver(), stream = ParcelStream(peer.link)
        func heap() -> Int {
            var stats = malloc_statistics_t()
            malloc_zone_statistics(nil,&stats)
            return Int(stats.size_in_use)
        }
        var baseline: Int?, peak = 0
        stream.progress = { offset,_ in
            if offset >= 4*1024*1024 {
                let current = heap()
                if baseline == nil { baseline = current }
                peak = max(peak,current)
            }
        }
        _ = try await stream.send(file)
        let growth = peak - (try XCTUnwrap(baseline))
        print("联调：48 MiB 上传，预热 4 MiB 后堆增长峰值 \(growth) B")
        XCTAssertEqual(peer.at,count)
        XCTAssertLessThan(growth,12*1024*1024)
    }
}

extension MoreTests {
    func testShortcutCapabilitiesAndNoticeNavigation() async {
        var snap = Snapshot()
        let actions = Shortcuts()
        XCTAssertTrue(actions.items(snap).isEmpty)
        snap.can = [.desk, .power, .notify]
        XCTAssertEqual(Set(actions.items(snap).map(\.name)).count, 11)
        snap.inputAllowed = false
        XCTAssertEqual(actions.items(snap).map(\.name), ["锁屏"])

        let model = AppModel(store: MemoryStore(), available: { false })
        model.snap = snap
        model.snap.phase = .live
        model.panel = .computer
        let p = Pocket(model)
        p.demo = Demo(.live, water: "abyss").recent()
        p.list = .work
        p.page = -1
        let route = Launch()
        route.queue(.notice(kind: "ask", id: "A", talk: "t1"))
        model.locked = true
        route.navigate(p)
        XCTAssertNotNil(route.pending)
        XCTAssertNil(route.ask)
        model.locked = false
        model.curtain = false
        route.navigate(p)
        XCTAssertNil(route.pending)
        XCTAssertNil(model.panel)
        XCTAssertNil(p.list)
        XCTAssertEqual(p.page, 0)
        XCTAssertEqual(route.ask, "A")
        XCTAssertEqual(p.recent.thread, "t1")
    }
}

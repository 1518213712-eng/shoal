import XCTest
@testable import Shoal

/** 清晰度：算多少像素、什么时候告诉电脑、旧设置怎么带过来、画面缩得对不对。 */
@MainActor final class ClarityTests: XCTestCase {
    private var clock: FakeClock!, mac: FakeMac!, client: RemoteClient!, swaps = 0, acks: [() -> Void] = []
    private let link = PairLink(origin: "https://a.example.com", secret: [UInt8](repeating: 9, count: 16))

    override func setUp() async throws {
        clock = FakeClock(); mac = FakeMac(); swaps = 0; acks = []
        client = RemoteClient(vault: Vault(MemoryStore()), clock: clock, dial: { [mac] in mac!.dial($0) }, makePeer: { _ in FakePeer() })
        client.hooks.swap = { [weak self] in self?.swaps += 1 }
        client.hooks.jpeg = { [weak self] _, ack in self?.acks.append(ack) }
    }
    private func live(_ can: [String], px: Int = 1206) { mac.can = can; client.shown(px); client.connect(link); mac.ok(mac.wire) }
    private var fits: [JSON] { mac.wire.got.filter { $0["t"] as? String == "fit" } }
    private var looks: [JSON] { mac.wire.got.filter { $0["t"] as? String == "look" } }
    private var sizes: [Int] { fits.compactMap { $0["px"] as? Int } }

    // MARK: 算

    func testSpanIsTheLongEdgeInPhysicalPixels() {
        XCTAssertEqual(Clarity.span(CGSize(width: 402, height: 261), scale: 3), 1206)
        XCTAssertEqual(Clarity.span(CGSize(width: 402 * 3, height: 261 * 3), scale: 3), 3618, "放大倍数算在里面")
        XCTAssertEqual(Clarity.span(CGSize(width: 200, height: 355.6), scale: 3), 1067, "竖着的显示器长边是高")
        XCTAssertEqual(Clarity.span(CGSize(width: 90, height: 50), scale: 2), 320); XCTAssertEqual(Clarity.span(CGSize(width: 9000, height: 50), scale: 3), 16384)
        XCTAssertEqual(Clarity.span(.zero, scale: 3), 0); XCTAssertEqual(Clarity.span(CGSize(width: CGFloat.infinity, height: 1), scale: 3), 0)
    }
    func testEightPercent() {
        XCTAssertTrue(Clarity.worth(1000, after: nil)); XCTAssertFalse(Clarity.worth(1079, after: 1000)); XCTAssertTrue(Clarity.worth(1080, after: 1000))
        XCTAssertFalse(Clarity.worth(921, after: 1000)); XCTAssertTrue(Clarity.worth(920, after: 1000))
    }
    func testPicturePixelsLineUpWithTheScreen() {
        for (r, scale) in [(CGRect(x: 0, y: 114, width: 402, height: 261.083), 3.0), (CGRect(x: -201.37, y: 41.9, width: 1206, height: 783.25), 3), (CGRect(x: 0, y: 10, width: 393, height: 255.3), 3), (CGRect(x: 62.2, y: 0, width: 617.8, height: 401.3), 2)] {
            let p = PixelRect(r, scale: scale)
            for v in [p.rect.minX, p.rect.minY, p.rect.width, p.rect.height] { XCTAssertEqual(v * scale, (v * scale).rounded(), accuracy: 1e-6) }
            XCTAssertEqual(Int(p.size.width) % 2, 0); XCTAssertEqual(Int(p.size.height) % 2, 0)
            for (a, b) in [(p.rect.minX, r.minX), (p.rect.maxX, r.maxX), (p.rect.minY, r.minY), (p.rect.maxY, r.maxY)] { XCTAssertEqual(a, b, accuracy: 2 / scale) }
            XCTAssertGreaterThanOrEqual(p.rect.width * scale, r.width * scale - 0.03, "宁可多盖一条边，也不露一条黑线")
        }
        XCTAssertEqual(PixelRect(CGRect(x: 0, y: 0, width: 402, height: 261), scale: 3).size.width, 1206)
    }

    // MARK: 旧设置

    func testOnlyARealChoiceSurvivesTheUpgrade() throws {
        let name = "clarity-test"
        let box = try XCTUnwrap(UserDefaults(suiteName: name)); defer { box.removePersistentDomain(forName: name) }
        box.removePersistentDomain(forName: name)
        XCTAssertEqual(Clarity.saved(box), .auto)
        box.set("sharp", forKey: "quality"); XCTAssertEqual(Clarity.saved(box), .auto, "旧版把清晰当默认值存过，不算人选的")
        box.set("smooth", forKey: "quality"); XCTAssertEqual(Clarity.saved(box), .smooth, "流畅只能是点出来的")
        box.set("乱写的", forKey: "quality"); XCTAssertEqual(Clarity.saved(box), .auto)
        for q in [Quality.sharp, .auto, .smooth] { Clarity.save(q, box); XCTAssertEqual(Clarity.saved(box), q) }
    }

    // MARK: 什么时候说

    func testFitWaitsUntilThingsSettle() {
        live(["point", "crisp"])
        clock.pass(149); XCTAssertEqual(fits.count, 0); clock.pass(1)
        XCTAssertEqual(sizes, [1206]); XCTAssertEqual(fits[0]["quality"] as? String, "auto"); XCTAssertEqual(fits[0].count, 3, "多一个字段电脑都不收")
        XCTAssertEqual(looks.count, 0, "用 fit 说就不用重开采集")
        for i in 1...40 { client.shown(1206 + i * 60); clock.pass(16) }
        XCTAssertEqual(sizes, [1206], "捏着的时候不连着发"); clock.pass(150); XCTAssertEqual(sizes, [1206, 3606])
        client.shown(3500); clock.pass(1000); XCTAssertEqual(sizes.count, 2, "差不到 8% 不说")
        client.shown(3606 / 2); clock.pass(150); XCTAssertEqual(sizes.last, 1803)
    }
    func testWaitsForTheFirstMeasure() {
        live(["desk", "point", "crisp"], px: 0); client.eyes(true); clock.pass(400); XCTAssertEqual(fits.count, 0, "页面还没摆好")
        client.shown(1206); clock.pass(150); XCTAssertEqual(sizes, [1206]); XCTAssertEqual(fits.count, 1)
    }
    func testDisplayForegroundAndReconnectSayItAgain() {
        live(["point", "crisp"]); clock.pass(150)
        client.show(display: "2"); XCTAssertEqual(looks.last?["display"] as? String, "2"); clock.pass(150); XCTAssertEqual(sizes, [1206, 1206])
        client.background(); clock.pass(5000); client.shown(2622); clock.pass(300); XCTAssertEqual(sizes.count, 2, "在后台不说")
        client.foreground(); clock.pass(150); XCTAssertEqual(sizes, [1206, 1206, 2622])
        mac.wire.drop(); clock.pass(500); XCTAssertEqual(mac.wires.count, 2); clock.pass(150); XCTAssertEqual(sizes, [2622])
    }
    func testNothingIsSaidUntilSomeoneLooks() {
        live(["desk", "point", "crisp"]); clock.pass(1000); XCTAssertEqual(fits.count, 0)
        client.use(.sharp); XCTAssertEqual(fits.count, 0)
        client.eyes(true); clock.pass(150); XCTAssertEqual(sizes, [1206]); XCTAssertEqual(fits[0]["quality"] as? String, "sharp"); XCTAssertEqual(looks.count, 0)
        client.eyes(false); client.shown(2622); clock.pass(1000); XCTAssertEqual(fits.count, 1)
        client.eyes(true); clock.pass(150); XCTAssertEqual(sizes, [1206, 2622])
    }
    func testSwitchingNeverTouchesThePicture() {
        live(["point", "crisp"]); clock.pass(150)
        mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay", "epoch": 3])
        let epoch = client.pointer.epoch, before = swaps; client.input(.down(.left))
        for q in [Quality.smooth, .sharp, .auto] {
            client.use(q); XCTAssertEqual(fits.last?["quality"] as? String, q.rawValue, "选了马上说，不用等"); XCTAssertEqual(client.snap.quality, q)
            XCTAssertEqual(client.snap.phase, .live); XCTAssertEqual(client.snap.link, .relay)
        }
        client.use(.auto); XCTAssertEqual(fits.count, 4, "点的还是这一档，不用再说")
        XCTAssertEqual(swaps, before); XCTAssertEqual(client.pointer.epoch, epoch); XCTAssertEqual(looks.count, 0); XCTAssertEqual(mac.wires.count, 1)
        XCTAssertFalse(mac.wire.got.contains { ($0["e"] as? JSON)?["k"] as? String == "up" }, "按着的键还按着")
    }

    // MARK: 老电脑

    /** 0.3.0：有 point，没有 crisp。 */
    func testOlderMacStillGetsAllThree() {
        live(["point"]); XCTAssertEqual(looks.last?["quality"] as? String, "auto")
        for q in [Quality.sharp, .smooth, .auto] { client.use(q); XCTAssertEqual(looks.last?["quality"] as? String, q.rawValue); XCTAssertEqual(client.snap.quality, q) }
        client.use(.sharp); client.shown(3600); clock.pass(1000); XCTAssertEqual(fits.count, 0, "它不认识 fit")
        mac.wire.drop(); clock.pass(500); XCTAssertEqual(looks.last?["quality"] as? String, "sharp", "重连以后还是选的那档")
    }
    /** 更早的连 point 都没有，只认得两个词，听到 auto 会断开。 */
    func testOldestMacNeverHearsAuto() {
        live([]); XCTAssertEqual(looks.count, 0)
        client.use(.sharp); XCTAssertEqual(looks.count, 0, "对它来说和自动是一回事，不用重开"); XCTAssertEqual(client.snap.quality, .sharp)
        client.use(.smooth); client.use(.auto); XCTAssertEqual(looks.compactMap { $0["quality"] as? String }, ["smooth", "sharp"])
        client.show(display: "2"); client.background(); client.foreground()
        XCTAssertFalse(looks.contains { $0["quality"] as? String == "auto" })
    }

    // MARK: 大图

    /** 一张几 MB 的原画走慢隧道，到齐之前一个字节都看不见。电脑保证最多走 0.9 秒，9 秒还没来才是真断了。 */
    func testSlowLargePictureIsNotADrop() {
        func wait(_ can: [String], _ ms: Double) -> Int {
            client.disconnect(); mac.wires = []; live(can)
            mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay", "epoch": 3])
            let n = looks.count; clock.pass(ms)
            return (mac.wires.count - 1) + (looks.count - n)
        }
        XCTAssertEqual(wait(["point", "crisp"], 9000), 0); XCTAssertGreaterThan(wait(["point"], 9000), 0)
        XCTAssertGreaterThan(wait(["point", "crisp"], 12_100), 0, "一张都没来就要重开")
    }
    /** 心跳没回音：12 秒算断，不用等到 18 秒。 */
    func testDeadLineIsNoticedInTwelveSeconds() {
        live(["point", "crisp"]); mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay", "epoch": 3])
        mac.wire.jpeg(); clock.pass(11_900); XCTAssertEqual(mac.wires.count, 1); clock.pass(4000); XCTAssertEqual(mac.wires.count, 2)
    }
    /** 电脑只在画面变了时才发图。桌面放着不动，连接好好的，不能去重开采集。 */
    func testStillDesktopIsLeftAlone() {
        func idle(_ local: Bool, _ quality: Quality) -> Int {
            client.disconnect(); mac.wires = []; client.use(quality); live(["point", "crisp"])
            mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay", "epoch": 3, "local": local]); mac.wire.jpeg()
            let n = looks.count
            for _ in 0..<60 { clock.pass(1000); mac.wire.say(["t": "pong", "at": 1]) }
            XCTAssertEqual(mac.wires.count, 1); return looks.count - n
        }
        for q in [Quality.auto, .sharp, .smooth] { XCTAssertEqual(idle(true, q), 0, q.rawValue) }
        XCTAssertGreaterThan(idle(false, .auto), 0, "没用上助手的画面还是定期补图，没图就是停了")
        // 重开以后又得等到第一张
        client.disconnect(); mac.wires = []; client.use(.auto); live(["point", "crisp"])
        mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay", "epoch": 3, "local": true]); mac.wire.jpeg()
        for _ in 0..<30 { clock.pass(1000); mac.wire.say(["t": "pong", "at": 1]) }
        mac.wire.say(["t": "look", "display": "1", "w": 1440, "h": 900, "link": "relay", "epoch": 4, "local": true])
        let n = looks.count
        for _ in 0..<8 { clock.pass(1000); mac.wire.say(["t": "pong", "at": 1]) }; XCTAssertEqual(looks.count, n, "从电脑重开那刻算起")
        for _ in 0..<5 { clock.pass(1000); mac.wire.say(["t": "pong", "at": 1]) }; XCTAssertGreaterThan(looks.count, n)
    }
    /** 花得压不动的图：4096 宽时有好几 MB。 */
    private nonisolated static func noise(_ w: Int, _ h: Int) -> [UInt8] {
        var px = [UInt32](repeating: 0, count: w * h), x: UInt32 = 7
        for i in 0..<px.count { if i % 2 == 0 { x ^= x << 13; x ^= x >> 17; x ^= x << 5 }; px[i] = x }
        let image = px.withUnsafeMutableBytes { CGContext(data: $0.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!.makeImage()! }
        return Array(UIImage(cgImage: image).jpegData(compressionQuality: 0.5)!)
    }
    private func footprint() -> Double {
        var info = task_vm_info_data_t(), n = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        _ = withUnsafeMutablePointer(to: &info) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(n)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &n) } }
        return Double(info.phys_footprint) / 1_048_576
    }
    func testLargeStillsAreShownAndDoNotPileUp() async throws {
        let bytes = Self.noise(4096, 2304)
        print("清晰度：4096×2304 的图 \(String(format: "%.1f", Double(bytes.count) / 1_048_576)) MB")
        XCTAssertGreaterThan(bytes.count, 4 << 20); XCTAssertLessThan(bytes.count + 23, SocketWire.messageLimit)
        let picture = Picture(clock: RealClock()); picture.link(.relay); picture.shown(CGSize(width: 1206, height: 678))
        var marks = [Double]()
        for i in 0..<24 {
            await withCheckedContinuation { go in picture.jpeg(bytes) { go.resume() } }
            XCTAssertTrue(picture.visible)
            if i % 8 == 7 { try await Task.sleep(for: .milliseconds(200)); marks.append(footprint()) }
        }
        XCTAssertEqual(picture.size, CGSize(width: 4096, height: 2304)); XCTAssertEqual(picture.view.stillFrame?.width, 4096, "放大要看细处，源图得留着")
        XCTAssertLessThanOrEqual(picture.preview?.width ?? 0, 1920)
        print("清晰度：连收 8、16、24 张以后内存 \(marks.map { Int($0) }) MB"); XCTAssertLessThan(marks[2] - marks[0], 60)
    }
    /** 每 8 个像素一条 1 像素的线：缩小以后每条都还在，深浅也一样。 */
    func testShrinkingKeepsEveryLine() throws {
        let w = 3024, h = 160
        var px = [UInt32](repeating: 0xffff_ffff, count: w * h)
        for y in 0..<h { for x in stride(from: 4, to: w, by: 8) { px[y * w + x] = 0xff00_0000 } }
        let image = px.withUnsafeMutableBytes { CGContext(data: $0.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!.makeImage()! }
        XCTAssertNil(Picture.shrink(image, CGSize(width: 3618, height: 192)), "比源图大就直接用源图")
        let small = try XCTUnwrap(Picture.shrink(image, CGSize(width: 1206, height: 64))); XCTAssertEqual(small.width, 1206)
        let data = try XCTUnwrap(small.dataProvider?.data as Data?), row = (0..<1206).map { Int(data[32 * small.bytesPerRow + $0 * 4]) }
        let lows = (0..<378).map { i -> Int in let c = Int((Double(i) * 8 + 4.5) / 3024 * 1206); return row[max(0, c - 1)...min(1205, c + 1)].min()! }
        print("清晰度：378 条线缩小以后最深 \(lows.min()!)、最浅 \(lows.max()!)（白是 255）")
        XCTAssertLessThan(lows.max()!, 215, "有线看不见了"); XCTAssertLessThan(lows.max()! - lows.min()!, 75, "有的深有的浅就是锯齿")
    }
    func testShrinkingVideoKeepsEveryLine() throws {
        func make(_ w: Int, _ h: Int) throws -> CVPixelBuffer {
            var p: CVPixelBuffer?
            CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &p)
            return try XCTUnwrap(p)
        }
        let big = try make(3024, 1964), small = try make(1206, 784)
        CVPixelBufferLockBaseAddress(big, [])
        let y = CVPixelBufferGetBaseAddressOfPlane(big, 0)!.assumingMemoryBound(to: UInt8.self), line = CVPixelBufferGetBytesPerRowOfPlane(big, 0)
        memset(y, 235, line * 1964); memset(CVPixelBufferGetBaseAddressOfPlane(big, 1)!, 90, CVPixelBufferGetBytesPerRowOfPlane(big, 1) * 982)
        for r in 0..<1964 { for x in stride(from: 4, to: 3024, by: 8) { y[r * line + x] = 16 } }
        CVPixelBufferUnlockBaseAddress(big, [])
        XCTAssertTrue(Picture.shrink(big, into: small))
        CVPixelBufferLockBaseAddress(small, .readOnly); defer { CVPixelBufferUnlockBaseAddress(small, .readOnly) }
        let out = CVPixelBufferGetBaseAddressOfPlane(small, 0)!.assumingMemoryBound(to: UInt8.self) + 400 * CVPixelBufferGetBytesPerRowOfPlane(small, 0)
        let lows = (1..<377).map { i -> Int in let c = Int((Double(i) * 8 + 4.5) / 3024 * 1206); return (max(0, c - 1)...min(1205, c + 1)).map { Int(out[$0]) }.min()! }
        print("清晰度：视频缩小以后最深 \(lows.min()!)、最浅 \(lows.max()!)（白是 235）")
        XCTAssertLessThan(lows.max()!, 195); XCTAssertLessThan(lows.max()! - lows.min()!, 50)
        XCTAssertEqual(CVPixelBufferGetBaseAddressOfPlane(small, 1)!.assumingMemoryBound(to: UInt8.self)[1000], 90, "颜色没跑")
    }
}

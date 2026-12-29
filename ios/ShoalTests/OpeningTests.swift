// 开屏什么时候播、什么时候不播、怎么收场，还有启动图和头一帧是不是同一张。
import MetalKit
import XCTest
@testable import Shoal

@MainActor final class OpeningTests: XCTestCase {
    private var window: UIWindow?
    override func tearDown() async throws { window?.isHidden = true; window = nil }

    func testPlaysOnceFromHomeScreen() {
        let o = Opening(plain: true)
        XCTAssertTrue(o.on)
        o.appeared(); o.finish()
        XCTAssertFalse(o.on)
        // 从后台回来、场景重建都还是这一个，再怎么叫也不会重播
        o.appeared(); o.entered(); o.finish()
        XCTAssertFalse(o.on)
    }
    func testStaysOutOfTheWay() {
        XCTAssertFalse(Opening(plain: false).on, "带启动参数的是测试和演示")
        XCTAssertFalse(Opening.shared.on, "单元测试自己也不播")
        let linked = Opening(plain: true)
        linked.entered()
        XCTAssertFalse(linked.on, "从提醒、小组件、快捷指令、链接进来")
    }
    func testNeverTwiceInARow() {
        let start = Date(), o = Opening(plain: true)
        XCTAssertTrue(o.covers(start), "还盖着就连上了")
        o.appeared(); o.finish(start.addingTimeInterval(1.2))
        XCTAssertTrue(o.covers(start), "开屏时就在连的，连上不再分一次水")
        XCTAssertFalse(o.covers(start.addingTimeInterval(5)), "播完以后才去连的，头一次照旧")
        // 点配对链接进来的没露过面，头一次连电脑那一段要留着
        let linked = Opening(plain: true)
        linked.entered()
        XCTAssertFalse(linked.covers(start))
    }

    private func show(calm: Bool, done: @escaping () -> Void) throws -> OpeningView {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let w = UIWindow(windowScene: scene), v = OpeningView(tint: .of(.abyss, night: true), night: true, calm: calm, appeared: {}, done: done)
        w.rootViewController = UIViewController()
        v.frame = w.bounds
        w.rootViewController!.view.addSubview(v)
        window = w
        w.isHidden = false
        return v
    }
    private func seconds(calm: Bool, then: (OpeningView) -> Void = { _ in }) async throws -> Double {
        let end = expectation(description: "收场"), from = CACurrentMediaTime()
        var at = 0.0
        let v = try show(calm: calm) { at = CACurrentMediaTime(); end.fulfill() }
        then(v)
        await fulfillment(of: [end], timeout: 4)
        XCTAssertNil(v.ocean, "收场就停笔，画布还回去")
        return at - from
    }
    func testRunsAboutASecondAndLetsGo() async throws {
        XCTAssertEqual(Dash.swim + Double(Mobile.pool.partMs) / 1000, 1.2, accuracy: 0.001)
        XCTAssertLessThanOrEqual(OpeningView.limit, 1.6)
        OceanView.warm()
        weak var ocean: OceanView?
        let took = try await seconds(calm: false) { ocean = $0.ocean; XCTAssertNotNil(ocean) }
        XCTAssertGreaterThan(took, 1)
        XCTAssertLessThan(took, OpeningView.limit + 0.1)
        window = nil
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNil(ocean)
    }
    func testLimitHoldsWithoutDrawing() async throws {
        // 一帧都没画出来也要让开
        let took = try await seconds(calm: false) { $0.ocean?.delegate = nil }
        XCTAssertEqual(took, OpeningView.limit, accuracy: 0.1)
    }
    func testTapSkips() async throws {
        let took = try await seconds(calm: false) { $0.touchesBegan([], with: nil) }
        XCTAssertLessThan(took, 0.4)
    }
    func testCalmOnlyFades() async throws {
        let took = try await seconds(calm: true) { XCTAssertNil($0.ocean, "减弱动态时不画水") }
        XCTAssertLessThan(took, 0.4)
    }

    /** 启动图就是头一帧。改了水或鲨鱼，用 TEST_RUNNER_SHOAL_LAUNCH=目录 跑这一条，把出来的几张放回 LaunchShark.imageset。 */
    func testLaunchPictureIsTheFirstFrame() throws {
        let out = ProcessInfo.processInfo.environment["SHOAL_LAUNCH"]
        for night in [false, true] {
            for (name, size, scale, w, h) in [("tall", CGSize(width: 480, height: 960), 3.0, UIUserInterfaceSizeClass.compact, UIUserInterfaceSizeClass.regular),
                                              ("wide", CGSize(width: 960, height: 480), 3.0, .compact, .compact),
                                              ("large", CGSize(width: 960, height: 960), 2.0, .regular, .regular)] {
                let drawn = try firstFrame(size, scale, night)
                if let out {
                    try XCTUnwrap(UIImage(cgImage: drawn).pngData()).write(to: URL(filePath: out).appending(path: "\(name)-\(night ? "night" : "day").png"))
                    continue
                }
                let traits = UITraitCollection { $0.userInterfaceStyle = night ? .dark : .light; $0.horizontalSizeClass = w; $0.verticalSizeClass = h; $0.displayScale = scale }
                let kept = try XCTUnwrap(UIImage(named: "LaunchShark", in: .main, compatibleWith: traits))
                XCTAssertEqual(kept.size, size, name)
                XCTAssertLessThan(try apart(XCTUnwrap(kept.cgImage), drawn), 1, "\(name) \(night) 和头一帧不是同一张")
            }
        }
    }
    private func firstFrame(_ size: CGSize, _ scale: CGFloat, _ night: Bool) throws -> CGImage {
        let v = OceanView(dash: true)
        v.frame = CGRect(origin: .zero, size: size)
        v.scene = WaterScene(kind: .arriving(busy: true)); v.night = night; v.tint = .of(.abyss, night: night)
        let device = try XCTUnwrap(v.device), wide = Int(size.width * scale), tall = Int(size.height * scale)
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: wide, height: tall, mipmapped: false)
        d.usage = [.renderTarget, .shaderRead]; d.storageMode = .shared
        let texture = try XCTUnwrap(device.makeTexture(descriptor: d)), pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = texture; pass.colorAttachments[0].loadAction = .clear; pass.colorAttachments[0].storeAction = .store
        let commands = try XCTUnwrap(device.makeCommandQueue()?.makeCommandBuffer())
        v.paint(commands, pass, CGSize(width: wide, height: tall))
        commands.commit(); commands.waitUntilCompleted()
        var bytes = [UInt8](repeating: 0, count: wide * tall * 4)
        texture.getBytes(&bytes, bytesPerRow: wide * 4, from: MTLRegionMake2D(0, 0, wide, tall), mipmapLevel: 0)
        return try XCTUnwrap(CGImage(width: wide, height: tall, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: wide * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
            bitmapInfo: [.byteOrder32Little, .init(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue)], provider: XCTUnwrap(CGDataProvider(data: Data(bytes) as CFData)), decode: nil, shouldInterpolate: false, intent: .defaultIntent))
    }
    /** 缩到一格一个点再比，平均差多少（0–255）。 */
    private func apart(_ a: CGImage, _ b: CGImage) throws -> Double {
        let w = 192, h = 192
        func small(_ i: CGImage) throws -> [UInt8] {
            var out = [UInt8](repeating: 0, count: w * h * 4)
            let c = try XCTUnwrap(CGContext(data: &out, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
            c.interpolationQuality = .medium
            c.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
            return out
        }
        let x = try small(a), y = try small(b)
        return zip(x, y).reduce(0.0) { $0 + abs(Double($1.0) - Double($1.1)) } / Double(x.count)
    }
}

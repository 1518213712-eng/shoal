import Foundation
import CoreImage
import CoreVideo
import VideoToolbox

/// 一路画面怎么发：动的时候发小图，停下来补一张手机用得上的大图。
/// 不碰录屏，喂什么图都行，所以测试用编的画面走的也是这里。
final class Frames {
    /// 抓屏的回调也排在这条队列上，下面的状态只在这里读写。
    let queue = DispatchQueue(label: "screen.jpeg", qos: .userInteractive)
    /// 帧头长度的最高位：这张是动着的时候发的，后面还有更清楚的。
    static let movingBit: UInt32 = 1 << 31
    /// 次高位：不是一整张 JPEG，是几块拼的，格式见 pack。
    static let tiledBit: UInt32 = 1 << 30
    /// 网关一张收 16 MB，超了会当管道坏了换掉助手。
    static let most = 15 << 20
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let space = CGColorSpaceCreateDeviceRGB()
    private let epoch: UInt32
    private let out: (Data) -> Void
    private var quality: String
    private var still: Int
    /// 动的时候长边多少，采集窗口看网速和编码定。
    private var pace = 1280
    /// 动的时候两张至少隔多少毫秒。中转一秒只发十来张，多编的都是白费。
    private var gap = 0
    private var last = Date.distantPast, sentAt = Date.distantPast
    private var sentEdge = 0
    private var ended = false
    private var finish: DispatchWorkItem?
    /// 停下以后系统不会再给一帧。要补原画、手机放大了要更细，都靠手里这张。
    private var latest: CVPixelBuffer?
    /// 对方手里那张原画是从哪张来的。之后小的变化都跟它比，只发变了的那块：打字、点按钮不用再编解一整张。
    private var base: (image: CVPixelBuffer, edge: Int, id: UInt32)? { didSet { patched = .null } }
    /// 在 base 上补过的地方，一直累着：变了又变回去的也要重发，中间丢了一块，下一块也盖得住。
    private var patched = CGRect.null
    /// 系统的硬件缩放：比 Core Image 的好算法省一大半处理器，小字也不断笔画。
    private var scaler: VTPixelTransferSession?
    /// 动和静各一块，来回换尺寸不用反复申请。
    private var spare: [CVPixelBuffer] = []

    init(_ epoch: UInt32, _ quality: String, _ still: Int, _ out: @escaping (Data) -> Void) {
        self.epoch = epoch; self.quality = quality; self.still = still; self.out = out
    }

    func end() {
        queue.async { self.ended = true; self.finish?.cancel(); self.finish = nil; self.latest = nil; self.base = nil }
    }
    func fit(_ quality: String, _ still: Int) {
        queue.async {
            let looser = quality == self.quality && still <= self.sentEdge
            self.quality = quality; self.still = still
            // 双指放大时一秒来好几次，等它停一停再补。缩小了不用重发，眼前这张更清楚。
            if !looser, self.latest != nil { self.settle(120) }
        }
    }
    func pace(_ edge: Int, _ gap: Int) { queue.async { self.pace = edge; self.gap = gap } }

    func take(_ buffer: CVPixelBuffer) {
        guard !ended else { return }
        let now = Date(), moving = now.timeIntervalSince(last) < 0.14
        last = now
        latest = buffer
        if quality == "smooth" { return send(buffer, still, 0.94, false) }
        // 清晰档一秒三十多张。跳过的那张也要有着落，不然停在上一张。
        let wait = Double(quality == "sharp" ? max(27, gap) : gap) / 1000 - now.timeIntervalSince(sentAt) - 0.003
        if moving, wait > 0 { return settle(max(1, Int(wait * 1000)), moving: true) }
        step(buffer, moving)
    }

    private func step(_ buffer: CVPixelBuffer, _ moving: Bool) {
        if quality == "sharp" { send(buffer, still, moving && still > 1920 ? 0.8 : 0.94, moving) }
        else { send(buffer, moving ? min(pace, still) : still, moving ? 0.72 : 0.94, moving) }
        if moving { settle(110) }
    }

    private func settle(_ ms: Int, moving: Bool = false) {
        finish?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self, !self.ended, let frame = self.latest else { return }
            self.finish = nil
            self.step(frame, moving)
        }
        finish = item
        queue.asyncAfter(deadline: .now() + .milliseconds(ms), execute: item)
    }

    private func send(_ buffer: CVPixelBuffer, _ edge: Int, _ quality: Double, _ moving: Bool) {
        if !moving { finish?.cancel(); finish = nil }
        sentAt = Date()
        let w = CVPixelBufferGetWidth(buffer), h = CVPixelBufferGetHeight(buffer), size = Self.size(w, h, edge)
        var part: CGRect?
        if moving || self.quality == "smooth" { base = nil }
        else if let base, base.edge == edge, let now = Self.changed(base.image, buffer) {
            // 一点没变：对方手里那张就是最新的
            if now.isNull, patched.isNull { return }
            let box = patched.union(now)
            let kx = Double(size.0) / Double(w), ky = Double(size.1) / Double(h)
            let r = CGRect(x: box.minX * kx, y: box.minY * ky, width: box.width * kx, height: box.height * ky).insetBy(dx: -4, dy: -4).integral
                .intersection(CGRect(x: 0, y: 0, width: size.0, height: size.1))
            if r.width * r.height * 3 < Double(size.0 * size.1) { part = r; patched = box }
        }
        guard let shown = size == (w, h) ? buffer : shrink(buffer, size.0, size.1) else { return }
        // 一张原画浏览器解一次要三十多毫秒。切成几条，它几个线程一起解。
        let strips = size.0 * size.1 > 3_000_000 ? 4 : 1, tall = (size.1 / strips + 15) & ~15
        let rects = part.map { [$0] } ?? (0..<strips).map { i in
            CGRect(x: 0, y: i * tall, width: size.0, height: min(tall, size.1 - i * tall))
        }
        for q in [quality, 0.7, 0.4] {
            let jpegs = rects.compactMap { encode(shown, $0, q) }
            guard jpegs.count == rects.count else { return }
            let still = !moving && self.quality != "smooth"
            if still, part == nil { base = (buffer, edge, (base?.id ?? serial) &+ 1); serial = base!.id }
            let body = still || strips > 1 ? pack(size, rects, jpegs, part == nil, still ? base!.id : 0) : jpegs[0]
            if body.count > Self.most { base = nil; continue }
            var data = Data(capacity: body.count + 8)
            Self.put(&data, epoch)
            Self.put(&data, UInt32(body.count) | (moving ? Self.movingBit : 0) | (body[0] == 0xff ? 0 : Self.tiledBit))
            data.append(body)
            sentEdge = edge
            return out(data)
        }
    }
    private var serial: UInt32 = 0

    private static func put<T: FixedWidthInteger>(_ data: inout Data, _ n: T) { withUnsafeBytes(of: n.bigEndian) { data.append(contentsOf: $0) } }

    /// 全是大端：整张的宽、高、块数、是不是整张（各 2 字节），原画编号（4 字节）；每块的 x、y、宽、高（各 2 字节）和字节数（4 字节）；最后是一块块 JPEG。
    /// 不是整张的，编号说的是补在哪一张上。
    private func pack(_ size: (Int, Int), _ rects: [CGRect], _ jpegs: [Data], _ whole: Bool, _ id: UInt32) -> Data {
        var d = Data()
        for n in [size.0, size.1, rects.count, whole ? 1 : 0] { Self.put(&d, UInt16(n)) }
        Self.put(&d, id)
        for (r, j) in zip(rects, jpegs) {
            for n in [r.minX, r.minY, r.width, r.height] { Self.put(&d, UInt16(n)) }
            Self.put(&d, UInt32(j.count))
        }
        for j in jpegs { d.append(j) }
        return d
    }

    /// r 从左上角算。Core Image 的原点在左下。
    private func encode(_ buffer: CVPixelBuffer, _ r: CGRect, _ quality: Double) -> Data? {
        let h = Double(CVPixelBufferGetHeight(buffer)), key = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
        var image = CIImage(cvPixelBuffer: buffer)
        if r.size != image.extent.size {
            image = image.cropped(to: CGRect(x: r.minX, y: h - r.maxY, width: r.width, height: r.height)).transformed(by: CGAffineTransform(translationX: -r.minX, y: r.maxY - h))
        }
        return context.jpegRepresentation(of: image, colorSpace: space, options: [key: quality])
    }

    /// 两张图哪一块不一样（从左上角算）。一样就是 .null，比不了是 nil。
    static func changed(_ a: CVPixelBuffer, _ b: CVPixelBuffer) -> CGRect? {
        let w = CVPixelBufferGetWidth(a), h = CVPixelBufferGetHeight(a)
        guard w == CVPixelBufferGetWidth(b), h == CVPixelBufferGetHeight(b),
              CVPixelBufferGetPixelFormatType(a) == kCVPixelFormatType_32BGRA, CVPixelBufferGetPixelFormatType(b) == kCVPixelFormatType_32BGRA else { return nil }
        CVPixelBufferLockBaseAddress(a, .readOnly); CVPixelBufferLockBaseAddress(b, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(a, .readOnly); CVPixelBufferUnlockBaseAddress(b, .readOnly) }
        guard let p = CVPixelBufferGetBaseAddress(a), let q = CVPixelBufferGetBaseAddress(b) else { return nil }
        let pr = CVPixelBufferGetBytesPerRow(a), qr = CVPixelBufferGetBytesPerRow(b)
        func same(_ y: Int, _ from: Int, _ n: Int) -> Bool { memcmp(p + y * pr + from, q + y * qr + from, n) == 0 }
        var top = 0, end = h
        while top < h, same(top, 0, w * 4) { top += 1 }
        if top == h { return .null }
        while same(end - 1, 0, w * 4) { end -= 1 }
        // 左右不用找得太细，十六个像素一格就够
        let cell = 64, cells = (w * 4 + cell - 1) / cell
        var left = cells, right = 0
        for y in top..<end {
            var i = 0
            while i < left, same(y, i * cell, min(cell, w * 4 - i * cell)) { i += 1 }
            left = min(left, i)
            var j = cells
            while j > right, same(y, (j - 1) * cell, min(cell, w * 4 - (j - 1) * cell)) { j -= 1 }
            right = max(right, j)
        }
        return CGRect(x: left * 16, y: top, width: min(w, right * 16) - left * 16, height: end - top)
    }

    private func shrink(_ buffer: CVPixelBuffer, _ w: Int, _ h: Int) -> CVPixelBuffer? {
        if scaler == nil { VTPixelTransferSessionCreate(allocator: nil, pixelTransferSessionOut: &scaler) }
        var small = spare.first { CVPixelBufferGetWidth($0) == w && CVPixelBufferGetHeight($0) == h }
        if small == nil {
            CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:], kCVPixelBufferMetalCompatibilityKey: true] as CFDictionary, &small)
            if let small { spare = [small] + spare.prefix(1) }
        }
        guard let scaler, let small, VTPixelTransferSessionTransferImage(scaler, from: buffer, to: small) == noErr else { return nil }
        // 抓来的图带着屏幕自己的颜色，跟着一起过去，不然缩过的和没缩的颜色不一样
        CVBufferPropagateAttachments(buffer, small)
        return small
    }

    /// 宽高都要是偶数：奇数的 H.264 硬件编不了，浏览器会悄悄换成软件编。
    static func size(_ w: Int, _ h: Int, _ edge: Int) -> (Int, Int) {
        let k = min(1, Double(edge) / Double(max(w, h)))
        return (max(2, Int((Double(w) * k).rounded()) & ~1), max(2, Int((Double(h) * k).rounded()) & ~1))
    }
}

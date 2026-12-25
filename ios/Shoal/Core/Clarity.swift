// 清晰度：画面在这块屏幕上占多少物理像素、什么时候值得告诉电脑、选过的档怎么记。只管算，都有测试。
import CoreGraphics
import Foundation

enum Clarity {
    /** 手指停下多久才算停稳。 */
    static let settle = 150.0
    static let limit = 320...16384

    /** 整块电脑画面的长边此刻占多少个物理像素。shown 是放大以后的大小（点）。 */
    static func span(_ shown: CGSize, scale: CGFloat) -> Int {
        let long = max(shown.width, shown.height) * scale
        guard long.isFinite, long > 0 else { return 0 }
        return min(limit.upperBound, max(limit.lowerBound, Int(min(long, CGFloat(limit.upperBound)).rounded())))
    }
    /** 差得不多就不说：电脑每换一次尺寸都要重编一张整图。 */
    static func worth(_ px: Int, after last: Int?) -> Bool {
        guard let last else { return true }
        return abs(px - last) * 100 >= last * 8
    }

    private static let key = "clarity", old = "quality"
    /**
     旧版把「清晰」当默认值存过，分不出是不是人选的，所以旧的只认「流畅」：那只能是点出来的。
     新的另起一个名字存，存了就一定是人选的。
     */
    static func saved(_ box: UserDefaults) -> Quality {
        if let q = Quality(rawValue: box.string(forKey: key) ?? "") { return q }
        return box.string(forKey: old) == Quality.smooth.rawValue ? .smooth : .auto
    }
    static func save(_ q: Quality, _ box: UserDefaults) { box.set(q.rawValue, forKey: key) }
}

/**
 画面摆在哪儿，对齐到物理像素：不对齐的话，一个点会摊到两排像素上，1 像素的线就糊了。
 宽高取偶数，视频的色彩是两个像素合一份，单数对不上。
 */
struct PixelRect: Equatable {
    let rect: CGRect, size: CGSize
    init(_ r: CGRect, scale: CGFloat) {
        func even(_ v: CGFloat) -> CGFloat { max(2, (v * scale / 2 - 0.01).rounded(.up) * 2) }
        size = CGSize(width: even(r.width), height: even(r.height))
        let x = (r.midX * scale - size.width / 2).rounded(), y = (r.midY * scale - size.height / 2).rounded()
        rect = CGRect(x: x / scale, y: y / scale, width: size.width / scale, height: size.height / scale)
    }
}

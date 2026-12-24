// 水色，和 shared/waters.ts 一份颜色。ios/test.sh 会把两边逐个比一遍，改颜色先改那边。
import SwiftUI

enum Hue: String, CaseIterable { case dawn, reef, ember, abyss, ink }

struct Tint: Equatable {
    /** 底色、面板、水的底、水、光、能点的、压在能点的上面的字。 */
    let bg, panel, deep, mid, lit, accent, on: UInt32

    static func of(_ hue: Hue, night: Bool) -> Tint {
        let colors = Mobile.waters[hue.rawValue]![night ? "night" : "day"]!
        func hex(_ key: String) -> UInt32 { UInt32(colors[key]!.dropFirst(), radix: 16)! }
        return Tint(bg: hex("bg"), panel: hex("panel"), deep: hex("deep"), mid: hex("mid"), lit: hex("lit"), accent: hex("accent"), on: hex("on"))
    }
}

/** 电脑上选的水色。tide 跟着手机的钟点走。 */
enum Water {
    static func hue(at hour: Int) -> Hue { hour >= 5 && hour < 8 ? .dawn : hour >= 8 && hour < 16 ? .reef : hour >= 16 && hour < 19 ? .ember : .abyss }
    /** 还没连过电脑时没有水色可跟，用深海。 */
    static func hue(_ water: String?, now: Date = Date()) -> Hue {
        guard let water else { return .abyss }
        return Hue(rawValue: water) ?? hue(at: Calendar.current.component(.hour, from: now))
    }
    static func known(_ s: String?) -> String? { s.flatMap { $0 == "tide" || Hue(rawValue: $0) != nil ? $0 : nil } }
}

extension Color {
    init(_ hex: UInt32) { self.init(.sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255) }
    /** 只用在「在等你」。 */
    static let waiting = Color(0xffd23f)
}
func rgb(_ hex: UInt32) -> SIMD3<Float> { SIMD3(Float(hex >> 16 & 255), Float(hex >> 8 & 255), Float(hex & 255)) / 255 }

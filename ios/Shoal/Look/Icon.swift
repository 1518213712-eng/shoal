import SwiftUI

/** 桌面那套 16 格线条图标，名字见 product/mobile/icons.json 和桌面 bits.ts。颜色跟着字走，大小跟着系统字号走。 */
struct DeskIcon: View {
    let name: String
    @ScaledMetric private var side: CGFloat
    init(_ name: String, size: CGFloat = 18, with style: Font.TextStyle = .body) {
        self.name = name
        _side = ScaledMetric(wrappedValue: size, relativeTo: style)
    }
    var body: some View {
        Group {
            if name == "gamecontroller" {
                Image(systemName: name).font(.system(size: min(side, 28), weight: .medium))
            } else if name == "save" || name == "share" {
                Image(systemName: name == "save" ? "square.and.arrow.down" : "square.and.arrow.up").font(.system(size: min(side, 28), weight: .regular))
            } else {
                Image("ic-" + name).resizable().renderingMode(.template).scaledToFit()
            }
        }.frame(width: min(side, 28), height: min(side, 28)).accessibilityHidden(true)
    }
}

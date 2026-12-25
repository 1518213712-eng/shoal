import SwiftUI
import WidgetKit

@main struct ShoalWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "glance", provider: Source()) { Board(at: $0) }
            .configurationDisplayName("name").description("about")
            .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
            .contentMarginsDisabled()
    }
}

/** 字跟着 App 选的语言；还没有数据时跟着系统。 */
struct Say {
    let en: Bool
    init(_ g: Glance?) { en = (g?.lang ?? (Bundle.main.preferredLocalizations.first?.hasPrefix("zh") == true ? "zh" : "en")) == "en" }
    func callAsFunction(_ key: String) -> String { en ? Mobile.ui[key] ?? key : key }
    var locale: Locale { Locale(identifier: en ? "en" : "zh-Hans") }
    var idle: String { en ? Mobile.remote.en.emptyTitle : Mobile.remote.zh.emptyTitle }
    func line(_ g: Glance) -> String { self("在做 {a}，等你 {b}").replacingOccurrences(of: "{a}", with: String(g.work)).replacingOccurrences(of: "{b}", with: String(g.ask)) }
    /** 圆的那格只放得下几个字。 */
    func short(_ g: Glance, _ now: Date) -> String {
        Calendar.current.isDate(g.at, inSameDayAs: now) ? g.at.formatted(.dateTime.hour().minute().locale(locale)) : g.at.formatted(.dateTime.month(.defaultDigits).day().locale(locale))
    }
    /** 新鲜的不写。 */
    func age(_ at: Moment) -> String? {
        guard let g = at.glance else { return nil }
        switch at.age {
        case .fresh: return nil
        case let .minutes(n): return (en ? Mobile.remote.en.timeMinutesAgo : Mobile.remote.zh.timeMinutesAgo).replacingOccurrences(of: "{n}", with: String(n))
        case .old:
            let time = g.at.formatted(.dateTime.hour().minute().locale(locale))
            return Calendar.current.isDate(g.at, inSameDayAs: at.date) ? time : g.at.formatted(.dateTime.month(.abbreviated).day().locale(locale)) + " " + time
        }
    }
}

struct Board: View {
    let at: Moment
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var mode
    private var look: Look { Look(hue: Water.hue(at.glance?.water, now: at.date), night: mode != .fullColor || (at.glance?.night ?? (scheme == .dark))) }
    private var link: URL? { at.glance?.talk.flatMap { talk($0, ask: true) } }
    var body: some View {
        switch family {
        case .systemSmall, .systemMedium:
            Home(at: at, look: look, wide: family == .systemMedium, plain: mode != .fullColor)
                .widgetURL(link)
                .containerBackground(for: .widget) { Sheet { Water2D.sea($0, look) } }
        default:
            Locked(at: at, family: family).widgetURL(link).containerBackground(.clear, for: .widget)
        }
    }
}
private func talk(_ id: String, ask: Bool) -> URL? {
    var u = URLComponents(string: "shoal://talk")!
    u.queryItems = [URLQueryItem(name: "id", value: id)] + (ask ? [URLQueryItem(name: "ask", value: "1")] : [])
    return u.url
}

/** 铺满的一张图，多大就画多大。 */
private struct Sheet: View {
    let make: (CGSize) -> CGImage?
    var body: some View {
        GeometryReader { g in
            if let image = make(g.size) { Image(decorative: image, scale: 1).resizable().interpolation(.none).frame(width: g.size.width, height: g.size.height) }
        }
    }
}
private struct Shark: View {
    let face: Face?, look: Look
    var length = 26.0, tilt = 0.0, flip = false
    var body: some View {
        if let image = Water2D.shark(face, look, length: length, tilt: tilt) {
            // 一格四个像素，按三倍屏一比一摆
            Image(decorative: image, scale: 3).interpolation(.none).scaleEffect(x: flip ? -1 : 1)
        }
    }
}

private struct Home: View {
    let at: Moment, look: Look, wide: Bool
    /** 着色或透明：底由系统给，颜色由系统染。 */
    let plain: Bool
    private var say: Say { Say(at.glance) }
    private var ink: Color { plain ? .primary : look.ink }
    private var soft: Color { plain ? .primary.opacity(0.78) : look.soft }
    private var amber: Color { plain ? .primary : look.paint("amber") }

    var body: some View {
        ZStack(alignment: .topLeading) {
            if plain { Sheet { Water2D.light($0) } }
            GeometryReader { g in school(g.size) }
            Group {
                if let g = at.glance { if wide { medium(g) } else { small(g) } } else { bare }
            }.padding(.horizontal, 15).padding(.bottom, 13).padding(.top, 31)
        }.foregroundStyle(ink)
    }

    /** 在做的几家游着；没有在做的，水就空着。还没连上时游一条不属于哪家的。 */
    private func school(_ size: CGSize) -> some View {
        let faces = at.glance.map { $0.rows.map { Face.of($0.face) as Face? } } ?? [nil]
        let left = wide ? min(size.width * 0.34, 124) : size.width
        // 数字在下，名字在上，鱼走中间那一条
        let spots: [(x: CGFloat, y: CGFloat, long: Double, tilt: Double, flip: Bool)] = at.glance == nil
            ? [(wide ? size.width * 0.8 : size.width * 0.66, wide ? 72 : 74, 40, -0.22, false)]
            : [(left * 0.70, 78, 27, -0.16, false), (left * 0.30, 88, 20, 0.10, true), (left * 0.88, 100, 16, 0.12, false)]
        return ZStack {
            ForEach(Array(zip(faces, spots).enumerated()), id: \.offset) { _, one in
                Shark(face: one.0, look: look, length: one.1.long, tilt: one.1.tilt, flip: one.1.flip).position(x: one.1.x, y: one.1.y)
            }
        }.opacity(at.age == .old ? 0.4 : 1).widgetAccentable()
    }

    private func head(_ g: Glance) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(g.mac).font(.system(size: 15, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7)
            if let age = say.age(at) { Text(age).font(.system(size: 11, weight: .medium)).foregroundStyle(soft).lineLimit(1).minimumScaleFactor(0.8) }
        }
    }
    private func count(_ n: Int, _ label: String, _ color: Color) -> some View {
        VStack(alignment: .leading, spacing: -2) {
            Text(String(n)).font(.system(size: 34, weight: .semibold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5).foregroundStyle(n == 0 ? soft : color).widgetAccentable().opacity(at.age == .old ? 0.5 : 1)
            Text(label).font(.system(size: 12, weight: .medium)).foregroundStyle(soft).lineLimit(1).minimumScaleFactor(0.8)
        }
    }
    private func counts(_ g: Glance) -> some View {
        HStack(alignment: .bottom, spacing: wide ? 16 : 26) {
            count(g.work, say("在做"), ink)
            count(g.ask, say("等你"), amber)
        }.accessibilityElement(children: .ignore).accessibilityLabel(say.line(g))
    }
    private func small(_ g: Glance) -> some View {
        VStack(alignment: .leading, spacing: 0) { head(g); Spacer(minLength: 0); counts(g) }.frame(maxWidth: .infinity, alignment: .leading)
    }
    private func medium(_ g: Glance) -> some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 0) { head(g); Spacer(minLength: 0); counts(g) }.frame(width: 104, alignment: .leading)
            VStack(alignment: .leading, spacing: 0) {
                if g.rows.isEmpty { Text(say.idle).font(.system(size: 13)).foregroundStyle(soft) }
                VStack(alignment: .leading, spacing: 5) { ForEach(g.rows, id: \.id) { row($0, g) } }
                Spacer(minLength: 4)
                buttons
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
    }
    @ViewBuilder private func row(_ r: Glance.Row, _ g: Glance) -> some View {
        let start = Date(timeIntervalSince1970: r.since / 1000)
        let line = HStack(spacing: 6) {
            Mark(face: Face.of(r.face), night: look.night)
            Text(r.title ?? r.name).font(.system(size: 13, weight: .medium)).lineLimit(1).privacySensitive()
            Spacer(minLength: 2)
            Group {
                // 旧了就停在当时的数上，不接着往上走
                if at.age == .fresh, start <= at.date { Text(start, style: .timer) } else { Text(spent(g.at.timeIntervalSince(start))) }
            }.font(.system(size: 11, design: .monospaced)).foregroundStyle(soft).multilineTextAlignment(.trailing).lineLimit(1).frame(width: at.date.timeIntervalSince(start) > 3300 ? 48 : 35, alignment: .trailing)
        }.opacity(at.age == .old ? 0.75 : 1)
        if let url = talk(r.id, ask: false) { Link(destination: url) { line } } else { line }
    }
    private func spent(_ s: TimeInterval) -> String {
        let s = Int(min(359_999, max(0, s)))
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }
    private var buttons: some View {
        HStack(spacing: 8) {
            button("ic-plus", say("新对话"), "shoal://new")
            button("ic-display", say("电脑屏幕"), "shoal://screen")
        }
    }
    private func button(_ icon: String, _ title: String, _ url: String) -> some View {
        let shape = RoundedRectangle(cornerRadius: CGFloat(Mobile.look.radius.button))
        return Link(destination: URL(string: url)!) {
            HStack(spacing: 5) {
                Image(icon).resizable().renderingMode(.template).scaledToFit().frame(width: 14, height: 14)
                Text(title).font(.system(size: 13, weight: .medium)).lineLimit(1).minimumScaleFactor(0.8)
            }.padding(.horizontal, 7).frame(maxWidth: .infinity).frame(height: 32)
                .background { if plain { shape.fill(.primary.opacity(0.14)) } else { shape.fill(look.paint("pick")).strokeBorder(look.paint("pickLine"), lineWidth: 1) } }
        }
    }
    /** 没有数的两种：还没连过电脑；和 App 共用不了数据。 */
    private var bare: some View {
        VStack(alignment: .leading, spacing: 0) {
            Image("ic-display").resizable().renderingMode(.template).scaledToFit().frame(width: 26, height: 26).widgetAccentable()
            Spacer(minLength: 0)
            Text(say(at.state == .apart ? "点开查看" : "打开 App 连上电脑")).font(.system(size: 15, weight: .semibold)).lineLimit(2).minimumScaleFactor(0.8)
            if wide, at.state == .apart { buttons.padding(.top, 10) }
        }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

/** 哪一家的标记。纯黑的那两个夜里反成白的。 */
private struct Mark: View {
    let face: Face, night: Bool
    @Environment(\.widgetRenderingMode) private var mode
    var body: some View {
        // 着色、透明时黑标记去了色还是黑的，看不见：这种只留形状，颜色交给系统
        let image = Image("face-" + face.key).resizable().widgetAccentedRenderingMode(face.invert ? .accented : .desaturated).scaledToFit().frame(width: 16, height: 16)
        if face.invert && night && mode == .fullColor { image.colorInvert() } else { image }
    }
}

private struct Locked: View {
    let at: Moment, family: WidgetFamily
    private var say: Say { Say(at.glance) }
    private var none: String { say(at.state == .apart ? "点开查看" : "打开 App 连上电脑") }
    private var dim: Double { at.age == .old ? 0.55 : 1 }
    var body: some View {
        switch family {
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                if let g = at.glance {
                    // 有等你的先说等你的：那个要人动手
                    let ask = g.ask > 0
                    VStack(spacing: -2) {
                        Text(String(ask ? g.ask : g.work)).font(.system(size: 26, weight: .semibold)).monospacedDigit().minimumScaleFactor(0.5).widgetAccentable()
                        Text(at.age == .old ? say.short(g, at.date) : say(ask ? "等你" : "在做")).font(.system(size: 11, weight: .medium)).minimumScaleFactor(0.6).lineLimit(1)
                    }.padding(5).opacity(dim)
                } else { Image("ic-display").resizable().renderingMode(.template).scaledToFit().frame(width: 24, height: 24).widgetAccentable() }
            }.accessibilityElement(children: .ignore).accessibilityLabel(at.glance.map(say.line) ?? none)
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 2) {
                if let g = at.glance {
                    HStack(spacing: 4) {
                        Image("ic-display").resizable().renderingMode(.template).scaledToFit().frame(width: 13, height: 13)
                        Text([g.mac, say.age(at)].compactMap { $0 }.joined(separator: " · ")).font(.system(size: 12, weight: .medium)).lineLimit(1).minimumScaleFactor(0.8)
                    }.opacity(0.8)
                    Text(say.line(g)).font(.system(size: 17, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7).widgetAccentable().opacity(dim)
                } else { Text(none).font(.system(size: 14, weight: .semibold)).lineLimit(2) }
            }.frame(maxWidth: .infinity, alignment: .leading)
        default:
            if let g = at.glance, let age = say.age(at) {
                // 这一行和日期挤在一起，放不下就先去图案，再只留要紧的那个数；多久以前不能截掉
                let main = g.ask > 0 ? say("等你") + " \(g.ask)" : say("在做") + " \(g.work)"
                ViewThatFits {
                    Label { Text(say.line(g) + " · " + age) } icon: { Image("ic-display") }
                    Text(say.line(g) + " · " + age)
                    Text(main + " · " + age)
                }
            } else { Label { Text(at.glance.map(say.line) ?? none) } icon: { Image("ic-display") } }
        }
    }
}

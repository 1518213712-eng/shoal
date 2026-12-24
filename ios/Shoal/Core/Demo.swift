// 演示：不连电脑，用写死的假数据，给截图用。只有带启动参数 -demo <哪一屏> 时才有。
// 例：xcrun simctl launch <模拟器> io.github.1518213712-eng.shoal -demo asks -water abyss
import SwiftUI
import UIKit

@MainActor final class Demo {
    enum Shot: String { case windows, nowindows, queued, source, nofiles, nojobs, nochats, menu, compose, sidebar, computer, idle, arrival, locked, curtain, frozen, home, first, scan, paste, connecting, wait, live, touch, keyboard, asks, open, choice, multi, progress, detail, lost, away, settings, guide, denied, viewonly }
    let shot: Shot, water: String, macs: [Mac]
    private var talks: [Talk] = [], en: Bool

    var viewed: Int?
    var windows: [DeskWindow] {
        guard shot != .nowindows else { return [] }
        return [
            DeskWindow(id: 1, app: "Shoal", title: "", display: "1", w: 1280, h: 800),
            DeskWindow(id: 2, app: "Safari", title: T("天气应用"), display: "1", w: 1080, h: 720),
            DeskWindow(id: 3, app: "Terminal", title: "", display: "1", w: 800, h: 500)
        ]
    }
    static func fromArguments() -> Demo? {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-demo") else { return nil }
        let shot = args.indices.contains(i + 1) ? Shot(rawValue: args[i + 1]) ?? .home : .home
        let water = args.firstIndex(of: "-water").flatMap { args.indices.contains($0 + 1) ? Water.known(args[$0 + 1]) : nil } ?? "abyss"
        return Demo(shot, water: water)
    }
    /** 截横屏用：模拟器没有转屏的命令，应用自己转。 */
    static var sideways: Bool { ProcessInfo.processInfo.arguments.contains("-side") }

    init(_ shot: Shot, water: String) {
        self.shot = shot; self.water = water
        en = Bundle.main.preferredLocalizations.first?.hasPrefix("zh") != true
        let key = DeviceKey(id: "demo", key: B64.encode([UInt8](repeating: 0, count: 32)))
        macs = shot == .first ? [] : [
            Mac(origin: "https://shark.example.com", name: "MacBook Pro", device: key, water: water, added: .now, seen: .now.addingTimeInterval(-2 * 3600)),
            Mac(origin: "https://studio.example.com", name: en ? "Studio Mac" : "工作室的 Mac", device: key, water: "reef", added: .now, seen: .now.addingTimeInterval(-26 * 3600)),
        ]
    }

    func start(_ m: AppModel) {
        m.macs = macs
        var s = Snapshot()
        s.water = water
        s.mac = "MacBook Pro"
        talks = makeTalks()
        switch shot {
        case .home, .first: break
        case .locked: m.locked = true; m.curtain = true; m.canVerify = false
        case .curtain: m.active = false; m.curtain = true
        case .scan: later(0.3) { m.panel = .scan }
        case .paste: later(0.3) { m.panel = .paste }
        case .settings, .computer: s = onAir(s); m.picture.demo(DemoDesk.draw(en)); m.panel = shot == .settings ? .settings:.computer
        case .arrival: s.phase = .connecting; later(0.1) { self.connect(m) }
        case .connecting: s.phase = .connecting
        case .wait: s.phase = .wait
        case .away: s.phase = .away; s.usingDevice = true
        case .denied: s.phase = .denied
        default:
            s = onAir(s)
            m.picture.demo(DemoDesk.draw(en))
        }
        if shot == .frozen { s.frozen = true; s.link = nil; m.picture.swap(); m.picture.pause() }
        if shot == .lost { s.phase = .reconnecting; s.link = nil; s.rtt = nil }
        if shot == .viewonly { s.inputAllowed = false }
        if [.asks, .open, .choice, .multi, .progress, .detail].contains(shot) { s.asks = asks() }
        if shot == .keyboard { s.asks = asks() }
        if shot == .windows || shot == .nowindows {
            viewed = shot == .windows ? 1 : nil
            m.panel = .windows
        }
        m.changed(s)
        MoreDemo.show(m)
        switch shot {
        case .arrival:
            #if DEBUG && targetEnvironment(simulator)
            if ProcessInfo.processInfo.arguments.contains("-tour") {
                m.settings.appearance = "dark"
                m.settings.palette = "abyss"
            }
            #endif
        case .touch: m.settings.tallMode = .direct; later(0.1) { m.side.toggle(); m.side.toggle() }
        case .keyboard: later(0.8) { m.openKeys(); m.keys.tap(.cmd); m.composing = self.en ? "" : "tian qi" }
        case .open, .choice, .multi: later(0.6) { if let id = m.gate.front { m.gate.flip(id, true); m.tickCards() } }
        case .guide: later(0.5) { m.panel = .guide }
        default: break
        }
    }
    private func onAir(_ from: Snapshot) -> Snapshot {
        var s = from
        s.phase = .live; s.usingDevice = true
        s.displays = [Display(id: "1", name: en ? "Built-in Display" : "内建显示器", w: 1440, h: 900), Display(id: "2", name: "Studio Display", w: 2560, h: 1440)]
        s.display = "1"; s.screen = CGSize(width: 1440, height: 900)
        s.can = Set(Capability.allCases)
        s.link = .direct; s.rtt = 14
        s.talks = talks
        return s
    }
    func connect(_ m: AppModel) {
        var s = Snapshot(phase: .connecting, water: water, mac: "MacBook Pro")
        m.changed(s)
        later(1.2) { s.phase = .wait; m.changed(s) }
        later(2.6) { m.changed(self.onAir(s)) }
        later(3.4) { m.picture.demo(DemoDesk.draw(self.en)); m.changed(self.onAir(s)) }
    }
    #if DEBUG && targetEnvironment(simulator)
    func review(_ m: AppModel) {
        if ProcessInfo.processInfo.arguments.contains("-tour") {
            later(1) {
                var s = m.snap
                s.asks = Array(self.asks().prefix(1))
                m.changed(s)
            }
        }
    }
    #endif
    func leave(_ m: AppModel) { m.changed(Snapshot(water: water)) }
    func show(_ m: AppModel, _ d: Display) { m.snap.display = d.id }
    func watch(_ m: AppModel, _ id: String?) {
        var s = m.snap
        s.detail = talks.first { $0.id == id }.map(detail)
        m.changed(s)
    }
    func answer(_ m: AppModel, _ id: String, ok: Bool) {
        later(0.25) {
            var s = m.snap
            s.asks.removeAll { $0.id == id }
            m.changed(s)
        }
    }

    private func asks() -> [Ask] {
        let install = Ask(id: "a1", who: "Codex", title: en ? "Request to run a command" : "请求运行此命令", detail: "npm install date-fns --save", talk: "t1", project: en ? "Build the weekly card" : "写七天天气卡片", why: en ? "Calculate weekdays. The project has no date library yet." : "计算星期几要用，项目里还没有日期库", face: "codex", by: .init(name: "Claude", face: "claude"), task: en ? "Build the weekly card" : "写七天天气卡片")
        let deploy = Ask(id: "a2", who: "Claude", title: en ? "Build the preview and put it on the test server" : "把预览版构建好，放到测试服务器上",
                         detail: "rm -rf dist .cache/preview && npm run build -- --mode preview --out dist/preview && rsync -az --delete --exclude node_modules dist/preview/ staging.example.com:/srv/www/weather/preview/ && ssh staging.example.com 'cd /srv/www/weather && ./bin/reload --only preview && tail -n 40 logs/preview.log' && curl -fsS https://staging.example.com/preview/health | jq .status",
                         talk: "t2", project: en ? "Weather" : "天气小站", why: en ? "The preview needs a fresh build, and the old files get in the way." : "预览要用新的构建，旧文件会挡着。")
        func q(_ multi: Bool) -> Ask {
            Ask(id: "a3", who: "Claude", title: multi ? (en ? "Which parts of the week view should ship first?" : "七天预报先上哪几样？") : (en ? "Where should the seven-day card go?" : "七天的卡片放在哪儿？"),
                talk: "t2", desktopOnly: true, project: en ? "Weather" : "天气小站", question: true,
                options: multi
                    ? [.init(title: en ? "Highs and lows" : "最高最低温"), .init(title: en ? "Chance of rain" : "下雨概率", why: en ? "The API already returns it" : "接口里已经有了"), .init(title: en ? "Wind" : "风力")]
                    : [.init(title: en ? "Top of the home page" : "首页最上面", why: en ? "Visible right away. Today moves down" : "一打开就看到，当天的往下挪", best: true), .init(title: en ? "Below today" : "当天天气下面", why: en ? "Keeps the current layout" : "不动现在的布局"), .init(title: en ? "Its own page" : "单独一页", why: en ? "The home page links to it" : "首页放一个入口")],
                multi: multi ? true : nil)
        }
        return switch shot {
        case .open: [deploy, install]
        case .choice: [q(false), install]
        case .multi: [q(true)]
        default: [install, deploy]
        }
    }
    private func makeTalks() -> [Talk] {
        let now = Date().timeIntervalSince1970 * 1000
        func t(_ zh: String, _ english: String) -> String { en ? english : zh }
        return [
            Talk(id: "t1", project: t("天气小站", "Weather"), title: t("首页改成能看七天的天气", "Show seven days on the home page"), face: "claude", boss: "Claude", model: "Opus 5.6", state: .work, now: t("核对日期在不同时区下对不对", "Checking dates across time zones"), since: now - 162_000,
                 jobs: [Job(who: "codex", face: "codex", name: "Codex", title: t("给七天天气卡片装一个日期库", "Install a date library for the seven-day card"), state: .ask),
                        Job(who: "antigravity", face: "antigravity", name: "Antigravity", title: t("查各地天气接口的限额", "Check the rate limits of the weather API"), state: .work),
                        Job(who: "grok", face: "grok", name: "Grok", title: t("起三个卡片标题的说法", "Suggest three titles for the card"), state: .done)]),
            Talk(id: "t3", project: t("记账本", "Ledger"), title: t("导出的表格按月份分页", "Split the export by month"), face: "codex", boss: "Codex", model: "GPT-6.3 Astra", state: .work, now: t("运行 npm test", "Running npm test"), since: now - 54_000,
                 jobs: [Job(who: "kimi", face: "kimi", name: "Kimi", title: t("整理导出格式的说明", "Write up the export format"), state: .work)]),
            Talk(id: "t5", project: t("记账本", "Ledger"), title: t("对账单重复的那几行", "Duplicate rows in the statement"), face: "kimi", boss: "Kimi", state: .cut, now: t("网断了", "Network dropped"), since: now - 38 * 60_000, jobs: []),
            Talk(id: "t4", project: t("天气小站", "Weather"), title: t("雨天的图标换成新的", "New icons for rainy days"), face: "minimax", boss: "MiniMax", state: .done, since: now - 2 * 3_600_000, jobs: [], end: t("六个图标都换好了，深浅两色各一套。", "All six icons are replaced, one set each for light and dark.")),
        ]
    }
    private func detail(_ t: Talk) -> Talk {
        var d = t
        d.steps = [Step(verb: "read", what: "src/pages/home.tsx", ok: true), Step(verb: "edit", what: "src/cards/week.tsx", ok: true), Step(verb: "search", what: "formatDay in src/", ok: true), Step(verb: "run", what: "vitest run src/cards")]
        d.all = t.jobs.map { j in var k = j; if j.state == .done { k.result = en ? "“This week”, “Next seven days” and “The week ahead”. The second one says the most." : "「这一周」「接下来七天」「往后看七天」。第二个说得最清楚。" }; return k }
        d.last = en ? "The seven-day card is laid out and the dates line up. Codex needs your OK to install a date library before I can finish the time zone check." : "七天的卡片排好了，日期也对得上。Codex 要装一个日期库，等你点头，装好以后我再把时区那一项核对完。"
        return d
    }
}
@MainActor private func later(_ s: Double, _ run: @escaping @MainActor () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s) { MainActor.assumeIsolated(run) } }

/** 画一张假的 Mac 桌面。 */
enum DemoDesk {
    static func preview(_ id: Int, fitted: CGSize? = nil) -> UIImage {
        let height = fitted.map { 320 * max($0.width,$0.height) / max(1,min($0.width,$0.height)) } ?? 200
        let rect = CGRect(x: 0, y: 0, width: 320, height: height)
        if id == 1 {
            let desktop = UIImage(cgImage: draw(Language.shared.code == "en"))
            guard fitted != nil else { return desktop }
            return UIGraphicsImageRenderer(bounds: rect).image { _ in
                desktop.draw(in: CGRect(x: 0, y: 0, width: height * 1.6, height: height))
            }
        }
        return UIGraphicsImageRenderer(bounds: rect).image { ctx in
            let g = ctx.cgContext
            func label(_ s: String, _ x: Int, _ y: Int, _ size: CGFloat, _ ink: UIColor = .white) {
                let font: UIFont = id == 2 ? .systemFont(ofSize: size) : .monospacedSystemFont(ofSize: size, weight: .regular)
                (s as NSString).draw(at: CGPoint(x: x, y: y), withAttributes: [.font: font, .foregroundColor: ink])
            }
            if id == 2 {
                let colors = [0x145e98, 0x65c3cc].map { UIColor(Color(UInt32($0))).cgColor }
                let sky = CGGradient(colorsSpace: nil, colors: colors as CFArray, locations: nil)!
                g.drawLinearGradient(sky, start: .zero, end: CGPoint(x: 300,y: height), options: .drawsAfterEndLocation)
                if fitted != nil { g.translateBy(x: 0, y: height * 0.1) }
                g.setFillColor(UIColor(Color(0xffde87)).cgColor)
                g.fillEllipse(in: CGRect(x: 220, y: 30, width: 60, height: 60))
                label(T("天气应用"),22,19,17)
                label("26°",22,48,48)
                for i in 0..<7 {
                    g.setFillColor(UIColor.white.withAlphaComponent(0.19).cgColor)
                    let x = fitted == nil ? 16+i*42 : 16
                    let y = fitted == nil ? 130 : 130+i*60
                    g.fill(CGRect(x: x, y: y, width: fitted == nil ? 36 : 288, height: 54))
                    label("\(24+i%4)°",x+7,y+18,14)
                }
            } else {
                g.setFillColor(UIColor(Color(0x17202a)).cgColor)
                g.fill(rect)
                for (i,line) in ["$ npm test","✓ WeekCard","✓ weather","✓ offline","$ npm run check","$ ▍"].enumerated() {
                    label(line,15,12+29*i,14,line.hasPrefix("$") ? .white : UIColor(Color(0x79edbf)))
                }
            }
        }
    }
    static func draw(_ en: Bool) -> CGImage {
        let size = CGSize(width: 1440, height: 900), f = UIGraphicsImageRendererFormat()
        f.scale = 2; f.opaque = true
        return UIGraphicsImageRenderer(size: size, format: f).image { c in
            let g = c.cgContext
            func gradient(_ colors: [UInt32], _ end: CGPoint) {
                let stops = colors.map { UIColor(Color($0)).cgColor }
                let grad = CGGradient(colorsSpace: nil, colors: stops as CFArray, locations: nil)!
                g.drawLinearGradient(grad, start: .zero, end: end, options: .drawsAfterEndLocation)
            }
            g.scaleBy(x: size.width / 1280, y: size.height / 800)
            gradient([0x202b37, 0x0b252a, 0x061319], CGPoint(x: 960, y: 800))
            for i in 0..<158 {
                let a = CGFloat(i) / 157
                g.saveGState()
                g.setAlpha(0.44)
                g.setLineWidth(1.45)
                g.move(to: CGPoint(x: -16, y: 320 + 235*a))
                g.addCurve(to: CGPoint(x: 885, y: 360 - 170*sin(a * .pi)),
                           control1: CGPoint(x: 390, y: 270 + 790*a), control2: CGPoint(x: 590 + 210*a, y: 850 - 760*a))
                g.addCurve(to: CGPoint(x: 1310, y: 445 - 390*a),
                           control1: CGPoint(x: 1010, y: 440 - 460*a), control2: CGPoint(x: 1180, y: 502 - 215*a))
                g.replacePathWithStrokedPath()
                g.clip()
                gradient([0xb1f4f6, 0x538a96, 0xcfedcd, 0x5dc2c5], CGPoint(x:1280, y:0))
                g.restoreGState()
            }
            g.setFillColor(UIColor(Color(0xefbc8c)).cgColor)
            g.fillEllipse(in: CGRect(x:912, y:112, width:96, height:96))
            ("Shoal" as NSString).draw(at: CGPoint(x:72,y:65), withAttributes: [.font:UIFont.systemFont(ofSize:70,weight:.medium), .foregroundColor:UIColor(Color(0xecf7f4))])
            ("MacBook Pro" as NSString).draw(at: CGPoint(x:76,y:158), withAttributes: [.font:UIFont.monospacedSystemFont(ofSize:26,weight:.regular), .foregroundColor:UIColor(Color(0xa1c8c9))])
        }.cgImage!
    }
}

#if DEBUG && targetEnvironment(simulator)
// 一组图只启动一次应用，截图脚本存好当前帧才换页。只在模拟器演示模式启用。
struct Gallery: View {
    let port: UInt16
    @State private var model: AppModel?
    private var args: [String] { ProcessInfo.processInfo.arguments }
    private var series: [(Demo.Shot,String,String)] {
        let pages: [Demo.Shot] = [.live,.sidebar,.settings,.compose,.asks,.computer,.first,.scan,.touch,.menu,.paste,.guide,.home]
        if args.contains("-four") {
            let shots: [Demo.Shot] = [.windows, .asks, .queued, .source, .nochats, .nofiles, .nojobs, .nowindows]
            if args.contains("-windowsOnly") { return [(.windows,"dark","abyss"),(.windows,"light","abyss"),(.asks,"dark","abyss")] }
            return shots.map { ($0,"dark","abyss") } + [(.windows,"light","abyss")]
        }
        if args.contains("-compare") {
            return ["dark", "light"].flatMap { tone in
                [Demo.Shot.live,.compose,.menu,.sidebar,.asks,.computer,.settings].map { ($0,tone,"abyss") }
            } + [Hue.dawn,.reef,.ember,.ink].map { (.sidebar,"dark",$0.rawValue) }
        }
        if args.contains("-round1") {
            return ["dark", "light"].flatMap { tone in
                [Demo.Shot.live,.compose,.menu,.sidebar,.asks,.computer,.settings].map { ($0,tone,$0 == .settings ? "reef" : "abyss") }
            }
        }
        if args.contains("-waters") {
            var list = [(Demo.Shot,String,String)]()
            for tone in ["dark","light"] {
                for hue in Hue.allCases {
                    var names: [Demo.Shot] = [.live,.sidebar,.settings]
                    if hue == .abyss { names += [.compose,.asks,.computer,.menu] }
                    for name in names { list.append((name,tone,hue.rawValue)) }
                }
            }
            return list
        }
        return pages.map { ($0,"dark",$0 == .settings ? "reef":"abyss") }
    }
    var body: some View {
        ZStack {
            if let model {
                Root(m:model).id(ObjectIdentifier(model))
                    .environment(\._accessibilityReduceMotion,args.contains("-calm") || UIAccessibility.isReduceMotionEnabled)
                    .environment(\._accessibilityReduceTransparency,args.contains("-solid") || UIAccessibility.isReduceTransparencyEnabled)
            }
            else { Color.clear }
        }.task {
            for (shot,tone,water) in series {
                guard !Task.isCancelled else { return }
                let m = AppModel(demo:Demo(shot,water:water))
                m.settings.appearance = tone
                m.settings.palette = water
                model = m
                try? await Task.sleep(for:.milliseconds(shot == .scan || shot == .menu ? 1750:1050))
                let name = "\(shot.rawValue)-\(tone)-\(water)"
                guard let url = URL(string:"http://127.0.0.1:\(port)/\(name)"),
                      let (_,response) = try? await URLSession.shared.data(from:url),
                      (response as? HTTPURLResponse)?.statusCode == 200 else { return }
            }
        }
    }
}
#endif

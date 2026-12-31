import SwiftUI

extension Demo {
    func recent(_ id: String = "t1") -> Recent {
        let en = Language.shared.code == "en"
        let start = Date().timeIntervalSince1970 * 1000 - 58000
        let makers = ["Claude", "Codex", "Antigravity", "Grok", "OpenCode", "MiniMax"]
        let faces = ["claude", "openai", "antigravity", "xai", "opencode", "minimax"]
        let models = ["Opus 5.5", "GPT-6.3 Astra", "Gemini 4 Neon", "Grok 4.7", "OpenCode", "MiniMax"]
        let names = ["写七天天气卡片", "查接口一次最多给几天", "把「明日」改成「明天」", "挑一挑七天卡片的设计", "检查预报数据"].map(T)
        let notes = ["修改 src/WeekCard.tsx", "能拿到七天的逐日预报。", "已换成「明天」。", "正在输出", "检查温度单位"].map(T)
        let jobs: [Work] =
            shot == .idle
            ? []
            : [1, 2, 0, 3, 1].enumerated().map { i, j in
                let end = i == 1 || i == 2
                return Work(
                    id: "j\(i)", who: faces[j], face: faces[j], name: makers[j], title: names[i], state: end ? .done : .work,
                    model: i == 2 ? "Haiku 5.5" : models[j], now: notes[i], effort: .high, from: start + 17000 + Double(i) * 3000,
                    to: end ? start + 31000 : nil,
                    trail: .init(every: 2, n: "999904999999650009999999597999999999999", k: 1, at: 58))
            }
        let members = makers.indices.map { i in
            Desktop.Member(
                id: faces[i], name: makers[i], face: faces[i], ready: true, lead: true,
                wins: [.init(name: i == 1 ? .week : .five, left: Double([38, 71, 92, 13, 21, 55][i]), reset: start + Double(i + 1) * 5_400_000)],
                models: [
                    .init(id: models[i], name: models[i], efforts: [.low, .medium, .high, .max]),
                    .init(id: "sonnet", name: "Sonnet 5.5", efforts: [.medium, .high]),
                    .init(id: "haiku", name: "Haiku 5.5", efforts: [.medium, .high]),
                ])
        }
        let prompt = T("把首页改成能看七天的天气卡片")
        let talk = DeskTalk(
            id: "t1", project: "weather", title: prompt, face: "claude", boss: "Claude", who: "claude", model: models[0],
            effort: .high, perm: .ask, mode: .split, state: shot == .idle ? .done : .work, since: start, jobs: jobs, used: 45000, cap: 200000)
        let stories: [(String, DeskTalk.State, String, String)] = [
            ("排查首页首屏加载慢", .work, "首屏打开有点慢，帮我同时查一下包体积和接口耗时。", T("已经拆成两路并行排查，等两边结果交回后我合在一起给你优化方案。")),
            ("重构七天预报卡片与接口", .work, "把首页的七天预报卡片和接口一起重构一下，顺便检查断网和窄屏表现。", T("好，我把三件事拆开并行推进。")),
            ("本周三篇选题", .done, "这周写什么", T("三个选题都列好了，放在 docs/topics.md。")),
            ("给图标换一套线条的", .done, "图标换成线条的", T("换好了，一共 14 个，都是 24 的画布。")),
            ("接口偶尔超时", .cut, "有时候打开是空白，查一下。", ""),
            ("天气图标对不齐", .done, "晴天和多云两个图标高低不一样", T("两个图标的基线统一了，都按 24 的画布居中。")),
            ("预报接口换一家", .done, "预报表总是超时，能不能换一家接口", en ? Mobile.remote.en.reply : Mobile.remote.zh.reply),
            ("为什么不用网格自动排", .done, "为什么没用 grid 的 auto-fit", T("auto-fit 在 700 到 900 之间会掉成两列半，当天那块就不居中了。")),
            ("首页布局重排", .done, "首页太挤了，重新排一下，先看重点", T("重排好了：当天的温度放最大，其余收成一行。"))
        ]
        let now = start + 58000
        func task(_ id: String, _ j: Int, _ title: String, _ from: Double, _ to: Double? = nil) -> Work {
            Work(id: id, who: faces[j], face: faces[j], name: makers[j], title: T(title),
                 state: to == nil ? .work : .done, model: models[j], effort: .high,
                 from: now - from, to: to.map { now - $0 })
        }
        let assigned = [
            [task("l1", 1, "分析首屏打包体积与代码拆分", 95000), task("l2", 2, "排查预报接口首屏瀑布流耗时", 92000)],
            [task("r1", 1, "重写七天预报组件与单元测试", 340000, 207000),
             task("r2", 2, "核对多天预报接口字段与限流", 83000), task("r3", 3, "审查窄屏排布与断网兜底", 336000, 242000)]
        ]
        let ago: [Double] = [110, 1080, 18000, 25200, 93600, 108000, 172800, 223200, 259200]
        let others = stories.enumerated().map { i, story in
            let who = i == 3 || i == 5 ? 1 : 0
            return DeskTalk(id: "t\(i+2)", project: i == 2 ? "geo" : "weather", title: T(story.0),
                            face: faces[who], boss: makers[who], who: faces[who], model: models[who], effort: .high, perm: .ask,
                            state: story.1, since: now - ago[i] * 1000, jobs: i < assigned.count ? assigned[i] : [])
        }
        let projects = [
            Desktop.Project(id: "weather", name: T("天气小站"), boss: "claude"),
            .init(id: "geo", name: T("GEO 内容"), boss: "openai"),
            .init(id: "books", name: T("读书笔记"), boss: "antigravity"),
        ]
        var d = Desktop(
            mac: .init(name: "MacBook Pro", os: "macOS", app: "Shoal"), lang: en ? .en : .zh, water: water, night: true,
            projects: projects, talks: [talk] + others, members: members)
        quotaSample(&d, now: start + 58000)
        if shot == .overview {
            // 总览要看得到每一种：等点头的、有新结果的、断了的，和收起来的更早几段。
            d.talks[8].unread = true
            d.talks += [d.talks[3], d.talks[4], d.talks[6], d.talks[9]].enumerated().map { i, t in
                DeskTalk(id: "o\(i)", project: "weather", title: t.title, face: t.face, boss: t.boss, who: t.who, model: t.model, effort: .high, perm: .ask,
                         state: i == 0 ? .ask : .done, now: i == 0 ? T("运行 npm run build") : nil, since: now - (i == 0 ? 240_000 : Double(i + 4) * 86_400_000), jobs: [])
            }
        }
        d.lanes = [
            DeskLane(id: "small", name: T("简单改动"), hint: T("改一两处，看得见对错"), team: [.init(who: "claude", model: "haiku"), .init(who: "openai")]),
            .init(id: "build", name: T("实现功能"), hint: T("新功能，要自己跑通"), team: [.init(who: "openai", model: "GPT-6.3 Astra", effort: .high), .init(who: "claude")]),
            .init(id: "find", name: T("调研搜索"), hint: T("查资料、比方案"), team: [.init(who: "antigravity", effort: .medium)]),
            .init(id: "check", name: T("审查找茬"), team: [.init(who: "xai", model: "Grok 4.7", effort: .high)]),
        ]
        if shot == .lanes, var mine = d.lanes {
            mine[1].team = [.init(who: "claude", model: "Opus 5.5", effort: .max), .init(who: "openai", model: "GPT-6.3 Astra", effort: .high)]
            d.talks[0].lanes = mine
        }
        let index = others.firstIndex { $0.id == id }
        let selected = index.map { others[$0] } ?? talk
        let first = index.map { T(stories[$0].2) } ?? prompt
        let reply = index.map { stories[$0].3 } ?? T("分好了，几件同时做，交回来我再看。")
        var items = [DeskItem(id: id + "a", at: selected.since, t: .me, text: first)]
        if !reply.isEmpty {
            items.append(DeskItem(id: id + "b", at: selected.since, t: .say, text: reply,
                                  by: selected.boss, ms: index == nil ? 58000 : nil))
        }
        if !selected.jobs.isEmpty {
            items.append(DeskItem(id: id + "c", at: selected.since, t: .team, jobs: .list(selected.jobs.map(\.id))))
        }
        #if DEBUG && targetEnvironment(simulator)
        if ProcessInfo.processInfo.arguments.contains("-probe") {
            let rest = (3..<60).map { i in
                DeskItem(id: "probe\(i)", at: start, t: i.isMultiple(of: 2) ? .me : .say, text: prompt)
            }
            return Recent(desk: d, thread: "t1", items: items + rest)
        }
        #endif
        return Recent(desk: d, thread: id, items: items)
    }
}

// 旧电脑只报最近几步，放在对话页原位显示。
import SwiftUI

private struct TalkTop: View {
    let talk: Talk, now: Double
    @Environment(\.look) private var look
    var body: some View {
        HStack(spacing: 8) {
            FaceIcon(face: talk.face, size: 20, busy: talk.state == .work)
            Text(talk.project).font(.footnote.weight(.medium)).foregroundStyle(look.soft)
            Spacer(minLength: 8)
            Text(talk.state == .work ? Progress.duration(talk.since, now: now) : Progress.ago(talk.since, now: now)).font(.footnote).monospacedDigit().foregroundStyle(look.soft)
        }
    }
}
/** 状态不只靠颜色，还有形状。 */
private struct Mark: View {
    let state: TalkState
    @Environment(\.look) private var look
    var body: some View {
        Group {
            switch state {
            case .work: Spin(size: 11).foregroundStyle(look.accent)
            case .ask: Circle().fill(Color.waiting).stroke(.black.opacity(look.night ? 0 : 0.45), lineWidth: 1).frame(width: 10, height: 10)
            case .unknown: EmptyView()
            case .done: DeskIcon("check").font(.caption.weight(.bold)).foregroundStyle(look.soft)
            case .cut: DeskIcon("close").font(.caption.weight(.bold)).foregroundStyle(look.soft)
            }
        }.frame(width: 18, height: 18).accessibilityLabel(L("state.\(state.rawValue)"))
    }
}
private struct JobLine: View {
    let job: Job
    var brief = false
    @Environment(\.look) private var look
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            FaceIcon(face: job.face, size: brief ? 15 : 18, busy: job.state == .work).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
            VStack(alignment: .leading, spacing: 4) {
                Text(job.title).font(brief ? .footnote : .subheadline).lineLimit(brief ? 1 : nil)
                if !brief, job.state == .done, let r = job.result, !r.isEmpty { Reply(text: r) }
            }
            Spacer(minLength: 6)
            Mark(state: job.state).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 4 }
        }.accessibilityElement(children: .contain)
    }
}

struct TalkDetail: View {
    let m: AppModel, id: String
    @Environment(\.look) private var look
    var body: some View {
        // 详情半秒推一次，列表一秒推一次：以详情为准，还没到就先用列表里那份垫着
        let full = m.snap.detail?.id == id ? m.snap.detail : nil
        TimelineView(.periodic(from: .now, by: 1)) { t in
            ScrollView {
                if let talk = full ?? m.snap.talks.first(where: { $0.id == id }) {
                    page(talk, now: t.date.timeIntervalSince1970 * 1000).padding(.horizontal, 20).padding(.bottom, 28).textSelection(.enabled)
                }
            }
        }
    }
    private func page(_ talk: Talk, now: Double) -> some View {
        let steps = talk.steps ?? [], jobs = talk.all ?? talk.jobs, ask = talk.ask(in: m.snap.asks)
        return VStack(alignment: .leading, spacing: 26) {
            VStack(alignment: .leading, spacing: 8) {
                TalkTop(talk: talk, now: now)
                Text(talk.title).font(.title2.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
                Text(talk.boss + (talk.model.map { " · " + $0 } ?? "")).font(.footnote).foregroundStyle(look.soft)
                if talk.state == .done, let end = talk.end { Reply(text: end) }
                else { Text(talk.line).font(.body).foregroundStyle(look.soft).fixedSize(horizontal: false, vertical: true) }
                if talk.shown == .ask {
                    Button { if let ask { m.progressOpen = false; m.requestedAsk = ask } } label: { Text(L(ask == nil ? "ask.onMac" : "progress.go")).font(.headline).foregroundStyle(ask == nil ? look.soft : look.onMain).frame(maxWidth: .infinity, minHeight: 50).background(ask == nil ? look.fill : look.main, in: .rect(cornerRadius: 12)) }
                        .buttonStyle(.plain).disabled(ask == nil).padding(.top, 8).accessibilityIdentifier("goto")
                }
            }
            if !steps.isEmpty {
                section("progress.steps") {
                    ForEach(Array(steps.enumerated()), id: \.offset) { _, s in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text(L("verb.\(s.verb)") == "verb.\(s.verb)" ? s.verb : L("verb.\(s.verb)")).font(.footnote.weight(.medium)).foregroundStyle(look.soft).frame(minWidth: 54, alignment: .leading)
                            Text(plain(s.what, code: false)).font(.subheadline)
                            Spacer(minLength: 6)
                            Mark(state: s.ok == nil ? .work : s.ok == true ? .done : .cut).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 4 }
                        }.accessibilityElement(children: .combine)
                    }
                }
            }
            if !jobs.isEmpty { section("progress.jobs") { ForEach(Array(jobs.enumerated()), id: \.offset) { JobLine(job: $1) } } }
            let current = m.client.desk.recent
            if current.thread == talk.id && !current.items.isEmpty {
                if current.more && m.live {
                    Button(T("读取更早的内容")) { m.client.desk.page(talk.id,older:true) }
                }
                ForEach(current.items,id: \.id) { item in
                    if let text = item.text, !text.isEmpty {
                        if item.t == .say || item.t == .memo { Reply(text: text, live: item.live == true) }
                        else {
                            Text(plain(text,code:false)).font(.body).fixedSize(horizontal:false,vertical:true)
                                .frame(maxWidth:.infinity,alignment:item.t == .me ? .trailing : .leading)
                        }
                    } else if let steps = item.list {
                        ForEach(steps,id: \.id) { step in
                            Text(plain(step.what,code:false)).font(.system(.footnote,design:.monospaced))
                        }
                    }
                }
            } else if let last = talk.last, !last.isEmpty { section("progress.last") { Reply(text: last) } }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
    private func section(_ key: String, @ViewBuilder _ rows: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(L(key)).font(.headline).accessibilityAddTraits(.isHeader)
            rows()
        }
    }
}

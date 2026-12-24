import SwiftUI

typealias Work = DeskTalk.Work
func stamp(_ ms: Double) -> String {
  let sec = Int(min(1e10, max(0, ms / 1000)))
  return String(format: "%02d:%02d", sec / 60, sec % 60)
}
func serif(_ reading: String, heavy: Bool = false) -> Font {
  reading == "serif"
    ? .custom(
      heavy ? "ShoalSerif-SemiBold" : "ShoalSerif-Regular", size: CGFloat(Mobile.look.read.size),
      relativeTo: .body)
    : reading == "sans"
      ? .custom(
        "PingFangSC-" + (heavy ? "Semibold" : "Regular"), size: CGFloat(Mobile.look.read.size),
        relativeTo: .body)
      : .body.weight(heavy ? .semibold : .regular)
}
struct Activity: View {
  var diamonds = false
  @Environment(\.accessibilityReduceMotion) var calm
  var body: some View {
    TimelineView(.animation(minimumInterval: 1 / 15, paused: calm)) { t in
      let phase =
        calm ? 0 : t.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.4) / 1.4
      HStack(spacing: 1) {
        ForEach(0..<(diamonds ? 2 : 3), id: \.self) { i in
          Rectangle().frame(width: 4, height: diamonds ? 4 : 6)
            .rotationEffect(.degrees(diamonds ? 45 + phase * 180 : 0))
            .opacity(diamonds ? 1 : 0.6 + 0.4 * cos(phase * 6.28 - Double(i) * 2))
        }
      }
    }.accessibilityHidden(true)
  }
}
struct Kin: View {
  let jobs: [Work]
  @Environment(\.look) var look
  var body: some View {
    HStack(spacing: CGFloat(Mobile.look.kin.gap)) {
      ForEach(jobs.prefix(10), id: \.id) { j in
        RoundedRectangle(cornerRadius: 2).fill(look.member(j.face)).opacity(
          j.state == .done ? 0.43 : 1
        ).frame(
          width: CGFloat(Mobile.look.kin.size), height: CGFloat(Mobile.look.kin.size))
      }
    }.accessibilityHidden(true)
  }
}
struct Level: View {
  var effort: Effort?
  var body: some View {
    if let effort {
      let index = Effort.allCases.firstIndex(of: effort) ?? 0
      HStack(alignment: .bottom, spacing: 1.5) {
        ForEach(0..<5, id: \.self) { i in
          RoundedRectangle(cornerRadius: 1).frame(width: 3, height: CGFloat(5 + 2 * i))
            .opacity(i <= index ? 1 : 0.25)
        }
      }.accessibilityLabel(effort.rawValue)
    }
  }
}
struct Fin: Shape {
  func path(in r: CGRect) -> Path {
    Path { p in
      p.move(to: .init(x: 0, y: r.height))
      p.addQuadCurve(
        to: .init(x: r.width * 0.86, y: 0), control: .init(x: r.width * 0.35, y: r.height * 0.14))
      p.addQuadCurve(
        to: .init(x: r.width, y: r.height), control: .init(x: r.width * 0.65, y: r.height * 0.6))
      p.closeSubpath()
    }
  }
}
struct Fuel: View {
  let member: Desktop.Member
  @Environment(\.look) var look
  var body: some View {
    if let left = member.remaining {
      HStack(spacing: 3) {
        FaceIcon(face: member.face, size: 15)
        ForEach(0..<7, id: \.self) { i in
          Rectangle().fill(look.member(member.face)).frame(width: 3, height: 8)
            .opacity(Double(i) < left * 7 / 100 ? 1 : 0.18)
        }
      }.accessibilityElement().accessibilityLabel("\(member.name) \(Int(left))%")
    }
  }
}
struct Course: View {
  @GestureState private var touching = false
  @State private var fraction: Double?
  @Environment(\.courseFeel) var feel
  let jobs: [Work]
  var members: [Desktop.Member] = []
  let select: (Work) -> Void
  @Environment(\.look) var look
  @Environment(\.dynamicTypeSize) var size
  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { clock in
      let now = clock.date.timeIntervalSince1970 * 1000
      let start = jobs.compactMap(\.from).min() ?? now
      let duration = max(
        0, (jobs.compactMap { $0.to ?? ($0.state == .done ? $0.from : now) }.max() ?? now) - start)
      let span =
        ([0.5, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440].first {
          $0 * 60000 >= duration * 1.04
        } ?? ceil(duration / 86_400_000) * 1440) * 60000
      VStack(alignment: .leading, spacing: 6) {
        ForEach(jobs, id: \.id) { job in
          if let pair = job.pair, jobs.first(where: { $0.pair == pair })?.id == job.id {
            let n = jobs.filter { $0.pair == pair }.count
            if n > 1 { Text(counted("{n} 个并行处理", n)).foregroundStyle(look.soft) }
          }
          VStack(spacing: 0) {
            Button {
              select(job)
            } label: {
              VStack(alignment: .leading, spacing: 3) {
                // 一行放不下，状态整个换到下一行，名字和原因都不截。
                ViewThatFits(in: .horizontal) {
                  HStack(spacing: 0) {
                    maker(job).fixedSize()
                    Spacer(minLength: 10)
                    state(job, now).fixedSize()
                  }
                  VStack(alignment: .leading, spacing: 3) {
                    maker(job)
                    state(job, now).multilineTextAlignment(.trailing).frame(maxWidth: .infinity, alignment: .trailing)
                  }
                }
                Text(job.title).font(.callout).padding(.leading, 23)
                if let note = job.now, job.hold == nil, note != job.status {
                  Text(note).foregroundStyle(look.soft).padding(.leading, 23)
                }
              }.fixedSize(horizontal: false, vertical: true)
            }.accessibilityIdentifier("job." + job.id)
            lane(job, start, span, now)
              .overlay { scrubber(start, span, duration).padding(.vertical, -5) }
          }.opacity(opacity(job, start, span))

        }
        if jobs.contains(where: { $0.from != nil }) {
          HStack {
            Text(stamp(fraction.map { $0 * span } ?? duration))
            Spacer()
            Text("+" + stamp(span))
          }
          .font(.system(.caption, design: .monospaced)).foregroundStyle(look.soft)
        }
      }.font(.footnote)
        .overlay {
          GeometryReader { g in
            if let fraction {
              Rectangle().fill(look.accent).frame(width: CGFloat(Mobile.look.edge.wide))
                .offset(x: g.size.width * fraction)
            }
          }.allowsHitTesting(false)
        }
    }
  }
  private func maker(_ job: Work) -> some View {
    HStack(spacing: 6) {
      FaceIcon(face: job.face, size: 17)
      Text(job.name).fontWeight(.semibold)
      if let model = members.model(job.model, job.who), model != job.name { Text("· " + model).foregroundStyle(look.soft) }
    }
  }
  /** 右边那一格：在做走秒表，交回写用时，停着的写原因，等你点头是一个点。 */
  private func state(_ job: Work, _ now: Double) -> some View {
    HStack(spacing: 6) {
      switch job.state {
      case .work:
        if let hold = job.hold { Text(hold.label) }
        else {
          Spin().foregroundStyle(look.member(job.face))
          if let from = job.from { clock(now - from) }
        }
      case .ask: Circle().fill(look.paint("amber")).frame(width: 7, height: 7).accessibilityElement().accessibilityLabel(T("等你点头"))
      case .done:
        DeskIcon("check", size: 14, with: .footnote).accessibilityHidden(false).accessibilityLabel(T("已交回"))
        if let from = job.from, let to = job.to { clock(to - from) }
      case .cut:
        DeskIcon("close", size: 14, with: .footnote)
        Text(job.status ?? "")
      case .unknown: EmptyView()
      }
    }.foregroundStyle(job.state == .cut ? look.paint("amber") : look.soft)
  }
  private func clock(_ ms: Double) -> some View { Text(stamp(ms)).font(.system(.caption, design: .monospaced)) }
  private func opacity(_ j: Work, _ start: Double, _ span: Double) -> Double {
    guard let fraction, let from = j.from else { return 1 }
    let at = start + fraction * span
    if at < from || at > (j.to ?? .infinity) { return 0.2 }
    if let trail = j.trail {
      let i = Int((at - from) / max(1, trail.every * 1000))
      let values = Array(trail.n)
      if values.indices.contains(i), values[i] == "0" { return 0.2 }
    }
    return 1
  }
  private func scrubber(_ start: Double, _ span: Double, _ duration: Double) -> some View {
    GeometryReader { g in
      Color.clear.contentShape(.rect)
        .simultaneousGesture(
          LongPressGesture(minimumDuration: 0.2)
            .sequenced(before: DragGesture(minimumDistance: 0, coordinateSpace: .local))
            .updating($touching) { _, state, _ in state = true }
            .onChanged { value in
              guard case .second(true, let drag?) = value else { return }
              let next = min(duration / span, max(0, drag.location.x / max(1, g.size.width)))
              if let old = fraction {
                for at in jobs.flatMap({ [$0.from, $0.to].compactMap { $0 } }) {
                  if (old * span + start < at) != (next * span + start < at) { feel?.select() }
                }
              }
              fraction = next
            }.onEnded { _ in fraction = nil }
        )
        .onChange(of: touching) { if !touching { fraction = nil } }
    }
  }
  private func lane(_ j: Work, _ start: Double, _ span: Double, _ now: Double) -> some View {
    Canvas { c, s in
      let cols = max(1, Int(s.width) / Mobile.look.track.pitch)
      let w = span / Double(cols)
      let a = (j.from ?? start) - start
      let b = (j.to ?? (j.state == .done ? j.from ?? now : now)) - start
      let digits = j.trail?.n.compactMap(\.wholeNumberValue) ?? []
      let step = max(1, (j.trail?.every ?? 1) * 1000)
      for i in 0..<cols {
        let x = Double(i) * w
        let on = j.from == nil || (x + w > a && x <= max(a, b))
        let head = j.from != nil && j.running && x <= b && x + w > b
        let h: CGFloat = CGFloat(head ? Mobile.look.track.head : Mobile.look.track.tall)
        var opacity = on ? 0.83 : 0.16
        if on && !digits.isEmpty {
          let lo = Int(min(Double(digits.count), max(0, (x - a) / step)))
          let hi = Int(min(Double(digits.count), max(0, ceil((x + w - a) / step))))
          opacity = 0.23 + Double(digits[lo..<hi].max() ?? 0) * 0.085
        }
        c.fill(
          Path(
            CGRect(
              x: CGFloat(i * Mobile.look.track.pitch), y: (CGFloat(Mobile.look.track.head) - h) / 2,
              width: CGFloat(Mobile.look.track.cell), height: h)),
          with: .color((on ? look.member(j.face) : look.soft).opacity(head ? 1 : opacity)))
      }
    }.frame(height: 8).padding(.vertical, 3)
  }
}

extension EnvironmentValues { @Entry var courseFeel: Feel? = nil }


extension Array where Element == Work {
  func batch(_ ids: [String]) -> [Work] {
    let index = Dictionary(map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    var seen = Set<String>()
    let ordered: [Work] = ids.compactMap { id in
      guard let job = index[id], seen.insert(id).inserted else { return nil }
      return job
    }
    let pairs = Dictionary(grouping: ordered.filter { $0.pair != nil }, by: \.pair)
    return ordered.flatMap { job -> [Work] in
      guard let group = pairs[job.pair] else { return [job] }
      return group.first?.id == job.id ? group : []
    }
  }
}

struct Batch: View {
  let p: Pocket, jobs: [Work]
  @State private var expanded = false
  var body: some View {
    Course(jobs: Array(jobs.prefix(expanded ? jobs.count : 4)), members: p.desk?.members ?? []) { p.job = $0 }
    if jobs.count > 4 {
      Button(expanded ? T("收起") : counted("还有 {n} 件", jobs.count - 4)) { expanded.toggle() }
        .font(.footnote).frame(minHeight: 44)
    }
  }
}

// 待确认：一条一张，左右翻。能不能生效全听 AskGate 的，这里只管量和画。
import SwiftUI

struct AskDeck: View {
  let m: AppModel
  /** 最高能占多少。 */
  let room: CGFloat
  /** 人自己展开以后能占多少。不给就和收着时一样。 */
  var tall: CGFloat = 0
  var desk: Desktop?
  @State private var at: String?
  @State private var heights: [String: CGFloat] = [:]
  var body: some View {
    // 看一眼 cardsTick：gate 不是可观察的
    let cards = m.cardsTick >= 0 ? m.gate.cards : []
    let now = heights[m.gate.front ?? ""] ?? 0
    Group {
      // 单张不借用上一张的分页高度，避免长命令切成短问题后，按钮留在滚动视口外。
      if cards.count == 1, let card = cards.first {
        let boss = card.ask.sender
        AskCard(m: m, card: card, boss: boss, place: nil, spoken: L("ask.position", 1), room: card.open ? max(room, tall) : room)
          .id(card.ask.id)
      } else {
        ScrollView(.horizontal) {
          HStack(alignment: .bottom, spacing: 0) {
            ForEach(Array(cards.enumerated()), id: \.element.ask.id) { i, c in
              let boss = c.ask.sender
              AskCard(
                m: m, card: c, boss: boss, place: cards.count > 1 ? "\(i + 1)/\(cards.count)" : nil,
                spoken: L("ask.position", i + 1), room: c.open ? max(room, tall) : room
              )
              .containerRelativeFrame(.horizontal)
              .onGeometryChange(for: CGFloat.self) {
                $0.size.height
              } action: {
                heights[c.ask.id] = $0
              }
              .accessibilityHidden(c.ask.id != m.gate.front)
            }
          }.scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging).scrollIndicators(.hidden)
        .scrollPosition(id: $at)
        .onScrollGeometryChange(for: CGFloat.self) {
          $0.contentOffset.x
        } action: { _, _ in
          m.gate.moved()
        }
        .onScrollPhaseChange { _, p in m.gate.scrolling(p.slides) }
        // 高矮不同的卡片：露出来的只有眼前这张那么高
        .frame(height: now > 0 ? now : nil, alignment: .bottom)
      }
    }
    .onAppear { m.gate.reveal() }
    .clipShape(.rect(cornerRadius: 24)).pane(pale: true).overlay {
      RoundedRectangle(cornerRadius: 24).stroke(Color.waiting.opacity(0.52)).allowsHitTesting(false)
    }
    .animation(.smooth(duration: 0.28), value: now)
    .onChange(of: at) {
      if let at, at != m.gate.front {
        m.gate.focus(at)
        m.tickCards()
      }
    }
    .onChange(of: m.cardFocus, initial: true) { if at != m.cardFocus { at = m.cardFocus } }
    .onDisappear {
      m.gate.cancel()
      m.gate.scrolling(false)
    }
    .accessibilityElement(children: .contain).accessibilityIdentifier("asks")
  }
}

extension ScrollPhase {
  /** 只算手指带来的滑动。刚碰到（tracking）不算，不然每次点按钮都成了在滑；
   我们自己滚的（animating）也不算，它常常只报开始、不报停下，按钮会一直没反应。 */
  fileprivate var slides: Bool { self == .interacting || self == .decelerating }
}

private struct AskCard: View {
  let m: AppModel, card: AskGate.Card, boss: String?, place: String?, spoken: String, room: CGFloat
  @Environment(\.look) private var look
  @State private var cut: [String: Bool] = [:]
  @State private var below = true
  @State private var body_: CGFloat = 0
  @State private var header: CGFloat = 0
  @State private var footer: CGFloat = 0
  private var chrome: CGFloat { header + footer }
  @Environment(\.verticalSizeClass) private var tall
  /** 横屏矮，按钮并排、谁在问跟着标题走，省下来的高度给选项和命令。 */
  private var flat: Bool { tall == .compact && !size.isAccessibilitySize }
  @State private var scroll = ScrollPosition(edge: .top)
  @State private var offset: CGFloat = 0

  private var a: Ask { card.ask }
  private var open: Bool { card.open }
  /** 能在手机上看的原文；手机上看不了的，说清楚去哪儿看。 */
  private var detail: String {
    (a.options != nil || !a.onMacOnly ? a.detail : L(a.isQuestion ? "ask.question" : "ask.long"))
      ?? ""
  }
  private var code: Bool { !a.isQuestion && !a.onMacOnly }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 10) { head }
        .fixedSize(horizontal: false, vertical: true).padding(.horizontal, 18).padding(.top, 14)
        .onGeometryChange(for: CGFloat.self) {
          $0.size.height
        } action: {
          header = $0
        }
      ScrollView {
        content.padding(.horizontal, 18).padding(.vertical, 8).frame(
          maxWidth: .infinity, alignment: .leading
        )
        .onGeometryChange(for: CGFloat.self) {
          $0.size.height
        } action: {
          body_ = $0
        }
      }
      .scrollPosition($scroll)
      .scrollBounceBehavior(.basedOnSize)
      .frame(height: max(20, min(body_, room - chrome)))
      .onScrollGeometryChange(for: [CGFloat].self) {
        [
          $0.contentSize.height - $0.visibleRect.maxY, $0.contentOffset.y, $0.containerSize.height,
          $0.contentSize.height,
        ]
      } action: { _, g in
        if offset != g[1], a.id == m.gate.front { m.gate.moved() }
        offset = g[1]
        // 还没量出高度时不算看全
        below = g[3] <= 1 || g[2] <= 21 || g[0] > 4
        report()
      }
      .onScrollPhaseChange { _, p in m.gate.scrolling(p.slides) }
      .mask {
        LinearGradient(
          stops: [
            .init(color: .black, location: 0),
            .init(color: .black, location: below && (open || size.isAccessibilitySize) ? 0.86 : 1),
            .init(color: below && (open || size.isAccessibilitySize) ? .black.opacity(0.25) : .black, location: 1),
          ], startPoint: .top, endPoint: .bottom)
      }
      buttons.fixedSize(horizontal: false, vertical: true).padding(.horizontal, 14).padding(.top, 6)
        .padding(.bottom, 14)
        .onGeometryChange(for: CGFloat.self) {
          $0.size.height
        } action: {
          footer = $0
        }
    }
    .onChange(of: cut) { report() }
    .onChange(of: open) {
      scroll.scrollTo(edge: .top)
      report()
    }
    // 滑到一半被撤下去的卡片等不到「停了」
    .onDisappear {
      m.gate.cancel()
      m.gate.scrolling(false)
    }
    .onChange(of: a) {
      cut = [:]
      below = true
      scroll.scrollTo(edge: .top)
    }
    .accessibilityElement(children: .contain)
  }
  private func report() {
    let was = m.gate.card(a.id)
    let clipped = cut.isEmpty || cut.values.contains(true) || below
    m.gate.measured(a.id, clipped: clipped)
    m.gate.scrolled(a.id, below: below)
    let now = m.gate.card(a.id)
    if was?.clipped != now?.clipped || was?.below != now?.below { m.tickCards() }
  }

  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.reading) private var reading
  private var head: some View {
    let layout = AnyLayout(HStackLayout(spacing: 10))
    return layout {
      HStack {
        Fin().fill(look.paint("amber")).frame(width: 15, height: 12)
        if !size.isAccessibilitySize && (!open || flat) { who }
      }
      Spacer(minLength: 0)
      HStack {
        if let place {
          Text(place).font(.footnote.weight(.semibold)).monospacedDigit().foregroundStyle(look.soft).fixedSize()
            .accessibilityLabel(spoken)
        }
        if a.options != nil || !a.onMacOnly, open || a.options != nil || card.clipped {
          Press(m: m, id: a.id, button: .more, scroll: $scroll, offset: 0) {
            HStack(spacing: 4) {
              Text(L(open ? "ask.fold" : "ask.more")).fixedSize(horizontal: false, vertical: true)
              DeskIcon(open ? "down" : "up").imageScale(.small)
            }
            .font(.footnote.weight(.semibold)).foregroundStyle(look.ink).padding(.leading, 8).frame(
              minWidth: 44, minHeight: 44, alignment: .trailing)
          }.accessibilityLabel(L(open ? "ask.fold" : "ask.more"))
        }
      }
    }.frame(minHeight: 32).padding(.vertical, size.isAccessibilitySize ? 2 : -4)
  }
  private var who: some View {
    let people = HStack(spacing: 5) {
      if let boss, !boss.isEmpty, boss != a.who {
        if let face = a.by?.face ?? Face.known(boss)?.key { FaceIcon(face: face, size: 18) }
        Text(boss + " " + T("派发给"))
      }
      if let face = a.face ?? Face.known(a.who)?.key { FaceIcon(face: face, size: 18) }
      Text(a.who).foregroundStyle(look.soft)
    }.font(.footnote.weight(.medium))
    let project = Text(a.heading ?? "").font(.footnote).foregroundStyle(look.soft)
    return ViewThatFits(in: .horizontal) {
      HStack(spacing: 7) {
        people
        if a.heading != nil { project }
      }.fixedSize()
      VStack(alignment: .leading, spacing: 4) {
        people.fixedSize()
        if a.heading != nil { project }
      }
      VStack(alignment: .leading, spacing: 4) {
        if let boss, !boss.isEmpty, boss != a.who {
          Label { Text(boss + " " + T("派发给")) } icon: {
            if let face = a.by?.face ?? Face.known(boss)?.key { FaceIcon(face: face, size: 18) }
          }
        }
        Label { Text(a.who) } icon: {
          if let face = a.face ?? Face.known(a.who)?.key { FaceIcon(face: face, size: 18) }
        }
        if a.heading != nil { project }
      }.font(.footnote.weight(.medium)).fixedSize(horizontal: false, vertical: true)
    }
  }
  private var content: some View {
    VStack(alignment: .leading, spacing: 10) {
      if size.isAccessibilitySize || (open && !flat) { who.dynamicTypeSize(...DynamicTypeSize.xxxLarge) }
      Clamp(text: plain(a.title, code: false), lines: open || size.isAccessibilitySize ? nil : 3, key: "title", cut: $cut).font(
        serif(reading, heavy: true))
      if let why = a.why, !why.isEmpty {
        Clamp(text: plain(why, code: false), lines: open || size.isAccessibilitySize ? nil : 2, key: "why", cut: $cut).font(
          .footnote
        ).foregroundStyle(look.soft)
      }
      if !detail.isEmpty {
        if code {
          Clamp(text: plain(detail, code: true), lines: open || size.isAccessibilitySize ? nil : 3, key: "detail", cut: $cut)
            .font(.system(.subheadline, design: .monospaced))
            .padding(12).frame(maxWidth: .infinity, alignment: .leading).background(
              look.paint("sunk"), in: .rect(cornerRadius: 17))
        } else {
          Clamp(text: plain(detail, code: false), lines: open || size.isAccessibilitySize ? nil : 3, key: "detail", cut: $cut)
            .font(.footnote).foregroundStyle(look.soft)
        }
      }
      if open, let options = a.options {
        VStack(spacing: 8) { ForEach(options.indices, id: \.self) { option(options[$0]) } }
        Text(L("ask.own")).font(.footnote).foregroundStyle(look.soft).fixedSize(
          horizontal: false, vertical: true)
      }
    }
  }
  private func option(_ o: Ask.Option) -> some View {
    let on = card.picked.contains(Array(o.title.utf8))
    return Press(m: m, id: a.id, button: .pick(o.title), scroll: $scroll, offset: 0) {
      HStack(spacing: 12) {
        if let i = a.options?.firstIndex(where: { $0.title == o.title }) {
          Text(String(i + 1)).font(.system(.caption, design: .monospaced)).padding(5).background(
            look.fill, in: .rect(cornerRadius: 5))
        }
        VStack(alignment: .leading, spacing: 3) {
          HStack(spacing: 8) {
            Text(plain(o.title, code: false)).font(.body.weight(.semibold))
            if o.best == true {
              Text(L("ask.best")).font(.caption.weight(.semibold)).foregroundStyle(look.accent)
            }
          }
          if let why = o.why, !why.isEmpty {
            Text(plain(why, code: false)).font(.footnote).foregroundStyle(look.soft)
          }
        }.fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        if a.isMulti {
          // 没勾的是空格子，三道横线像是能拖
          RoundedRectangle(cornerRadius: 6).fill(on ? look.accent : .clear).strokeBorder(on ? .clear : look.soft, lineWidth: 1.5)
            .frame(width: 22, height: 22).overlay { if on { DeskIcon("check", size: 14).foregroundStyle(Color(look.tint.on)) } }
        } else {
          DeskIcon("right").font(.footnote.weight(.bold)).foregroundStyle(look.soft)
        }
      }
      .multilineTextAlignment(.leading).padding(.horizontal, 14).padding(.vertical, 11).frame(
        maxWidth: .infinity, minHeight: 56, alignment: .leading
      )
      .background(look.fill, in: .rect(cornerRadius: 16))
    }
    .accessibilityLabel(o.title + (o.why.map { "，" + $0 } ?? "")).accessibilityAddTraits(
      on ? .isSelected : []
    ).accessibilityIdentifier("option")
  }
  private var buttons: some View {
    let face = m.gate.face(card)
    let page = max(20, room - chrome)
    let title =
      switch face {
      case .choose: L("ask.choose")
      case .confirmPicked(let n): L("ask.picked", n)
      case .pickSome: L("ask.pickSome")
      case .onMac: L("ask.onMac")
      case .answerOnMac: L("ask.answerOnMac")
      case .review: L("ask.review")
      case .readOn: L("ask.readOn")
      case .allow: L("ask.allow")
      }
    let layout = flat ? AnyLayout(HStackLayout(spacing: 8)) : AnyLayout(VStackLayout(spacing: 0))
    return layout {
      let on = m.gate.enabled(card, .allow)
      if m.gate.showsAllow(card) {
        Press(
          m: m, id: a.id, button: .allow, scroll: $scroll, offset: offset + min(body_, page) * 0.8
        ) {
          label(1, title, title == L("ask.allow") ? T("下次仍会询问") : "", on).opacity(on ? 1 : 0.45)
        }.disabled(!on).accessibilityLabel(title).accessibilityIdentifier("allow")
      }
      if m.gate.showsDeny(card) {
        let deny = L(a.options != nil ? "ask.none" : "ask.deny")
        Press(m: m, id: a.id, button: .deny, scroll: $scroll, offset: 0) {
          label(2, deny, a.options == nil ? T("将尝试其他方式继续") : "", false)
        }.accessibilityLabel(deny).accessibilityIdentifier("deny")
      }
    }
  }
  private func label(_ number: Int, _ title: String, _ desc: String, _ on: Bool) -> some View {
    HStack {
      if a.options == nil {
        Text(String(number)).font(.system(.caption, design: .monospaced)).padding(5).background(
          look.paint("sunk"), in: .rect(cornerRadius: 5))
      }
      VStack(alignment: .leading) {
        Text(title).font(.subheadline.weight(.medium))
        if !desc.isEmpty && !size.isAccessibilitySize {
          Text(desc).font(.footnote).foregroundStyle(look.soft)
        }
      }.fixedSize(horizontal: false, vertical: true)
      Spacer()
    }.padding(.horizontal, 8).frame(maxWidth: .infinity, minHeight: 56)
      .foregroundStyle(on ? look.accent : look.ink)
      .background(on ? look.paint("on") : .clear, in: .rect(cornerRadius: 11))
  }
}

/// 按下和抬起都报给 gate 的按钮。
private struct Press<Label: View>: View {
  let m: AppModel, id: String, button: AskGate.Button
  @Binding var scroll: ScrollPosition
  let offset: CGFloat
  @ViewBuilder let label: Label
  @State private var down = false
  @Environment(\.isEnabled) private var enabled
  var body: some View {
    // 单选题的「看选项」没有编号和说明，留白也必须属于同一个按下、松开区域。
    label.contentShape(.rect).opacity(down ? 0.6 : 1).animation(.smooth(duration: 0.12), value: down)
      .accessibilityHidden(true)
      .overlay {
        if enabled {
          PressPad(
            down: { m.press(id, button) }, up: { done(voice: false) }, cancel: { m.gate.cancel() },
            pressed: { down = $0 })
        }
      }
      .onGeometryChange(for: CGPoint.self) {
        $0.frame(in: .global).origin
      } action: { _, _ in
        if id == m.gate.front { m.gate.moved() }
      }
      .contentShape(.rect)
      .accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
      .accessibilityAction { if enabled { done(voice: true) } }
  }
  private func done(voice: Bool) {
    if m.release(id, button, voice: voice) {
      withAnimation(.smooth(duration: 0.3)) { scroll.scrollTo(y: offset) }
    }
  }
}

/// 收着时只露几行，同时量一量有没有露全。
private struct Clamp: View {
  let text: String, lines: Int?, key: String
  @Binding var cut: [String: Bool]
  @State private var shown: CGFloat = 0
  @State private var whole: CGFloat = 0
  var body: some View {
    Text(text).lineLimit(lines).fixedSize(horizontal: false, vertical: true)
      .onGeometryChange(for: CGFloat.self) {
        $0.size.height
      } action: {
        shown = $0
        tell()
      }
      .background(alignment: .top) {
        Text(text).fixedSize(horizontal: false, vertical: true).hidden().accessibilityHidden(true)
          .onGeometryChange(for: CGFloat.self) {
            $0.size.height
          } action: {
            whole = $0
            tell()
          }
      }
  }
  private func tell() { if shown > 0, whole > 0 { cut[key] = whole > shown + 1 } }
}

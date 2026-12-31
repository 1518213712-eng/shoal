// 待确认：一条一张，点编号换下一张。能不能生效全听 AskGate 的，这里只管量和画。
import SwiftUI

struct AskDeck: View {
  let m: AppModel
  /** 最高能占多少。 */
  let room: CGFloat
  @Environment(\.accessibilityReduceMotion) var calm
  var body: some View {
    let cards = m.cardsTick >= 0 ? m.gate.cards : []
    if let c = cards.first(where: { $0.ask.id == m.gate.front }) {
      AskCard(m:m, card:c, boss:c.ask.sender, room:room)
        .id(c.ask.id)
        .clipShape(.rect(cornerRadius:19)).pane(pale:true)
        .overlay { RoundedRectangle(cornerRadius:19).stroke(Color.waiting.opacity(0.5)).allowsHitTesting(false) }
        .transition(calm ? .opacity : .asymmetric(insertion:.move(edge:.trailing).combined(with:.opacity),removal:.identity))
        .animation(calm ? nil : .easeOut(duration:0.2),value:c.ask.id)
        .accessibilityElement(children:.contain).accessibilityIdentifier("asks")
    }
  }
}

private func approval(_ zh:String, _ en:String) -> String { Language.shared.code == "en" ? en : zh }
func approvalCount(_ asks:[Ask]) -> String {
  let ready = asks.filter { $0.busy != true }
  let n = ready.isEmpty ? asks.count : ready.count
  if n > 0 && ready.isEmpty { return approval("\(n) 条正在处理","\(n) processing") }
  return ready.first?.isQuestion == true ? approval("\(n) 条等你回答","\(n) to answer") : approval("\(n) 条等你确认","\(n) pending")
}
struct ApprovalLink: View {
  @Environment(\.look) private var look
  let m:AppModel, ask:Ask
  var excluding: String? = nil
  let action:()->Void
  var body: some View {
    Button(action:action) {
      Text(approvalCount(m.snap.asks.filter { excluding == nil || $0.talk != excluding })).font(.system(size:12,weight:.semibold))
        .foregroundStyle(look.night ? Color.waiting : Color(0x734007))
        .lineLimit(1).minimumScaleFactor(0.84).padding(.horizontal,7).padding(.vertical,6)
        .background(look.night ? Color(0x07142f).opacity(0.82) : Color(0xffe9b9),in:.capsule)
        .frame(minHeight:44).contentShape(.rect)
    }.accessibilityIdentifier("approvalLink")
  }
}

extension ScrollPhase {
  /** 只算手指带来的滑动。刚碰到（tracking）不算，不然每次点按钮都成了在滑；
   我们自己滚的（animating）也不算，它常常只报开始、不报停下，按钮会一直没反应。 */
  fileprivate var slides: Bool { self == .interacting || self == .decelerating }
}

private struct LineEnds: PreferenceKey {
  static let defaultValue: [CGFloat] = []
  static func reduce(value: inout [CGFloat], nextValue: () -> [CGFloat]) { value += nextValue() }
}

private struct AskCard: View {
  let m: AppModel, card: AskGate.Card, boss: String?, room: CGFloat
  @Environment(\.look) private var look
  @State private var visibleEnd: CGFloat = 0
  @State private var ends: [CGFloat] = []
  private var lines: Int { ends.count { $0 > visibleEnd + 0.5 } }
  private var limit: CGFloat { room * (open && code ? 0.75 : 0.4) }
  // 先按没有提示行量一次，避免提示自身占位把短命令挤成溢出。
  @State private var below = false
  @State private var body_: CGFloat = 0
  @State private var header: CGFloat = 0
  @State private var footer: CGFloat = 0
  private var chrome: CGFloat { header + footer }
  @State private var scroll = ScrollPosition(edge: .top)
  @State private var offset: CGFloat = 0

  @State private var scope: String?
  @State private var ready = false
  @State private var showTarget = false
  private var a: Ask { card.ask }
  private var open: Bool { card.open }
  /** 能在手机上看的原文；手机上看不了的，说清楚去哪儿看。 */
  private var detail: String {
    (a.options != nil || !a.onMacOnly ? a.detail : L(a.isQuestion ? "ask.question" : "ask.long"))
      ?? ""
  }
  private var code: Bool { !a.isQuestion && !a.onMacOnly }

  var body: some View {
    // 发送记录是共享引用，只有状态变化时卡片本身的值不变，子视图也要跟着刷新。
    let _ = m.cardsTick
    VStack(alignment: .leading, spacing: 0) {
      head.dynamicTypeSize(...DynamicTypeSize.large)
        .fixedSize(horizontal: false, vertical: true).padding(.horizontal,12)
        .onGeometryChange(for: CGFloat.self) {
          $0.size.height
        } action: {
          header = $0
        }
      ScrollView {
        Group {
          if let scope { scopes(scope) } else { content }
        }.padding(.horizontal,14).padding(.vertical,4).frame(
          maxWidth: .infinity, alignment: .leading
        )
        // 用排版后的每条基线，包含软换行。单行字高不含行间距，长命令用它除会多算。
        .backgroundPreferenceValue(Text.LayoutKey.self) { layouts in
          GeometryReader { proxy in
            Color.clear.preference(key:LineEnds.self,value:layouts.flatMap { text in
              let top = proxy[text.origin].y
              return text.layout.map { top + $0.origin.y + $0.typographicBounds.descent }
            })
          }
        }
        .onPreferenceChange(LineEnds.self) { ends = $0 }
        .onGeometryChange(for: CGFloat.self) {
          $0.size.height
        } action: {
          body_ = $0
        }
      }
      .scrollPosition($scroll)
      .scrollBounceBehavior(.basedOnSize)
      .frame(height: max(20, min(body_, limit - chrome)))
      .onScrollGeometryChange(for: [CGFloat].self) {
        [
          $0.contentSize.height - $0.visibleRect.maxY, $0.contentOffset.y, $0.containerSize.height,
          $0.contentSize.height,
        ]
      } action: { _, g in
        if offset != g[1], a.id == m.gate.front { m.gate.moved() }
        offset = g[1]
        // 还没量出高度时不算看全
        guard g[3] > 1, g[2] > 1 else { return }
        visibleEnd = g[3] - g[0]
        below = g[0] > 4
        if scope == nil { report() }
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
      VStack(spacing:4) {
        if scope == nil && !card.answered {
          if let retry = card.delivery.retry, a.busy != true {
            let message = switch retry {
            case .notSent: approval("没送到，请再点一次","Not sent. Try again.")
            case .unknown: approval("还没收到结果，可以再点一次","No result yet. Try again.")
            case .notSaved: approval("没存上，请再选一次","Couldn’t save. Choose again.")
            }
            Text(message).font(.footnote).foregroundStyle(look.paint("amber"))
          }
          if code && (open || (below && (lines > 0 || ends.isEmpty)) || card.preview != a.title) {
            Button {
              m.gate.flip(a.id,!open); m.tickCards()
            } label: {
              let message = open
                ? (lines > 0 ? approval("下面还有 \(lines) 行","\(lines) more lines below") : "")
                : (lines > 0 ? approval("还有 \(lines) 行没显示，看全部","Show all · \(lines) more lines") : approval("看全部","Show all"))
              HStack {
                Text(message)
                if open { Spacer(); Text(L("ask.fold")) }
              }.frame(maxWidth:.infinity,minHeight:30).contentShape(.rect)
            }.font(.footnote.weight(.medium)).foregroundStyle(look.paint("amber")).accessibilityIdentifier("moreLines")
          }
        }
        buttons
      }.dynamicTypeSize(...DynamicTypeSize.large).fixedSize(horizontal:false, vertical:true).padding(.horizontal,14).padding(.bottom,8)
        .onGeometryChange(for: CGFloat.self) {
          $0.size.height
        } action: {
          footer = $0
        }
    }
    .task(id: [card.shownAt,card.openedAt]) {
      ready = false
      while !Task.isCancelled && !m.gate.ready(card) { try? await Task.sleep(for:.milliseconds(25)) }
      if !Task.isCancelled { ready = true }
    }
    #if DEBUG && targetEnvironment(simulator)
    .onAppear {
      switch m.demo?.demoApproval {
      case "expanded": m.gate.flip(a.id,true); m.tickCards()
      case "menu": scope = ""
      case "confirm": scope = "talk"
      case "fold": m.collapsedAsk = a.id
      default: break
      }
    }
    #endif
    .onChange(of: card.sentAt) { scope = nil }
    .alert(Text(a.area ?? ""), isPresented:$showTarget) {
      Button(approval("关闭","Close"), role:.cancel) {}
    }
    .onChange(of: scope) {
      if scope != nil { scroll.scrollTo(edge:.top) }
      m.gate.cancel()
    }
    .onChange(of: open) {
      scroll.scrollTo(edge: .top)
      report()
    }
    // 滑到一半被撤下去的卡片等不到「停了」
    .onDisappear {
      m.gate.cancel()
      m.gate.scrolling(false)
    }
    .onChange(of: a) { old, next in
      scope = nil
      guard !old.sameContent(as:next) else { return }
      showTarget = false
      visibleEnd = 0
      below = false
      scroll.scrollTo(edge: .top)
    }
    .accessibilityElement(children: .contain)
  }
  private func report() {
    let was = m.gate.card(a.id)
    let clipped = card.preview != a.title || below
    m.gate.measured(a.id, clipped: clipped)
    m.gate.scrolled(a.id, below: below)
    let now = m.gate.card(a.id)
    if was?.open != now?.open || was?.clipped != now?.clipped || was?.below != now?.below { m.tickCards() }
  }

  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.reading) private var reading
  private var head: some View {
    HStack(spacing:6) {
      Fin().fill(look.paint("amber")).frame(width:13,height:10)
      if a.area != nil, let target = a.heading {
        Text(a.who).lineLimit(1)
        Button {
          m.gate.cancel()
          showTarget = true
        } label: {
          Text(target).lineLimit(1).truncationMode(.middle).frame(minHeight:44)
        }.foregroundStyle(look.accent).accessibilityIdentifier("approvalTarget")
      } else if scope == nil && m.gate.cards.count == 1 && card.number == 1 && (a.heading != nil || boss != nil) { who }
      else { Text(a.who).lineLimit(1) }
      let left = m.gate.cards.count-1
      let count = approval("第 \(card.number) 条 · 另有 \(left) 条","#\(card.number) · \(left) more")
      if left > 0 {
        Button(count+" ›") {
          let all = m.gate.cards
          if let i = all.firstIndex(where:{$0.ask.id==a.id}) { m.goTo(all[(i+1)%all.count].ask) }
        }.foregroundStyle(look.accent)
      } else if card.number > 1 { Text(approval("第 \(card.number) 条","#\(card.number)")).foregroundStyle(look.soft) }
      Spacer(minLength:0)
      if scope == nil && !card.answered && open && a.options != nil {
        Button(L(open ? "ask.fold":"ask.more")) {
          m.gate.cancel(); m.gate.flip(a.id,!open); m.tickCards()
        }.foregroundStyle(look.accent)
      }
      Button { m.gate.cancel(); m.collapsedAsk = a.id } label: {
        DeskIcon("down",size:14).frame(width:44,height:44)
      }.accessibilityLabel(T("收起"))
    }.font(.footnote.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.8).frame(height:44)
  }
  private func scopeTitle(_ choice:String) -> String {
    choice == "talk" ? approval("这段对话里都允许","Allow for this conversation") : approval("本项目始终允许","Always allow in this project")
  }
  private func scopes(_ selected:String) -> some View {
    VStack(alignment:.leading,spacing:8) {
      ForEach(selected.isEmpty ? ["talk","always"] : [selected],id:\.self) { key in
        Button { scope = key } label: {
          VStack(alignment:.leading,spacing:3) {
            Text(scopeTitle(key)).font(.subheadline.bold()).foregroundStyle(selected.isEmpty ? look.accent:look.ink)
            Text(key == "talk"
              ? approval("\(a.who) 在这段对话里不再问，别的对话照旧","\(a.who) won’t ask again in this conversation only.")
              : approval("\(a.who) 在这个项目的所有对话里都不再问","\(a.who) won’t ask again in any conversation in this project."))
              .font(.footnote).foregroundStyle(look.soft)
          }.frame(maxWidth:.infinity,alignment:.leading).padding(8).background(look.fill,in:.rect(cornerRadius:10))
        }.buttonStyle(.plain).allowsHitTesting(selected.isEmpty)
      }
      Text(approval("可在电脑的设置里收回","Revoke in settings on your computer.")).font(.footnote).foregroundStyle(look.soft)
    }.fixedSize(horizontal:false,vertical:true)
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
    let heading = a.area == nil ? a.heading : a.task
    let project = Text(heading ?? "").font(.footnote).foregroundStyle(look.soft)
    return ViewThatFits(in: .horizontal) {
      HStack(spacing: 7) {
        people
        if heading != nil { project }
      }.fixedSize()
      VStack(alignment: .leading, spacing: 4) {
        people.fixedSize()
        if heading != nil { project }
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
        if heading != nil { project }
      }.font(.footnote.weight(.medium)).fixedSize(horizontal: false, vertical: true)
    }
  }
  private var content: some View {
    VStack(alignment: .leading, spacing: 4) {
      if a.area != nil {
        if a.task != nil || boss != nil { who }
      } else if (m.gate.cards.count > 1 || card.number > 1) && a.heading != nil { who }
      // 完整标题会折行时保留原文，不能用短预览的排版数行。
      let title = Text(plain(a.title,code:false)).font(serif(reading,heavy:true))
      if !open && card.preview != a.title {
        ViewThatFits(in:.horizontal) {
          title.fixedSize().hidden()
            .transformPreference(Text.LayoutKey.self) { $0.removeAll() }
            .overlay(alignment:.leading) {
              Text(plain(card.preview,code:false)).font(serif(reading,heavy:true))
            }
          title.fixedSize(horizontal:false,vertical:true)
        }
      } else { title.fixedSize(horizontal:false,vertical:true) }
      if let why = a.why, !why.isEmpty {
        Text(plain(why,code:false)).font(.footnote).foregroundStyle(look.soft)
          .fixedSize(horizontal:false,vertical:true)
      }
      if !detail.isEmpty {
        if code {
          Text(plain(detail,code:true)).fixedSize(horizontal:false,vertical:true)
            .font(.system(.footnote,design:.monospaced))
            .padding(6).frame(maxWidth:.infinity,alignment:.leading)
            .background(look.paint("sunk"),in:.rect(cornerRadius:10))
        } else { Text(detail).font(.footnote).foregroundStyle(look.soft) }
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
    return Press(m: m, id: a.id, button: .pick(o.title)) {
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
    let title =
      switch face {
      case .choose: L("ask.choose")
      case .confirmPicked(let n): L("ask.picked", n)
      case .pickSome: L("ask.pickSome")
      case .onMac: L("ask.onMac")
      case .answerOnMac: L("ask.answerOnMac")
      case .allow: L("ask.allow")
      }
    return HStack(spacing:6) {
      if a.busy == true {
        Text(approval("正在处理","Processing")).frame(maxWidth:.infinity,minHeight:44)
      } else if card.answered {
        HStack(spacing:8) { ProgressView()
        Text(card.allowed ? (a.isQuestion ? approval("正在回答","Sending") : approval("正在允许","Allowing")) : approval("正在拒绝","Denying")) }
          .frame(maxWidth:.infinity,minHeight:44)
      } else if let scope {
        if !scope.isEmpty {
          Press(m:m,id:a.id,button:.keep(scope)) {
            label(approval("确认允许","Confirm"),true)
          }.accessibilityLabel(approval("确认允许","Confirm"))
        }
        Button(approval("取消","Cancel")) { self.scope = nil }.frame(maxWidth:.infinity,minHeight:44)
      } else {
        if a.onMacOnly && a.options == nil {
          Text(a.isQuestion ? L("ask.question") : approval("内容太长，回电脑上看","Too long. Review on computer.")).font(.footnote)
        } else if m.gate.showsAllow(card) {
          let on = m.gate.enabled(card,.allow)
          Press(m:m,id:a.id,button:.allow) {
            label(title,on).opacity(on && ready ? 1:0.45)
          }.disabled(!on).accessibilityLabel(title).accessibilityIdentifier("allow")
        }
        if m.gate.showsDeny(card) {
          let deny = L(a.options != nil ? "ask.none":"ask.deny")
          Press(m:m,id:a.id,button:.deny) {
            label(deny,false).opacity(ready ? 1:0.45)
          }.accessibilityLabel(deny).accessibilityIdentifier("deny")
        }
        if a.area != nil && face == .allow {
          Button { scope = "" } label: { label(approval("不再问…","Always…"),false) }.disabled(!ready)
        }
      }
    }.font(.subheadline).foregroundStyle(look.ink)
  }
  private func label(_ title:String,_ on:Bool) -> some View {
    Text(title).font(.subheadline.weight(.semibold)).minimumScaleFactor(0.74).lineLimit(2)
      .frame(maxWidth:.infinity,minHeight:44)
      .foregroundStyle(on ? look.accent : look.ink)
      .background(on ? look.paint("on") : look.fill,in:.rect(cornerRadius:11))
  }
}

/// 按下和抬起都报给 gate 的按钮。
private struct Press<Label: View>: View {
  let m: AppModel, id: String, button: AskGate.Button
  @ViewBuilder let label: Label
  @State private var down = false
  @Environment(\.isEnabled) private var enabled
  var body: some View {
    // 单选题的「看选项」没有编号和说明，留白也必须属于同一个按下、松开区域。
    label.contentShape(.rect).opacity(down ? 0.6 : 1).animation(.easeOut(duration: 0.07), value: down)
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
    m.release(id, button, voice: voice)
  }
}

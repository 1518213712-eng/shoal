import SwiftUI

extension EnvironmentValues {
  @Entry var underMenu = false
}

extension View {
  func pane(_ radius: CGFloat = CGFloat(Mobile.look.radius.panel), small: Bool = false, pale: Bool = false) -> some View
  {
    modifier(Pane(radius: radius, small: small, pale: pale))
  }
  func chosen(_ on: Bool, _ ns: Namespace.ID) -> some View {
    background { if on { Selection().matchedGeometryEffect(id: "pick", in: ns) } }
  }
}
struct Selection: View {
  @Environment(\.look) var look
  @Environment(\.displayScale) var scale
  var body: some View {
    RoundedRectangle(cornerRadius: CGFloat(Mobile.look.radius.row)).fill(look.paint("pick"))
      .strokeBorder(
        look.paint("pickLine"), lineWidth: 1 / scale)
  }
}
private struct SmallPane: ViewModifier {
  let small: Bool
  let plate: Glass
  let shape: RoundedRectangle
  func body(content: Content) -> some View {
    if small { content.glassEffect(plate, in: shape) }
    else { content }
  }
}
private struct Pane: ViewModifier {
  @Environment(\.look) var look
  @Environment(\.lamp) var lamp
  @Environment(\.accessibilityReduceTransparency) var solid
  @Environment(\.accessibilityReduceMotion) var calm
  @Environment(\.colorSchemeContrast) var contrast
  @Environment(\.underMenu) private var underMenu
  let radius: CGFloat, small: Bool, pale: Bool
  func body(content: Content) -> some View {
    let shape = RoundedRectangle(cornerRadius: radius)
    let opaque = solid || contrast == .increased
    let band = CGFloat(Mobile.look.refract.bezel)
    let thin = Mobile.look.refract.thin
    let plate = Glass.clear.interactive(!calm)
    let colors = Mobile.edge[look.hue.rawValue]![look.phase]!
    let stops = look.night ? Mobile.look.edge.night : Mobile.look.edge.day
    let gradient = Gradient(
      stops: zip(colors, stops).map { .init(color: Color(css: $0), location: $1) })
    let angle = (Double(180 - Mobile.look.edge.angle) + lamp.roll) * Double.pi / 180
    let end = UnitPoint(x: 0.5 + sin(angle) * 0.5, y: 0.5 + cos(angle) * 0.5)
    content
      .background {
        if opaque || small {
          shape.fill(look.paint(opaque ? "thick" : "glass"))
        } else {
          shape.fill(look.paint("glass")).mask {
            ZStack {
              shape.fill(.white.opacity(thin))
              shape.inset(by: band / 2).fill(.white).blur(radius: band / 4)
            }
          }
          .background { Lens(radius: radius, amount: underMenu ? 0 : 1, pale: pale && !look.night) }
        }
      }
      .opacity(underMenu ? 0 : 1)
      .modifier(SmallPane(small: small, plate: opaque || underMenu ? .identity : plate, shape: shape))
      .overlay {
        ZStack(alignment: .topTrailing) {
          shape.strokeBorder(
            LinearGradient(
              gradient: gradient, startPoint: .init(x: 1 - end.x, y: 1 - end.y), endPoint: end))
          shape.strokeBorder(
            LinearGradient(
              colors: [look.paint("rimTop"), .clear], startPoint: .top,
              endPoint: .init(x: 0.5, y: 0.3)),
            lineWidth: 1)
          if !small {
            shape.strokeBorder(look.paint("rimLow"), lineWidth: band / 2)
              .blur(radius: band / 3).mask(LinearGradient(colors: [.clear, look.ink], startPoint: .center, endPoint: .bottom))
          }
          Canvas { ctx, size in
            for x in stride(from: 2.0, to: size.width, by: 5) {
              for y in stride(from: 2.0, to: size.height, by: 5) {
                ctx.opacity = max(0, 1 - hypot(x / 150, y / 90))
                ctx.fill(
                  Path(
                    ellipseIn: CGRect(
                      x: size.width - x, y: y, width: 2 * Mobile.look.grain.dot,
                      height: 2 * Mobile.look.grain.dot)), with: .color(look.paint("grain")))
              }
            }
          }.frame(
            maxWidth: small ? 48 : CGFloat(Mobile.look.grain.wide),
            maxHeight: small ? 32 : CGFloat(Mobile.look.grain.high))
        }.clipShape(shape).drawingGroup().opacity(underMenu ? 0 : 1).allowsHitTesting(false)
      }
      .overlay { if small && !calm && !underMenu { Glint(shape: shape) } }
  }
}
// 手指底下那点高光。滑动时手指和玻璃的相对位置每帧都变，重画渐变要占住主线程等显卡交还画布；
// 光斑只画一次，跟着手指挪，用边线当遮罩露出来，合成层自己就能做。
private struct Glint: View {
  let shape: RoundedRectangle
  @Environment(\.look) private var look
  @Environment(\.lamp) private var lamp
  var body: some View {
    if lamp.strength > 0 {
      GeometryReader { g in
        let box = g.frame(in: .global)
        let reach = CGFloat(Mobile.look.touch.reach)
        if box.insetBy(dx: -reach, dy: -reach).contains(lamp.point) {
          Color.clear.overlay {
            RadialGradient(colors: [look.paint("glint"), .clear], center: .center, startRadius: 0, endRadius: reach)
              .frame(width: reach * 2, height: reach * 2)
              .position(x: lamp.point.x - box.minX, y: lamp.point.y - box.minY)
          }.mask { shape.strokeBorder(.white) }.opacity(lamp.strength)
        }
      }.allowsHitTesting(false)
    }
  }
}
struct DeskPress: ButtonStyle {
  @Environment(\.accessibilityReduceMotion) var calm
  func makeBody(configuration c: Configuration) -> some View {
    c.label.contentShape(.rect).scaleEffect(!calm && c.isPressed ? 0.97 : 1).opacity(
      c.isPressed ? 0.76 : 1
    )
    .animation(.easeOut(duration: 0.16), value: c.isPressed)
  }
}
struct Segments: View {
  @Binding var value: String
  let choices: [(String, String)]
  /** 几个短词，宁可宽一点也不折行。 */
  var tight = false
  @Environment(\.look) var l
  @Environment(\.dynamicTypeSize) var size
  @Environment(\.accessibilityReduceMotion) var calm
  @Namespace var ns
  var body: some View {
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(spacing: 0)) : AnyLayout(HStackLayout(spacing: 0))
    layout {
      ForEach(choices, id: \.0) { id, key in
        Button {
          withAnimation(
            calm ? .easeOut(duration: 0.16) : .spring(response: 0.35, dampingFraction: 0.86)
          ) {
            value = id
          }
        } label: {
          Text(id == "zh" ? key : T(key)).font(.subheadline.weight(.medium)).fixedSize(
            horizontal: tight, vertical: true
          )
          .padding(.horizontal, 9).padding(.vertical, size.isAccessibilitySize ? 7 : 0)
          .frame(minHeight: CGFloat(Mobile.look.segment.pick))
          .foregroundStyle(value == id ? Color(l.tint.on) : l.ink)
          .background {
            if id == value {
              RoundedRectangle(cornerRadius: 10).fill(l.accent)
                .glassEffect(.clear.interactive(!calm), in: .rect(cornerRadius: 10)).matchedGeometryEffect(
                id: "seg", in: ns)
            }
          }
          .frame(minHeight: 44)
        }.accessibilityAddTraits(id == value ? .isSelected : [])
      }
    }.padding(.horizontal, 3).background {
      RoundedRectangle(cornerRadius: 12).fill(l.paint("sunk"))
        .padding(.vertical, size.isAccessibilitySize ? 0 : (44 - CGFloat(Mobile.look.segment.tall)) / 2)
    }
  }
}
extension AnyTransition {
  /** 展开出来的那一段。动画挂在过渡上：减弱动态时位置直接到位，只剩淡入淡出。 */
  static var unfold: AnyTransition { .opacity.animation(.easeOut(duration: 0.18)) }
}
@MainActor func unfold(_ calm: Bool, _ change: () -> Void) {
  if calm { change() } else { withAnimation(.easeOut(duration: 0.18), change) }
}
struct SwitchStyle: ToggleStyle {
  @Environment(\.look) var look
  @Environment(\.accessibilityReduceMotion) private var calm
  func makeBody(configuration c: Configuration) -> some View {
    Button {
      c.isOn.toggle()
    } label: {
      HStack {
        c.label
        Spacer()
        Capsule().fill(c.isOn ? look.accent : look.paint("sunk")).frame(width: 44, height: 25)
          .overlay { Capsule().strokeBorder(look.paint("line")) }
          .overlay(alignment: c.isOn ? .trailing : .leading) {
            // 减弱动态时换一颗，两头一淡一显，不滑过去
            Circle().fill(c.isOn ? Color(look.tint.on) : look.soft).padding(3).id(calm && c.isOn).transition(.opacity)
          }
          .animation(calm ? .easeOut(duration: 0.16) : .spring(response: 0.35, dampingFraction: 0.86), value: c.isOn)
      }.frame(minHeight: 44)
    }.accessibilityRepresentation { Toggle(isOn: c.$isOn) { c.label }.toggleStyle(.switch) }
  }
}
struct WaterTile: View {
  let look: Look
  var body: some View {
    Canvas { ctx, s in
      let y = s.height * 0.36
      let sky = [Color(look.tint.lit), Color(look.tint.lit)]
      let wash = [Color(look.tint.mid), Color(look.tint.deep)]
      ctx.fill(
        Path(CGRect(origin: .zero, size: s)),
        with: .linearGradient(Gradient(colors: sky), startPoint: .zero, endPoint: .init(x: 0, y: y))
      )
      for x in stride(from: 0.0, to: s.width, by: 4) {
        ctx.fill(
          Path(CGRect(x: x, y: y + (Int(x) % 8 == 0 ? 0 : 3), width: 4, height: s.height)),
          with: .linearGradient(
            Gradient(colors: wash), startPoint: .init(x: 0, y: y),
            endPoint: .init(x: 0, y: s.height)))
      }
    }.frame(height: 40)
  }
}
struct Hold: View {
  let title: String, icon: String, action: () -> Void
  @State private var pressed: Date?
  @Environment(\.look) var look
  var body: some View {
    HStack {
      DeskIcon(icon)
      Text(title).fixedSize(horizontal: false, vertical: true)
    }.frame(
      maxWidth: .infinity, minHeight: 48
    )
    .background {
      TimelineView(.animation(minimumInterval: 1 / 30, paused: pressed == nil)) { t in
        Canvas { c, s in
          let progress = pressed.map { min(1, t.date.timeIntervalSince($0)) } ?? 0
          for x in stride(from: 0.0, to: s.width * progress, by: 5) {
            for y in stride(from: 0.0, to: s.height, by: 6) {
              c.fill(
                Path(CGRect(x: x, y: y, width: 4, height: 5)), with: .color(look.paint("rail")))
            }
          }
        }
      }
    }.background(look.paint("sunk"), in: .rect(cornerRadius: 12)).overlay {
      RoundedRectangle(cornerRadius: 12).strokeBorder(look.paint("line"))
    }.clipShape(.rect(cornerRadius: 12))
    .onLongPressGesture(minimumDuration: 1, maximumDistance: 12) {
      pressed = nil
      action()
    } onPressingChanged: {
      pressed = $0 ? Date() : nil
    }
    .accessibilityAddTraits(.isButton)
  }
}

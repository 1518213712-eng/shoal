// 没有钥匙时：填地址或挑一台附近的电脑，屏幕上出 6 位配对码，到电脑上输进去。
import SwiftUI

/** 填电脑的地址，或者从同一个 Wi‑Fi 里找到的电脑里点一台。整条带口令的网址也收。 */
struct Paste: View {
    let m: AppModel
    @State private var text = ""
    @State private var found = [Beacon]()
    @State private var search = Nearby()
    @FocusState private var typing: Bool
    @Environment(\.dynamicTypeSize) private var size
    @Environment(\.look) private var look
    /** 演示时给两台假的，不去翻真的 Wi‑Fi。 */
    private var near: [(address: String, name: String)] {
        if m.demo != nil { return [("http://192.0.2.18:4790","MacBook Pro"),("http://192.0.2.24:4790","Mac mini")] }
        return found.map { one in (one.address,m.macs.first { $0.near.map(one.matches) == true }?.name ?? PairLink.host(one.address)) }
    }
    var body: some View {
        PageBody(title: T("用配对码连接"), done: { m.panel = nil }) {
            Text(T("打开以后会显示 6 位配对码，在电脑的「连接」里输进去就连上")).foregroundStyle(look.soft)
            let input = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading)) : AnyLayout(HStackLayout(spacing: 10))
            input {
                TextField("", text: $text, prompt: Text(T("填电脑的地址")), axis: .vertical).lineLimit(1...4).font(.system(.body, design: .monospaced))
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().focused($typing).submitLabel(.go)
                    .accessibilityLabel(T("填电脑的地址")).accessibilityIdentifier("url")
                // 系统自己的粘贴按钮：不弹「允许粘贴吗」
                PasteButton(payloadType: String.self) { s in Task { @MainActor in text = s.first ?? text; m.linkError = nil } }.labelStyle(.titleOnly).buttonStyle(DeskPress()).tint(look.accent)
            }.padding(.leading, 16).padding(8).background(look.fill, in: .rect(cornerRadius: 22))
            if let e = m.linkError { Text(e).font(.footnote.weight(.medium)).foregroundStyle(look.ink).accessibilityIdentifier("linkerror") }
            WideButton(title: L("paste.connect")) { go() }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityIdentifier("connect")
            if !near.isEmpty {
                Text(T("附近的电脑")).font(.headline).padding(.top, 12)
                ForEach(near, id: \.address) { one in
                    Button { m.pair(one.address) } label: {
                        HStack(spacing: 12) {
                            DeskIcon("display").foregroundStyle(look.accent)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(one.name).font(.headline)
                                if one.name != PairLink.host(one.address) { Text(PairLink.host(one.address)).font(.system(.footnote, design: .monospaced)).foregroundStyle(look.soft) }
                            }
                            Spacer(minLength: 0)
                            DeskIcon("right").foregroundStyle(look.soft)
                        }.frame(minHeight: 52).contentShape(.rect)
                    }.accessibilityIdentifier("near")
                    Rule()
                }
            } else if search.denied {
                Text(T("请在「设置 → 隐私与安全性 → 本地网络」中允许群游。")).font(.footnote).foregroundStyle(look.soft)
            }
        }
        .onChange(of: text) { if text.contains("\n") { text = text.replacingOccurrences(of: "\n", with: ""); go() } }
        .onAppear { if m.demo == nil { typing = true } }
        .task {
            guard m.demo == nil else { return }
            // 电脑可能刚打开连接，隔一会儿再找一遍
            while !Task.isCancelled {
                search.find(nil) { found = $0 }
                try? await Task.sleep(for: .seconds(6))
            }
        }
        .onDisappear { search.stop() }
    }
    private func go() { m.take(text.trimmingCharacters(in: .whitespacesAndNewlines)) }
}

struct PairPage: View {
    let m: AppModel, side: Bool
    @Environment(\.look) private var look
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        let p = m.snap.pair
        GeometryReader { g in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if m.snap.forgotten { Text(T("电脑不认这台设备了，重新配对一次就好")).foregroundStyle(look.soft).padding(.bottom, 12) }
                    Headline(text: title(p))
                    Text(note(p)).foregroundStyle(look.soft).fixedSize(horizontal: false, vertical: true).padding(.top, 12)
                    digits(p).padding(.vertical, 26)
                    // 对上以后只是隐去，不撤掉：上面的数字不跟着挪
                    if p.code != nil { Text(T("5 分钟内有效，到时候会自己换一个")).font(.footnote).foregroundStyle(look.soft).opacity(p.matched ? 0 : 1) }
                    VStack(spacing: 4) {
                        if p.code != nil { WideButton(title: T("换一个码"), icon: "refresh", main: false) { m.client.askCode() }.accessibilityIdentifier("newCode").opacity(p.matched ? 0 : 1).disabled(p.matched) }
                        if m.swapping != nil { SwapBack(m: m) }
                        Button { m.leave() } label: {
                            Text(L("common.home")).font(.headline).foregroundStyle(look.soft).frame(maxWidth: .infinity, minHeight: 48).contentShape(.rect)
                        }.buttonStyle(.plain).accessibilityIdentifier("stop")
                    }.padding(.top, 18)
                }
                .frame(maxWidth: side ? 520 : .infinity, alignment: .leading)
                .padding(.horizontal, 24).padding(.top, 12).padding(.bottom, side ? 12 : 6)
                .frame(maxWidth: .infinity, minHeight: g.size.height, alignment: side ? .bottomLeading : .bottom)
            }.scrollBounceBehavior(.basedOnSize).scrollIndicators(.hidden).defaultScrollAnchor(.bottom)
        }
        .animation(.smooth(duration: 0.25), value: p)
        .onChange(of: p.code, initial: true) {
            UIAccessibility.post(notification: .announcement, argument: title(p) + " " + (p.code.map { $0.map(String.init).joined(separator: " ") } ?? ""))
        }
    }
    private func title(_ p: PairView) -> String {
        if p.matched { return T("配对码对上了，正在连接") }
        switch p.why {
        case .off: return T("电脑上还没打开连接")
        case .busy: return T("等着配对的设备太多了")
        case .net: return T("连不上电脑")
        case nil: return T(p.code == nil ? "正在取配对码" : "在电脑上输入这个码")
        }
    }
    private func note(_ p: PairView) -> String {
        switch p.why {
        case .off: T("在电脑上打开群游，到「连接」里打开。打开以后，数字会自己出来")
        case .busy: T("过几秒会自己再试")
        case .net: T("看看网络通不通，电脑和群游开着没有。会自己再试")
        case nil: T("打开电脑上的群游，在「连接」里输入这 6 位数字")
        }
    }
    /** 三个一组。没取到时留着格子，数字出来时底下的东西不跳。 */
    private func digits(_ p: PairView) -> some View {
        let list = p.code.map(Array.init) ?? []
        return HStack(spacing: 19) {
            ForEach([0, 3], id: \.self) { from in
                HStack(spacing: 7) {
                    ForEach(from..<from + 3, id: \.self) { i in
                        Text(list.indices.contains(i) ? String(list[i]) : " ")
                            .font(.system(size: 34, weight: .semibold, design: .monospaced)).foregroundStyle(look.ink)
                            .frame(maxWidth: 52, minHeight: 60).background(look.paint("on"), in: .rect(cornerRadius: 12))
                            .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(look.paint("line")) }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading).opacity(p.matched ? 0.5 : 1)
        .accessibilityElement(children: .ignore).accessibilityLabel(p.code ?? T("正在取配对码")).accessibilityIdentifier("code")
    }
}

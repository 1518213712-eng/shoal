import SwiftUI

struct MoreButton: View {
    let label: String, icon: String, action: () -> Void
    init(_ label: String,_ icon: String,_ action: @escaping () -> Void) {
        self.label = label; self.icon = icon; self.action = action
    }
    var body: some View {
        Button(action:action) { MoreLabel(label,icon) }.buttonStyle(DeskPress())
    }
}

/** 分享要用系统自己的按钮，外观单拿出来，两种按钮才长得一样。 */
struct MoreLabel: View {
    let label: String, icon: String
    @Environment(\.look) private var look
    init(_ label: String,_ icon: String) { self.label = label; self.icon = icon }
    var body: some View {
        HStack(spacing:10) {
            DeskIcon(icon).foregroundStyle(look.accent)
            Text(T(label)).multilineTextAlignment(.leading).fixedSize(horizontal:false,vertical:true)
        }.padding(.horizontal,12).frame(maxWidth:.infinity,minHeight:44,alignment:.leading)
        .background(look.paint("on"),in:.rect(cornerRadius:CGFloat(Mobile.look.radius.button)))
        .contentShape(.rect)
    }
}

@MainActor @Observable final class Shortcuts {
    struct Action {
        let name,icon: String
        var input: InputMsg?
        var media: String?
    }
    func items(_ s: Snapshot) -> [Action] {
        var list = [Action]()
        if s.can.contains(.desk), s.inputAllowed {
            list = [
                Action(name:"聚焦搜索",icon:"search",input:.key("Space",mods:[.cmd])),
                Action(name:"调度中心",icon:"window",input:.key("ArrowUp",mods:[.ctrl])),
                Action(name:"切换应用",icon:"side",input:.key("Tab",mods:[.cmd])),
                Action(name:"截图",icon:"camera",input:.key("3",mods:[.cmd,.shift])),
                Action(name:"减小音量",icon:"quiet",media:"quieter"),
                Action(name:"增大音量",icon:"loud",media:"louder"),
                Action(name:"静音",icon:"mute",media:"mute"),
                Action(name:"播放或暂停",icon:"play",media:"play"),
                Action(name:"上一首",icon:"prev",media:"prev"),
                Action(name:"下一首",icon:"next",media:"next")
            ]
        }
        if s.can.contains(.power) { list.append(s.macScreen.locked ? Action(name:"解锁",icon:"unlock") : Action(name:"锁屏",icon:"lock")) }
        return list
    }
    func run(_ item: Action,_ m: AppModel) {
        // 音量、切歌常要连着按几下，页留着，轻震一下算回话。
        if item.media == nil { m.panel = nil } else { m.feel.no() }
        guard m.demo == nil, m.active, !m.locked else { return }
        if let key = item.input { m.client.input(key) }
        else if let media = item.media { m.client.media(media) }
        else if item.icon == "unlock" { m.openMac() } else { m.power(.lock) }
    }
}

struct ShortcutBoard: View {
    let m: AppModel
    @State private var board = Shortcuts()
    @Environment(\.dynamicTypeSize) private var size
    var body: some View {
        LazyVGrid(columns:[GridItem(.adaptive(minimum:size.isAccessibilitySize ? 260:144),spacing:10)],spacing:10) {
                ForEach(board.items(m.snap),id:\.name) { item in
                    MoreButton(item.name,item.icon) { board.run(item,m) }
                }
            }
    }
}

import SwiftUI

struct MoreButton: View {
    let label: String, icon: String, action: () -> Void
    @Environment(\.look) private var look
    init(_ label: String,_ icon: String,_ action: @escaping () -> Void) {
        self.label = label; self.icon = icon; self.action = action
    }
    var body: some View {
        Button(action:action) {
            HStack(spacing:10) {
                DeskIcon(icon).foregroundStyle(look.accent)
                Text(T(label)).multilineTextAlignment(.leading).fixedSize(horizontal:false,vertical:true)
            }.padding(.horizontal,12).frame(maxWidth:.infinity,minHeight:44,alignment:.leading)
            .background(look.paint("on"),in:.rect(cornerRadius:CGFloat(Mobile.look.radius.button)))
            .contentShape(.rect)
        }.buttonStyle(DeskPress())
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
        if s.can.contains(.power) { list.append(Action(name:"锁屏",icon:"lock")) }
        return list
    }
    func run(_ item: Action,_ m: AppModel) {
        m.panel = nil
        guard m.demo == nil, m.active, !m.locked else { return }
        if let key = item.input { m.client.input(key) }
        else if let media = item.media { m.client.media(media) }
        else { m.client.desk.request(Methods.perform,.init(do:.lock)) { if case .failure = $0 { m.say(T("电脑没有完成操作")) } } }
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

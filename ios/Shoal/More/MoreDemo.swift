import SwiftUI

@MainActor enum MoreDemo {
    static var gallery: String?
    static var scene: String { gallery ?? UserDefaults.standard.string(forKey:"more") ?? "" }
    static func show(_ m: AppModel) {
        switch scene {
        case "empty","full","sending","item","words":
            m.panel = .shelf
            let shelf = m.client.shelf, now = Date().timeIntervalSince1970*1000
            shelf.loaded = true
            guard scene != "empty" else { return }
            let en = Language.shared.code == "en"
            shelf.items = [
                TrayItem(id:"i1",kind:.image,name:"Forecast.png",size:1_482_113,at:now-70_000,from:.init(id:"mac",name:"MacBook Pro",kind:"mac")),
                TrayItem(id:"i2",kind:.text,name:en ? "Weather card: highs, lows and rain" : "天气卡片：最高最低温、下雨概率",text:en ? "Weather card: highs, lows and rain\nWind can wait until next week" : "天气卡片：最高最低温、下雨概率\n风力下周再加",size:96,at:now-900_000,from:.init(id:"demo",name:"iPhone",kind:"phone")),
                TrayItem(id:"i3",kind:.file,name:"Week card.pdf",size:8_602_441,at:now-7_400_000,from:.init(id:"pad",name:"iPad",kind:"web")),
                TrayItem(id:"i4",kind:.file,name:"demo-recording.mov",size:412_602_441,at:now-90_000_000,from:.init(id:"mac",name:"MacBook Pro",kind:"mac"))
            ]
            shelf.show(UIImage(cgImage:DemoDesk.draw(en)),for:"i1")
            if scene == "item" { m.shelfItem = "i1" }
            if scene == "words" { m.shelfItem = "i2" }
            if scene == "sending" {
                let temp = FileManager.default.temporaryDirectory
                shelf.jobs = [Shelf.Job(url:temp,name:"Beach.mov",size:312*1048576,temporary:false,done:131*1048576,stage:.work),
                              Shelf.Job(url:temp,name:"Ticket.pdf",size:2*1048576,temporary:false,stage:.paused),
                              Shelf.Job(url:temp,name:"Notes.zip",size:40*1048576,temporary:false,stage:.failed(T("没传完")))]
            }
        case "notice","set","denied": m.panel = .notice; m.notice.demo(scene)
        case "shortcuts": m.panel = .shortcuts
        case "near","direct","relay","sent","failed":
            m.macs[1].asleep = true
            let third = Mac(origin:"https://mini.example.org",name:"Mac mini",device:m.macs[0].device,added:.now,seen:.now.addingTimeInterval(-200000))
            m.macs.append(third)
            let wake = m.client.wake
            if scene == "direct" { wake.step = .direct }
            if scene == "relay" { wake.step = .relay("MacBook Pro") }
            if scene == "sent" { wake.step = .waiting("MacBook Pro") }
            if scene == "failed" { wake.step = .failed(Wake.missing(third,sent:true)) }
        default: break
        }
    }
}

#if DEBUG && targetEnvironment(simulator)
import SwiftUI
struct MoreGallery: View {
    let port: UInt16
    @State private var model: AppModel?
    var body: some View {
        ZStack {
            if let model { Root(m:model).id(ObjectIdentifier(model)) }
        }.task {
            let live = ["empty","full","sending","item","words","notice","set","denied","shortcuts"]
            for theme in ["dark","light"] {
                for scene in live + ["near","direct","relay","sent","failed"] {
                    MoreDemo.gallery = scene
                    let next = AppModel(demo:Demo(live.contains(scene) ? .live:.home,water:"abyss"))
                    next.settings.appearance = theme
                    next.settings.palette = "abyss"
                    model = next
                    try? await Task.sleep(for:.milliseconds(scene == "empty" ? 2000:850))
                    guard !Task.isCancelled, let url = URL(string:"http://127.0.0.1:\(port)/\(theme)-\(scene)"),
                          let (_,response) = try? await URLSession.shared.data(from:url),
                          (response as? HTTPURLResponse)?.statusCode == 200 else { return }
                }
            }
        }
    }
}
#endif

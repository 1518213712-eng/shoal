import Foundation

@MainActor enum MoreDemo {
    static var gallery: String?
    static var scene: String { gallery ?? UserDefaults.standard.string(forKey:"more") ?? "" }
    static func show(_ m: AppModel) {
        switch scene {
        case "empty","half","wait","done","bad":
            m.panel = .transfer
            guard scene != "empty" else { return }
            let s = m.client.transfer
            s.name = "Forecast.jpg"
            s.size = 8*1048576
            s.busy = scene == "half" || scene == "wait"
            s.done = s.busy ? 3355443 : s.size
            s.paused = scene == "wait"
            if scene == "done" { s.path = s.name; s.note = "已核对 SHA-256" }
            if scene == "bad" { s.note = "校验不符，未保留本地副本。请检查电脑上的文件。" }
        case "notice","set": m.panel = .notice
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
            let live = ["empty","half","wait","done","bad","notice","set","shortcuts"]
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

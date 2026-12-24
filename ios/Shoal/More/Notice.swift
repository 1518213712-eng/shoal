import SwiftUI

extension Methods.Bark {
    static func parse(_ input: String, encryption: String) -> Self? {
        var key = input.trimmingCharacters(in:.whitespacesAndNewlines), server: String?
        if key.contains("/") || key.contains(":") {
            guard key.lowercased().hasPrefix("https://"), !key.contains("\\"), key.rangeOfCharacter(from:.whitespacesAndNewlines) == nil,
                  var url = URLComponents(string:key), let host = url.host, !host.isEmpty,
                  url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else { return nil }
            var path = url.percentEncodedPath.split(separator:"/")
            guard !path.isEmpty else { return nil }
            key = String(path.removeLast())
            url.percentEncodedPath = path.map { "/"+$0 }.joined()
            guard let base = url.url?.absoluteString else { return nil }
            server = base
        }
        guard key.range(of:"^[A-Za-z0-9_-]{1,256}$",options:.regularExpression) != nil,
              encryption.isEmpty || (encryption.utf8.count == 16 && encryption.utf8.allSatisfy { (32...126).contains($0) }) else { return nil }
        return .init(key:key,server:server,encryptionKey:encryption.isEmpty ? nil:encryption)
    }
}

@MainActor @Observable final class Notice {
    var address = ""
    var encryption = ""
    var message = ""
    var enabled: Set<Reminder> = [.ask,.done,.cut]
    var ready = false
    var busy = false
    let options: [(Reminder,String)] = [(.ask,"等你点头"),(.done,"做完了"),(.cut,"断了"),(.quota,"额度恢复接着做了"),(.battery,"干着活快没电了")]
    enum Change { case read, save, toggle(Reminder), test, off }
    func change(_ action: Change, _ m: AppModel) {
        guard m.demo == nil, !busy, let mac = m.vault.mac(m.snap.origin), m.snap.usingDevice else { return }
        busy = true
        message = ""
        let link = m.client.desk
        Task {
            defer { busy = false }
            do {
                switch action {
                case .read:
                    let status = try await link.call(Methods.notify,Empty())
                    ready = status.way == .bark
                    enabled = Set(status.on)
                    if let saved = mac.bark {
                        address = (saved.server.map { $0+"/" } ?? "")+saved.key
                        encryption = saved.encryptionKey ?? ""
                    }
                case .save:
                    guard let input = Methods.Bark.parse(address,encryption:encryption) else {
                        message = "请填 HTTPS 地址或密钥。加密密钥为 16 个英文字符。"
                        return
                    }
                    _ = try await link.call(Methods.bark,input)
                    ready = true
                    m.vault.update(mac.origin) { if $0.device == mac.device { $0.bark = input } }
                    message = m.vault.mac(mac.origin)?.bark == input ? "已开启提醒" : "未能写入钥匙串"
                case .toggle(let key):
                    var next = enabled
                    if next.remove(key) == nil { next.insert(key) }
                    _ = try await link.call(Methods.reminders,.init(on:options.map(\.0).filter(next.contains)))
                    enabled = next
                case .test:
                    _ = try await link.call(Methods.test,Empty())
                    message = "已发送测试提醒"
                case .off:
                    _ = try await link.call(Methods.off,Empty())
                    m.vault.update(mac.origin) { if $0.device == mac.device { $0.bark = nil } }
                    ready = false
                    address = ""
                    encryption = ""
                }
            } catch { message = "电脑没有完成操作" }
        }
    }
}

struct NoticePage: View {
    let m: AppModel
    @State private var model = Notice()
    @Environment(\.look) private var look
    var body: some View {
        @Bindable var n = model
        VStack(alignment:.leading,spacing:13) {
            if !m.snap.usingDevice {
                Text(T("配对时请在电脑上选「允许并记住」。"))
            } else {
                Text(verbatim: "Bark").font(.headline)
                Rule()
                if !n.ready {
                    Text(T("在 App Store 安装 Bark，允许通知，复制首页的地址，粘贴到这里。"))
                        .foregroundStyle(look.soft).font(.callout)
                }
                SecureField(T("Bark 地址或密钥"),text:$n.address)
                    .keyboardType(.URL).padding(12).background(look.paint("sunk"),in:.rect(cornerRadius:12))
                SecureField(T("加密密钥（可选）"),text:$n.encryption)
                    .padding(12).background(look.paint("sunk"),in:.rect(cornerRadius:12))
                Text(T("只在填入 Bark 的加密密钥后，提醒才带对话名。")).font(.footnote).foregroundStyle(look.soft)
                MoreButton(n.ready ? "更新地址" : "开启提醒","bell") { n.change(.save,m) }.disabled(n.address.isEmpty)
                if !n.message.isEmpty { Text(T(n.message)).font(.callout) }
                if n.ready {
                    ForEach(n.options,id:\.0) { key,label in
                        Rule()
                        Toggle(T(label),isOn:Binding(get:{ n.enabled.contains(key) },set:{ _ in n.change(.toggle(key),m) }))
                    }
                    Rule()
                    MoreButton("发送测试提醒","bell") { n.change(.test,m) }
                    MoreButton("关闭提醒","close") { n.change(.off,m) }
                }
            }
        }.toggleStyle(SwitchStyle()).textFieldStyle(.plain).autocorrectionDisabled().textInputAutocapitalization(.never)
        .task {
            if m.demo != nil { n.ready = MoreDemo.scene == "set" }
            else { n.change(.read,m) }
        }
    }
}

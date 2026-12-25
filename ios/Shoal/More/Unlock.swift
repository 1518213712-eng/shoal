// 解锁电脑。密码只走加密通道；想省事可以用面容记住，按电脑各存各的，每次取都要认脸。
import LocalAuthentication
import Security
import SwiftUI

protocol PassStore: AnyObject {
    func has(_ origin: String) -> Bool
    /** 没认出脸、没存过、换过脸，都是空的。 */
    func read(_ origin: String, reason: String) async -> String?
    @discardableResult func save(_ origin: String, _ pass: String) -> Bool
    func drop(_ origin: String)
    func clear()
}

final class FacePass: PassStore {
    private let service = "io.github.1518213712-eng.shoal.pass"
    static var ready: Bool { LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics,error:nil) }
    private func query(_ origin: String?) -> [CFString: Any] {
        var q: [CFString: Any] = [kSecClass:kSecClassGenericPassword,kSecAttrService:service,kSecAttrSynchronizable:false]
        if let origin { q[kSecAttrAccount] = origin }
        return q
    }
    func has(_ origin: String) -> Bool {
        let quiet = LAContext()
        quiet.interactionNotAllowed = true
        var q = query(origin)
        q[kSecUseAuthenticationContext] = quiet
        let s = SecItemCopyMatching(q as CFDictionary,nil)
        return s == errSecSuccess || s == errSecInteractionNotAllowed
    }
    func read(_ origin: String, reason: String) async -> String? {
        let context = LAContext()
        context.localizedReason = reason
        // 只认脸，不给「输入手机密码」那条路
        context.localizedFallbackTitle = ""
        var q = query(origin)
        q[kSecUseAuthenticationContext] = context
        q[kSecReturnData] = true
        let ask = q as CFDictionary
        // 等人认脸时会一直卡着，不能占主线程
        return await withCheckedContinuation { done in
            DispatchQueue.global(qos:.userInitiated).async {
                var out: CFTypeRef?
                let s = SecItemCopyMatching(ask,&out)
                done.resume(returning:s == errSecSuccess ? (out as? Data).flatMap { String(data:$0,encoding:.utf8) } : nil)
            }
        }
    }
    func save(_ origin: String, _ pass: String) -> Bool {
        drop(origin)
        guard let access = SecAccessControlCreateWithFlags(nil,kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,.biometryCurrentSet,nil) else { return false }
        var q = query(origin)
        q[kSecAttrAccessControl] = access
        q[kSecValueData] = Data(pass.utf8)
        return SecItemAdd(q as CFDictionary,nil) == errSecSuccess
    }
    func drop(_ origin: String) { SecItemDelete(query(origin) as CFDictionary) }
    func clear() { SecItemDelete(query(nil) as CFDictionary) }
}

final class MemoryPass: PassStore {
    var saved = [String:String]()
    func has(_ origin: String) -> Bool { saved[origin] != nil }
    func read(_ origin: String, reason: String) async -> String? { saved[origin] }
    func save(_ origin: String, _ pass: String) -> Bool { saved[origin] = pass; return true }
    func drop(_ origin: String) { saved[origin] = nil }
    func clear() { saved = [:] }
}

@MainActor @Observable final class Unlock {
    private(set) var open = false
    /** 正在认脸，或者正在往电脑里打密码。 */
    private(set) var busy = false
    private(set) var why = ""
    var pass = ""
    var keep = true
    /** 能记住的只有记住的电脑：只连这一次的，走了就没有「移除」这一步来删密码。 */
    private(set) var canKeep = false
    @ObservationIgnored private var origin = ""
    private let link: DeskLink, passes: PassStore, face: () -> Bool
    @ObservationIgnored var say: (String) -> Void = { _ in }
    init(_ link: DeskLink,_ passes: PassStore, face: @escaping () -> Bool = { FacePass.ready }) { self.link = link; self.passes = passes; self.face = face }

    func start(_ origin: String, remembered: Bool) {
        guard !busy else { return }
        self.origin = origin
        canKeep = remembered && face()
        why = ""
        guard canKeep, passes.has(origin) else { return show() }
        busy = true
        Task {
            let saved = await passes.read(origin,reason:T("解锁") + " Mac")
            busy = false
            guard self.origin == origin else { return }
            if let saved { await send(saved,saved:true) } else { show() }
        }
    }
    func submit() {
        let typed = pass
        guard !typed.isEmpty, !busy else { return }
        pass = ""
        Task { await send(typed,saved:false) }
    }
    func demo(_ why: String) { canKeep = true; show(why:why) }
    func show(why: String = "") { pass = ""; self.why = why; open = true }
    func close() { pass = ""; why = ""; open = false; origin = "" }
    /** 应用要退到后台，输了一半的不留在屏幕上。 */
    func conceal() { pass = "" }
    private func send(_ typed: String, saved: Bool) async {
        let origin = origin
        busy = true
        why = ""
        defer { busy = false }
        do {
            _ = try await link.call(Methods.unlock,.init(pass:typed))
            if !saved, keep, canKeep { passes.save(origin,typed) }
            guard self.origin == origin else { return }
            close()
            say(T("已解锁"))
        } catch {
            let text = if case DeskError.remote(let said) = error { said } else { T("电脑没有完成操作") }
            if Self.wrong(text) { passes.drop(origin) }
            guard self.origin == origin else { return }
            show(why:text)
        }
    }
    /** 电脑回的是一句人话，只有这一句说明存着的那份不能再用。 */
    static func wrong(_ text: String) -> Bool {
        let bare = text.trimmingCharacters(in:CharacterSet(charactersIn:"。. "))
        return bare == "密码不对" || bare.lowercased() == "wrong password"
    }
}

struct UnlockCard: View {
    let m: AppModel
    @FocusState private var typing: Bool
    @Environment(\.look) private var look
    var body: some View {
        @Bindable var u = m.unlocking
        VStack(alignment:.leading,spacing:14) {
            HStack {
                Text(T("解锁") + (m.snap.mac.isEmpty ? "" : " · " + m.snap.mac)).font(.title3.weight(.semibold)).lineLimit(2)
                Spacer(minLength:8)
                Button { u.close() } label: { DeskIcon("close").frame(width:44,height:44) }.accessibilityLabel(T("取消"))
            }
            Text(T("输入这台 Mac 的登录密码")).foregroundStyle(look.soft)
            // 系统的密码框自己就不让别家键盘进来，也不进截屏
            SecureField(T("登录密码"),text:$u.pass)
                .textContentType(.password).submitLabel(.go).focused($typing).onSubmit { u.submit() }
                .padding(.horizontal,14).frame(minHeight:48).background(look.paint("sunk"),in:.rect(cornerRadius:12))
                .accessibilityIdentifier("macPassword")
            if !u.why.isEmpty { Text(u.why).font(.callout).foregroundStyle(look.paint("amber")).accessibilityIdentifier("unlockWhy") }
            if u.canKeep { Toggle(T("用面容记住"),isOn:$u.keep).toggleStyle(SwitchStyle()) }
            WideButton(title:T(u.busy ? "正在解锁" : "解锁"),icon:"unlock") { u.submit() }.disabled(u.busy || u.pass.isEmpty)
            Text(T(u.canKeep && u.keep ? "密码只存在这台手机里，电脑不留" : "密码只用这一次，不会存下来")).font(.footnote).foregroundStyle(look.soft)
        }
        .padding(.leading,20).padding(.trailing,20).padding(.top,12).padding(.bottom,20)
        .foregroundStyle(look.ink).buttonStyle(DeskPress())
        // 底下一半是黑画面一半是水，光靠玻璃会透出两截颜色
        .background(Color(look.tint.bg).opacity(0.82),in:.rect(cornerRadius:CGFloat(Mobile.look.radius.panel)))
        .pane()
        .frame(maxWidth:420).padding(16)
        .frame(maxWidth:.infinity,maxHeight:.infinity)
        .onAppear { if m.demo == nil { typing = true } }
        .accessibilityAddTraits(.isModal)
    }
}

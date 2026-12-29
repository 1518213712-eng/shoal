// 记住的电脑、钥匙、上一次扫码的口令。都在钥匙串里，只留在这台手机上，不跟 iCloud 走，也不进备份。
import Foundation
import Security

/** 一台记住的电脑。原配对网址作为索引，发现的新地址只能在验过钥匙后更新。 */
struct Mac: Codable, Equatable, Identifiable {
    var id: String { origin }
    let origin: String
    var name: String
    var device: DeviceKey
    var water: String?
    var added: Date
    var seen: Date?
    var near, local: String?
    var nets: [String]?
    var asleep: Bool?
    var capabilities: [String]?
    /** 中转站看到哪儿了，剪贴板对到哪一份了。 */
    var shelf: Double?, clip: String?
    var lan: String? { local ?? (origin.hasPrefix("http://") ? origin : nil) }
}
/** 只连这一次的电脑。应用被系统收走了，十二小时内还能接上。口令是扫码的 16 字节，或配对码算出来的 32 字节。 */
struct Session: Codable, Equatable {
    let origin: String
    let secret: String
    var token: String?
    var at: Date
    var mac: String?, can: [String]?
    static let lasts: TimeInterval = 12 * 3600
    var psk: [UInt8]? { B64.decode(secret).flatMap { $0.count == 16 || $0.count == 32 ? $0 : nil } }
    /** 电脑断开十二小时就不认了，过了时限不用再试。 */
    func usable(_ now: Date = Date()) -> Bool { token != nil && psk != nil && now.timeIntervalSince(at) < Self.lasts }
}

protocol SecretStore: AnyObject {
    func read(_ key: String) -> Data?
    @discardableResult func write(_ key: String, _ value: Data?) -> Bool
}

final class Keychain: SecretStore {
    private let service: String
    init(service: String = "io.github.1518213712-eng.shoal") { self.service = service }

    private func query(_ key: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: key, kSecAttrSynchronizable: false]
    }
    func read(_ key: String) -> Data? {
        var q = query(key)
        q[kSecReturnData] = true
        var out: CFTypeRef?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }
    func write(_ key: String, _ value: Data?) -> Bool {
        guard let value else {
            let s = SecItemDelete(query(key) as CFDictionary)
            return s == errSecSuccess || s == errSecItemNotFound
        }
        // 锁着屏在后台也要能自己接回去；不同步，也不进备份
        let set: [CFString: Any] = [kSecValueData: value, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        let s = SecItemUpdate(query(key) as CFDictionary, set as CFDictionary)
        if s != errSecItemNotFound { return s == errSecSuccess }
        return SecItemAdd(query(key).merging(set) { $1 } as CFDictionary, nil) == errSecSuccess
    }
}

final class MemoryStore: SecretStore {
    var values: [String: Data] = [:]
    func read(_ key: String) -> Data? { values[key] }
    func write(_ key: String, _ value: Data?) -> Bool { values[key] = value; return true }
}

final class Vault {
    private let store: SecretStore
    /** 每台电脑的登录密码另存，取的时候要面容。 */
    let passes: PassStore
    var cache: RecentCache? { store is Keychain ? .local : nil }
    init(_ store: SecretStore, passes: PassStore? = nil) {
        self.store = store
        self.passes = passes ?? (store is Keychain ? FacePass() : MemoryPass())
        // 老版本存的钥匙锁屏时读不到，换一次存法
        if store is Keychain, let old = store.read("macs") { store.write("macs", old) }
    }

    var macs: [Mac] {
        get { read("macs") ?? [] }
        set { write("macs", newValue.isEmpty ? nil : newValue) }
    }
    var session: Session? {
        get { read("session") }
        set { write("session", newValue) }
    }
    /** 上次在看的那台。从系统里划掉再打开，直接进它。 */
    var last: String? {
        get { read("last") }
        set { if newValue != last { write("last", newValue) } }
    }
    func mac(_ origin: String) -> Mac? { macs.first { $0.origin == origin } }

    /** 存下来没有。没存下来时这一次照样能用，只是下次要重新扫。 */
    @discardableResult func remember(_ mac: Mac) -> Bool {
        var list = macs
        if let i = list.firstIndex(where: { $0.origin == mac.origin }) { list[i] = mac } else { list.insert(mac, at: 0) }
        macs = list
        return self.mac(mac.origin)?.device == mac.device
    }
    func update(_ origin: String, _ change: (inout Mac) -> Void) {
        var list = macs
        guard let i = list.firstIndex(where: { $0.origin == origin }) else { return }
        change(&list[i])
        macs = list
    }
    /** 只删这一把：别处刚换上的新钥匙不能被迟到的「不认识」删掉。 */
    @discardableResult func forget(_ origin: String, only key: DeviceKey? = nil) -> Bool {
        guard let data = store.read("macs"), let list = try? JSONDecoder().decode([Mac].self, from: data) else { return false }
        let kept = list.filter { $0.origin != origin || (key != nil && $0.device != key) }
        if session?.origin == origin, !store.write("session", nil) { return false }
        if list.count != kept.count {
            cache?.erase(origin)
            passes.drop(origin)
            if last == origin { last = nil }
        }
        if kept.isEmpty { return store.write("macs", nil) }
        guard let encoded = try? JSONEncoder().encode(kept) else { return false }
        return store.write("macs", encoded)
    }

    func erase() -> Bool {
        cache?.erase()
        passes.clear()
        last = nil
        let sessionGone = store.write("session", nil)
        let macsGone = store.write("macs", nil)
        return sessionGone && macsGone
    }

    private func read<T: Decodable>(_ key: String) -> T? { store.read(key).flatMap { try? JSONDecoder().decode(T.self, from: $0) } }
    private func write<T: Encodable>(_ key: String, _ value: T?) { store.write(key, value.flatMap { try? JSONEncoder().encode($0) }) }
}

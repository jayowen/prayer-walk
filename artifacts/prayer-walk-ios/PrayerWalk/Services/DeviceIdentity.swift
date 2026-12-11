import Foundation
import Security

/// Where the device id can live. Abstracted so tests can use memory.
protocol DeviceIdKeychain: Sendable {
    func read() throws -> String?
    func write(_ id: String) throws
    func delete()
}

/// Keychain item in the same shape expo-secure-store 15.0.8 writes (checked
/// against `expo-secure-store/ios/SecureStoreModule.swift`): generic password,
/// service `app:no-auth` (reads also try `app:auth`, then `app`), account and
/// generic = `Data(key.utf8)`, accessible after first unlock (not
/// this-device-only), default access group, value = UTF-8 id.
struct SecureStoreKeychain: DeviceIdKeychain {
    static let key = "prayer-walk-device-id"
    static let writeService = "app:no-auth"
    static let readServices = ["app:no-auth", "app:auth", "app"]

    let key: String

    init(key: String = SecureStoreKeychain.key) {
        self.key = key
    }

    struct KeychainError: Error, Equatable { let status: OSStatus }

    private func baseQuery(service: String) -> [String: Any] {
        let encodedKey = Data(key.utf8)
        return [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrGeneric as String: encodedKey,
            kSecAttrAccount as String: encodedKey,
        ]
    }

    func read() throws -> String? {
        for service in Self.readServices {
            var query = baseQuery(service: service)
            query[kSecMatchLimit as String] = kSecMatchLimitOne
            query[kSecReturnData as String] = kCFBooleanTrue
            var item: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &item)
            switch status {
            case errSecSuccess:
                if let data = item as? Data, let s = String(data: data, encoding: .utf8), !s.isEmpty { return s }
            case errSecItemNotFound:
                continue
            default:
                throw KeychainError(status: status)
            }
        }
        return nil
    }

    func write(_ id: String) throws {
        var add = baseQuery(service: Self.writeService)
        add[kSecValueData as String] = Data(id.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        let status = SecItemAdd(add as CFDictionary, nil)
        switch status {
        case errSecSuccess:
            // Same cleanup expo-secure-store does after a successful add.
            SecItemDelete(baseQuery(service: "app") as CFDictionary)
            SecItemDelete(baseQuery(service: "app:auth") as CFDictionary)
        case errSecDuplicateItem:
            let update = [kSecValueData as String: Data(id.utf8)]
            let s = SecItemUpdate(baseQuery(service: Self.writeService) as CFDictionary, update as CFDictionary)
            if s != errSecSuccess { throw KeychainError(status: s) }
        default:
            throw KeychainError(status: status)
        }
    }

    func delete() {
        for service in Self.readServices {
            SecItemDelete(baseQuery(service: service) as CFDictionary)
        }
    }
}

/// A plain string store (UserDefaults in the app, memory in tests).
protocol StringStore: AnyObject, Sendable {
    func string(forKey key: String) -> String?
    func set(_ value: String?, forKey key: String)
}

final class UserDefaultsStringStore: StringStore, @unchecked Sendable {
    let defaults: UserDefaults
    init(_ defaults: UserDefaults = .standard) { self.defaults = defaults }
    func string(forKey key: String) -> String? { defaults.string(forKey: key) }
    func set(_ value: String?, forKey key: String) {
        if let value { defaults.set(value, forKey: key) } else { defaults.removeObject(forKey: key) }
    }
}

final class MemoryStringStore: StringStore, @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String: String] = [:]
    init(_ initial: [String: String] = [:]) { values = initial }
    func string(forKey key: String) -> String? { lock.lock(); defer { lock.unlock() }; return values[key] }
    func set(_ value: String?, forKey key: String) { lock.lock(); values[key] = value; lock.unlock() }
    var count: Int { lock.lock(); defer { lock.unlock() }; return values.count }
}

/// Stable anonymous device identity, sent as `Authorization: Bearer <id>`
/// (lib/device-id.ts). The id is the only credential: never log it.
///
/// Load order: Keychain; else a plain fallback copy (written by this app when
/// the Keychain failed): copy it into the Keychain and drop the plain copy
/// only after that write succeeds; else mint `dev_<uuid>`.
/// Concurrent first calls share one lookup, so two ids are never minted.
actor DeviceIdentity {
    static let key = "prayer-walk-device-id"

    private let keychain: DeviceIdKeychain
    private let fallback: StringStore
    private let makeId: @Sendable () -> String
    private var cached: String?

    init(keychain: DeviceIdKeychain = SecureStoreKeychain(),
         fallback: StringStore = UserDefaultsStringStore(),
         makeId: @escaping @Sendable () -> String = { "dev_" + UUID().uuidString.lowercased() }) {
        self.keychain = keychain
        self.fallback = fallback
        self.makeId = makeId
    }

    /// The server accepts `^[A-Za-z0-9_-]{8,128}$`.
    static func isValidFormat(_ id: String) -> Bool {
        id.range(of: "^[A-Za-z0-9_-]{8,128}$", options: .regularExpression) != nil
    }

    /// Actor isolation makes the lookup atomic: concurrent first calls get
    /// the same id.
    func deviceId() -> String {
        if let cached { return cached }
        return loadOrCreate()
    }

    private func loadOrCreate() -> String {
        // 1. Keychain. Survives reinstall on iOS, so it wins.
        if let secure = try? keychain.read(), !secure.isEmpty {
            cached = secure
            return secure
        }
        // 2. This app's plain fallback copy.
        let plain = fallback.string(forKey: Self.key).flatMap { $0.isEmpty ? nil : $0 }
        if let plain {
            cached = plain
            if (try? keychain.write(plain)) != nil {
                fallback.set(nil, forKey: Self.key)
            } else {
                fallback.set(plain, forKey: Self.key)
            }
            return plain
        }
        // 3. First launch. Cache before persisting so this session keeps one id.
        let id = makeId()
        cached = id
        if (try? keychain.write(id)) == nil {
            fallback.set(id, forKey: Self.key)
        }
        return id
    }

    /// After account deletion: delete the Keychain item and plain copy. The
    /// next call mints a fresh id.
    func clear() {
        cached = nil
        keychain.delete()
        fallback.set(nil, forKey: Self.key)
    }

    /// Test hook: forget the in-memory id so the next call re-reads storage.
    func resetCacheForTests() {
        cached = nil
    }
}

/// In-memory Keychain for tests and previews.
final class MemoryKeychain: DeviceIdKeychain, @unchecked Sendable {
    private let lock = NSLock()
    private var value: String?
    var writeFails = false
    init(_ value: String? = nil) { self.value = value }
    func read() throws -> String? { lock.lock(); defer { lock.unlock() }; return value }
    func write(_ id: String) throws {
        lock.lock(); defer { lock.unlock() }
        if writeFails { throw SecureStoreKeychain.KeychainError(status: errSecNotAvailable) }
        value = id
    }
    func delete() { lock.lock(); value = nil; lock.unlock() }
    var stored: String? { lock.lock(); defer { lock.unlock() }; return value }
}

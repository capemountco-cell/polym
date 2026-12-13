import Foundation
import Security

/// Reads the polym-app feed. The only secret on the phone is the read-only view token
/// (in the Keychain); it cannot trade, and no Polymarket key ever reaches the app.
struct FeedClient {
    static let url = URL(string: "https://qxicmbqqyedtggaowvrr.supabase.co/functions/v1/polym-app")!
    var session: URLSession = .shared

    enum Problem: Error, Equatable { case noToken, unauthorized, server(Int), offline(String), unreadable }

    func load(token: String) async throws -> Feed {
        guard !token.isEmpty else { throw Problem.noToken }
        var req = URLRequest(url: Self.url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        req.setValue(token, forHTTPHeaderField: "x-polym-view")
        let (data, resp): (Data, URLResponse)
        do {
            (data, resp) = try await session.data(for: req)
        } catch {
            throw Problem.offline(error.localizedDescription)
        }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 { throw Problem.unauthorized }
        guard code == 200 else { throw Problem.server(code) }
        do {
            return try Feed.decoder.decode(Feed.self, from: data)
        } catch {
            throw Problem.unreadable
        }
    }
}

/// The view token, kept in the Keychain (this device only).
enum TokenStore {
    private static let service = "com.polym.app.view-token"

    static func read() -> String {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return "" }
        return String(decoding: d, as: UTF8.self)
    }

    static func save(_ token: String) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        SecItemDelete(base as CFDictionary)
        guard !token.isEmpty else { return }
        var add = base
        add[kSecValueData as String] = Data(token.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }
}

/// The last feed on disk, so the app opens with real data even offline.
enum FeedCache {
    static var file: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("feed.json")
    }
    static func save(_ feed: Feed) {
        if let d = try? Feed.encoder.encode(feed) { try? d.write(to: file, options: .atomic) }
    }
    static func load() -> Feed? {
        guard let d = try? Data(contentsOf: file) else { return nil }
        return try? Feed.decoder.decode(Feed.self, from: d)
    }
}

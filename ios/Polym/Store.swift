import Foundation
import Observation

@MainActor
@Observable
final class AppModel {
    var feed: Feed?
    var token: String
    var loading = false
    var problem: String?
    var updatedAt: Date?
    private let client = FeedClient()

    init() {
        token = TokenStore.read()
        feed = FeedCache.load()
    }

    var needsToken: Bool { token.isEmpty }

    func setToken(_ t: String) async {
        let clean = t.trimmingCharacters(in: .whitespacesAndNewlines)
        token = clean
        TokenStore.save(clean)
        await refresh()
    }

    func signOut() {
        TokenStore.save("")
        token = ""
        feed = nil
        problem = nil
        try? FileManager.default.removeItem(at: FeedCache.file)
    }

    func refresh() async {
        guard !token.isEmpty else { return }
        loading = true
        defer { loading = false }
        do {
            let f = try await client.load(token: token)
            feed = f
            updatedAt = Date()
            problem = nil
            FeedCache.save(f)
        } catch let p as FeedClient.Problem {
            switch p {
            case .unauthorized: problem = "The view token was refused. Check it in Settings."
            case .server(let c): problem = "The feed answered \(c). Showing the last update."
            case .offline: problem = "Offline. Showing the last update."
            case .unreadable: problem = "Couldn't read the latest update. Pull to retry."
            case .noToken: problem = nil
            }
        } catch {
            problem = "Couldn't refresh. Pull to retry."
        }
    }

    /// Refreshes every 15 seconds while the app is open.
    func autoRefresh() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(for: .seconds(15))
        }
    }

    var liveOrders: [Order] { (feed?.orders ?? []).filter { !$0.isPaper } }
    var paperOrders: [Order] { (feed?.orders ?? []).filter(\.isPaper) }
}

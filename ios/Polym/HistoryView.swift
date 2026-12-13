import SwiftUI

struct HistoryView: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        OrdersScreen(title: "History", orders: model.liveOrders,
                     note: "Live orders from the last 30 days. Profit counts settled orders after fees.",
                     empty: "No live orders yet.")
    }
}

struct PaperView: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        OrdersScreen(title: "Paper", orders: model.paperOrders,
                     note: "Dry-run orders, as if each had filled in full at its limit price. No money moved.",
                     empty: "No dry-run orders yet. Run npm run bot without POLYMARKET_LIVE_TRADING to fill this in.")
    }
}

struct OrdersScreen: View {
    @Environment(AppModel.self) private var model
    var title: String
    var orders: [Order]
    var note: String
    var empty: String

    var body: some View {
        let sum = Summary(orders)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(title).font(.largeTitle.weight(.bold)).foregroundStyle(Theme.text)
                if let p = model.problem { Banner(text: p) }
                SoftCard {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack {
                            StatTile(label: "Profit", value: Format.money(sum.pnlCents), color: Theme.money(sum.pnlCents))
                            StatTile(label: "Won", value: sum.winRate.map(Format.pct) ?? "–", color: Theme.green)
                        }
                        HStack {
                            StatTile(label: "Bets", value: "\(sum.filled)")
                            StatTile(label: "W / L", value: "\(sum.wins) / \(sum.losses)")
                            StatTile(label: "Spent", value: Format.money(sum.spentCents, signed: false))
                        }
                        Text(note).font(.caption).foregroundStyle(Theme.muted)
                    }
                }
                SoftCard { OrderList(orders: orders, empty: empty) }
            }
            .padding(16)
        }
        .refreshable { await model.refresh() }
    }
}

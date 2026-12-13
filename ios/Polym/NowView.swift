import Charts
import SwiftUI

struct NowView: View {
    @Environment(AppModel.self) private var model
    @State private var period: Period = .today
    @State private var showSettings = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                header
                if let p = model.problem { Banner(text: p) }
                if let feed = model.feed {
                    balanceCard(feed)
                    ForEach(feed.markets) { MarketCardView(card: $0, now: feed.now) }
                    SoftCard {
                        VStack(alignment: .leading, spacing: 12) {
                            SectionTitle(text: period == .today ? "Today's bets" : "Last 7 days")
                            OrderList(
                                orders: model.liveOrders.filter { period.contains($0.at, now: feed.now) },
                                empty: "No live orders \(period == .today ? "today" : "in 7 days"). The bot runs dry until you start it with POLYMARKET_LIVE_TRADING=1."
                            )
                        }
                    }
                } else if model.loading {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 200)
                }
            }
            .padding(16)
        }
        .refreshable { await model.refresh() }
        .sheet(isPresented: $showSettings) { SettingsSheet() }
    }

    private var header: some View {
        HStack(alignment: .center) {
            let state = model.feed?.runState ?? .never
            let live: Bool = { if case .running = state { return true }; return false }()
            HStack(spacing: 8) {
                Circle().fill(live ? Theme.green : Theme.muted).frame(width: 10, height: 10)
                Text(live ? "Live · \(Format.time(model.updatedAt ?? model.feed?.now ?? Date()))" : "Stopped · \(Format.time(model.updatedAt ?? model.feed?.now ?? Date()))")
                    .font(.headline).foregroundStyle(Theme.text)
            }
            .accessibilityElement(children: .combine)
            Spacer()
            Button { showSettings = true } label: {
                Image(systemName: "gearshape.fill").font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(Theme.muted)
                    .frame(width: Theme.touch, height: Theme.touch)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Settings")
        }
    }

    @ViewBuilder
    private func balanceCard(_ feed: Feed) -> some View {
        let start = period.start(now: feed.now)
        let points = feed.balance.filter { $0.at >= start }
        let live = model.liveOrders.filter { period.contains($0.at, now: feed.now) }
        let sum = Summary(live)
        SoftCard {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Balance").font(.footnote).foregroundStyle(Theme.muted)
                        Text(feed.balance.last.map { Format.dollars($0.balance) } ?? "Not read yet")
                            .font(.system(size: 38, weight: .bold).monospacedDigit())
                            .foregroundStyle(Theme.text)
                            .lineLimit(1).minimumScaleFactor(0.6)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(period == .today ? "Today" : "7 days").font(.footnote).foregroundStyle(Theme.muted)
                        Text(Format.money(sum.pnlCents)).font(.title3.weight(.semibold).monospacedDigit())
                            .foregroundStyle(Theme.money(sum.pnlCents))
                    }
                }
                chart(points: points, orders: model.liveOrders.filter { $0.at >= start })
                    .frame(height: 160)
                PeriodPills(period: $period)
                HStack {
                    StatTile(label: "Bets", value: "\(sum.filled)")
                    StatTile(label: "Won", value: sum.winRate.map(Format.pct) ?? "–", color: Theme.green)
                    StatTile(label: "Open", value: Format.money(sum.openCents, signed: false))
                }
            }
        }
    }

    @ViewBuilder
    private func chart(points: [BalancePoint], orders: [Order]) -> some View {
        if points.count >= 2 {
            Chart(points) { p in
                AreaMark(x: .value("Time", p.at), y: .value("Balance", p.balance))
                    .foregroundStyle(LinearGradient(colors: [Theme.green.opacity(0.35), .clear], startPoint: .top, endPoint: .bottom))
                LineMark(x: .value("Time", p.at), y: .value("Balance", p.balance))
                    .foregroundStyle(Theme.green).lineStyle(StrokeStyle(lineWidth: 2.5))
            }
            .chartYScale(domain: .automatic(includesZero: false))
            .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4)) { _ in AxisValueLabel().foregroundStyle(Theme.muted) } }
            .chartYAxis { AxisMarks(position: .trailing) { _ in AxisGridLine().foregroundStyle(Theme.hairline); AxisValueLabel().foregroundStyle(Theme.muted) } }
            .accessibilityLabel("Balance chart")
        } else {
            let pnl = cumulativePnl(orders)
            if pnl.count >= 2 {
                Chart(pnl) { p in
                    LineMark(x: .value("Time", p.at), y: .value("Profit", p.cents / 100))
                        .foregroundStyle((pnl.last?.cents ?? 0) >= 0 ? Theme.green : Theme.orange)
                        .lineStyle(StrokeStyle(lineWidth: 2.5))
                }
                .chartYAxis { AxisMarks(position: .trailing) { _ in AxisGridLine().foregroundStyle(Theme.hairline); AxisValueLabel().foregroundStyle(Theme.muted) } }
                .accessibilityLabel("Profit chart")
            } else {
                Text("The chart fills in once the bot runs live: it reads your balance every 10 minutes.")
                    .font(.footnote).foregroundStyle(Theme.muted)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
                    .multilineTextAlignment(.center)
            }
        }
    }
}

struct MarketCardView: View {
    var card: MarketCard
    var now: Date

    var body: some View {
        SoftCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text(card.name).font(.headline).foregroundStyle(Theme.text)
                    Spacer()
                    Text(now < card.windowStart ? "opens in \(Format.left(card.windowStart, now: now))" : "\(Format.left(card.windowEnd, now: now)) left")
                        .font(.caption.weight(.semibold).monospacedDigit())
                        .foregroundStyle(Theme.yellow)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(Theme.yellowFill, in: Capsule())
                }
                if card.bestBid != nil || card.bestAsk != nil {
                    HStack {
                        StatTile(label: card.name.contains("Up or Down") ? "Up bid" : "Yes bid", value: card.bestBid.map(Format.cents) ?? "–")
                        StatTile(label: card.name.contains("Up or Down") ? "Up ask" : "Yes ask", value: card.bestAsk.map(Format.cents) ?? "–", color: Theme.green)
                    }
                }
                if let c = card.lastCheck {
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: c.decision == "buy" ? "checkmark.circle.fill" : "hourglass")
                            .foregroundStyle(c.decision == "buy" ? Theme.green : Theme.muted)
                        Text("\(c.decision == "buy" ? "Bought" : "Waiting"): \(c.reason)")
                            .font(.footnote).foregroundStyle(Theme.muted)
                        Spacer(minLength: 0)
                    }
                    Text("Checked \(Format.time(c.at))\(c.mode == "dry" ? " · dry run" : "")").font(.caption2).foregroundStyle(Theme.muted)
                } else {
                    Text("No check from the bot yet.").font(.footnote).foregroundStyle(Theme.muted)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct SettingsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section("Feed") {
                    LabeledContent("Last update", value: model.updatedAt.map(Format.dayTime) ?? "–")
                    LabeledContent("Server", value: FeedClient.url.host() ?? "")
                }
                Section {
                    Button("Change view token", role: .destructive) { model.signOut(); dismiss() }
                        .frame(minHeight: Theme.touch)
                } footer: {
                    Text("The view token only reads your bot's results. Your Polymarket keys stay on the computer that runs the bot.")
                }
            }
            .navigationTitle("Settings")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.frame(minWidth: Theme.touch, minHeight: Theme.touch) } }
        }
        .preferredColorScheme(.dark)
    }
}

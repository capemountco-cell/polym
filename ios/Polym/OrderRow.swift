import SwiftUI

struct OrderRow: View {
    var order: Order

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(order.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).lineLimit(1)
                Text("\(order.sideLabel) · \(Format.contracts(order.contracts)) at \(Format.cents(order.paid)) · \(Format.dayTime(order.at))")
                    .font(.caption).foregroundStyle(Theme.muted).lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 4) {
                if let p = order.pnlCents, order.filled {
                    Text(Format.money(p)).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.money(p))
                } else if order.filled {
                    Text(Format.money(order.costCents, signed: false)).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.text)
                }
                StatusChip(status: order.status)
            }
        }
        .frame(minHeight: Theme.touch)
        .accessibilityElement(children: .combine)
    }
}

struct StatusChip: View {
    var status: Order.Status
    var body: some View {
        let (fg, bg): (Color, Color) = {
            switch status {
            case .won: return (Theme.green, Theme.greenFill)
            case .lost, .failed: return (Theme.orange, Theme.orangeFill)
            case .open, .unknown: return (Theme.yellow, Theme.yellowFill)
            case .unfilled: return (Theme.muted, Theme.raised)
            }
        }()
        Text(status.rawValue).font(.caption2.weight(.semibold)).foregroundStyle(fg)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(bg, in: Capsule())
    }
}

/// Orders grouped by day, newest first.
struct OrderList: View {
    var orders: [Order]
    var empty: String

    var body: some View {
        if orders.isEmpty {
            Text(empty).font(.callout).foregroundStyle(Theme.muted)
        } else {
            let days = Dictionary(grouping: orders) { Calendar.current.startOfDay(for: $0.at) }
            VStack(alignment: .leading, spacing: 16) {
                ForEach(days.keys.sorted(by: >), id: \.self) { day in
                    let list = days[day]!.sorted { $0.at > $1.at }
                    let total = Summary(list).pnlCents
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            SectionTitle(text: Format.day(day))
                            Spacer()
                            Text(Format.money(total)).font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.money(total))
                        }
                        ForEach(list) { o in
                            OrderRow(order: o)
                            if o.id != list.last?.id { Divider().overlay(Theme.hairline) }
                        }
                    }
                }
            }
        }
    }
}

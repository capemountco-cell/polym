import SwiftUI

/// Black ground, green for money won and live, orange for money lost, rounded cards.
enum Theme {
    static let ground = Color.black
    static let surface = Color(red: 0.086, green: 0.094, blue: 0.114)
    static let raised = Color(red: 0.149, green: 0.165, blue: 0.192)
    static let hairline = Color(red: 0.118, green: 0.133, blue: 0.149)
    static let text = Color(red: 0.953, green: 0.957, blue: 0.965)
    static let muted = Color(red: 0.608, green: 0.631, blue: 0.651)
    static let green = Color(red: 0.239, green: 0.863, blue: 0.592)
    static let greenFill = Color(red: 0.071, green: 0.208, blue: 0.165)
    static let orange = Color(red: 0.941, green: 0.541, blue: 0.294)
    static let orangeFill = Color(red: 0.227, green: 0.102, blue: 0.125)
    static let yellow = Color(red: 1.0, green: 0.761, blue: 0.102)
    static let yellowFill = Color(red: 0.165, green: 0.137, blue: 0.071)
    static let tabOff = Color(red: 0.612, green: 0.639, blue: 0.686)
    static let radius: CGFloat = 24
    static let pad: CGFloat = 16
    /// Apple's minimum touch target.
    static let touch: CGFloat = 44

    static func money(_ cents: Double) -> Color {
        cents.rounded() == 0 ? text : (cents > 0 ? green : orange)
    }
}

struct SoftCard<Content: View>: View {
    var content: Content
    init(@ViewBuilder content: () -> Content) { self.content = content() }
    var body: some View {
        content
            .padding(Theme.pad)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
    }
}

struct SectionTitle: View {
    var text: String
    var body: some View {
        Text(text.uppercased())
            .font(.caption.weight(.semibold))
            .foregroundStyle(Theme.muted)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The Today / 7 days pills.
struct PeriodPills: View {
    @Binding var period: Period
    var body: some View {
        HStack(spacing: 8) {
            ForEach(Period.allCases) { p in
                let on = p == period
                Button { period = p } label: {
                    Text(p.rawValue)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(on ? Color.black : Theme.text)
                        .padding(.horizontal, 18)
                        .frame(minWidth: Theme.touch, minHeight: Theme.touch)
                        .background(on ? Theme.green : Theme.raised, in: Capsule())
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
}

struct StatTile: View {
    var label: String
    var value: String
    var color: Color = Theme.text
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.footnote).foregroundStyle(Theme.muted)
            Text(value).font(.title3.weight(.semibold).monospacedDigit()).foregroundStyle(color)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

struct Banner: View {
    var text: String
    var color: Color = Theme.yellow
    var fill: Color = Theme.yellowFill
    var body: some View {
        Text(text)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

enum Format {
    /// Signed money from cents: "+$1.14", "−$0.86", "$0.00".
    static func money(_ cents: Double, signed: Bool = true) -> String {
        let body = String(format: "$%.2f", abs(cents) / 100)
        guard signed, cents.rounded() != 0 else { return body }
        return (cents > 0 ? "+" : "−") + body
    }

    static func dollars(_ d: Double) -> String { String(format: "$%.2f", d) }

    static func dollars0(_ v: Double) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.maximumFractionDigits = 0
        return "$" + (f.string(from: NSNumber(value: v)) ?? String(format: "%.0f", v))
    }

    /// A price as cents: 0.4 -> "40¢", 0.925 -> "92.5¢".
    static func cents(_ price: Double) -> String {
        let c = price * 100
        return c.rounded() == c ? String(format: "%.0f¢", c) : String(format: "%.1f¢", c)
    }

    static func pct(_ v: Double) -> String { String(format: "%.0f%%", v * 100) }

    static func contracts(_ n: Double) -> String {
        n.rounded() == n ? String(format: "%.0f", n) : String(format: "%.2f", n)
    }

    private static func formatter(_ pattern: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = pattern
        return f
    }
    static func time(_ d: Date) -> String { formatter("h:mm a").string(from: d) }
    static func day(_ d: Date) -> String { formatter("EEE MMM d").string(from: d) }
    static func dayTime(_ d: Date) -> String { formatter("MMM d, h:mm a").string(from: d) }

    /// "4m 12s" / "38s" until a time; "now" when past.
    static func left(_ until: Date, now: Date) -> String {
        let s = Int(until.timeIntervalSince(now))
        if s <= 0 { return "now" }
        return s >= 60 ? "\(s / 60)m \(s % 60)s" : "\(s)s"
    }
}

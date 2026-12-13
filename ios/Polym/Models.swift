import Foundation

/// The polym-app feed (Supabase Edge Function). Everything the app shows comes from here.
struct Feed: Codable, Equatable {
    var now: Date
    var run: [RunEvent]
    var balance: [BalancePoint]
    var orders: [Order]
    var markets: [MarketCard]
}

struct RunEvent: Codable, Equatable {
    var at: Date
    var mode: String
    var event: String
    var fields: [String: JSONValue]
}

struct BalancePoint: Codable, Equatable, Identifiable {
    var at: Date
    var balance: Double
    var buyingPower: Double
    var id: Date { at }
}

struct Order: Codable, Equatable, Identifiable {
    var mode: String
    var seq: Int
    var at: Date
    var plan: String?
    var market: String
    var phase: String
    var side: String
    var contracts: Double
    var paid: Double
    var costCents: Double
    var payoutCents: Double?
    var pnlCents: Double?
    var won: Bool?
    var settled: Bool

    var id: String { "\(mode)-\(seq)" }
    var isPaper: Bool { mode == "dry" }
    var filled: Bool { contracts > 0 }

    /// "BTC 15m", "BTC Hourly" or "BTC ladder $47,300".
    var title: String {
        if market.hasPrefix("cpc-btc-updown-15m-") { return "BTC Up or Down 15m" }
        if market.hasPrefix("cpc-btc-updown-1h-") { return "BTC Up or Down Hourly" }
        if market.hasPrefix("cpc-btc-above-hr-"), let k = market.split(separator: "-").last, let strike = Double(k) {
            return "BTC above \(Format.dollars0(strike))"
        }
        return market
    }

    var sideLabel: String {
        if market.contains("updown") { return side == "yes" ? "Up" : "Down" }
        return side == "yes" ? "Yes" : "No"
    }

    /// Where it stands: won, lost, open, unfilled or failed.
    var status: Status {
        if phase == "failed" { return .failed }
        if !filled { return phase == "sending" ? .unknown : .unfilled }
        guard let won else { return .open }
        return won ? .won : .lost
    }

    enum Status: String { case won = "Won", lost = "Lost", open = "Open", unfilled = "Not filled", failed = "Failed", unknown = "Checking" }
}

struct MarketCard: Codable, Equatable, Identifiable {
    var name: String
    var windowStart: Date
    var windowEnd: Date
    var slug: String
    var bestBid: Double?
    var bestAsk: Double?
    var lastCheck: Check?
    var id: String { name }

    struct Check: Codable, Equatable {
        var at: Date
        var mode: String
        var fields: [String: JSONValue]
        var decision: String { fields["decision"]?.string ?? "" }
        var reason: String { fields["reason"]?.string ?? "" }
    }
}

/// Any JSON value (event fields are free-form).
enum JSONValue: Codable, Equatable {
    case string(String), number(Double), bool(Bool), null, array([JSONValue]), object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        case .null: try c.encodeNil()
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }

    var string: String? { if case .string(let s) = self { return s }; return nil }
    var number: Double? { if case .number(let n) = self { return n }; return nil }
}

extension Feed {
    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .custom { dec in
            let s = try dec.singleValueContainer().decode(String.self)
            if let date = Feed.parseDate(s) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: dec.codingPath, debugDescription: "bad date \(s)"))
        }
        return d
    }()

    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        return e
    }()

    /// ISO 8601 with or without fractional seconds, "Z" or an offset (Postgres sends "+00:00").
    static func parseDate(_ s: String) -> Date? {
        let a = ISO8601DateFormatter()
        a.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = a.date(from: s) { return d }
        a.formatOptions = [.withInternetDateTime]
        return a.date(from: s)
    }

    /// The bot's run state from its last run-start / run-end event.
    var runState: RunState {
        guard let last = run.max(by: { $0.at < $1.at }) else { return .never }
        if last.event == "run-start" { return .running(mode: last.mode, since: last.at) }
        return .ended(reason: last.fields["reason"]?.string ?? "ended", at: last.at)
    }

    enum RunState: Equatable {
        case never
        case running(mode: String, since: Date)
        case ended(reason: String, at: Date)
    }
}

/// Totals over a list of orders.
struct Summary: Equatable {
    var orders: Int
    var filled: Int
    var settled: Int
    var wins: Int
    var losses: Int
    var spentCents: Double
    var pnlCents: Double
    var openCents: Double

    init(_ list: [Order]) {
        orders = list.count
        let f = list.filter(\.filled)
        filled = f.count
        let s = f.filter { $0.won != nil }
        settled = s.count
        wins = s.filter { $0.won == true }.count
        losses = s.count - wins
        spentCents = f.reduce(0) { $0 + $1.costCents }
        pnlCents = s.reduce(0) { $0 + ($1.pnlCents ?? 0) }
        openCents = f.filter { $0.won == nil }.reduce(0) { $0 + $1.costCents }
    }

    /// Wins / settled, or nil before anything settled.
    var winRate: Double? { settled == 0 ? nil : Double(wins) / Double(settled) }
}

enum Period: String, CaseIterable, Identifiable {
    case today = "Today", week = "7 days"
    var id: String { rawValue }

    func start(now: Date, calendar: Calendar = .current) -> Date {
        switch self {
        case .today: return calendar.startOfDay(for: now)
        case .week: return calendar.date(byAdding: .day, value: -6, to: calendar.startOfDay(for: now))!
        }
    }

    func contains(_ d: Date, now: Date, calendar: Calendar = .current) -> Bool {
        d >= start(now: now, calendar: calendar) && d <= now.addingTimeInterval(60)
    }
}

struct PnlPoint: Identifiable, Equatable {
    var at: Date
    var cents: Double
    var id: Date { at }
}

/// Cumulative profit over time (settled orders), for the chart when there is no balance yet.
func cumulativePnl(_ orders: [Order]) -> [PnlPoint] {
    var total = 0.0
    return orders.filter { $0.pnlCents != nil && $0.filled }.sorted { $0.at < $1.at }.map { o in
        total += o.pnlCents ?? 0
        return PnlPoint(at: o.at, cents: total)
    }
}

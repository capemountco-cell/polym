import XCTest
@testable import Polym

final class ModelTests: XCTestCase {
    let sample = """
    {"now":"2026-12-13T01:50:00.000Z",
     "run":[{"at":"2026-12-13T01:00:00+00:00","mode":"live","event":"run-start","fields":{"live":true}}],
     "balance":[{"at":"2026-12-13T01:00:00+00:00","balance":9.5,"buyingPower":9.5},{"at":"2026-12-13T01:10:00+00:00","balance":9.12,"buyingPower":9.12}],
     "orders":[
       {"mode":"live","seq":1,"at":"2026-12-13T01:20:00+00:00","plan":"updown","market":"cpc-btc-updown-15m-2026-12-13-0115z","phase":"sent","side":"yes","contracts":2,"paid":0.39,"costCents":81,"payoutCents":200,"pnlCents":119,"won":true,"settled":true},
       {"mode":"live","seq":2,"at":"2026-12-13T01:45:30+00:00","plan":"ladder","market":"cpc-btc-above-hr-2026-12-13-0200z-47300","phase":"sent","side":"no","contracts":1,"paid":0.93,"costCents":93,"payoutCents":null,"pnlCents":null,"won":null,"settled":false},
       {"mode":"live","seq":3,"at":"2026-12-13T01:46:00+00:00","plan":"updown","market":"cpc-btc-updown-1h-2026-12-13-0100z","phase":"sent","side":"yes","contracts":0,"paid":0.4,"costCents":0,"payoutCents":0,"pnlCents":0,"won":null,"settled":true},
       {"mode":"dry","seq":1,"at":"2026-12-12T23:20:00+00:00","plan":"updown","market":"cpc-btc-updown-15m-2026-12-12-2315z","phase":"would-send","side":"yes","contracts":2,"paid":0.4,"costCents":83,"payoutCents":0,"pnlCents":-83,"won":false,"settled":true}
     ],
     "markets":[{"name":"BTC Up or Down 15m","windowStart":"2026-12-13T01:45:00.000Z","windowEnd":"2026-12-13T02:00:00.000Z","slug":"cpc-btc-updown-15m-2026-12-13-0145z","bestBid":0.55,"bestAsk":0.57,
       "lastCheck":{"at":"2026-12-13T01:49:30+00:00","mode":"live","fields":{"strategy":"BTC Up or Down 15m","decision":"wait","reason":"best ask 0.57 is above 0.40"}}}]}
    """

    func feed() throws -> Feed { try Feed.decoder.decode(Feed.self, from: Data(sample.utf8)) }

    func testDecodesTheFeed() throws {
        let f = try feed()
        XCTAssertEqual(f.orders.count, 4)
        XCTAssertEqual(f.balance.last?.balance, 9.12)
        XCTAssertEqual(f.markets.first?.lastCheck?.decision, "wait")
        XCTAssertEqual(f.markets.first?.bestAsk, 0.57)
        if case .running(let mode, _) = f.runState { XCTAssertEqual(mode, "live") } else { XCTFail("not running") }
    }

    func testStatusAndTitles() throws {
        let o = try feed().orders
        XCTAssertEqual(o[0].status, .won)
        XCTAssertEqual(o[0].title, "BTC Up or Down 15m")
        XCTAssertEqual(o[0].sideLabel, "Up")
        XCTAssertEqual(o[1].status, .open)
        XCTAssertEqual(o[1].title, "BTC above $47,300")
        XCTAssertEqual(o[1].sideLabel, "No")
        XCTAssertEqual(o[2].status, .unfilled)
        XCTAssertTrue(o[3].isPaper)
    }

    func testSummaryCountsOnlyFilledAndSettled() throws {
        let live = try feed().orders.filter { !$0.isPaper }
        let s = Summary(live)
        XCTAssertEqual(s.filled, 2)
        XCTAssertEqual(s.settled, 1)
        XCTAssertEqual(s.wins, 1)
        XCTAssertEqual(s.pnlCents, 119)
        XCTAssertEqual(s.openCents, 93)
        XCTAssertEqual(s.winRate, 1)
        XCTAssertNil(Summary([]).winRate)
    }

    func testCumulativeProfit() throws {
        let points = cumulativePnl(try feed().orders)
        XCTAssertEqual(points.map(\.cents), [-83, 36])
    }

    func testPeriods() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let now = Date(timeIntervalSince1970: 1_797_126_000) // 2026-12-13 ~01:40 UTC
        XCTAssertTrue(Period.today.contains(now.addingTimeInterval(-3600), now: now, calendar: cal))
        XCTAssertFalse(Period.today.contains(now.addingTimeInterval(-3 * 3600), now: now, calendar: cal))
        XCTAssertTrue(Period.week.contains(now.addingTimeInterval(-5 * 86400), now: now, calendar: cal))
        XCTAssertFalse(Period.week.contains(now.addingTimeInterval(-8 * 86400), now: now, calendar: cal))
    }

    func testFormatting() {
        XCTAssertEqual(Format.money(119), "+$1.19")
        XCTAssertEqual(Format.money(-83), "−$0.83")
        XCTAssertEqual(Format.money(0), "$0.00")
        XCTAssertEqual(Format.cents(0.4), "40¢")
        XCTAssertEqual(Format.cents(0.925), "92.5¢")
        XCTAssertEqual(Format.contracts(2), "2")
        let now = Date(timeIntervalSince1970: 0)
        XCTAssertEqual(Format.left(now.addingTimeInterval(252), now: now), "4m 12s")
        XCTAssertEqual(Format.left(now.addingTimeInterval(-1), now: now), "now")
    }

    func testDatesWithAndWithoutFractions() {
        XCTAssertNotNil(Feed.parseDate("2026-12-13T01:50:00.123Z"))
        XCTAssertNotNil(Feed.parseDate("2026-12-13T01:00:00+00:00"))
        XCTAssertNil(Feed.parseDate("yesterday"))
    }

    func testCacheRoundTrip() throws {
        let f = try feed()
        let d = try Feed.encoder.encode(f)
        XCTAssertEqual(try Feed.decoder.decode(Feed.self, from: d).orders, f.orders)
    }
}

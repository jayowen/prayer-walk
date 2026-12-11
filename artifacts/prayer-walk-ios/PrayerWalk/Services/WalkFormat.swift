import Foundation

/// Display helpers for walk times and the community feed (lib/walk-format.ts),
/// plus JS-compatible date and number output.
enum WalkFormat {
    private static let dateOnlyRegex = try! NSRegularExpression(pattern: "^([0-9]{4})-([0-9]{2})-([0-9]{2})$")

    private static func isoFormatter(fractional: Bool) -> ISO8601DateFormatter {
        let f = ISO8601DateFormatter()
        f.formatOptions = fractional ? [.withInternetDateTime, .withFractionalSeconds] : [.withInternetDateTime]
        return f
    }

    /// Parses an API timestamp. A date-only value ("2026-10-08") is a calendar
    /// day read as local midnight. Nil for missing or unparseable values.
    static func parseWalkDate(_ value: String?, calendar: Calendar = .current) -> Date? {
        guard let value, !value.isEmpty else { return nil }
        let ns = value as NSString
        if let m = dateOnlyRegex.firstMatch(in: value, range: NSRange(location: 0, length: ns.length)) {
            var c = DateComponents()
            c.year = Int(ns.substring(with: m.range(at: 1)))
            c.month = Int(ns.substring(with: m.range(at: 2)))
            c.day = Int(ns.substring(with: m.range(at: 3)))
            return calendar.date(from: c)
        }
        return isoFormatter(fractional: true).date(from: value) ?? isoFormatter(fractional: false).date(from: value)
    }

    /// True when the value carries a time of day, not only a date.
    static func hasTimeOfDay(_ value: String?) -> Bool {
        guard let value else { return false }
        let ns = value as NSString
        if dateOnlyRegex.firstMatch(in: value, range: NSRange(location: 0, length: ns.length)) != nil { return false }
        return parseWalkDate(value) != nil
    }

    /// "Today", "Yesterday", or a short date ("Oct 6, 2026"). Empty when unknown.
    static func formatRelativeDate(_ value: String?, now: Date = Date(), calendar: Calendar = .current) -> String {
        guard let date = parseWalkDate(value, calendar: calendar) else { return "" }
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
            return "Yesterday"
        }
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.setLocalizedDateFormatFromTemplate("MMMdyyyy")
        return f.string(from: date)
    }

    /// Community feed date: `startedAt` is the Eastern calendar day at 12:00Z,
    /// so read the UTC date and label it relative to today.
    static func formatCommunityDate(_ value: String?, now: Date = Date(), calendar: Calendar = .current) -> String {
        guard let value, value.count >= 10 else { return formatRelativeDate(value, now: now, calendar: calendar) }
        return formatRelativeDate(String(value.prefix(10)), now: now, calendar: calendar)
    }

    /// "25m" or "1h 5m". Nil when either side is missing, date-only, or negative.
    static func formatDurationBetween(_ start: String?, _ end: String?) -> String? {
        guard hasTimeOfDay(start), hasTimeOfDay(end),
              let s = parseWalkDate(start), let e = parseWalkDate(end) else { return nil }
        let ms = (e.timeIntervalSince1970 - s.timeIntervalSince1970) * 1000
        guard ms.isFinite, ms >= 0 else { return nil }
        return formatMinutes(Int((ms / 60000).rounded(.down)))
    }

    static func formatMinutes(_ mins: Int) -> String {
        mins < 60 ? "\(mins)m" : "\(mins / 60)h \(mins % 60)m"
    }

    /// A cell count the card can show, or nil when the API left it out.
    static func displayCellCount(_ value: Int?) -> Int? {
        guard let value, value >= 0 else { return nil }
        return value
    }

    /// "3:42 PM" today, otherwise "Oct 6, 3:42 PM". "earlier" when unknown.
    static func formatWalkStartTime(_ epochMs: EpochMs?, now: Date = Date(), calendar: Calendar = .current) -> String {
        guard let epochMs, epochMs.isFinite else { return "earlier" }
        let d = Date(timeIntervalSince1970: epochMs / 1000)
        let tf = DateFormatter()
        tf.calendar = calendar
        tf.timeZone = calendar.timeZone
        tf.timeStyle = .short
        tf.dateStyle = .none
        let time = tf.string(from: d)
        if calendar.isDate(d, inSameDayAs: now) { return time }
        let df = DateFormatter()
        df.calendar = calendar
        df.timeZone = calendar.timeZone
        df.setLocalizedDateFormatFromTemplate("MMMd")
        return "\(df.string(from: d)), \(time)"
    }

    /// Live walk timer: "12:34" or "1:02:03".
    static func formatElapsed(_ ms: Double) -> String {
        let total = max(0, Int((ms / 1000).rounded(.down)))
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }

    /// JS `new Date(ms).toISOString()`: UTC with milliseconds, e.g.
    /// `2026-10-08T14:03:12.000Z`.
    static func isoString(epochMs: EpochMs) -> String {
        let msTotal = Int64((epochMs).rounded(.down))
        var secs = msTotal / 1000
        var ms = msTotal % 1000
        if ms < 0 { ms += 1000; secs -= 1 }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let c = cal.dateComponents([.year, .month, .day, .hour, .minute, .second],
                                   from: Date(timeIntervalSince1970: TimeInterval(secs)))
        return String(format: "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
                      c.year ?? 1970, c.month ?? 1, c.day ?? 1, c.hour ?? 0, c.minute ?? 0, c.second ?? 0, Int(ms))
    }

    /// Epoch ms for an ISO string, or nil.
    static func epochMs(fromISO value: String) -> EpochMs? {
        guard let d = parseWalkDate(value) else { return nil }
        return d.timeIntervalSince1970 * 1000
    }
}

/// JSON number output that matches JS `JSON.stringify` for the values the
/// app writes (integers without ".0").
enum JSNumber {
    static func string(_ d: Double) -> String {
        guard d.isFinite else { return "null" }
        if d == d.rounded(.towardZero) && abs(d) < 1e15 {
            return String(Int64(d))
        }
        return "\(d)"
    }
}

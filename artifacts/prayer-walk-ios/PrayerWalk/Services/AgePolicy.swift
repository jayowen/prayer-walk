import Foundation

/// Port of lib/profile-policy and the app's lib/age-gate.ts.
///
/// Keep both ages equal to `MINIMUM_PROFILE_AGE` and `HOST_MINIMUM_AGE` in
/// lib/profile-policy/src/index.ts (main branch): the server enforces those.
enum AgePolicy {
    /// Minimum age to create a profile (name, email, phone, ZIP). COPPA floor.
    static let minimumProfileAge = 13
    /// Minimum age to host a group walk. The server reports `canHostWalks`.
    static let hostMinimumAge = 18
    /// Oldest birth year accepted, so a typo like 0199 is caught.
    static let minBirthYear = 1900

    /// Set once someone enters a birth date under the minimum. The register
    /// form and Edit Profile stay closed on this device afterwards, so the date
    /// can't simply be changed and resubmitted (neutral age screen). Kept
    /// through account deletion on purpose.
    static let blockedKey = "prayer-walk-age-gate-blocked"

    struct CalendarDate: Equatable, Sendable {
        let year: Int
        let month: Int
        let day: Int
    }

    enum Check: Equatable, Sendable {
        case ok(iso: String)
        case empty
        case invalid
        case underage
    }

    static let emptyMessage = "Please enter your date of birth."
    static let invalidMessage = "That date doesn\u{2019}t look right. Use MM/DD/YYYY."
    static let underageMessage =
        "You need to be \(minimumProfileAge) or older to create a profile. You can still go on prayer walks without one."

    private static func isDigit(_ c: Character) -> Bool { c.isASCII && c.isNumber }

    /// Formats typed digits as MM/DD/YYYY while the user types.
    static func formatInput(_ text: String) -> String {
        let d = String(text.filter(isDigit).prefix(8))
        if d.count <= 2 { return d }
        let mm = d.prefix(2)
        if d.count <= 4 { return "\(mm)/\(d.dropFirst(2))" }
        return "\(mm)/\(d.dropFirst(2).prefix(2))/\(d.dropFirst(4))"
    }

    /// A real calendar date, or nil (e.g. 02/30).
    static func makeDate(year: Int, month: Int, day: Int) -> CalendarDate? {
        guard (1...12).contains(month), day >= 1 else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        guard let first = cal.date(from: DateComponents(year: year, month: month, day: 1)),
              let days = cal.range(of: .day, in: .month, for: first)?.count,
              day <= days else { return nil }
        return CalendarDate(year: year, month: month, day: day)
    }

    /// MM/DD/YYYY to a calendar date, or nil when it isn't a real date.
    static func parseInput(_ text: String) -> CalendarDate? {
        let parts = text.trimmingCharacters(in: .whitespaces).split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 2, parts[1].count == 2, parts[2].count == 4,
              parts.allSatisfy({ $0.allSatisfy(isDigit) }),
              let m = Int(parts[0]), let d = Int(parts[1]), let y = Int(parts[2]) else { return nil }
        return makeDate(year: y, month: m, day: d)
    }

    static func iso(_ date: CalendarDate) -> String {
        String(format: "%04d-%02d-%02d", date.year, date.month, date.day)
    }

    /// Whole years between a birth date and `today`.
    static func age(birth: CalendarDate, today: CalendarDate) -> Int {
        var age = today.year - birth.year
        if today.month < birth.month || (today.month == birth.month && today.day < birth.day) { age -= 1 }
        return age
    }

    static func today(_ now: Date = Date(), calendar: Calendar = .current) -> CalendarDate {
        let c = calendar.dateComponents([.year, .month, .day], from: now)
        return CalendarDate(year: c.year ?? 0, month: c.month ?? 0, day: c.day ?? 0)
    }

    /// Validates the MM/DD/YYYY field against the phone's local date.
    static func check(_ text: String, today: CalendarDate = AgePolicy.today()) -> Check {
        if text.trimmingCharacters(in: .whitespaces).isEmpty { return .empty }
        guard let birth = parseInput(text), birth.year >= minBirthYear else { return .invalid }
        let isFuture = (birth.year, birth.month, birth.day) > (today.year, today.month, today.day)
        if isFuture { return .invalid }
        if age(birth: birth, today: today) < minimumProfileAge { return .underage }
        return .ok(iso: iso(birth))
    }

    /// Message for a failed check (nil when it passed).
    static func message(for check: Check) -> String? {
        switch check {
        case .ok: return nil
        case .empty: return emptyMessage
        case .invalid: return invalidMessage
        case .underage: return underageMessage
        }
    }

    /// True when a request failed because the server refused the age (403).
    static func isUnderageError(_ error: Error) -> Bool {
        (error as? APIError)?.status == 403
    }
}

import Foundation

/// Display helpers for the Walks tab and outbox rows.
/// Port of lib/walk-format.ts plus formatDistance from app/(tabs)/walks.tsx.
/// Prefixed `Screen` so it never collides with helpers in Services or other screens.
enum ScreenWalkFormat {

    /// Stat numbers stop growing past this Dynamic Type scale (STAT_MAX_FONT_SCALE).
    static let statMaxFontScale: CGFloat = 1.4

    // Date and duration rules live in Services/WalkFormat.swift (lib/walk-format.ts).

    /// "Today", "Yesterday", or "Oct 6, 2026" for a real timestamp.
    static func relativeDate(_ value: String?) -> String {
        WalkFormat.formatRelativeDate(value)
    }

    /// Card date. Community `startedAt` is the Eastern calendar date at 12:00Z, so it is
    /// read as a date only (correct in every time zone).
    static func cardDate(_ value: String?, isCommunity: Bool) -> String {
        isCommunity ? WalkFormat.formatCommunityDate(value) : WalkFormat.formatRelativeDate(value)
    }

    static func durationBetween(_ start: String?, _ end: String?) -> String? {
        WalkFormat.formatDurationBetween(start, end)
    }

    static func displayCellCount(_ value: Int?) -> Int? {
        WalkFormat.displayCellCount(value)
    }

    /// Under 0.1 mi shows feet, else miles with 2 decimals; metric regions
    /// show metres under 0.1 km, else kilometres.
    static func distance(_ miles: Double) -> String {
        DistanceUnits.short(miles: miles)
    }

    /// "Walk from today" / "Walk from yesterday" / "Walk from Oct 6, 2026" / "Walk".
    static func outboxItemLabel(startedAt: String?) -> String {
        let day = relativeDate(startedAt)
        if day.isEmpty { return "Walk" }
        if day == "Today" || day == "Yesterday" { return "Walk from \(day.lowercased())" }
        return "Walk from \(day)"
    }

    /// Keep the first copy of each id (a walk saved between page fetches shifts later pages).
    static func dedupeById<T: Identifiable>(_ items: [T]) -> [T] where T.ID: Hashable {
        var seen = Set<T.ID>()
        return items.filter { seen.insert($0.id).inserted }
    }
}

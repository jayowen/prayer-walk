import Foundation
import Observation

/// In-memory backend for #Preview blocks. Never used in the shipping app.
@MainActor
@Observable
final class PreviewScreensBackend: ScreensBackend {
    var cachedProfile: ScreenProfile?
    var cachedCampuses: [ScreenCampus] = []
    var isLoadingCampuses = false
    var campusesFailed = false
    var isDeleting = false
    var outboxItems: [ScreenOutboxItem] = []
    var coverageStats: ScreenCoverageStats?
    var walkStats: ScreenWalkStats?

    var failing = false
    private var all: [ScreenFeedKind: [ScreenWalkCard]] = [:]
    private var states: [ScreenFeedKind: ScreenFeedState] = [:]
    private var pages: [ScreenFeedKind: Int] = [:]
    private let pageSize = 20

    struct PreviewError: Error {}

    /// The configured campuses (church.json), as the server would list them.
    static let sampleCampuses: [ScreenCampus] = ChurchConfig.campuses.map { ScreenCampus(id: $0.id, name: $0.name) }

    static func sample(outbox: [ScreenOutboxItem] = [], failing: Bool = false, anonymous: Bool = false) -> PreviewScreensBackend {
        let b = PreviewScreensBackend()
        b.failing = failing
        b.outboxItems = outbox
        b.cachedCampuses = failing ? [] : sampleCampuses
        b.cachedProfile = anonymous
            ? ScreenProfile(id: "dev_preview")
            : ScreenProfile(id: "dev_preview", name: "Jane Doe", campusId: sampleCampuses.first?.id,
                            email: "jane@example.com", phoneNumber: "(555) 555-1234", zipCode: "12345")
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let now = Date()
        b.all[.personal] = (0..<25).map { i in
            let start = now.addingTimeInterval(Double(-i) * 86_400 - 3_600)
            return ScreenWalkCard(id: "m\(i)", distanceMiles: 0.05 + Double(i) * 0.31, partySize: i % 3 + 1,
                                  startedAt: iso.string(from: start),
                                  endedAt: iso.string(from: start.addingTimeInterval(Double(15 + i * 4) * 60)),
                                  cellCount: 3 + i, campusName: nil)
        }
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(identifier: "UTC")!
        let names = sampleCampuses.isEmpty ? ["Main Campus"] : sampleCampuses.map(\.name)
        b.all[.community] = (0..<30).map { i in
            let comps = Calendar.current.dateComponents([.year, .month, .day], from: now.addingTimeInterval(Double(-i / 2) * 86_400))
            let noon = utc.date(from: DateComponents(year: comps.year, month: comps.month, day: comps.day, hour: 12))!
            return ScreenWalkCard(id: "c\(i)", distanceMiles: 0.13 + Double(i) * 0.2, partySize: i % 4 + 1,
                                  startedAt: iso.string(from: noon),
                                  endedAt: iso.string(from: noon.addingTimeInterval(Double(5 * (i % 9 + 1)) * 60)),
                                  cellCount: nil, campusName: names[i % names.count])
        }
        return b
    }

    // Session
    func loadProfile() async {}
    func loadCampuses() async {
        if failing { campusesFailed = true; cachedCampuses = [] } else { cachedCampuses = Self.sampleCampuses }
    }
    var isAgeGateBlocked = false
    func markAgeGateBlocked() { isAgeGateBlocked = true }
    func register(name: String, email: String, phone: String, zip: String, birthDate: String) async throws {
        if failing { throw PreviewError() }
        cachedProfile = ScreenProfile(id: "dev_preview", name: name, email: email,
                                      phoneNumber: ContactFormat.formatPhone(phone), zipCode: zip,
                                      ageConfirmed: true)
    }
    func skipRegistration() {}
    func saveContactDetails(name: String, email: String, phone: String, zip: String, birthDate: String?) async throws {
        if failing { throw PreviewError() }
        func v(_ s: String) -> String? { s.isEmpty ? nil : s }
        cachedProfile = ScreenProfile(id: "dev_preview", name: v(name), campusId: cachedProfile?.campusId,
                                      email: v(email), phoneNumber: v(ContactFormat.formatPhone(phone)), zipCode: v(zip),
                                      ageConfirmed: (cachedProfile?.ageConfirmed ?? false) || birthDate != nil)
    }
    func setCampus(_ id: String) async throws {
        if failing { throw PreviewError() }
        cachedProfile?.campusId = id
    }
    func deleteAccount() async -> ScreenDeleteOutcome {
        if failing { return .failed(SessionStore.deleteUnconfirmedMessage) }
        cachedProfile = nil
        return .deleted
    }

    // Feeds
    func feed(_ kind: ScreenFeedKind) -> ScreenFeedState { states[kind] ?? ScreenFeedState() }

    func loadFeedIfNeeded(_ kind: ScreenFeedKind) async {
        if states[kind]?.hasLoaded != true { await refreshFeed(kind) }
    }

    func refreshFeed(_ kind: ScreenFeedKind) async {
        var s = feed(kind)
        if failing {
            s.hasLoaded = true; s.isError = true; s.isLoadMoreError = false
        } else {
            pages[kind] = 1
            publish(kind, &s)
        }
        states[kind] = s
    }

    func loadMoreFeed(_ kind: ScreenFeedKind) async {
        var s = feed(kind)
        pages[kind, default: 1] += 1
        publish(kind, &s)
        states[kind] = s
    }

    private func publish(_ kind: ScreenFeedKind, _ s: inout ScreenFeedState) {
        let items = all[kind] ?? []
        let count = min(items.count, (pages[kind] ?? 1) * pageSize)
        s.walks = Array(items.prefix(count))
        s.hasMore = count < items.count
        s.hasLoaded = true
        s.isError = false
        s.isLoadMoreError = false
    }

    func loadCoverageStats() async {
        if !failing { coverageStats = ScreenCoverageStats(totalWalks: 412, totalWalkers: 96, totalMiles: 528.37) }
    }

    func loadWalkStats() async {
        if !failing {
            walkStats = ScreenWalkStats(totalWalks: 12, totalMiles: 14.37, totalMinutes: 412, totalCells: 96, currentStreak: 3)
        }
    }

    // Outbox
    func retryOutbox(ids: [String]) async throws {
        if failing { throw PreviewError() }
        outboxItems.removeAll { ids.contains($0.id) }
    }

    func removeOutboxItem(id: String) async throws {
        outboxItems.removeAll { $0.id == id }
    }
}

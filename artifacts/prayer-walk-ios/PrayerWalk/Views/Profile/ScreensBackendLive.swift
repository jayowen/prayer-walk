import Foundation
import Observation

/// Maps `ScreensBackend` onto PrayerWalk/Services. One instance per `AppServices`.
@MainActor
@Observable
final class LiveScreensBackend: ScreensBackend {
    @ObservationIgnored private let services: AppServices
    private var session: SessionStore { services.session }
    private var data: DataStore { services.data }
    private var outbox: Outbox { services.outbox }

    /// DataStore keeps one `error` per list and Load More never clears it, so the
    /// screen tracks which call failed and against which load (FEATURES 12 footer).
    private struct FeedFailure {
        let loadedAt: Date?
        let page: Int
        let fromLoadMore: Bool
    }
    private var failures: [ScreenFeedKind: FeedFailure] = [:]

    @ObservationIgnored private static var instances: [ObjectIdentifier: LiveScreensBackend] = [:]

    static func backend(for services: AppServices) -> LiveScreensBackend {
        let key = ObjectIdentifier(services)
        if let existing = instances[key] { return existing }
        let made = LiveScreensBackend(services: services)
        instances[key] = made
        return made
    }

    private init(services: AppServices) {
        self.services = services
    }

    // MARK: Session

    var cachedProfile: ScreenProfile? { session.profile.map(Self.screen) }
    var cachedCampuses: [ScreenCampus] { session.campuses.map { ScreenCampus(id: $0.id, name: $0.name) } }
    var isLoadingCampuses: Bool { session.isLoadingCampuses }
    var campusesFailed: Bool { session.campusesError != nil }
    var isDeleting: Bool { session.isDeleting }

    func loadProfile() async { await session.loadProfile() }
    func loadCampuses() async { await session.loadCampuses() }

    var isAgeGateBlocked: Bool { session.ageGateBlocked }
    func markAgeGateBlocked() { session.markAgeGateBlocked() }

    func register(name: String, email: String, phone: String, zip: String, birthDate: String) async throws {
        try await session.register(name: name, email: email, phone: phone, zip: zip, birthDate: birthDate)
    }

    func skipRegistration() { session.markRegistrationDone(.skipped) }

    func saveContactDetails(name: String, email: String, phone: String, zip: String, birthDate: String?) async throws {
        try await session.saveContactDetails(name: name, email: email, phone: phone, zip: zip, birthDate: birthDate)
    }

    func setCampus(_ id: String) async throws { try await session.setCampus(id) }

    func deleteAccount() async -> ScreenDeleteOutcome {
        switch await session.deleteAccount() {
        case .deleted:
            failures = [:]
            return .deleted
        case .failed(let message), .unconfirmed(let message):
            return .failed(message)
        }
    }

    // MARK: Feeds

    private func list(_ kind: ScreenFeedKind) -> (items: [ScreenWalkCard], page: Int, hasMore: Bool, isLoading: Bool,
                                                 isLoadingMore: Bool, loadedAt: Date?, hasError: Bool) {
        switch kind {
        case .community:
            let l = data.communityWalks
            return (l.items.map(Self.card), l.page, l.hasMore, l.isLoading, l.isLoadingMore, l.loadedAt, l.error != nil)
        case .personal:
            let l = data.myWalks
            return (l.items.map(Self.card), l.page, l.hasMore, l.isLoading, l.isLoadingMore, l.loadedAt, l.error != nil)
        }
    }

    func feed(_ kind: ScreenFeedKind) -> ScreenFeedState {
        let l = list(kind)
        // A failure counts only while nothing newer has loaded since.
        let failure = failures[kind].flatMap { f in f.loadedAt == l.loadedAt && f.page == l.page ? f : nil }
        let neverLoadedError = l.loadedAt == nil && l.hasError && !l.isLoading
        return ScreenFeedState(
            walks: ScreenWalkFormat.dedupeById(l.items),
            hasLoaded: l.loadedAt != nil || neverLoadedError,
            isLoading: l.isLoading && l.loadedAt == nil,
            isLoadingMore: l.isLoadingMore,
            hasMore: l.hasMore && l.page > 0,
            isError: failure != nil || neverLoadedError,
            isLoadMoreError: failure?.fromLoadMore ?? false
        )
    }

    func loadFeedIfNeeded(_ kind: ScreenFeedKind) async {
        let l = list(kind)
        guard l.loadedAt == nil, !l.isLoading else { return }
        await refreshFeed(kind)
    }

    func refreshFeed(_ kind: ScreenFeedKind) async {
        let before = list(kind).loadedAt
        switch kind {
        case .community: await data.refreshCommunityWalks()
        case .personal: await data.refreshMyWalks()
        }
        let after = list(kind)
        if after.loadedAt == before, after.hasError {
            failures[kind] = FeedFailure(loadedAt: after.loadedAt, page: after.page, fromLoadMore: false)
        } else {
            failures[kind] = nil
        }
    }

    func loadMoreFeed(_ kind: ScreenFeedKind) async {
        let before = list(kind)
        guard before.hasMore, !before.isLoadingMore else { return }
        switch kind {
        case .community: await data.loadMoreCommunityWalks()
        case .personal: await data.loadMoreMyWalks()
        }
        let after = list(kind)
        if after.page == before.page, after.loadedAt == before.loadedAt, after.hasError {
            failures[kind] = FeedFailure(loadedAt: after.loadedAt, page: after.page, fromLoadMore: true)
        } else {
            failures[kind] = nil
        }
    }

    var coverageStats: ScreenCoverageStats? {
        data.coverageStats.value.map {
            ScreenCoverageStats(totalWalks: $0.totalWalks, totalWalkers: $0.totalWalkers, totalMiles: $0.totalMiles)
        }
    }

    func loadCoverageStats() async { await data.loadCoverageStats() }

    var walkStats: ScreenWalkStats? {
        data.stats.value.map {
            ScreenWalkStats(totalWalks: $0.totalWalks, totalMiles: $0.totalMiles, totalMinutes: $0.totalMinutes,
                            totalCells: $0.totalCells, currentStreak: $0.currentStreak)
        }
    }

    func loadWalkStats() async { await data.loadStats() }

    // MARK: Outbox

    var outboxItems: [ScreenOutboxItem] {
        outbox.items.map {
            ScreenOutboxItem(id: $0.id, startedAt: $0.payload.startedAt, isPermanentFailure: $0.permanentlyFailed)
        }
    }

    /// Uploads trigger DataStore.refreshAfterUpload through AppServices' upload observer.
    func retryOutbox(ids: [String]) async throws {
        _ = await outbox.retry(ids: ids)
    }

    func removeOutboxItem(id: String) async throws {
        try services.walkStore.removeOutboxItem(id: id)
    }

    // MARK: Mapping

    static func screen(_ p: UserProfile) -> ScreenProfile {
        ScreenProfile(id: p.id, name: p.name, campusId: p.campusId, email: p.email,
                      phoneNumber: p.phoneNumber, zipCode: p.zipCode,
                      ageConfirmed: p.ageConfirmed ?? false, canHostWalks: p.canHostWalks ?? false)
    }

    static func card(_ w: Walk) -> ScreenWalkCard {
        ScreenWalkCard(id: w.id, distanceMiles: w.distanceMiles, partySize: w.partySize, startedAt: w.startedAt,
                       endedAt: w.endedAt, cellCount: w.cellCount, campusName: nil)
    }

    static func card(_ w: CommunityWalk) -> ScreenWalkCard {
        ScreenWalkCard(id: w.id, distanceMiles: w.distanceMiles, partySize: w.partySize, startedAt: w.startedAt,
                       endedAt: w.endedAt, cellCount: w.cellCount, campusName: w.campusName)
    }
}

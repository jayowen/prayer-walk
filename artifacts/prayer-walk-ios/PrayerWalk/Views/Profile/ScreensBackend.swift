import SwiftUI

// The Walks, Profile, Register, Onboarding and Legal screens talk to the app through
// this one protocol. `LiveScreensBackend` (ScreensBackendLive.swift) maps it onto
// PrayerWalk/Services (SessionStore, DataStore, Outbox, WalkStore); `PreviewScreensBackend`
// feeds #Preview blocks. Types are prefixed `Screen` so they never collide with Models.

struct ScreenCampus: Identifiable, Hashable {
    let id: String
    let name: String
}

struct ScreenProfile: Equatable {
    var id: String
    var name: String?
    var campusId: String?
    var email: String?
    var phoneNumber: String?
    var zipCode: String?
    /// Passed the minimum-age check (13). False asks Edit Profile for a birth date.
    var ageConfirmed: Bool = false
    /// 18 or older: may host a group walk.
    var canHostWalks: Bool = false
}

/// One card in the Walks list. Built from either a `Walk` (My Walks) or a `CommunityWalk`.
struct ScreenWalkCard: Identifiable, Equatable {
    let id: String
    let distanceMiles: Double
    let partySize: Int
    let startedAt: String
    let endedAt: String
    /// Nil when the API left it out (the community feed no longer sends it).
    let cellCount: Int?
    /// Community feed only.
    let campusName: String?
}

enum ScreenFeedKind: Hashable {
    case community, personal
}

struct ScreenFeedState: Equatable {
    var walks: [ScreenWalkCard] = []
    var hasLoaded = false
    var isLoading = false
    var isLoadingMore = false
    var hasMore = false
    /// The last fetch failed (first load, refresh, or Load More).
    var isError = false
    /// The last failure came from Load More, so Try Again only needs the next page.
    var isLoadMoreError = false
}

struct ScreenCoverageStats: Equatable {
    let totalWalks: Int
    let totalWalkers: Int
    let totalMiles: Double
}

struct ScreenWalkStats: Equatable {
    let totalWalks: Int
    let totalMiles: Double
    let totalMinutes: Int
    let totalCells: Int
    let currentStreak: Int
}

struct ScreenOutboxItem: Identifiable, Equatable {
    let id: String
    let startedAt: String?
    let isPermanentFailure: Bool
}

enum ScreenDeleteOutcome: Equatable {
    /// Account gone and local data purged: return to registration.
    case deleted
    /// Show this message in the modal (RN copy).
    case failed(String)
}

@MainActor
protocol ScreensBackend: AnyObject {
    // Session
    var cachedProfile: ScreenProfile? { get }
    var cachedCampuses: [ScreenCampus] { get }
    var isLoadingCampuses: Bool { get }
    var campusesFailed: Bool { get }
    var isDeleting: Bool { get }
    func loadProfile() async
    func loadCampuses() async
    /// Someone entered a birth date under the minimum age on this device.
    var isAgeGateBlocked: Bool { get }
    func markAgeGateBlocked()
    /// Register: required fields, already validated (birthDate is YYYY-MM-DD). Marks status `registered`.
    func register(name: String, email: String, phone: String, zip: String, birthDate: String) async throws
    /// Register: "Continue without signing in". Marks status `skipped`.
    func skipRegistration()
    /// Edit Profile: empty fields are cleared (null). `birthDate` only when the profile isn't age-confirmed.
    func saveContactDetails(name: String, email: String, phone: String, zip: String, birthDate: String?) async throws
    func setCampus(_ id: String) async throws
    /// Full deletion sequence (FEATURES 13.3, DECISIONS 7).
    func deleteAccount() async -> ScreenDeleteOutcome

    // Server data
    func feed(_ kind: ScreenFeedKind) -> ScreenFeedState
    func loadFeedIfNeeded(_ kind: ScreenFeedKind) async
    func refreshFeed(_ kind: ScreenFeedKind) async
    func loadMoreFeed(_ kind: ScreenFeedKind) async
    var coverageStats: ScreenCoverageStats? { get }
    func loadCoverageStats() async
    var walkStats: ScreenWalkStats? { get }
    func loadWalkStats() async

    // Outbox
    var outboxItems: [ScreenOutboxItem] { get }
    func retryOutbox(ids: [String]) async throws
    func removeOutboxItem(id: String) async throws
}

// MARK: Environment

private struct ScreensBackendKey: EnvironmentKey {
    static let defaultValue: (any ScreensBackend)? = nil
}

extension EnvironmentValues {
    /// Optional override (previews, tests). When nil, screens use `LiveScreensBackend`
    /// built from the injected `AppServices`.
    var screensBackend: (any ScreensBackend)? {
        get { self[ScreensBackendKey.self] }
        set { self[ScreensBackendKey.self] = newValue }
    }
}

/// Resolves the backend for a public screen.
struct ScreensBackendReader<Content: View>: View {
    @Environment(\.screensBackend) private var override
    @Environment(AppServices.self) private var services: AppServices?
    @ViewBuilder var content: (any ScreensBackend) -> Content

    var body: some View {
        if let override {
            content(override)
        } else if let services {
            content(LiveScreensBackend.backend(for: services))
        } else {
            // Shell forgot `.environment(services)` (see Services/README.md).
            Text("AppServices missing from the environment")
                .foregroundStyle(Theme.Colors.accentText)
        }
    }
}

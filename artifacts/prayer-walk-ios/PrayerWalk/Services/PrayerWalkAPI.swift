import Foundation

/// Every endpoint the app uses. `APIClient` is the real one; tests stub it.
protocol PrayerWalkAPI: WalkUploading {
    func listCampuses() async throws -> [Campus]
    func getCurrentUser() async throws -> UserProfile
    func updateCurrentUser(_ update: UserProfileUpdate) async throws -> UserProfile
    func deleteCurrentUser() async throws
    func listMyWalks(page: Int, limit: Int) async throws -> WalkPage
    func getWalkStats(tzOffsetMinutes: Int) async throws -> WalkStats
    func listCommunityWalks(page: Int, limit: Int) async throws -> CommunityWalkPage
    func getCoverage(personal: Bool, campusId: String?) async throws -> [CoverageCell]
    func getCoverageStats(campusId: String?) async throws -> CoverageStats
    func getActiveCampaign(campusId: String?) async throws -> ActiveCampaign
}

extension APIClient: PrayerWalkAPI {}

/// After a delete request fails or times out, the server may still have
/// deleted the account (lib/account-deletion.ts).
enum AccountDeletionCheck: String, Sendable {
    case deleted, exists, unknown

    /// `deleted` for 404/410 or an empty profile, `exists` when details come
    /// back, `unknown` when the server can't be reached (keep uploads stopped).
    static func check(_ getCurrentUser: () async throws -> UserProfile?) async -> AccountDeletionCheck {
        do {
            guard let me = try await getCurrentUser() else { return .deleted }
            return me.hasDetails ? .exists : .deleted
        } catch {
            let status = (error as? HTTPStatusProviding)?.status ?? 0
            return (status == 404 || status == 410) ? .deleted : .unknown
        }
    }
}

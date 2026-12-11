import Foundation
import Observation

/// The member's identity and profile: device id, registration status,
/// profile, campus list, and account deletion.
@Observable
@MainActor
final class SessionStore {
    enum EntryRoute: Equatable, Sendable {
        /// Profile not loaded yet (or failed): show the map; Begin Walk works offline.
        case unknown
        /// No campus and registration never shown.
        case register
        /// No campus but registration already shown (registered or skipped).
        case onboarding
        /// Has a campus.
        case home
    }

    enum DeleteAccountOutcome: Equatable, Sendable {
        /// Server and local data are gone; show Register.
        case deleted
        /// Delete failed and the account still exists; uploads resumed.
        case failed(message: String)
        /// Could not confirm; uploads stay stopped until a later check.
        case unconfirmed(message: String)
    }

    nonisolated static let deleteFailedMessage = "We couldn't delete your account. Please check your connection and try again."
    nonisolated static let deleteUnconfirmedMessage = "We couldn't reach the server to confirm your account was deleted. Please check your connection and try again."
    nonisolated static let deleteLocalFailureMessage = "We couldn't finish deleting this device's data. Please try again."

    /// `registered`, `skipped`, or nil when the register screen was never shown.
    private(set) var registrationStatus: RegistrationStatus?
    private(set) var profile: UserProfile?
    private(set) var isLoadingProfile = false
    private(set) var profileError: APIError?
    private(set) var campuses: [Campus] = []
    private(set) var isLoadingCampuses = false
    private(set) var campusesError: APIError?
    private(set) var isDeleting = false
    /// Someone entered a birth date under the minimum age on this device.
    private(set) var ageGateBlocked = false

    @ObservationIgnored private let api: PrayerWalkAPI
    @ObservationIgnored private let identity: DeviceIdentity
    @ObservationIgnored private let settings: StringStore
    @ObservationIgnored private let walkStore: WalkStore
    @ObservationIgnored private let outbox: Outbox
    @ObservationIgnored var onAccountDeleted: (() -> Void)?
    @ObservationIgnored var onProfileChanged: ((UserProfile?) -> Void)?

    /// UserDefaults key for whether Register was completed or skipped.
    nonisolated static let registrationKey = "prayer-walk-registration-status"

    init(api: PrayerWalkAPI, identity: DeviceIdentity, settings: StringStore, walkStore: WalkStore, outbox: Outbox) {
        self.api = api
        self.identity = identity
        self.settings = settings
        self.walkStore = walkStore
        self.outbox = outbox
        registrationStatus = settings.string(forKey: Self.registrationKey).flatMap(RegistrationStatus.init(rawValue:))
        ageGateBlocked = settings.string(forKey: AgePolicy.blockedKey) == "1"
    }

    var campusId: String? { profile?.campusId.flatMap { $0.isEmpty ? nil : $0 } }
    var campusName: String? { campusId.flatMap { id in campuses.first { $0.id == id }?.name } }

    /// Home routing (app/(tabs)/index.tsx): once the profile loads with no
    /// campus, go to Register (never shown) or Onboarding.
    var entryRoute: EntryRoute {
        guard let profile else { return .unknown }
        if let c = profile.campusId, !c.isEmpty { return .home }
        return registrationStatus == nil ? .register : .onboarding
    }

    func deviceId() async -> String { await identity.deviceId() }

    // MARK: Registration

    func markRegistrationDone(_ status: RegistrationStatus) {
        registrationStatus = status
        settings.set(status.rawValue, forKey: Self.registrationKey)
    }

    /// Remembered through account deletion (see AgePolicy.blockedKey).
    func markAgeGateBlocked() {
        ageGateBlocked = true
        settings.set("1", forKey: AgePolicy.blockedKey)
    }

    func clearRegistrationStatus() {
        registrationStatus = nil
        settings.set(nil, forKey: Self.registrationKey)
    }

    // MARK: Profile

    /// GET /users/me, one retry on failure.
    @discardableResult
    func loadProfile() async -> UserProfile? {
        isLoadingProfile = true
        defer { isLoadingProfile = false }
        do {
            let p = try await withOneRetry { try await self.api.getCurrentUser() }
            setProfile(p)
            profileError = nil
            return p
        } catch {
            profileError = error as? APIError ?? .network(timedOut: false, message: "Network request failed")
            return nil
        }
    }

    /// PATCH /users/me. Throws APIError; on success the profile is replaced.
    @discardableResult
    func updateProfile(_ update: UserProfileUpdate) async throws -> UserProfile {
        let p = try await api.updateCurrentUser(update)
        setProfile(p)
        return p
    }

    /// Register screen: trimmed name, email, formatted phone, ZIP; stores `registered`.
    func register(name: String, email: String, phone: String, zip: String, birthDate: String) async throws {
        try await updateProfile(UserProfileUpdate(name: .from(name), email: .from(email),
                                                  phoneNumber: .from(ContactFormat.formatPhone(phone)), zipCode: .from(zip),
                                                  birthDate: birthDate))
        markRegistrationDone(.registered)
    }

    /// Profile editor: cleared fields send null (DECISIONS.md 5).
    /// `birthDate` is sent only when the profile hasn't passed the age check.
    func saveContactDetails(name: String, email: String, phone: String, zip: String, birthDate: String? = nil) async throws {
        let formatted = ContactFormat.formatPhone(phone)
        try await updateProfile(UserProfileUpdate(name: .from(name), email: .from(email),
                                                  phoneNumber: .from(formatted), zipCode: .from(zip),
                                                  birthDate: birthDate))
    }

    func setCampus(_ campusId: String) async throws {
        try await updateProfile(UserProfileUpdate(campusId: .set(campusId)))
    }

    private func setProfile(_ p: UserProfile?) {
        profile = p
        onProfileChanged?(p)
    }

    // MARK: Campuses

    @discardableResult
    func loadCampuses() async -> [Campus] {
        isLoadingCampuses = true
        defer { isLoadingCampuses = false }
        do {
            campuses = try await withOneRetry { try await self.api.listCampuses() }
            campusesError = nil
        } catch {
            campusesError = error as? APIError ?? .network(timedOut: false, message: "Network request failed")
        }
        return campuses
    }

    // MARK: Account deletion (app/(tabs)/profile.tsx)

    /// 1. Stop uploads and wait out an in-flight one. 2. DELETE. 3. On
    /// success wipe local data and the device id. 4. On failure ask the
    /// server whether the account is gone.
    func deleteAccount() async -> DeleteAccountOutcome {
        guard !isDeleting else { return .unconfirmed(message: Self.deleteUnconfirmedMessage) }
        isDeleting = true
        defer { isDeleting = false }
        await outbox.suspendUploads()
        do {
            try await api.deleteCurrentUser()
            await finishDeletion()
            return .deleted
        } catch {
            // The server may have deleted it anyway.
        }
        return await resolveDeletion()
    }

    /// Launch: a delete whose outcome was never confirmed left uploads
    /// stopped (DECISIONS.md 7). Ask the server again.
    func resolvePendingDeletionIfNeeded() async {
        guard outbox.uploadsSuspended, !isDeleting else { return }
        _ = await resolveDeletion()
    }

    private func resolveDeletion() async -> DeleteAccountOutcome {
        let check = await AccountDeletionCheck.check { try await self.api.getCurrentUser() }
        switch check {
        case .deleted:
            await finishDeletion()
            return .deleted
        case .exists:
            outbox.resumeUploads()
            return .failed(message: Self.deleteFailedMessage)
        case .unknown:
            return .unconfirmed(message: Self.deleteUnconfirmedMessage)
        }
    }

    private func finishDeletion() async {
        walkStore.purgeAllData()
        await identity.clear()
        clearRegistrationStatus()
        profile = nil
        profileError = nil
        onProfileChanged?(nil)
        onAccountDeleted?()
        outbox.resumeUploads() // fresh identity, empty outbox
    }
}

/// React Query's `retry: 1` for reads.
@MainActor
func withOneRetry<T>(_ op: @MainActor () async throws -> T) async throws -> T {
    do {
        return try await op()
    } catch is CancellationError {
        throw CancellationError()
    } catch {
        return try await op()
    }
}

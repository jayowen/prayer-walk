import Foundation
import Observation

/// Screen state for the Profile tab (FEATURES.md section 13). Server state lives in the backend.
@MainActor
@Observable
final class ProfileModel {
    let backend: any ScreensBackend

    // Edit Profile
    var editName = ""
    var editEmail = ""
    var editPhone = ""
    var editZip = ""
    var editBirthDate = ""
    enum Field { case birthDate, email, phone, zip }
    /// Profiles that never passed the minimum-age check (skipped registration, or
    /// saved before the check existed) give a birth date before adding contact details.
    var needsAgeCheck: Bool { !(profile?.ageConfirmed ?? false) }
    /// Under the minimum age on this device: the sheet shows a notice instead of the form.
    private(set) var isAgeBlocked = false
    private(set) var profileError: String?
    /// Which field the validation error belongs to. Nil for a save failure.
    private(set) var profileErrorField: Field?
    private(set) var isSavingProfile = false

    // Campus picker
    private(set) var campusError: String?
    private(set) var isSavingCampus = false

    // Delete account
    private(set) var deleteError: String?

    init(backend: any ScreensBackend) {
        self.backend = backend
    }

    var profile: ScreenProfile? { backend.cachedProfile }
    var stats: ScreenWalkStats? { backend.walkStats }
    var isDeleting: Bool { backend.isDeleting }

    var currentCampusName: String? {
        guard let id = profile?.campusId, !id.isEmpty else { return nil }
        return backend.cachedCampuses.first(where: { $0.id == id })?.name
    }

    func load() async {
        async let p: Void = backend.cachedProfile == nil ? backend.loadProfile() : ()
        async let c: Void = backend.cachedCampuses.isEmpty ? backend.loadCampuses() : ()
        async let s: Void = backend.loadWalkStats()
        _ = await (p, c, s)
    }

    func fieldError(_ field: Field) -> String? {
        profileErrorField == field ? profileError : nil
    }

    // MARK: Edit Profile (13.1)

    func openEditor() {
        profileError = nil
        profileErrorField = nil
        editName = profile?.name ?? ""
        editEmail = profile?.email ?? ""
        editPhone = profile?.phoneNumber ?? ""
        editZip = profile?.zipCode ?? ""
        editBirthDate = ""
        isAgeBlocked = needsAgeCheck && backend.isAgeGateBlocked
    }

    private func blockForAge() {
        backend.markAgeGateBlocked()
        isAgeBlocked = true
        profileError = nil
        profileErrorField = nil
        ScreenAnnounce.post(AgePolicy.underageMessage)
    }

    /// Validates, saves, and returns true when the sheet should close.
    func saveProfile() async -> Bool {
        guard !isSavingProfile else { return false }
        let email = editEmail.trimmingCharacters(in: .whitespacesAndNewlines)
        let phoneDigits = ScreenContactRules.digits(editPhone)
        let zip = editZip.trimmingCharacters(in: .whitespacesAndNewlines)

        if editName.trimmingCharacters(in: .whitespacesAndNewlines).count > ContactFormat.nameMaxLength {
            profileError = ContactFormat.nameTooLongMessage
            profileErrorField = nil
            ScreenAnnounce.post(ContactFormat.nameTooLongMessage)
            return false
        }
        if email.count > ContactFormat.emailMaxLength {
            setFieldError(ContactFormat.emailTooLongMessage, .email); return false
        }
        if !email.isEmpty, !ScreenContactRules.isValidEmail(email) {
            setFieldError(ScreenContactRules.emailInvalid, .email); return false
        }
        if !phoneDigits.isEmpty, let msg = ScreenContactRules.phoneError(editPhone) {
            setFieldError(msg, .phone); return false
        }
        if !zip.isEmpty, !ScreenContactRules.isValidZip(zip) {
            setFieldError(ScreenContactRules.zipInvalid, .zip); return false
        }
        var birthDate: String?
        let addsContactInfo = !editName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !email.isEmpty || !phoneDigits.isEmpty || !zip.isEmpty
        if needsAgeCheck && addsContactInfo {
            let check = AgePolicy.check(editBirthDate)
            switch check {
            case .ok(let iso): birthDate = iso
            case .underage: blockForAge(); return false
            case .empty, .invalid:
                setFieldError(AgePolicy.message(for: check) ?? AgePolicy.invalidMessage, .birthDate); return false
            }
        }
        profileError = nil
        profileErrorField = nil

        isSavingProfile = true
        defer { isSavingProfile = false }
        do {
            // Empty fields are sent as null (DECISIONS 5); name is trimmed by the store.
            try await backend.saveContactDetails(name: editName, email: email, phone: phoneDigits.isEmpty ? "" : editPhone,
                                                 zip: zip, birthDate: birthDate)
            return true
        } catch {
            if AgePolicy.isUnderageError(error) {
                blockForAge()
                return false
            }
            let message = "We couldn't save your changes. Your edits are still here, so please try again."
            profileError = message
            profileErrorField = nil
            ScreenAnnounce.post(message)
            return false
        }
    }

    private func setFieldError(_ message: String, _ field: Field) {
        profileError = message
        profileErrorField = field
        ScreenAnnounce.post(message)
    }

    // MARK: Campus (13.2)

    func openCampusPicker() {
        campusError = nil
        if backend.cachedCampuses.isEmpty { Task { await backend.loadCampuses() } }
    }

    /// Returns true when the sheet should close.
    func saveCampus(_ id: String) async -> Bool {
        guard !isSavingCampus else { return false }
        campusError = nil
        isSavingCampus = true
        defer { isSavingCampus = false }
        do {
            try await backend.setCampus(id)
            return true
        } catch {
            let message = "We couldn't change your campus. Check your connection and try again."
            campusError = message
            ScreenAnnounce.post(message)
            return false
        }
    }

    // MARK: Delete account (13.3)

    func openDeleteConfirm() { deleteError = nil }

    /// Returns true when the account is gone and local data is purged.
    func deleteAccount() async -> Bool {
        guard !backend.isDeleting else { return false }
        deleteError = nil
        switch await backend.deleteAccount() {
        case .deleted:
            return true
        case .failed(let message):
            deleteError = message
            ScreenAnnounce.post(message)
            return false
        }
    }
}

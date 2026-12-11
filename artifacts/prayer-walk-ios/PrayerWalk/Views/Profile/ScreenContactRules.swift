import Foundation

/// Contact-field rules for Register and Edit Profile. Delegates to Services
/// `ContactFormat` (DECISIONS 5, widened for international users: ZIP or postal code, US or + phone).
enum ScreenContactRules {
    static let emailInvalid = ContactFormat.invalidEmailMessage
    static let phoneInvalid = ContactFormat.invalidPhoneMessage
    static let zipInvalid = ContactFormat.invalidZipMessage

    static func isValidEmail(_ email: String) -> Bool { ContactFormat.isValidEmail(email) }
    static func isValidZip(_ zip: String) -> Bool { ContactFormat.isValidZip(zip) }
    static func digits(_ raw: String) -> String { ContactFormat.phoneDigits(raw) }
    static func formatPhone(_ raw: String) -> String { ContactFormat.formatPhone(raw) }

    static func phoneError(_ phone: String) -> String? { ContactFormat.phoneError(phone) }

    /// ZIP or postal code input filter (letters, digits, spaces, hyphens, max 10).
    static func filterZipInput(_ raw: String) -> String { ContactFormat.filterPostalInput(raw) }
}

import Foundation

/// GPS filtering constants and helpers (lib/geo.ts).
enum Geo {
    static let maxAccuracyMeters = 35.0
    static let minMovementMeters = 8.0
    /// ~9 mph. Faster implies driving or a bad fix.
    static let maxWalkSpeedMps = 4.0
    static let jumpMinMeters = 25.0
    static let earthRadiusMeters = 6_371_000.0
    static let metersPerMile = 1609.344

    static func haversineMeters(_ lat1: Double, _ lng1: Double, _ lat2: Double, _ lng2: Double) -> Double {
        func toRad(_ d: Double) -> Double { (d * Double.pi) / 180 }
        let dLat = toRad(lat2 - lat1)
        let dLng = toRad(lng2 - lng1)
        let a = pow(sin(dLat / 2), 2) + cos(toRad(lat1)) * cos(toRad(lat2)) * pow(sin(dLng / 2), 2)
        return 2 * earthRadiusMeters * asin(a.squareRoot())
    }

    static func metersToMiles(_ m: Double) -> Double { m / metersPerMile }
}

/// Display units follow the phone's region (lib/units.ts): miles where the
/// region uses US or UK measurement, kilometres elsewhere. The server stores miles.
enum DistanceUnits {
    static func usesMiles(_ locale: Locale = .current) -> Bool {
        locale.measurementSystem != .metric
    }

    /// "Miles" or "Kilometers", for stat labels.
    static func label(miles: Bool = usesMiles()) -> String { miles ? "Miles" : "Kilometers" }

    static func fromMeters(_ m: Double, miles: Bool = usesMiles()) -> Double {
        miles ? m / Geo.metersPerMile : m / 1000
    }

    static func fromMiles(_ mi: Double, miles: Bool = usesMiles()) -> Double {
        miles ? mi : mi * Geo.metersPerMile / 1000
    }

    /// Short form for lists: "520 ft" / "2.31 mi", or "150 m" / "3.72 km".
    static func short(miles mi: Double, miles useMiles: Bool = usesMiles()) -> String {
        if useMiles {
            if mi < 0.1 { return "\(Int((mi * 5280).rounded())) ft" }
            return String(format: "%.2f mi", mi)
        }
        let km = mi * Geo.metersPerMile / 1000
        if km < 0.1 { return "\(Int((km * 1000).rounded())) m" }
        return String(format: "%.2f km", km)
    }
}

/// Party size rules (lib/party.ts).
enum Party {
    static let minSize = 1
    static let maxSize = 100
    static let presets = [1, 2, 3, 4, 6]

    static func clamp(_ n: Double) -> Int {
        guard n.isFinite else { return minSize }
        return max(minSize, min(maxSize, Int(HexGrid.jsRound(n))))
    }

    static func clamp(_ n: Int) -> Int { max(minSize, min(maxSize, n)) }

    static func describe(_ size: Int) -> String {
        let n = clamp(size)
        if n == 1 { return "Just me" }
        if n == 2 { return "Me and 1 other person" }
        return "Me and \(n - 1) other people"
    }
}

/// Contact-field rules shared by Register and Profile (lib/contact-format.ts,
/// unified per DECISIONS.md item 5).
enum ContactFormat {
    /// `^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`
    static let emailPattern = #"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$"#
    /// ZIP or postal code: letters, digits, spaces and hyphens, 3-10 characters
    /// (32202, 32202-1234, M5V 3L9, SW1A 1AA, 2000).
    static let zipPattern = #"^[A-Za-z0-9][A-Za-z0-9 -]{1,8}[A-Za-z0-9]$"#

    static let invalidEmailMessage = "That email doesn\u{2019}t look right."
    static let invalidPhoneMessage = "Please enter a 10-digit US number, or start with + and your country code."
    static let invalidIntlPhoneMessage = "Please enter your full number, starting with + and your country code."
    static let invalidZipMessage = "That ZIP or postal code doesn\u{2019}t look right."

    /// Server limits on PATCH /users/me (lib/api-zod: name 120, email 254,
    /// phone 32, ZIP 10). Phone and ZIP are already shorter by format.
    static let nameMaxLength = 120
    static let emailMaxLength = 254
    static let nameTooLongMessage = "Please keep your name under 120 characters."
    static let emailTooLongMessage = "That email is too long."

    static func isValidEmail(_ s: String) -> Bool { matches(s, emailPattern) }
    static func isValidZip(_ s: String) -> Bool { matches(s, zipPattern) }

    /// US input (no leading "+"): digits only, at most 10: "(555", "(555) 555",
    /// "(555) 555-1234". A leading "+" is international: digits and single
    /// spaces kept as typed, at most 15 digits (E.164).
    static func formatPhone(_ raw: String) -> String {
        let trimmed = raw.drop(while: { $0 == " " })
        if trimmed.hasPrefix("+") {
            var out = "+"
            var count = 0
            for ch in trimmed.dropFirst() {
                if ch.isASCII, ch.isNumber {
                    if count >= 15 { continue }
                    out.append(ch); count += 1
                } else if (ch == " " || ch == "-"), count > 0, out.last != " " {
                    out.append(" ")
                }
            }
            return out
        }
        let digits = String(raw.unicodeScalars.filter { ("0"..."9").contains($0) }.prefix(10).map(Character.init))
        let d = Array(digits)
        if d.isEmpty { return "" }
        if d.count <= 3 { return "(\(String(d))" }
        if d.count <= 6 { return "(\(String(d[0..<3]))) \(String(d[3...]))" }
        return "(\(String(d[0..<3]))) \(String(d[3..<6]))-\(String(d[6...]))"
    }

    /// Error message for a non-empty phone, or nil when it is valid.
    static func phoneError(_ phone: String) -> String? {
        let n = phoneDigits(phone).count
        if phone.trimmingCharacters(in: .whitespaces).hasPrefix("+") {
            return (7...15).contains(n) ? nil : invalidIntlPhoneMessage
        }
        return n == 10 ? nil : invalidPhoneMessage
    }

    /// Postal code input filter: letters upper-cased, digits, spaces, hyphens, max 10.
    static func filterPostalInput(_ raw: String) -> String {
        String(raw.uppercased().filter { ($0.isASCII && ($0.isLetter || $0.isNumber)) || $0 == " " || $0 == "-" }.prefix(10))
    }

    static func phoneDigits(_ s: String) -> String {
        String(s.unicodeScalars.filter { ("0"..."9").contains($0) }.map(Character.init))
    }

    /// Validates optional fields (empty is allowed and clears). Returns the
    /// first error message, or nil.
    static func validateOptional(email: String, phone: String, zip: String) -> (field: Field, message: String)? {
        let e = email.trimmingCharacters(in: .whitespacesAndNewlines)
        if e.count > emailMaxLength { return (.email, emailTooLongMessage) }
        if !e.isEmpty && !isValidEmail(e) { return (.email, invalidEmailMessage) }
        let p = phoneDigits(phone)
        if !p.isEmpty, let msg = phoneError(phone) { return (.phone, msg) }
        let z = zip.trimmingCharacters(in: .whitespacesAndNewlines)
        if !z.isEmpty && !isValidZip(z) { return (.zip, invalidZipMessage) }
        return nil
    }

    enum Field: String, Sendable { case name, email, phone, zip }

    private static func matches(_ s: String, _ pattern: String) -> Bool {
        s.range(of: pattern, options: .regularExpression) != nil
    }
}

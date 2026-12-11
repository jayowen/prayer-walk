import Foundation

// Codable types for every API request and response. Shapes follow
// docs/parity/CONTRACTS.md section 3. Dates stay as the ISO 8601
// strings the server sends; use `WalkFormat.parseWalkDate` to read them.

/// Every error body from the server is `{"message": string}`.
struct ServerMessage: Codable, Equatable, Sendable {
    let message: String
}

struct HealthStatus: Codable, Equatable, Sendable {
    let status: String
    let message: String?
}

struct Campus: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let name: String
}

struct UserProfile: Codable, Equatable, Sendable {
    let id: String
    var name: String?
    var campusId: String?
    var email: String?
    var phoneNumber: String?
    var zipCode: String?
    /// True once the profile passed the minimum-age check. Nil from an older server.
    var ageConfirmed: Bool?
    /// True when the stored birth date is 18 or older (group-walk hosting).
    var canHostWalks: Bool?

    /// True when any contact or campus field holds non-blank text.
    var hasDetails: Bool {
        [name, campusId, email, phoneNumber, zipCode].contains { value in
            guard let value else { return false }
            return !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
    }
}

/// PATCH body. A key that is `.unchanged` is left out of the JSON (leave the
/// server value alone); `.clear` sends `null`; `.set` sends the string.
struct UserProfileUpdate: Encodable, Equatable, Sendable {
    enum Field: Equatable, Sendable {
        case unchanged
        case clear
        case set(String)

        /// `nil` or an empty string after trimming becomes `.clear`.
        static func from(_ value: String?) -> Field {
            guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
                return .clear
            }
            return .set(trimmed)
        }
    }

    var name: Field = .unchanged
    var campusId: Field = .unchanged
    var email: Field = .unchanged
    var phoneNumber: Field = .unchanged
    var zipCode: Field = .unchanged
    /// YYYY-MM-DD. Required by the server the first time a name or contact
    /// detail is set; left out of the JSON when nil.
    var birthDate: String?

    init(name: Field = .unchanged, campusId: Field = .unchanged, email: Field = .unchanged,
         phoneNumber: Field = .unchanged, zipCode: Field = .unchanged, birthDate: String? = nil) {
        self.name = name
        self.campusId = campusId
        self.email = email
        self.phoneNumber = phoneNumber
        self.zipCode = zipCode
        self.birthDate = birthDate
    }

    private enum CodingKeys: String, CodingKey { case name, campusId, email, phoneNumber, zipCode, birthDate }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        func put(_ field: Field, _ key: CodingKeys) throws {
            switch field {
            case .unchanged: break
            case .clear: try c.encodeNil(forKey: key)
            case .set(let v): try c.encode(v, forKey: key)
            }
        }
        try put(name, .name)
        try put(campusId, .campusId)
        try put(email, .email)
        try put(phoneNumber, .phoneNumber)
        try put(zipCode, .zipCode)
        if let birthDate { try c.encode(birthDate, forKey: .birthDate) }
    }
}

/// `POST /api/walks` body, and the payload stored in each outbox item.
/// Field names and JSON shape match the RN app's `WalkPayload` so a legacy
/// outbox decodes unchanged. `h3Cells` is ignored by the server.
struct WalkPayload: Codable, Equatable, Sendable {
    var clientWalkId: String
    var routeJson: String
    var h3Cells: [String]
    var distanceMiles: Double
    var partySize: Int
    var campusId: String?
    var neighborhood: String?
    var reflection: String?
    var startedAt: String
    var endedAt: String

    init(clientWalkId: String, routeJson: String, h3Cells: [String] = [], distanceMiles: Double,
         partySize: Int, campusId: String?, neighborhood: String?, reflection: String?,
         startedAt: String, endedAt: String) {
        self.clientWalkId = clientWalkId
        self.routeJson = routeJson
        self.h3Cells = h3Cells
        self.distanceMiles = distanceMiles
        self.partySize = partySize
        self.campusId = campusId
        self.neighborhood = neighborhood
        self.reflection = reflection
        self.startedAt = startedAt
        self.endedAt = endedAt
    }

    private enum CodingKeys: String, CodingKey {
        case clientWalkId, routeJson, h3Cells, distanceMiles, partySize, campusId, neighborhood, reflection, startedAt, endedAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        clientWalkId = try c.decode(String.self, forKey: .clientWalkId)
        routeJson = (try? c.decode(String.self, forKey: .routeJson)) ?? "[]"
        h3Cells = (try? c.decode([String].self, forKey: .h3Cells)) ?? []
        distanceMiles = (try? c.decode(Double.self, forKey: .distanceMiles)) ?? 0
        if let n = try? c.decode(Double.self, forKey: .partySize), n.isFinite {
            partySize = Int(n)
        } else {
            partySize = 1
        }
        campusId = try? c.decodeIfPresent(String.self, forKey: .campusId)
        neighborhood = try? c.decodeIfPresent(String.self, forKey: .neighborhood)
        reflection = try? c.decodeIfPresent(String.self, forKey: .reflection)
        startedAt = (try? c.decode(String.self, forKey: .startedAt)) ?? ""
        endedAt = (try? c.decode(String.self, forKey: .endedAt)) ?? ""
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(clientWalkId, forKey: .clientWalkId)
        try c.encode(routeJson, forKey: .routeJson)
        try c.encode(h3Cells, forKey: .h3Cells)
        try c.encode(distanceMiles, forKey: .distanceMiles)
        try c.encode(partySize, forKey: .partySize)
        // Explicit nulls, as the RN app sends them.
        try c.encode(campusId, forKey: .campusId)
        try c.encode(neighborhood, forKey: .neighborhood)
        try c.encode(reflection, forKey: .reflection)
        try c.encode(startedAt, forKey: .startedAt)
        try c.encode(endedAt, forKey: .endedAt)
    }
}

/// Alias matching the name in CONTRACTS.md.
typealias WalkInput = WalkPayload

struct Walk: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let clientWalkId: String
    let distanceMiles: Double
    let partySize: Int
    let campusId: String?
    let neighborhood: String?
    let reflection: String?
    let cellCount: Int
    let startedAt: String
    let endedAt: String
}

struct WalkDetail: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let clientWalkId: String
    let distanceMiles: Double
    let partySize: Int
    let campusId: String?
    let neighborhood: String?
    let reflection: String?
    let cellCount: Int
    let startedAt: String
    let endedAt: String
    let routeJson: String
    let h3Cells: [String]
}

struct WalkPage: Codable, Equatable, Sendable {
    let walks: [Walk]
    let page: Int
    let totalPages: Int
    let total: Int
}

struct CommunityWalk: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let distanceMiles: Double
    let partySize: Int
    let campusId: String?
    let campusName: String?
    let cellCount: Int?
    /// Eastern calendar date sent as 12:00:00.000Z. Show as a date only.
    let startedAt: String
    let endedAt: String
}

struct CommunityWalkPage: Codable, Equatable, Sendable {
    let walks: [CommunityWalk]
    let page: Int
    let totalPages: Int
    let total: Int
}

struct WalkStats: Codable, Equatable, Sendable {
    let totalWalks: Int
    let totalMiles: Double
    let totalMinutes: Int
    let totalCells: Int
    let currentStreak: Int
}

struct CoverageCell: Codable, Hashable, Sendable {
    let h3Index: String
    let walkCount: Int
}

struct CoverageStats: Codable, Equatable, Sendable {
    let totalCells: Int
    let totalWalks: Int
    let totalMiles: Double
    let totalWalkers: Int
}

struct ActiveCampaign: Codable, Equatable, Sendable {
    let hasCampaign: Bool
    let id: String?
    let name: String?
    let goalPct: Double?
    let campusId: String?
    let progressPct: Double
    let coveredCount: Int
    let targetCount: Int
    let zoneH3Cells: [String]

    static let none = ActiveCampaign(hasCampaign: false, id: nil, name: nil, goalPct: nil, campusId: nil,
                                     progressPct: 0, coveredCount: 0, targetCount: 0, zoneH3Cells: [])
}

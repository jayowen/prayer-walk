import Foundation

// Local walk state, stored under `prayer-walk-store` and the outbox under
// `prayer-walk-outbox` (FEATURES.md 6.1 and 6.2), in the same JSON shape as the
// Expo app's zustand store. Times are epoch milliseconds as Double.

/// Epoch milliseconds (a JS number).
typealias EpochMs = Double

struct RoutePoint: Codable, Equatable, Sendable {
    var lat: Double
    var lng: Double
    /// Fix time, epoch ms.
    var timestamp: EpochMs?
    /// Horizontal accuracy in meters; nil when unknown.
    var accuracy: Double?

    init(lat: Double, lng: Double, timestamp: EpochMs? = nil, accuracy: Double? = nil) {
        self.lat = lat
        self.lng = lng
        self.timestamp = timestamp
        self.accuracy = accuracy
    }

    private enum CodingKeys: String, CodingKey { case lat, lng, timestamp, accuracy }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(lat, forKey: .lat)
        try c.encode(lng, forKey: .lng)
        try c.encodeIfPresent(timestamp, forKey: .timestamp)
        try c.encodeIfPresent(accuracy, forKey: .accuracy)
    }
}

struct OutboxItem: Codable, Equatable, Identifiable, Sendable {
    /// The walk's clientWalkId.
    var id: String
    var payload: WalkPayload
    var attempts: Int
    /// Epoch ms. 0 = due now. `WalkStore.neverRetryAt` = never.
    var nextAttemptAt: EpochMs
    var lastError: String?
    /// A server-side rejection that needs a user-initiated retry.
    var isPermanentFailure: Bool?
    /// HTTP status of the last failed attempt (0 when no response).
    var lastStatus: Int?

    init(id: String, payload: WalkPayload, attempts: Int = 0, nextAttemptAt: EpochMs = 0,
         lastError: String? = nil, isPermanentFailure: Bool? = nil, lastStatus: Int? = nil) {
        self.id = id
        self.payload = payload
        self.attempts = attempts
        self.nextAttemptAt = nextAttemptAt
        self.lastError = lastError
        self.isPermanentFailure = isPermanentFailure
        self.lastStatus = lastStatus
    }

    var permanentlyFailed: Bool { isPermanentFailure == true }
}

struct OutboxFlushResult: Equatable, Sendable {
    var uploaded: Int
    var queued: Int
    var failed: Int
}

/// The persisted part of the walk store (`prayer-walk-store` state).
struct PersistedWalkState: Equatable, Sendable {
    var isTracking = false
    var isPaused = false
    var routePoints: [RoutePoint] = []
    var segmentBreaks: [Int] = []
    var h3Cells: [String] = []
    var distanceMeters: Double = 0
    var partySize = 1
    var startedAt: EpochMs?
    var endedAt: EpochMs?
    var walkId: String?
    var walkSaved = false
    var activeMsBase: Double = 0
    var lastResumeAt: EpochMs?
    var pausedByUser = false
    var lastFixAt: EpochMs?
    var reflectionDraft = ""
}

/// Snapshot handed to the summary screen when a walk ends.
struct WalkSummaryData: Equatable, Sendable {
    var walkId: String?
    var startedAt: EpochMs?
    var endedAt: EpochMs?
    var activeMs: Double
    var distanceMeters: Double
    var distanceMiles: Double
    var partySize: Int
    var routePoints: [RoutePoint]
    var segmentBreaks: [Int]
    var h3Cells: [String]
    var canSave: Bool
    var reflectionDraft: String
}

enum RegistrationStatus: String, Codable, Sendable {
    case registered
    case skipped
}

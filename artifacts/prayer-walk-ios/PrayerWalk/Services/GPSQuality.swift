import Foundation
import CoreLocation

/// Why fixes are being rejected (lib/location/gps-quality.ts).
enum GPSQuality: String, Equatable, Sendable {
    /// No usable fix yet.
    case waiting
    /// The latest fix passed the accuracy filter.
    case good
    /// Recent fixes were rejected but look like real GPS.
    case weak
    /// Fixes look like Precise Location is off.
    case approximate
}

struct GPSQualitySnapshot: Equatable, Sendable {
    var quality: GPSQuality
    var rejectedCount: Int
}

/// Walk-screen GPS banner state. `ok` is true once a fix passed the accuracy
/// filter. An `ok == false` status without `quality` is a failure to get
/// location at all.
struct WalkLocationStatus: Equatable, Sendable {
    var ok: Bool
    var message: String?
    var quality: GPSQuality?

    static let preciseLocationOffMessage = "Precise Location is off. Turn it on in Settings to record your route."
    static let weakGPSMessage = "Weak GPS signal. Your route will fill in when it improves."
    static let failedMessage = "Failed to access GPS. Please check location settings."
}

struct GPSQualityTracker: Sendable {
    static let approximateAccuracyMeters = 500.0
    static let approximateFixStreak = 5
    static let weakFixStreak = 3

    private(set) var quality: GPSQuality = .waiting
    private(set) var rejectedCount = 0
    private var rejectedStreak = 0
    private var approximateStreak = 0

    init() {}

    /// True when the walk store would accept this fix's accuracy.
    static func isAccuracyAcceptable(_ accuracy: Double?) -> Bool {
        guard let accuracy else { return true }
        return !accuracy.isFinite || accuracy <= Geo.maxAccuracyMeters
    }

    var snapshot: GPSQualitySnapshot { GPSQualitySnapshot(quality: quality, rejectedCount: rejectedCount) }

    @discardableResult
    mutating func observe(_ accuracy: Double?) -> GPSQualitySnapshot {
        if Self.isAccuracyAcceptable(accuracy) {
            rejectedStreak = 0
            approximateStreak = 0
            quality = .good
            return snapshot
        }
        rejectedCount += 1
        rejectedStreak += 1
        if let accuracy, accuracy >= Self.approximateAccuracyMeters {
            approximateStreak += 1
        } else {
            approximateStreak = 0
        }
        if approximateStreak >= Self.approximateFixStreak {
            quality = .approximate
        } else if rejectedStreak >= Self.weakFixStreak {
            quality = .weak
        }
        return snapshot
    }

    mutating func reset() {
        quality = .waiting
        rejectedCount = 0
        rejectedStreak = 0
        approximateStreak = 0
    }

    /// iOS reports kCLErrorLocationUnknown (code 0) while it is still getting
    /// a fix. It is transient and must not show "Failed to access GPS".
    static func isTransientLocationError(_ error: Error?) -> Bool {
        guard let error else { return false }
        let ns = error as NSError
        if ns.domain == kCLErrorDomain && ns.code == CLError.locationUnknown.rawValue { return true }
        let message = ns.localizedDescription
        return message.range(of: #"kCLErrorDomain error 0\b|kCLErrorLocationUnknown|location ?unknown"#,
                             options: [.regularExpression, .caseInsensitive]) != nil
    }
}

/// A location delivery reduced to plain numbers (CLLocation or a test fix).
struct LocationFix: Equatable, Sendable {
    var latitude: Double
    var longitude: Double
    /// Meters; nil when unknown (CLLocation reports a negative value).
    var accuracy: Double?
    /// Epoch ms.
    var timestamp: EpochMs

    init(latitude: Double, longitude: Double, accuracy: Double?, timestamp: EpochMs) {
        self.latitude = latitude
        self.longitude = longitude
        self.accuracy = accuracy
        self.timestamp = timestamp
    }

    init(_ location: CLLocation) {
        latitude = location.coordinate.latitude
        longitude = location.coordinate.longitude
        accuracy = location.horizontalAccuracy >= 0 ? location.horizontalAccuracy : nil
        timestamp = location.timestamp.timeIntervalSince1970 * 1000
    }

    /// Feeds a batch oldest first, skipping non-finite entries
    /// (lib/location/apply-locations.ts). Returns how many were fed.
    @discardableResult
    static func applyBatch(_ fixes: [LocationFix], _ addPoint: (Double, Double, Double?, EpochMs) -> Void) -> Int {
        let valid = fixes
            .filter { $0.latitude.isFinite && $0.longitude.isFinite && $0.timestamp.isFinite }
            .sorted { $0.timestamp < $1.timestamp }
        for fix in valid { addPoint(fix.latitude, fix.longitude, fix.accuracy, fix.timestamp) }
        return valid.count
    }
}

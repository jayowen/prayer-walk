import Foundation
import CoreLocation

/// Approximate map centers per campus, from `campuses` in
/// lib/church-config/church.json (via the generated `ChurchConfig`). Used only
/// to center the map when device location is unavailable. Campuses without
/// coordinates (an online campus, for example) and `unassigned` have none.
enum CampusCoordinates {
    static let all: [String: CLLocationCoordinate2D] = {
        var out: [String: CLLocationCoordinate2D] = [:]
        for campus in ChurchConfig.campuses {
            if let coordinate = campus.coordinate { out[campus.id] = coordinate }
        }
        return out
    }()

    /// Default map center (`map.defaultCenter` in church.json).
    static let defaultCenter = ChurchConfig.defaultCenter

    static func coordinate(for campusId: String?) -> CLLocationCoordinate2D? {
        guard let campusId, !campusId.isEmpty else { return nil }
        return all[campusId]
    }
}

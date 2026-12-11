import MapKit

extension MapGeometry {
    static let defaultDelta = 0.01
    /// Walk screen follow zoom.
    static let walkDelta = 0.005

    static func region(_ c: CLLocationCoordinate2D, delta: Double) -> MKCoordinateRegion {
        MKCoordinateRegion(center: c, span: .init(latitudeDelta: delta, longitudeDelta: delta))
    }
}

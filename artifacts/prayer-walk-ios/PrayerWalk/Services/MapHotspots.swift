import Foundation
import CoreLocation

/// Zoomed-out view of the coverage map (lib/map-hotspots.ts in the Expo app).
/// A coverage hex is about 350 m across, so once the map shows more than a
/// neighborhood the hexes shrink to a few points and walks seem to vanish.
/// Past `minLongitudeDelta` the map groups cells into hotspots instead: one
/// circle per screen-sized bin, placed at the weighted middle of its cells,
/// sized and shaded by how much prayer it holds.
///
/// Bins snap to a fixed Web Mercator tile grid for the current zoom, so
/// panning does not reshuffle them; only zooming changes the grouping.
enum MapHotspots {
    struct Hotspot: Identifiable, Equatable {
        let id: String
        let center: CLLocationCoordinate2D
        /// Faint outer glow radius, meters.
        let radius: Double
        /// Solid core radius, meters.
        let coreRadius: Double
        /// 0...1, log-scaled against the strongest hotspot on screen.
        let intensity: Double
        /// Sum of walkCount across the bin's cells.
        let weight: Int
        let cellCount: Int

        static func == (a: Hotspot, b: Hotspot) -> Bool {
            a.id == b.id && a.weight == b.weight && a.radius == b.radius
                && a.center.latitude == b.center.latitude && a.center.longitude == b.center.longitude
        }
    }

    /// Map width in degrees of longitude past which hexes give way to
    /// hotspots. At 0.15 a hex is about 9 pt wide on a 390 pt phone screen.
    static let minLongitudeDelta = 0.15
    /// Target bin size on screen, in points.
    static let binPoints = 32.0
    static let maxHotspots = 150
    static let cullPadFactor = 0.75
    static let earthCircumference = 40_075_016.686
    static let maxZoom = 20

    static func shouldUse(_ region: MapRegionSpec) -> Bool {
        region.longitudeDelta > minLongitudeDelta
    }

    /// Tile zoom whose tiles are about `binPoints` wide on screen. A tile at
    /// zoom z spans 360 / 2^z degrees of longitude.
    static func zoom(longitudeDelta: Double, screenWidth: Double) -> Int {
        let delta = max(1e-6, min(360, longitudeDelta))
        let z = Int((log2((360 * screenWidth) / (binPoints * delta))).rounded())
        return max(0, min(maxZoom, z))
    }

    static func mercatorY(_ lat: Double) -> Double {
        let clamped = max(-85.05112878, min(85.05112878, lat))
        let rad = clamped * .pi / 180
        return (1 - log(tan(rad) + 1 / cos(rad)) / .pi) / 2
    }

    static func inPaddedRegion(lat: Double, lng: Double, region: MapRegionSpec) -> Bool {
        if abs(lat - region.latitude) > region.latitudeDelta * cullPadFactor { return false }
        var dLng = abs(lng - region.longitude).truncatingRemainder(dividingBy: 360)
        if dLng > 180 { dLng = 360 - dLng }
        return dLng <= region.longitudeDelta * cullPadFactor
    }

    static func build(_ cells: [CoverageCell], region: MapRegionSpec, screenWidth: Double) -> [Hotspot] {
        guard !cells.isEmpty else { return [] }
        let z = zoom(longitudeDelta: region.longitudeDelta, screenWidth: screenWidth)
        let tiles = pow(2.0, Double(z))

        struct Bin { var w = 0; var n = 0; var lat = 0.0; var lng = 0.0 }
        var bins: [String: Bin] = [:]
        for c in cells {
            guard let center = HexGrid.center(c.h3Index),
                  inPaddedRegion(lat: center.lat, lng: center.lng, region: region) else { continue }
            let w = max(1, c.walkCount)
            let tx = Int(floor((center.lng + 180) / 360 * tiles))
            let ty = Int(floor(mercatorY(center.lat) * tiles))
            let key = "\(z)_\(tx)_\(ty)"
            var b = bins[key] ?? Bin()
            b.w += w
            b.n += 1
            b.lat += center.lat * Double(w)
            b.lng += center.lng * Double(w)
            bins[key] = b
        }
        guard !bins.isEmpty else { return [] }

        let maxW = bins.values.reduce(1) { max($0, $1.w) }
        let logMax = log10(Double(maxW) + 1)
        return bins.map { key, b in
            let lat = b.lat / Double(b.w), lng = b.lng / Double(b.w)
            let intensity = logMax > 0 ? log10(Double(b.w) + 1) / logMax : 1
            let tileMeters = earthCircumference * cos(lat * .pi / 180) / tiles
            // Small hotspots still read as a dot; the strongest nearly fill the bin.
            let radius = tileMeters * (0.28 + 0.24 * intensity)
            return Hotspot(id: "hs_\(key)", center: CLLocationCoordinate2D(latitude: lat, longitude: lng),
                           radius: radius, coreRadius: radius * 0.5, intensity: intensity,
                           weight: b.w, cellCount: b.n)
        }
        .sorted { $0.weight != $1.weight ? $0.weight > $1.weight : $0.id < $1.id }
        .prefix(maxHotspots)
        .map { $0 }
    }
}

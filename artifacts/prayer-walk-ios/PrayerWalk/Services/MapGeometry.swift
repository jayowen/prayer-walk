import Foundation
import CoreLocation
import MapKit

/// Map region helpers (lib/map-region.ts) and coverage layer preparation
/// (processCells in app/(tabs)/index.tsx).
struct MapRegionSpec: Equatable, Sendable {
    var latitude: Double
    var longitude: Double
    var latitudeDelta: Double
    var longitudeDelta: Double

    var mkRegion: MKCoordinateRegion {
        MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: latitude, longitude: longitude),
                           span: MKCoordinateSpan(latitudeDelta: latitudeDelta, longitudeDelta: longitudeDelta))
    }

    init(latitude: Double, longitude: Double, latitudeDelta: Double, longitudeDelta: Double) {
        self.latitude = latitude
        self.longitude = longitude
        self.latitudeDelta = latitudeDelta
        self.longitudeDelta = longitudeDelta
    }

    init(_ region: MKCoordinateRegion) {
        self.init(latitude: region.center.latitude, longitude: region.center.longitude,
                  latitudeDelta: region.span.latitudeDelta, longitudeDelta: region.span.longitudeDelta)
    }

    /// Default region: `map.defaultCenter` from church.json, delta 0.01.
    static let defaultRegion = MapRegionSpec(latitude: ChurchConfig.defaultCenter.latitude,
                                             longitude: ChurchConfig.defaultCenter.longitude,
                                             latitudeDelta: 0.01, longitudeDelta: 0.01)
}

enum MapGeometry {
    /// Smallest span shown, so a short walk isn't zoomed to a single block.
    static let minRegionDelta = 0.004
    /// Padding around the route, as a fraction of its span.
    static let regionPadding = 0.25
    /// Cells kept when their center lies within the viewport grown by half on
    /// every side (0.75 of the delta from the center).
    static let cullPadFactor = 0.75
    /// Max polygons per layer.
    static let maxPolygonsPerLayer = 300

    /// Region that frames a route, else `fallback` with the minimum span.
    static func regionForRoute(_ points: [(lat: Double, lng: Double)], fallback: CLLocationCoordinate2D,
                               minDelta: Double = minRegionDelta) -> MapRegionSpec {
        let valid = points.filter { $0.lat.isFinite && $0.lng.isFinite }
        guard !valid.isEmpty else {
            return MapRegionSpec(latitude: fallback.latitude, longitude: fallback.longitude, latitudeDelta: minDelta, longitudeDelta: minDelta)
        }
        var minLat = Double.infinity, maxLat = -Double.infinity, minLng = Double.infinity, maxLng = -Double.infinity
        for p in valid {
            minLat = min(minLat, p.lat); maxLat = max(maxLat, p.lat)
            minLng = min(minLng, p.lng); maxLng = max(maxLng, p.lng)
        }
        return MapRegionSpec(
            latitude: (minLat + maxLat) / 2,
            longitude: (minLng + maxLng) / 2,
            latitudeDelta: max(minDelta, (maxLat - minLat) * (1 + regionPadding * 2)),
            longitudeDelta: max(minDelta, (maxLng - minLng) * (1 + regionPadding * 2)))
    }

    static func regionForRoute(_ points: [RoutePoint], fallback: CLLocationCoordinate2D, minDelta: Double = minRegionDelta) -> MapRegionSpec {
        regionForRoute(points.map { ($0.lat, $0.lng) }, fallback: fallback, minDelta: minDelta)
    }

    /// Edge padding the summary map leaves around the route (RN
    /// `fitToCoordinates` with `edgePadding` 40 on every side).
    static let summaryFitPadding: CGFloat = 40
    /// Smallest route box fitted, so a one-point walk is not zoomed to the
    /// street-level maximum.
    static let minFitMeters = 60.0

    /// The visible map rect that fits the route's bounding box inside a map
    /// of `size` points with `padding` on every side, matching the map's
    /// aspect ratio so MapKit shows it as is. Nil with no valid points or a
    /// map too small to pad.
    static func fittedMapRect(_ points: [(lat: Double, lng: Double)], size: CGSize,
                              padding: CGFloat = summaryFitPadding) -> MKMapRect? {
        let valid = points.filter { $0.lat.isFinite && $0.lng.isFinite }
        guard !valid.isEmpty, size.width > padding * 2, size.height > padding * 2 else { return nil }
        let minLat = valid.map(\.lat).min()!, maxLat = valid.map(\.lat).max()!
        let minLng = valid.map(\.lng).min()!, maxLng = valid.map(\.lng).max()!
        let a = MKMapPoint(CLLocationCoordinate2D(latitude: minLat, longitude: minLng))
        let b = MKMapPoint(CLLocationCoordinate2D(latitude: maxLat, longitude: maxLng))
        let minSide = MKMapPointsPerMeterAtLatitude((minLat + maxLat) / 2) * minFitMeters
        let boxW = max(abs(a.x - b.x), minSide), boxH = max(abs(a.y - b.y), minSide)
        let midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2
        let scale = max(boxW / Double(size.width - padding * 2), boxH / Double(size.height - padding * 2))
        let w = Double(size.width) * scale, h = Double(size.height) * scale
        return MKMapRect(x: midX - w / 2, y: midY - h / 2, width: w, height: h)
    }

    static func fittedMapRect(_ points: [RoutePoint], size: CGSize, padding: CGFloat = summaryFitPadding) -> MKMapRect? {
        fittedMapRect(points.map { ($0.lat, $0.lng) }, size: size, padding: padding)
    }

    /// Polyline segments split at break indexes. A gap is never drawn.
    static func splitRouteSegments(_ points: [(lat: Double, lng: Double)], segmentBreaks: [Int]) -> [[CLLocationCoordinate2D]] {
        let breaks = Set(segmentBreaks)
        var res: [[CLLocationCoordinate2D]] = []
        var current: [CLLocationCoordinate2D] = []
        for (i, p) in points.enumerated() {
            if breaks.contains(i) {
                if !current.isEmpty { res.append(current) }
                current = []
            }
            current.append(CLLocationCoordinate2D(latitude: p.lat, longitude: p.lng))
        }
        if !current.isEmpty { res.append(current) }
        return res
    }

    static func splitRouteSegments(_ points: [RoutePoint], segmentBreaks: [Int]) -> [[CLLocationCoordinate2D]] {
        splitRouteSegments(points.map { ($0.lat, $0.lng) }, segmentBreaks: segmentBreaks)
    }

    /// One hex ready to draw.
    struct CellPolygon: Identifiable, Equatable {
        let id: String
        let walkCount: Int
        let coordinates: [CLLocationCoordinate2D]
        /// Fill alpha, log-scaled by walkCount, 0.1...0.8.
        let alpha: Double

        static func == (a: CellPolygon, b: CellPolygon) -> Bool {
            a.id == b.id && a.walkCount == b.walkCount && a.alpha == b.alpha
        }
    }

    /// Community fill rgb (50,120,200); personal (180,50,35). Use with `alpha`.
    static let communityRGB = (r: 50.0 / 255, g: 120.0 / 255, b: 200.0 / 255)
    static let personalRGB = (r: 180.0 / 255, g: 50.0 / 255, b: 35.0 / 255)

    /// Culls to the padded region, keeps the 300 busiest, computes alpha.
    static func processCells(_ cells: [CoverageCell], region: MapRegionSpec) -> [CellPolygon] {
        guard !cells.isEmpty else { return [] }
        let padLat = region.latitudeDelta * cullPadFactor
        let padLng = region.longitudeDelta * cullPadFactor
        let minLat = region.latitude - padLat, maxLat = region.latitude + padLat
        let minLng = region.longitude - padLng, maxLng = region.longitude + padLng
        let visible = cells.filter { c in
            guard let center = HexGrid.center(c.h3Index) else { return false }
            return center.lat >= minLat && center.lat <= maxLat && center.lng >= minLng && center.lng <= maxLng
        }
        let maxCount = visible.reduce(1) { max($0, $1.walkCount) }
        let logMax = log10(Double(maxCount) + 1)
        return visible
            .enumerated()
            .sorted { $0.element.walkCount != $1.element.walkCount ? $0.element.walkCount > $1.element.walkCount : $0.offset < $1.offset }
            .prefix(maxPolygonsPerLayer)
            .map { pair in
                let c = pair.element
                let alpha = max(0.1, min(0.8, log10(Double(c.walkCount) + 1) / logMax))
                return CellPolygon(id: c.h3Index, walkCount: c.walkCount, coordinates: HexGrid.cornerCoordinates(c.h3Index), alpha: alpha)
            }
    }
}

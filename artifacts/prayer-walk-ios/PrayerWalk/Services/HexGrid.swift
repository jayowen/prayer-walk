import Foundation
import CoreLocation

/// Custom hex grid shared with the server (lib/hexgrid/src/index.ts). Not
/// Uber H3. Cell ids are `h2_<q>_<r>`. Flat-top axial hexes in spherical Web
/// Mercator. Port follows CONTRACTS.md 5.3 exactly, including JS rounding
/// and operation order, so cell ids match the server bit for bit.
enum HexGrid {
    static let hexEdgeMeters = 175.0
    /// `map.referenceLatitude` from church.json. The server uses the same
    /// value; if they differ, cell ids stop matching.
    static let referenceLatitude = ChurchConfig.referenceLatitude
    static let earthRadius = 6378137.0
    static let maxLat = 85.05112878
    /// Hex edge in Mercator meters, so it measures `hexEdgeMeters` on the
    /// ground at the reference latitude.
    static let edgeMerc = edgeMercFor(referenceLatitude: referenceLatitude)

    /// The edge for any reference latitude. Every function below takes an
    /// optional `edge` so tests can check fixed vectors whatever latitude a
    /// church configures; the app always uses the default.
    static func edgeMercFor(referenceLatitude: Double) -> Double {
        hexEdgeMeters / cos((referenceLatitude * Double.pi) / 180)
    }
    private static let idRegex = try! NSRegularExpression(pattern: "^h2_(-?[0-9]+)_(-?[0-9]+)$")

    /// JS `Math.round`: halves round toward +infinity.
    static func jsRound(_ x: Double) -> Double {
        let f = x.rounded(.down)
        return (x - f >= 0.5) ? f + 1 : f
    }

    static func project(_ lat: Double, _ lng: Double) -> (x: Double, y: Double) {
        let cl = max(-maxLat, min(maxLat, lat))
        let x = earthRadius * ((lng * Double.pi) / 180)
        let y = earthRadius * log(tan(Double.pi / 4 + ((cl * Double.pi) / 180) / 2))
        return (x, y)
    }

    static func unproject(_ x: Double, _ y: Double) -> (lat: Double, lng: Double) {
        let lng = ((x / earthRadius) * 180) / Double.pi
        let lat = ((2 * atan(exp(y / earthRadius)) - Double.pi / 2) * 180) / Double.pi
        return (lat, lng)
    }

    static func axialToMerc(_ q: Int, _ r: Int, edge: Double = HexGrid.edgeMerc) -> (x: Double, y: Double) {
        let qd = Double(q), rd = Double(r)
        return (edge * 1.5 * qd, edge * 3.0.squareRoot() * (rd + qd / 2))
    }

    static func cubeRound(_ qf: Double, _ rf: Double) -> (q: Int, r: Int) {
        let sf = -qf - rf
        var q = jsRound(qf), r = jsRound(rf)
        let s = jsRound(sf)
        let dq = abs(q - qf), dr = abs(r - rf), ds = abs(s - sf)
        if dq > dr && dq > ds { q = -r - s } else if dr > ds { r = -q - s }
        return (Int(q), Int(r))
    }

    /// Fractional axial coordinates (for debugging against TS vectors).
    static func fractional(lat: Double, lng: Double, edge: Double = HexGrid.edgeMerc) -> (qf: Double, rf: Double) {
        let p = project(lat, lng)
        let qf = ((2.0 / 3.0) * p.x) / edge
        let rf = ((-1.0 / 3.0) * p.x + (3.0.squareRoot() / 3.0) * p.y) / edge
        return (qf, rf)
    }

    /// `latLngToH3`.
    static func cellId(lat: Double, lng: Double, edge: Double = HexGrid.edgeMerc) -> String {
        let f = fractional(lat: lat, lng: lng, edge: edge)
        let c = cubeRound(f.qf, f.rf)
        return "h2_\(c.q)_\(c.r)"
    }

    static func isValidCellId(_ id: String) -> Bool { parse(id) != nil }

    static func parse(_ id: String) -> (q: Int, r: Int)? {
        let ns = id as NSString
        guard let m = idRegex.firstMatch(in: id, range: NSRange(location: 0, length: ns.length)),
              let q = Int(ns.substring(with: m.range(at: 1))),
              let r = Int(ns.substring(with: m.range(at: 2))) else { return nil }
        return (q, r)
    }

    /// 6 corners, E then counter-clockwise; empty for an invalid id.
    static func corners(_ id: String, edge: Double = HexGrid.edgeMerc) -> [(lat: Double, lng: Double)] {
        guard let (q, r) = parse(id) else { return [] }
        let c = axialToMerc(q, r, edge: edge)
        return (0..<6).map { i in
            let a = (Double.pi / 180) * Double(60 * i)
            return unproject(c.x + edge * cos(a), c.y + edge * sin(a))
        }
    }

    static func center(_ id: String, edge: Double = HexGrid.edgeMerc) -> (lat: Double, lng: Double)? {
        guard let (q, r) = parse(id) else { return nil }
        let c = axialToMerc(q, r, edge: edge)
        return unproject(c.x, c.y)
    }

    /// Corners as map coordinates (for MapPolygon).
    static func cornerCoordinates(_ id: String) -> [CLLocationCoordinate2D] {
        corners(id).map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }
    }

    static func centerCoordinate(_ id: String) -> CLLocationCoordinate2D? {
        center(id).map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }
    }
}

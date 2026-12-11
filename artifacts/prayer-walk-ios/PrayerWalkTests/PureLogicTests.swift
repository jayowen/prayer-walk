import XCTest
import CoreLocation
import MapKit
@testable import PrayerWalk

/// Ports of geo, gps-quality, party, contact-format, map-region and
/// walk-format tests.
final class GeoTests: XCTestCase {
    func testHaversine() {
        XCTAssertEqual(Geo.haversineMeters(39.3322, -94.6557, 39.3322, -94.6557), 0)
        XCTAssertEqual(Geo.haversineMeters(0, 0, 1, 0), 111195, accuracy: 50)
        XCTAssertEqual(Geo.haversineMeters(0, 0, 0, 1), 111195, accuracy: 50)
        let eq = Geo.haversineMeters(0, 0, 0, 1), lat30 = Geo.haversineMeters(30, 0, 30, 1)
        XCTAssertLessThan(lat30, eq)
        XCTAssertEqual(lat30 / eq, cos(30 * Double.pi / 180), accuracy: 0.05)
        XCTAssertEqual(Geo.haversineMeters(39.33, -94.65, 39.34, -94.66), Geo.haversineMeters(39.34, -94.66, 39.33, -94.65), accuracy: 1e-6)
        let d = Geo.haversineMeters(39.3322, -94.6557, 39.33229, -94.6557)
        XCTAssertTrue(d > 5 && d < 15)
    }

    func testMiles() {
        XCTAssertEqual(Geo.metersToMiles(0), 0)
        XCTAssertEqual(Geo.metersToMiles(Geo.metersPerMile), 1, accuracy: 1e-6)
        XCTAssertEqual(Geo.metersToMiles(1000), 0.6213711923, accuracy: 1e-4)
    }

    func testConstants() {
        XCTAssertEqual(Geo.maxAccuracyMeters, 35)
        XCTAssertEqual(Geo.minMovementMeters, 8)
        XCTAssertEqual(Geo.maxWalkSpeedMps, 4)
        XCTAssertEqual(Geo.jumpMinMeters, 25)
    }
}

final class GPSQualityTests: XCTestCase {
    func testStartsWaitingThenGood() {
        var t = GPSQualityTracker()
        XCTAssertEqual(t.snapshot.quality, .waiting)
        XCTAssertEqual(t.observe(12).quality, .good)
        XCTAssertEqual(t.observe(nil).quality, .good)
    }

    func testAcceptance() {
        XCTAssertTrue(GPSQualityTracker.isAccuracyAcceptable(35))
        XCTAssertFalse(GPSQualityTracker.isAccuracyAcceptable(36))
        XCTAssertTrue(GPSQualityTracker.isAccuracyAcceptable(nil))
        XCTAssertTrue(GPSQualityTracker.isAccuracyAcceptable(.nan))
    }

    func testApproximateAfterStreak() {
        var t = GPSQualityTracker()
        for _ in 1..<GPSQualityTracker.approximateFixStreak { XCTAssertNotEqual(t.observe(1500).quality, .approximate) }
        let snap = t.observe(1500)
        XCTAssertEqual(snap.quality, .approximate)
        XCTAssertEqual(snap.rejectedCount, GPSQualityTracker.approximateFixStreak)
    }

    func testMidRangeIsWeak() {
        var t = GPSQualityTracker()
        for _ in 0..<10 { t.observe(120) }
        XCTAssertEqual(t.snapshot.quality, .weak)
    }

    func testWeakNeedsStreak() {
        var t = GPSQualityTracker()
        t.observe(10)
        for _ in 1..<GPSQualityTracker.weakFixStreak { XCTAssertEqual(t.observe(80).quality, .good) }
        XCTAssertEqual(t.observe(80).quality, .weak)
    }

    func testMidRangeBreaksApproximateStreak() {
        var t = GPSQualityTracker()
        for _ in 0..<(GPSQualityTracker.approximateFixStreak - 1) { t.observe(2000) }
        t.observe(100)
        XCTAssertEqual(t.observe(2000).quality, .weak)
    }

    func testRecoverAndReset() {
        var t = GPSQualityTracker()
        for _ in 0..<GPSQualityTracker.approximateFixStreak { t.observe(3000) }
        XCTAssertEqual(t.observe(8).quality, .good)
        t.reset()
        XCTAssertEqual(t.snapshot, GPSQualitySnapshot(quality: .waiting, rejectedCount: 0))
    }

    func testTransientErrors() {
        XCTAssertTrue(GPSQualityTracker.isTransientLocationError(CLError(.locationUnknown)))
        XCTAssertTrue(GPSQualityTracker.isTransientLocationError(NSError(domain: "x", code: 9, userInfo: [NSLocalizedDescriptionKey: "The operation couldn't be completed. (kCLErrorDomain error 0.)"])))
        XCTAssertTrue(GPSQualityTracker.isTransientLocationError(NSError(domain: "x", code: 9, userInfo: [NSLocalizedDescriptionKey: "Location unknown"])))
        XCTAssertFalse(GPSQualityTracker.isTransientLocationError(CLError(.denied)))
        XCTAssertFalse(GPSQualityTracker.isTransientLocationError(NSError(domain: "x", code: 1, userInfo: [NSLocalizedDescriptionKey: "Location permission denied"])))
        XCTAssertFalse(GPSQualityTracker.isTransientLocationError(nil))
    }

    func testApplyBatchSortsAndSkipsInvalid() {
        var calls: [[Double?]] = []
        let n = LocationFix.applyBatch([
            LocationFix(latitude: 3, longitude: 3, accuracy: 5, timestamp: 3),
            LocationFix(latitude: 1, longitude: 1, accuracy: nil, timestamp: 1),
            LocationFix(latitude: .nan, longitude: 2, accuracy: nil, timestamp: 2),
        ]) { lat, lng, acc, ts in calls.append([lat, lng, acc, ts]) }
        XCTAssertEqual(n, 2)
        XCTAssertEqual(calls, [[1, 1, nil, 1], [3, 3, 5, 3]])
        XCTAssertEqual(LocationFix.applyBatch([]) { _, _, _, _ in XCTFail() }, 0)
    }

    func testLocationFixFromCLLocation() {
        let loc = CLLocation(coordinate: .init(latitude: 39, longitude: -94), altitude: 0, horizontalAccuracy: -1,
                             verticalAccuracy: -1, timestamp: Date(timeIntervalSince1970: 1000))
        let f = LocationFix(loc)
        XCTAssertNil(f.accuracy)
        XCTAssertEqual(f.timestamp, 1_000_000)
    }
}

final class PartyTests: XCTestCase {
    func testClamp() {
        XCTAssertEqual(Party.clamp(0), 1)
        XCTAssertEqual(Party.clamp(-10), 1)
        XCTAssertEqual(Party.clamp(101), 100)
        XCTAssertEqual(Party.clamp(999), 100)
        XCTAssertEqual(Party.clamp(50), 50)
        XCTAssertEqual(Party.clamp(2.4), 2)
        XCTAssertEqual(Party.clamp(2.6), 3)
        XCTAssertEqual(Party.clamp(Double.nan), 1)
        XCTAssertEqual(Party.clamp(Double.infinity), 1)
        XCTAssertEqual(Party.clamp(-Double.infinity), 1)
    }

    func testDescribe() {
        XCTAssertEqual(Party.describe(1), "Just me")
        XCTAssertEqual(Party.describe(2), "Me and 1 other person")
        XCTAssertEqual(Party.describe(3), "Me and 2 other people")
        XCTAssertEqual(Party.describe(100), "Me and 99 other people")
        XCTAssertEqual(Party.describe(0), "Just me")
        XCTAssertEqual(Party.describe(200), "Me and 99 other people")
    }

    func testPresets() {
        XCTAssertTrue(Party.presets.contains(1))
        XCTAssertTrue(Party.presets.allSatisfy { (1...100).contains($0) })
    }
}

final class ContactFormatTests: XCTestCase {
    func testFormatPhone() {
        XCTAssertEqual(ContactFormat.formatPhone(""), "")
        XCTAssertEqual(ContactFormat.formatPhone("9"), "(9")
        XCTAssertEqual(ContactFormat.formatPhone("555"), "(555")
        XCTAssertEqual(ContactFormat.formatPhone("5555"), "(555) 5")
        XCTAssertEqual(ContactFormat.formatPhone("555555"), "(555) 555")
        XCTAssertEqual(ContactFormat.formatPhone("5555551"), "(555) 555-1")
        XCTAssertEqual(ContactFormat.formatPhone("5555551234"), "(555) 555-1234")
        XCTAssertEqual(ContactFormat.formatPhone("(555) 555-1234 ext 9"), "(555) 555-1234")
        XCTAssertEqual(ContactFormat.formatPhone("1 555"), "(155) 5")
        // A leading + is international and kept as typed.
        XCTAssertEqual(ContactFormat.formatPhone("+1 555"), "+1 555")
        XCTAssertEqual(ContactFormat.formatPhone("+61-412--345-678"), "+61 412 345 678")
        XCTAssertNil(ContactFormat.phoneError("+44 20 7946 0958"))
        XCTAssertNotNil(ContactFormat.phoneError("+44 20"))
        XCTAssertNil(ContactFormat.phoneError("(555) 555-1234"))
        let once = ContactFormat.formatPhone("5555551234")
        XCTAssertEqual(ContactFormat.formatPhone(once), once)
    }

    func testEmail() {
        XCTAssertTrue(ContactFormat.isValidEmail("walker@example.org"))
        XCTAssertFalse(ContactFormat.isValidEmail("walker@example"))
        XCTAssertFalse(ContactFormat.isValidEmail("walker example.org"))
    }

    func testZipAndOptionalValidation() {
        XCTAssertTrue(ContactFormat.isValidZip("32204"))
        XCTAssertTrue(ContactFormat.isValidZip("32204-1234"))
        XCTAssertTrue(ContactFormat.isValidZip("3220"))
        XCTAssertTrue(ContactFormat.isValidZip("M5V 3L9"))
        XCTAssertTrue(ContactFormat.isValidZip("SW1A 1AA"))
        XCTAssertFalse(ContactFormat.isValidZip("1"))
        XCTAssertFalse(ContactFormat.isValidZip("-123"))
        XCTAssertEqual(ContactFormat.filterPostalInput("m5v 3l9!"), "M5V 3L9")
        XCTAssertEqual(DistanceUnits.short(miles: 2.31, miles: true), "2.31 mi")
        XCTAssertEqual(DistanceUnits.short(miles: 1, miles: false), "1.61 km")
        XCTAssertEqual(DistanceUnits.short(miles: 0.05, miles: false), "80 m")
        XCTAssertTrue(DistanceUnits.usesMiles(Locale(identifier: "en_US")))
        XCTAssertFalse(DistanceUnits.usesMiles(Locale(identifier: "en_AU")))
        XCTAssertNil(ContactFormat.validateOptional(email: "", phone: "", zip: ""))
        XCTAssertEqual(ContactFormat.validateOptional(email: "bad", phone: "", zip: "")?.field, .email)
        XCTAssertEqual(ContactFormat.validateOptional(email: "", phone: "(555) 55", zip: "")?.message, ContactFormat.invalidPhoneMessage)
        XCTAssertEqual(ContactFormat.validateOptional(email: "", phone: "", zip: "1")?.message, ContactFormat.invalidZipMessage)
    }

    func testProfileUpdateEncodesOnlySetKeys() throws {
        let u = UserProfileUpdate(campusId: .set("main"), phoneNumber: .clear)
        let obj = try JSONSerialization.jsonObject(with: JSONEncoder().encode(u)) as! [String: Any]
        XCTAssertEqual(obj.count, 2)
        XCTAssertEqual(obj["campusId"] as? String, "main")
        XCTAssertTrue(obj["phoneNumber"] is NSNull)
        XCTAssertEqual(UserProfileUpdate.Field.from("  "), .clear)
        XCTAssertEqual(UserProfileUpdate.Field.from(" Jane "), .set("Jane"))
    }
}

final class MapGeometryTests: XCTestCase {
    func testFittedMapRectLeaves40PointPaddingAndMatchesAspect() throws {
        let pts: [(lat: Double, lng: Double)] = [(39.30, -94.66), (39.31, -94.65), (39.305, -94.655)]
        let size = CGSize(width: 400, height: 250)
        let rect = try XCTUnwrap(MapGeometry.fittedMapRect(pts, size: size))
        XCTAssertEqual(rect.size.width / rect.size.height, 400.0 / 250.0, accuracy: 1e-9)
        let a = MKMapPoint(CLLocationCoordinate2D(latitude: 39.30, longitude: -94.66))
        let b = MKMapPoint(CLLocationCoordinate2D(latitude: 39.31, longitude: -94.65))
        let perPoint = rect.size.width / 400
        // Route box sits inside the rect with at least 40 pt each side, exactly 40 on the tight axis.
        let left = (min(a.x, b.x) - rect.minX) / perPoint
        let top = (min(a.y, b.y) - rect.minY) / perPoint
        XCTAssertGreaterThanOrEqual(left, 40 - 1e-6)
        XCTAssertGreaterThanOrEqual(top, 40 - 1e-6)
        XCTAssertEqual(min(left, top), 40, accuracy: 1e-6)
        XCTAssertNil(MapGeometry.fittedMapRect([(lat: Double, lng: Double)](), size: size))
        XCTAssertNotNil(MapGeometry.fittedMapRect([(lat: 39.3, lng: -94.6)], size: size))
    }

    let campus = CLLocationCoordinate2D(latitude: 39.3187, longitude: -94.6819)

    func testFallback() {
        XCTAssertEqual(MapGeometry.regionForRoute([(Double, Double)](), fallback: campus),
                       MapRegionSpec(latitude: campus.latitude, longitude: campus.longitude, latitudeDelta: 0.004, longitudeDelta: 0.004))
        XCTAssertEqual(MapGeometry.regionForRoute([(lat: Double.nan, lng: 1)], fallback: campus).latitude, campus.latitude)
    }

    func testFramesRoute() {
        let r = MapGeometry.regionForRoute([(lat: 39.3, lng: -94.7), (lat: 39.32, lng: -94.66)], fallback: campus)
        XCTAssertEqual(r.latitude, 39.31, accuracy: 1e-6)
        XCTAssertEqual(r.longitude, -94.68, accuracy: 1e-6)
        XCTAssertGreaterThan(r.latitudeDelta, 0.02)
        XCTAssertGreaterThan(r.longitudeDelta, 0.04)
        XCTAssertEqual(MapGeometry.regionForRoute([(lat: 39.3, lng: -94.7)], fallback: campus).latitudeDelta, MapGeometry.minRegionDelta)
    }

    func testSplitSegments() {
        let pts = (0..<5).map { (lat: Double($0), lng: Double($0)) }
        XCTAssertEqual(MapGeometry.splitRouteSegments(pts, segmentBreaks: [2, 2, 4]).map(\.count), [2, 2, 1])
    }

    func testProcessCellsCullsSortsAndScales() {
        // Around the configured map center, so .defaultRegion contains them.
        let center = ChurchConfig.defaultCenter
        let inside = HexGrid.cellId(lat: center.latitude, lng: center.longitude)
        let near = HexGrid.cellId(lat: center.latitude + 0.003, lng: center.longitude)
        let far = HexGrid.cellId(lat: center.latitude + 1.2, lng: center.longitude)
        let cells = [CoverageCell(h3Index: near, walkCount: 1), CoverageCell(h3Index: inside, walkCount: 9),
                     CoverageCell(h3Index: far, walkCount: 50), CoverageCell(h3Index: "bad", walkCount: 3)]
        let out = MapGeometry.processCells(cells, region: .defaultRegion)
        XCTAssertEqual(out.map(\.id), [inside, near])
        XCTAssertEqual(out[0].alpha, 0.8, accuracy: 1e-9)
        XCTAssertEqual(out[1].alpha, max(0.1, log10(2) / log10(10)), accuracy: 1e-9)
        XCTAssertEqual(out[0].coordinates.count, 6)
        XCTAssertTrue(MapGeometry.processCells([], region: .defaultRegion).isEmpty)
    }

    func testProcessCellsCapsAt300() {
        var cells: [CoverageCell] = []
        let base = HexGrid.parse(HexGrid.cellId(lat: 39.3322, lng: -94.6557))!
        for q in 0..<20 { for r in 0..<20 { cells.append(CoverageCell(h3Index: "h2_\(base.q + q)_\(base.r + r)", walkCount: q + r)) } }
        let out = MapGeometry.processCells(cells, region: MapRegionSpec(latitude: 39.4, longitude: -94.6, latitudeDelta: 1, longitudeDelta: 1))
        XCTAssertEqual(out.count, 300)
        XCTAssertEqual(out.first?.walkCount, 38)
    }

    func testCampusCoordinatesComeFromChurchConfig() {
        XCTAssertEqual(CampusCoordinates.all.count, ChurchConfig.campuses.filter { $0.coordinate != nil }.count)
        for campus in ChurchConfig.campuses {
            XCTAssertEqual(CampusCoordinates.coordinate(for: campus.id)?.latitude, campus.coordinate?.latitude, campus.id)
            XCTAssertEqual(CampusCoordinates.coordinate(for: campus.id)?.longitude, campus.coordinate?.longitude, campus.id)
        }
        XCTAssertNil(CampusCoordinates.coordinate(for: "unassigned"))
        XCTAssertNil(CampusCoordinates.coordinate(for: nil))
        XCTAssertNil(CampusCoordinates.coordinate(for: ""))
        XCTAssertEqual(CampusCoordinates.defaultCenter.latitude, ChurchConfig.defaultCenter.latitude)
        XCTAssertEqual(MapRegionSpec.defaultRegion.longitude, ChurchConfig.defaultCenter.longitude)
    }
}

final class WalkFormatTests: XCTestCase {
    var cal: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "America/New_York")!
        c.locale = Locale(identifier: "en_US")
        return c
    }()

    func local(_ y: Int, _ m: Int, _ d: Int, _ h: Int = 0, _ min: Int = 0) -> Date {
        cal.date(from: DateComponents(year: y, month: m, day: d, hour: h, minute: min))!
    }

    func testDateOnlyIsLocalDay() {
        let d = WalkFormat.parseWalkDate("2026-10-08", calendar: cal)!
        let c = cal.dateComponents([.year, .month, .day], from: d)
        XCTAssertEqual([c.year, c.month, c.day], [2026, 10, 8])
    }

    func testRelative() {
        let now = local(2026, 10, 8, 21, 30)
        XCTAssertEqual(WalkFormat.formatRelativeDate("2026-10-08", now: now, calendar: cal), "Today")
        XCTAssertEqual(WalkFormat.formatRelativeDate("2026-10-07", now: now, calendar: cal), "Yesterday")
        XCTAssertEqual(WalkFormat.formatRelativeDate(nil, calendar: cal), "")
        XCTAssertEqual(WalkFormat.formatRelativeDate("not a date", calendar: cal), "")
        XCTAssertFalse(WalkFormat.formatRelativeDate("2026-09-01", now: now, calendar: cal).isEmpty)
        // Community feed: 12:00Z on the Eastern date.
        XCTAssertEqual(WalkFormat.formatCommunityDate("2026-10-08T12:00:00.000Z", now: now, calendar: cal), "Today")
    }

    func testDurations() {
        XCTAssertNil(WalkFormat.formatDurationBetween("2026-10-08", "2026-10-08T15:00:00Z"))
        XCTAssertNil(WalkFormat.formatDurationBetween("2026-10-08T15:00:00Z", nil))
        XCTAssertNil(WalkFormat.formatDurationBetween("2026-10-08T15:00:00Z", "2026-10-08T14:00:00Z"))
        XCTAssertEqual(WalkFormat.formatDurationBetween("2026-10-08T15:00:00Z", "2026-10-08T15:25:00Z"), "25m")
        XCTAssertEqual(WalkFormat.formatDurationBetween("2026-10-08T15:00:00.000Z", "2026-10-08T16:05:00.000Z"), "1h 5m")
    }

    func testCellCount() {
        XCTAssertNil(WalkFormat.displayCellCount(nil))
        XCTAssertNil(WalkFormat.displayCellCount(-1))
        XCTAssertEqual(WalkFormat.displayCellCount(4), 4)
    }

    func testStartTime() {
        let now = local(2026, 10, 8, 18)
        let today = WalkFormat.formatWalkStartTime(local(2026, 10, 8, 15, 42).timeIntervalSince1970 * 1000, now: now, calendar: cal)
        XCTAssertTrue(today.contains("3:42"), today)
        let earlier = WalkFormat.formatWalkStartTime(local(2026, 10, 6, 15, 42).timeIntervalSince1970 * 1000, now: now, calendar: cal)
        XCTAssertTrue(earlier.contains("3:42"))
        XCTAssertNotEqual(earlier, today)
        XCTAssertEqual(WalkFormat.formatWalkStartTime(nil, now: now, calendar: cal), "earlier")
    }

    func testISOAndElapsed() {
        XCTAssertEqual(WalkFormat.isoString(epochMs: 0), "1970-01-01T00:00:00.000Z")
        let ms = WalkFormat.epochMs(fromISO: "2026-10-08T14:03:12.000Z")!
        XCTAssertEqual(WalkFormat.isoString(epochMs: ms), "2026-10-08T14:03:12.000Z")
        XCTAssertEqual(WalkFormat.isoString(epochMs: ms + 456.9), "2026-10-08T14:03:12.456Z")
        XCTAssertEqual(WalkFormat.formatElapsed(65_000), "1:05")
        XCTAssertEqual(WalkFormat.formatElapsed(3_723_000), "1:02:03")
        XCTAssertEqual(JSNumber.string(1791468192000), "1791468192000")
        XCTAssertEqual(JSNumber.string(39.31872), "39.31872")
    }
}

final class ContentLibraryTests: XCTestCase {
    func testBundledContent() {
        XCTAssertFalse(ContentLibrary.prompts.isEmpty)
        XCTAssertFalse(ContentLibrary.promptThemes.isEmpty)
        XCTAssertTrue(ContentLibrary.prompts.allSatisfy { ContentLibrary.promptThemes.contains($0.theme) })
        XCTAssertFalse(ContentLibrary.passages.isEmpty)
        XCTAssertTrue(ContentLibrary.passages.allSatisfy { ContentLibrary.passageText(for: $0.id) != nil })
        XCTAssertEqual(ContentLibrary.passageTranslation, ChurchConfig.Scripture.translation)
        XCTAssertEqual(ContentLibrary.passageNotice, ChurchConfig.Scripture.notice)
        XCTAssertEqual(ContentLibrary.prompts(themes: []).count, ContentLibrary.prompts.count)
        let theme = ContentLibrary.prompts[0].theme
        XCTAssertTrue(ContentLibrary.prompts(themes: [theme]).allSatisfy { $0.theme == theme })
        let p = ContentLibrary.prompts[0]
        XCTAssertTrue(p.speechText.hasPrefix("\(p.title). \(p.body)"))
    }

    func testGuideLoadsFromBundledJSON() {
        let guide = ContentLibrary.guide
        XCTAssertNotEqual(guide, PrayerGuide.fallback, "guide.json is missing from the bundle or doesn't decode")
        XCTAssertFalse(guide.title.isEmpty)
        XCTAssertFalse(guide.verse.isEmpty)
        XCTAssertFalse(guide.walks.isEmpty)
    }
}

/// Read-aloud is optional: the template ships no recordings. These tests
/// cover the no-recording path; playback itself needs a real .m4a.
@MainActor
final class SpeechServiceTests: XCTestCase {
    func testRecordingFileNames() {
        XCTAssertEqual(SpeechService.recordingFileName(kind: .prompt, id: "salvation"), "prompt-salvation.m4a")
        XCTAssertEqual(SpeechService.recordingFileName(kind: .passage, id: "ps23"), "passage-ps23.m4a")
    }

    func testHasRecordingIsFalseWithoutAFile() {
        let s = SpeechService()
        s.bundle = Bundle(for: SpeechServiceTests.self)
        let p = ContentLibrary.prompts[0]
        XCTAssertFalse(s.hasRecording(prompt: p))
        XCTAssertFalse(s.hasRecording(passageId: ContentLibrary.passages[0].id))
        s.toggle(prompt: p)
        XCTAssertFalse(s.isSpeaking)
        s.stop()
        XCTAssertFalse(s.isSpeaking)
    }

    func testPlaysNothingWithoutARecording() {
        let s = SpeechService()
        // The test bundle has no recordings.
        s.bundle = Bundle(for: SpeechServiceTests.self)
        let p = ContentLibrary.prompts[0]
        XCTAssertNil(s.recordingURL(kind: .prompt, id: p.id))
        s.speak(prompt: p)
        XCTAssertFalse(s.isSpeaking)
        XCTAssertNil(s.speakingId)
    }
}

final class MapHotspotsTests: XCTestCase {
    let wideRegion = MapRegionSpec(latitude: 39.3322, longitude: -94.6557, latitudeDelta: 0.5, longitudeDelta: 0.5)

    func testSwitchesOnlyWhenZoomedOut() {
        XCTAssertFalse(MapHotspots.shouldUse(.defaultRegion))
        XCTAssertTrue(MapHotspots.shouldUse(wideRegion))
    }

    func testZoomShrinksAsMapWidens() {
        XCTAssertGreaterThan(MapHotspots.zoom(longitudeDelta: 0.5, screenWidth: 390),
                             MapHotspots.zoom(longitudeDelta: 5, screenWidth: 390))
        XCTAssertGreaterThanOrEqual(MapHotspots.zoom(longitudeDelta: 360, screenWidth: 390), 0)
        XCTAssertLessThanOrEqual(MapHotspots.zoom(longitudeDelta: 1e-9, screenWidth: 390), 20)
    }

    func testGroupsNeighborsAndSumsWalks() {
        let a = HexGrid.cellId(lat: 39.332, lng: -94.655)
        let b = HexGrid.cellId(lat: 39.335, lng: -94.652)
        XCTAssertNotEqual(a, b)
        let wide = MapRegionSpec(latitude: 39.3322, longitude: -94.6557, latitudeDelta: 20, longitudeDelta: 20)
        let hs = MapHotspots.build([CoverageCell(h3Index: a, walkCount: 2), CoverageCell(h3Index: b, walkCount: 3)],
                                   region: wide, screenWidth: 390)
        XCTAssertEqual(hs.count, 1)
        XCTAssertEqual(hs[0].weight, 5)
        XCTAssertEqual(hs[0].cellCount, 2)
        XCTAssertEqual(hs[0].intensity, 1, accuracy: 1e-9)
        XCTAssertLessThan(hs[0].coreRadius, hs[0].radius)
    }

    func testFarApartStaySeparateStrongestFirst() {
        let city = HexGrid.cellId(lat: 39.33, lng: -94.65)
        let suburb = HexGrid.cellId(lat: 39.29, lng: -94.39)
        let r = MapRegionSpec(latitude: 39.31, longitude: -94.52, latitudeDelta: 0.5, longitudeDelta: 0.5)
        let hs = MapHotspots.build([CoverageCell(h3Index: city, walkCount: 1), CoverageCell(h3Index: suburb, walkCount: 9)],
                                   region: r, screenWidth: 390)
        XCTAssertEqual(hs.count, 2)
        XCTAssertEqual(hs[0].weight, 9)
        XCTAssertLessThan(hs[1].intensity, 1)
    }

    func testDropsOffscreenAndBadIds() {
        let london = HexGrid.cellId(lat: 51.5, lng: -0.12)
        XCTAssertTrue(MapHotspots.build([CoverageCell(h3Index: london, walkCount: 1),
                                         CoverageCell(h3Index: "nope", walkCount: 1)],
                                        region: wideRegion, screenWidth: 390).isEmpty)
        XCTAssertTrue(MapHotspots.build([], region: wideRegion, screenWidth: 390).isEmpty)
    }

    func testCapsCount() {
        var cells: [CoverageCell] = []
        for i in 0..<60 { for j in 0..<60 {
            cells.append(CoverageCell(h3Index: HexGrid.cellId(lat: 15 + Double(i) * 0.5, lng: -95 + Double(j) * 0.5), walkCount: 1))
        } }
        let r = MapRegionSpec(latitude: 30, longitude: -80, latitudeDelta: 40, longitudeDelta: 40)
        let hs = MapHotspots.build(cells, region: r, screenWidth: 390)
        XCTAssertLessThanOrEqual(hs.count, MapHotspots.maxHotspots)
        XCTAssertGreaterThan(hs.count, 100)
    }
}

/// Port of lib/profile-policy and lib/__tests__/age-gate.test.ts.
final class AgePolicyTests: XCTestCase {
    private let today = AgePolicy.CalendarDate(year: 2026, month: 12, day: 10)

    func testAgesMatchServer() {
        XCTAssertEqual(AgePolicy.minimumProfileAge, 13)
        XCTAssertEqual(AgePolicy.hostMinimumAge, 18)
    }

    func testFormatsInputWhileTyping() {
        XCTAssertEqual(AgePolicy.formatInput("0"), "0")
        XCTAssertEqual(AgePolicy.formatInput("031"), "03/1")
        XCTAssertEqual(AgePolicy.formatInput("03152"), "03/15/2")
        XCTAssertEqual(AgePolicy.formatInput("0315199012"), "03/15/1990")
        XCTAssertEqual(AgePolicy.formatInput("03/15/1990"), "03/15/1990")
    }

    func testMinimumAgeBoundary() {
        XCTAssertEqual(AgePolicy.check("12/10/2013", today: today), .ok(iso: "2013-12-10"))
        XCTAssertEqual(AgePolicy.check("12/11/2013", today: today), .underage)
    }

    func testRejectsBadDates() {
        XCTAssertEqual(AgePolicy.check("", today: today), .empty)
        for bad in ["02/30/1990", "13/01/1990", "3/15/1990", "01/01/2027", "12/31/1899"] {
            XCTAssertEqual(AgePolicy.check(bad, today: today), .invalid, bad)
        }
    }

    func testLeapDays() {
        XCTAssertNotNil(AgePolicy.makeDate(year: 2012, month: 2, day: 29))
        XCTAssertNil(AgePolicy.makeDate(year: 2013, month: 2, day: 29))
        let leap = AgePolicy.CalendarDate(year: 2012, month: 2, day: 29)
        XCTAssertEqual(AgePolicy.age(birth: leap, today: .init(year: 2025, month: 2, day: 28)), 12)
        XCTAssertEqual(AgePolicy.age(birth: leap, today: .init(year: 2025, month: 3, day: 1)), 13)
    }

    func testUpdateSendsBirthDateOnlyWhenSet() throws {
        let without = try JSONSerialization.jsonObject(with: JSONEncoder().encode(UserProfileUpdate(name: .set("A")))) as? [String: Any]
        XCTAssertNil(without?["birthDate"])
        let with = try JSONSerialization.jsonObject(
            with: JSONEncoder().encode(UserProfileUpdate(name: .set("A"), birthDate: "1990-03-15"))) as? [String: Any]
        XCTAssertEqual(with?["birthDate"] as? String, "1990-03-15")
    }

    func test403IsUnderage() {
        XCTAssertTrue(AgePolicy.isUnderageError(APIError.http(status: 403, serverMessage: nil, message: "")))
        XCTAssertFalse(AgePolicy.isUnderageError(APIError.http(status: 400, serverMessage: nil, message: "")))
    }
}

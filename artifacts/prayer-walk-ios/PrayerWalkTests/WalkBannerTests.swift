import XCTest
import CoreLocation
@testable import PrayerWalk

/// Walk screen banners (FEATURES 4.4, 5.3, 5.4). The simulator can't fake GPS
/// accuracy, reduced accuracy or location errors, so these paths are covered here.
@MainActor
final class WalkBannerTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_800_000_000)

    func select(gpsError: String? = nil, status: WalkLocationStatus? = nil, precise: Bool = true,
                granted: Bool = true, resumedUntil: Date? = nil) -> WalkBanner? {
        WalkBanner.select(gpsError: gpsError, status: status, hasPreciseLocation: precise,
                          permissionGranted: granted, resumedUntil: resumedUntil, now: now)
    }

    func testPriorityOrder() {
        let weak = WalkLocationStatus(ok: false, message: WalkLocationStatus.weakGPSMessage, quality: .weak)
        let approx = WalkLocationStatus(ok: false, message: WalkLocationStatus.preciseLocationOffMessage, quality: .approximate)
        let failed = WalkLocationStatus(ok: false, message: WalkLocationStatus.failedMessage, quality: nil)
        let later = now.addingTimeInterval(3)

        XCTAssertEqual(select(gpsError: "x", status: approx, precise: false, resumedUntil: later), .gpsError("x"))
        XCTAssertEqual(select(status: failed, resumedUntil: later), .gpsError(WalkLocationStatus.failedMessage))
        XCTAssertEqual(select(status: approx, resumedUntil: later), .preciseOff)
        XCTAssertEqual(select(status: weak, resumedUntil: later), .weakGPS)
        XCTAssertEqual(select(precise: false, resumedUntil: later), .preciseOff)
        XCTAssertEqual(select(resumedUntil: later), .resumed)
        // The resumed note hides after 5 s, and with reduced accuracy only once access is granted.
        XCTAssertNil(select(resumedUntil: now.addingTimeInterval(-1)))
        XCTAssertNil(select(precise: false, granted: false))
        XCTAssertNil(select(status: WalkLocationStatus(ok: true, message: nil, quality: .good)))
    }

    func testRecorderWeakThenGoodClearsBanner() {
        let h = Harness(t0: 1_788_264_000_000)
        let recorder = WalkRecorder(store: h.store)
        h.store.startWalk()
        let fixes = (0..<3).map { i in LocationFix(latitude: 39.33, longitude: -94.65, accuracy: 80, timestamp: h.clock.t + Double(i)) }
        recorder.feed(fixes)
        XCTAssertEqual(recorder.status?.quality, .weak)
        XCTAssertEqual(select(status: recorder.status), .weakGPS)
        recorder.feed([LocationFix(latitude: 39.33, longitude: -94.65, accuracy: 5, timestamp: h.clock.t + 10)])
        XCTAssertEqual(recorder.status?.ok, true)
        XCTAssertNil(select(status: recorder.status))
        recorder.stopUpdates()
    }

    func testLocationErrorsWhileUpdating() {
        let h = Harness(t0: 1_788_264_000_000)
        let recorder = WalkRecorder(store: h.store)
        h.store.startWalk()
        recorder.startUpdates()
        // kCLErrorLocationUnknown is transient and ignored.
        recorder.locationManager(CLLocationManager(), didFailWithError: CLError(.locationUnknown))
        XCTAssertNil(recorder.status)
        recorder.locationManager(CLLocationManager(), didFailWithError: CLError(.network))
        XCTAssertEqual(recorder.status, WalkLocationStatus(ok: false, message: WalkLocationStatus.failedMessage, quality: nil))
        XCTAssertEqual(select(status: recorder.status), .gpsError(WalkLocationStatus.failedMessage))
        recorder.stopUpdates()
    }

    func testPauseClearsQualityBanner() {
        let h = Harness(t0: 1_788_264_000_000)
        let recorder = WalkRecorder(store: h.store)
        h.store.startWalk()
        recorder.feed((0..<3).map { i in LocationFix(latitude: 39.33, longitude: -94.65, accuracy: 80, timestamp: h.clock.t + Double(i)) })
        XCTAssertEqual(recorder.status?.quality, .weak)
        recorder.pause()
        XCTAssertTrue(h.store.isPaused)
        XCTAssertTrue(h.store.pausedByUser)
        XCTAssertNil(recorder.status)
    }
}

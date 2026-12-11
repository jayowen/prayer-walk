import XCTest
@testable import PrayerWalk

/// Ports of walk-store-gps, walk-store-tracking, walk-store-resume and
/// walk-store-ended tests.
@MainActor
final class WalkStoreGPSTests: XCTestCase {
    var h: Harness!
    var store: WalkStore { h.store }
    let walkStart = 1_000_000.0

    override func setUp() async throws {
        h = Harness(t0: walkStart)
    }

    func add(_ lat: Double, _ lng: Double, accuracy: Double? = nil, timestamp: Double? = nil) {
        if let timestamp { h.clock.t = timestamp }
        store.addPoint(lat: lat, lng: lng, accuracy: accuracy, timestamp: timestamp)
    }

    func testAccuracyFilter() {
        store.startWalk(partySize: 1)
        add(testLat, testLng, accuracy: 35)
        XCTAssertEqual(store.routePoints.count, 1)
        add(north(testLat, 15), testLng, accuracy: 36)
        XCTAssertEqual(store.routePoints.count, 1)
        XCTAssertEqual(store.distanceMeters, 0)
    }

    func testNoAccuracyAccepted() {
        store.startWalk()
        add(testLat, testLng)
        XCTAssertEqual(store.routePoints.count, 1)
    }

    func testJitter() {
        store.startWalk()
        add(testLat, testLng, timestamp: walkStart)
        add(north(testLat, 5), testLng, timestamp: walkStart + 2_000)
        XCTAssertEqual(store.distanceMeters, 0)
        XCTAssertEqual(store.routePoints.count, 1)
        XCTAssertEqual(store.currentLat!, north(testLat, 5), accuracy: 1e-5)
    }

    func testSpeedFilter() {
        store.startWalk()
        add(testLat, testLng, timestamp: walkStart)
        add(north(testLat, 10), testLng, timestamp: walkStart + 1_000)
        XCTAssertEqual(store.routePoints.count, 1)
        XCTAssertEqual(store.distanceMeters, 0)
    }

    func testWalkingSpeedAccepted() {
        store.startWalk()
        add(testLat, testLng, timestamp: walkStart)
        add(north(testLat, 10), testLng, timestamp: walkStart + 5_000)
        XCTAssertEqual(store.routePoints.count, 2)
        XCTAssertGreaterThan(store.distanceMeters, 0)
    }

    func testJumpHeldAsAnchor() {
        store.startWalk()
        add(testLat, testLng, timestamp: walkStart)
        add(north(testLat, 30), testLng, timestamp: walkStart + 2_000)
        XCTAssertEqual(store.routePoints.count, 1)
        XCTAssertEqual(store.distanceMeters, 0)
        XCTAssertNotNil(store.jumpAnchor)
    }

    func testJumpConfirmed() {
        store.startWalk()
        add(testLat, testLng, timestamp: walkStart)
        let jump = north(testLat, 30)
        add(jump, testLng, timestamp: walkStart + 2_000)
        add(north(jump, 3), testLng, timestamp: walkStart + 4_000)
        XCTAssertGreaterThanOrEqual(store.routePoints.count, 3)
        XCTAssertEqual(store.segmentBreaks, [1])
        XCTAssertNil(store.jumpAnchor)
    }

    func testSpuriousJumpDropped() {
        store.startWalk()
        add(testLat, testLng, timestamp: walkStart)
        add(north(testLat, 30), testLng, timestamp: walkStart + 2_000)
        add(testLat, testLng, timestamp: walkStart + 4_000)
        XCTAssertNil(store.jumpAnchor)
        XCTAssertTrue(store.segmentBreaks.isEmpty)
    }

    func testGuards() {
        add(testLat, testLng)
        XCTAssertTrue(store.routePoints.isEmpty)
        store.startWalk()
        add(testLat, testLng)
        store.pauseWalk()
        add(north(testLat, 10), testLng)
        XCTAssertEqual(store.routePoints.count, 1)
    }

    func testBuildPayload() {
        store.startWalk()
        add(testLat, testLng)
        store.endWalk()
        let p = store.buildPayload(reflection: "test", campusId: "campus-1")
        XCTAssertFalse(p.clientWalkId.isEmpty)
        XCTAssertEqual(p.partySize, 1)
        XCTAssertEqual(p.reflection, "test")
        XCTAssertEqual(p.campusId, "campus-1")
        XCTAssertGreaterThanOrEqual(p.distanceMiles, 0)
        XCTAssertNil(p.neighborhood)
        store.startWalk()
        store.endWalk()
        XCTAssertNil(store.buildPayload(reflection: nil).reflection)
    }
}

@MainActor
final class WalkStoreTrackingTests: XCTestCase {
    var h: Harness!
    var store: WalkStore { h.store }
    let t0 = Date(timeIntervalSince1970: 1_790_000_000).timeIntervalSince1970 * 1000

    override func setUp() async throws {
        h = Harness(t0: t0)
        store.startWalk(partySize: 1)
    }

    /// A fix taken `atMs` after t0, arriving `lagMs` later.
    func fix(_ meters: Double, _ atMs: Double, accuracy: Double? = nil, lagMs: Double = 0) {
        h.clock.t = t0 + atMs + lagMs
        store.addPoint(lat: north(testLat, meters), lng: testLng, accuracy: accuracy, timestamp: t0 + atMs)
    }

    func testSparseFixCreditedAsWalking() {
        fix(0, 0)
        fix(40, 20_000)
        XCTAssertEqual(store.routePoints.count, 2)
        XCTAssertNil(store.jumpAnchor)
        XCTAssertGreaterThan(store.distanceMeters, 39)
        XCTAssertTrue(store.segmentBreaks.isEmpty)
    }

    func testFastFixIsAnchor() {
        fix(0, 0)
        fix(40, 2_000)
        XCTAssertEqual(store.routePoints.count, 1)
        XCTAssertNotNil(store.jumpAnchor)
        XCTAssertEqual(store.distanceMeters, 0)
    }

    func testLongGapIsAnchor() {
        fix(0, 0)
        let gap = WalkStore.sparseFixMaxGapMs + 30_000
        fix(Geo.maxWalkSpeedMps * (gap / 1000) * 0.5, gap)
        XCTAssertNotNil(store.jumpAnchor)
        XCTAssertEqual(store.routePoints.count, 1)
    }

    func testBlueDotFollowsAnchor() {
        fix(0, 0)
        fix(40, 2_000)
        XCTAssertEqual(store.currentLat!, north(testLat, 40), accuracy: 1e-6)
        fix(80, 3_000)
        XCTAssertNotNil(store.jumpAnchor)
        XCTAssertEqual(store.currentLat!, north(testLat, 80), accuracy: 1e-6)
    }

    func testCachedFixBeforeStartIgnored() {
        h.clock.t = t0 + 1_000
        store.addPoint(lat: testLat, lng: testLng, accuracy: 5, timestamp: t0 - 1)
        XCTAssertTrue(store.routePoints.isEmpty)
    }

    func testFixBeforeResumeIgnored() {
        fix(0, 0)
        h.clock.t = t0 + 60_000
        store.pauseWalk()
        h.clock.t = t0 + 120_000
        store.resumeWalk()
        store.addPoint(lat: north(testLat, 20), lng: testLng, accuracy: 5, timestamp: t0 + 119_000)
        XCTAssertEqual(store.routePoints.count, 1)
    }

    func testLateFixKept() {
        fix(0, 0)
        fix(15, 10_000, lagMs: 45_000)
        XCTAssertEqual(store.routePoints.count, 2)
        XCTAssertEqual(store.distanceMeters, 15, accuracy: 0.5)
    }

    func testLateBatchCreditedAsWalking() {
        fix(0, 0)
        // 20 fixes, 15 m apart, every 10 s (1.5 m/s), handed over at once
        // 45 s after the last one was taken, newest first.
        h.clock.t = t0 + 200_000 + 45_000
        let batch = (1...20).map { i in
            LocationFix(latitude: north(testLat, Double(i) * 15), longitude: testLng,
                        accuracy: 5, timestamp: t0 + Double(i) * 10_000)
        }.reversed()
        LocationFix.applyBatch(Array(batch)) { lat, lng, acc, ts in
            store.addPoint(lat: lat, lng: lng, accuracy: acc, timestamp: ts)
        }
        XCTAssertEqual(store.routePoints.count, 21)
        XCTAssertNil(store.jumpAnchor)
        XCTAssertTrue(store.segmentBreaks.isEmpty)
        XCTAssertEqual(store.distanceMeters, 300, accuracy: 1)
    }

    func testLateFixBeforeStartStillIgnored() {
        h.clock.t = t0 + 45_000
        LocationFix.applyBatch([LocationFix(latitude: testLat, longitude: testLng, accuracy: 5, timestamp: t0 - 5_000)]) { lat, lng, acc, ts in
            store.addPoint(lat: lat, lng: lng, accuracy: acc, timestamp: ts)
        }
        XCTAssertTrue(store.routePoints.isEmpty)
    }

    func testOutOfOrderIgnored() {
        fix(0, 5_000)
        h.clock.t = t0 + 6_000
        store.addPoint(lat: north(testLat, 15), lng: testLng, accuracy: 5, timestamp: t0 + 4_000)
        XCTAssertEqual(store.routePoints.count, 1)
    }

    func testStationaryDrift() {
        fix(0, 0, accuracy: 20)
        fix(15, 10_000, accuracy: 5)
        XCTAssertEqual(store.routePoints.count, 1)
        XCTAssertEqual(store.distanceMeters, 0)
    }

    func testDriftInsideNewAccuracy() {
        fix(0, 0, accuracy: 5)
        fix(12, 10_000, accuracy: 15)
        XCTAssertEqual(store.routePoints.count, 1)
    }

    func testMovementBeyondBothRadii() {
        fix(0, 0, accuracy: 5)
        fix(12, 10_000, accuracy: 10)
        XCTAssertEqual(store.routePoints.count, 2)
    }

    func testPauseResumeSingleBreak() {
        fix(0, 0)
        fix(10, 5_000)
        store.pauseWalk()
        store.resumeWalk()
        store.markSegmentBreak()
        XCTAssertEqual(store.segmentBreaks, [2])
    }

    func testNoBreakAtZero() {
        store.pauseWalk()
        store.resumeWalk()
        XCTAssertEqual(store.segmentBreaks, [])
    }

    func testRecoveryCreditsUpToLastFix() {
        var s = PersistedWalkState()
        s.isTracking = true
        s.activeMsBase = 60_000
        s.lastResumeAt = t0
        s.lastFixAt = t0 + 150_000
        s.routePoints = [RoutePoint(lat: testLat, lng: testLng, timestamp: t0 + 120_000)]
        XCTAssertEqual(WalkStore.recoverInterruptedWalk(s),
                       .init(isPaused: true, pausedByUser: false, activeMsBase: 210_000, lastResumeAt: nil, wasInterrupted: true))
    }

    func testRecoveryKeepsUserPause() {
        var s = PersistedWalkState()
        s.isTracking = true
        s.isPaused = true
        s.pausedByUser = true
        s.activeMsBase = 90_000
        s.lastFixAt = t0
        let r = WalkStore.recoverInterruptedWalk(s)
        XCTAssertTrue(r.isPaused)
        XCTAssertFalse(r.wasInterrupted)
        XCTAssertEqual(r.activeMsBase, 90_000)
    }

    func testPersistsAndRecoversOnRelaunch() throws {
        fix(0, 0)
        fix(10, 30_000)
        try store.flushStorage()
        let persisted = h.files.json(WalkPersistence.walkKey)!["state"] as! [String: Any]
        XCTAssertEqual(persisted["lastResumeAt"] as? Double, t0)
        XCTAssertEqual(persisted["pausedByUser"] as? Bool, false)

        h.clock.t = t0 + 3 * 60 * 60_000
        let relaunched = h.relaunch()
        XCTAssertTrue(relaunched.store.isPaused)
        XCTAssertTrue(relaunched.store.wasInterrupted)
        XCTAssertEqual(relaunched.store.activeMsBase, 30_000)
        XCTAssertEqual(relaunched.store.routePoints.count, 2)
    }

    func testEveryAcceptedPointIsOnDiskWithoutFlush() {
        fix(0, 0)
        fix(10, 5_000)
        let persisted = h.files.json(WalkPersistence.walkKey)!["state"] as! [String: Any]
        XCTAssertEqual((persisted["routePoints"] as? [Any])?.count, 2)
    }

    func testUserPauseSurvivesRelaunch() throws {
        fix(0, 0)
        h.clock.t = t0 + 45_000
        store.pauseWalk()
        try store.flushStorage()
        h.clock.t = t0 + 60 * 60_000
        let r = h.relaunch().store
        XCTAssertTrue(r.isPaused)
        XCTAssertTrue(r.pausedByUser)
        XCTAssertFalse(r.wasInterrupted)
        XCTAssertEqual(r.activeMsBase, 45_000)
    }

    func testAutomaticPause() {
        fix(0, 0)
        store.pauseWalk(byUser: false)
        XCTAssertFalse(store.pausedByUser)
    }

    func testZeroPointWalks() {
        store.endWalk()
        XCTAssertFalse(store.canSaveWalk)
        store.startWalk()
        fix(0, 0)
        store.endWalk()
        XCTAssertTrue(store.canSaveWalk)
    }

    func testRecordingObserverFires() {
        var events: [Bool] = []
        store.addRecordingObserver { events.append($0) }
        store.pauseWalk()
        store.resumeWalk()
        store.endWalk()
        XCTAssertEqual(events, [false, true, false])
    }

    func testActiveTime() {
        h.clock.t = t0 + 60_000
        XCTAssertEqual(store.activeMs(), 60_000)
        store.pauseWalk()
        h.clock.t = t0 + 120_000
        XCTAssertEqual(store.activeMs(), 60_000)
        store.resumeWalk()
        h.clock.t = t0 + 130_000
        XCTAssertEqual(store.activeMs(), 70_000)
        store.endWalk()
        XCTAssertEqual(store.summary().activeMs, 70_000)
    }
}

@MainActor
final class WalkStoreResumeTests: XCTestCase {
    var h: Harness!
    var store: WalkStore { h.store }

    override func setUp() async throws {
        h = Harness()
        let now = h.clock.t
        store.setState { s in
            s.isTracking = true
            s.isPaused = true
            s.wasInterrupted = true
            s.lastResumeAt = nil
            s.routePoints = [RoutePoint(lat: testLat, lng: testLng, timestamp: now - 30_000)]
            s.startedAt = now - 600_000
            s.activeMsBase = 300_000
        }
    }

    func testDroppedWhileInterrupted() {
        store.addPoint(lat: testLat, lng: testLng)
        XCTAssertEqual(store.routePoints.count, 1)
    }

    func testResumeSequence() {
        store.clearInterrupted()
        store.resumeWalk()
        store.markSegmentBreak()
        XCTAssertFalse(store.wasInterrupted)
        XCTAssertFalse(store.isPaused)
        XCTAssertNotNil(store.lastResumeAt)
        XCTAssertFalse(store.segmentBreaks.isEmpty)
        store.addPoint(lat: north(testLat, 15), lng: testLng)
        XCTAssertEqual(store.routePoints.count, 2)
        XCTAssertGreaterThan(store.distanceMeters, 0)
    }

    func testActiveBaseKept() {
        store.clearInterrupted()
        store.resumeWalk()
        XCTAssertEqual(store.activeMsBase, 300_000)
        XCTAssertGreaterThan(store.lastResumeAt ?? 0, 0)
    }

    func testRecorderResumeInterruptedFlowWithoutCoreLocation() {
        // WalkRecorder.feed drives the same addPoint path.
        let recorder = WalkRecorder(store: store)
        store.clearInterrupted()
        store.resumeWalk()
        store.markSegmentBreak()
        recorder.feed([LocationFix(latitude: north(testLat, 15), longitude: testLng, accuracy: 5, timestamp: h.clock.t)])
        XCTAssertEqual(store.routePoints.count, 2)
        XCTAssertEqual(recorder.status, WalkLocationStatus(ok: true, message: nil, quality: .good))
        recorder.feed((0..<5).map { i in LocationFix(latitude: testLat, longitude: testLng, accuracy: 1500, timestamp: h.clock.t + Double(i)) })
        XCTAssertEqual(recorder.status?.quality, .approximate)
        XCTAssertEqual(recorder.status?.message, WalkLocationStatus.preciseLocationOffMessage)
        recorder.stopUpdates()
    }
}

@MainActor
final class WalkStoreEndedTests: XCTestCase {
    var h: Harness!
    var store: WalkStore { h.store }
    let t0 = Date(timeIntervalSince1970: 1_788_264_000).timeIntervalSince1970 * 1000 // 2026-09-01T12:00Z

    override func setUp() async throws {
        h = Harness(t0: t0)
    }

    func walkWithOnePoint() {
        store.startWalk(partySize: 2)
        store.addPoint(lat: testLat, lng: testLng, accuracy: 5, timestamp: h.clock.t)
    }

    func testEndedAtRecordedAtEnd() {
        walkWithOnePoint()
        h.clock.t = t0 + 20 * 60_000
        store.endWalk()
        XCTAssertEqual(store.endedAt, t0 + 20 * 60_000)
        h.clock.t = t0 + 30 * 60_000
        let p = store.buildPayload()
        XCTAssertEqual(p.startedAt, WalkFormat.isoString(epochMs: t0))
        XCTAssertEqual(p.endedAt, WalkFormat.isoString(epochMs: t0 + 20 * 60_000))
        XCTAssertEqual(p.partySize, 2)
    }

    func testExplicitEndClamped() {
        walkWithOnePoint()
        h.clock.t = t0 + 60_000
        store.endWalk(at: t0 - 5_000)
        XCTAssertEqual(store.endedAt, t0)
        store.startWalk()
        store.endWalk(at: h.clock.t + 3 * 60 * 60_000)
        XCTAssertEqual(store.endedAt, t0 + 60_000)
    }

    func testClampedIfClockMovedBack() {
        walkWithOnePoint()
        h.clock.t = t0 + 10 * 60_000
        store.endWalk()
        h.clock.t = t0 + 5 * 60_000
        let ended = WalkFormat.epochMs(fromISO: store.buildPayload().endedAt)!
        XCTAssertLessThanOrEqual(ended, h.clock.t)
        XCTAssertGreaterThanOrEqual(ended, t0)
    }

    func testOlderBuildFallsBackToLastFix() {
        store.setState { s in
            s.isTracking = false
            s.startedAt = t0 - 30 * 60_000
            s.endedAt = nil
            s.routePoints = [RoutePoint(lat: testLat, lng: testLng, timestamp: t0 - 30 * 60_000),
                             RoutePoint(lat: testLat, lng: testLng, timestamp: t0 - 12 * 60_000)]
        }
        XCTAssertEqual(store.resolveEndedAt(), t0 - 12 * 60_000)
    }

    func testClearedByStartAndReset() {
        walkWithOnePoint()
        store.endWalk()
        store.startWalk()
        XCTAssertNil(store.endedAt)
        store.endWalk()
        store.reset()
        XCTAssertNil(store.endedAt)
    }

    func testUnsavedEndedWalkDetection() throws {
        walkWithOnePoint()
        XCTAssertFalse(store.hasUnsavedEndedWalk)
        store.endWalk()
        XCTAssertTrue(store.hasUnsavedEndedWalk)
        let p = store.buildPayload()
        XCTAssertEqual(p.clientWalkId, store.walkId)
        try store.enqueueWalk(p)
        XCTAssertFalse(store.hasUnsavedEndedWalk)
    }

    func testEmptyEndedWalkIgnored() {
        store.startWalk()
        store.endWalk()
        XCTAssertFalse(store.hasUnsavedEndedWalk)
    }

    func testStableClientWalkId() {
        walkWithOnePoint()
        store.endWalk()
        XCTAssertEqual(store.buildPayload().clientWalkId, store.buildPayload().clientWalkId)
    }

    func testPersistsEndedFields() throws {
        walkWithOnePoint()
        store.endWalk()
        try store.flushStorage()
        let s = h.files.json(WalkPersistence.walkKey)!["state"] as! [String: Any]
        XCTAssertEqual(s["endedAt"] as? Double, t0)
        XCTAssertEqual(s["walkId"] as? String, store.walkId)
        XCTAssertEqual(s["walkSaved"] as? Bool, false)
    }

    func interrupted(lastFixAgoMs: Double) {
        let now = h.clock.t
        store.setState { s in
            s.isTracking = true
            s.isPaused = true
            s.wasInterrupted = true
            s.lastResumeAt = nil
            s.startedAt = now - lastFixAgoMs - 10 * 60_000
            s.routePoints = [RoutePoint(lat: testLat, lng: testLng, timestamp: now - lastFixAgoMs)]
        }
    }

    func testStaleness() {
        interrupted(lastFixAgoMs: WalkStore.staleWalkMs - 60_000)
        XCTAssertFalse(store.isStaleInterruptedWalk())
        interrupted(lastFixAgoMs: WalkStore.staleWalkMs + 60_000)
        XCTAssertTrue(store.isStaleInterruptedWalk())
        store.clearInterrupted()
        XCTAssertFalse(store.isStaleInterruptedWalk())
    }

    func testEndAndReviewEndsAtLastFix() {
        interrupted(lastFixAgoMs: WalkStore.staleWalkMs + 60_000)
        let lastFix = h.clock.t - WalkStore.staleWalkMs - 60_000
        store.clearInterrupted()
        store.endWalk(at: lastFix)
        XCTAssertEqual(store.endedAt, lastFix)
        XCTAssertTrue(store.hasUnsavedEndedWalk)
    }

    func failedSave(_ status: Int) async throws -> String {
        walkWithOnePoint()
        store.endWalk()
        let p = store.buildPayload()
        try store.enqueueWalk(p)
        h.uploader.failOnce(status)
        await h.outbox.flush()
        return p.clientWalkId
    }

    func testValidationFailure() async throws {
        let id = try await failedSave(400)
        let item = h.outbox.item(id: id)
        XCTAssertEqual(item?.isPermanentFailure, true)
        XCTAssertEqual(item?.lastStatus, 400)
        XCTAssertTrue(WalkStore.isValidationFailure(item))
    }

    func testDeferNonValidationFailure() async throws {
        let id = try await failedSave(403)
        XCTAssertFalse(WalkStore.isValidationFailure(store.outbox.first))
        try store.deferOutboxItem(id: id)
        let item = h.outbox.item(id: id)
        XCTAssertEqual(item?.isPermanentFailure, false)
        XCTAssertEqual(item?.nextAttemptAt, h.clock.t + WalkStore.outboxMaxBackoffMs)
        h.clock.t += WalkStore.outboxMaxBackoffMs
        let r = await h.outbox.flush()
        XCTAssertEqual(r.uploaded, 1)
        XCTAssertTrue(store.outbox.isEmpty)
    }

    func testRemoveOutboxItem() async throws {
        let id = try await failedSave(400)
        try store.removeOutboxItem(id: id)
        XCTAssertTrue(store.outbox.isEmpty)
    }
}

@MainActor
final class WalkPayloadTests: XCTestCase {
    func testRouteJSONShape() {
        let json = WalkStore.routeJSON([RoutePoint(lat: 39.31872, lng: -94.68191, timestamp: 1791468192000, accuracy: 6.2),
                                        RoutePoint(lat: 39.3, lng: -94.6)])
        XCTAssertEqual(json, #"[{"lat":39.31872,"lng":-94.68191,"timestamp":1791468192000,"accuracy":6.2},{"lat":39.3,"lng":-94.6}]"#)
        let parsed = try! JSONSerialization.jsonObject(with: Data(json.utf8)) as! [[String: Any]]
        XCTAssertEqual(parsed.count, 2)
        XCTAssertEqual(WalkStore.routeJSON([]), "[]")
    }

    func testDecimationTo5000PlusLast() {
        let pts = (0..<12_001).map { RoutePoint(lat: 39 + Double($0) * 1e-6, lng: -94, timestamp: Double($0)) }
        let json = WalkStore.decimatedRouteJSON(pts)
        let parsed = try! JSONSerialization.jsonObject(with: Data(json.utf8)) as! [[String: Any]]
        // step = ceil(12001/5000) = 3 -> indexes 0,3,...,12000 (12000 is a multiple of 3).
        XCTAssertEqual(parsed.count, 4001)
        XCTAssertEqual(parsed.last?["timestamp"] as? Double, 12_000)
        XCTAssertLessThanOrEqual(parsed.count, 5001)
    }

    func testHalvesUntilUnderLimit() {
        let pts = (0..<5000).map { i in
            RoutePoint(lat: 39.123456789012345 + Double(i) * 1e-9, lng: -94.123456789012345, timestamp: 1_791_468_192_000.123 + Double(i), accuracy: 4.123456789012345)
        }
        let full = WalkStore.routeJSON(pts)
        XCTAssertGreaterThan(full.utf16.count, 300_000)
        let json = WalkStore.decimatedRouteJSON(pts + pts + pts + pts) // 20000 -> 5000 by step
        XCTAssertLessThanOrEqual(json.utf16.count, WalkStore.maxRouteJSONLength)
    }

    func testDistanceRoundedToFourDecimals() {
        let h = Harness()
        h.store.startWalk()
        h.store.setState { $0.distanceMeters = 1234.5678 }
        XCTAssertEqual(h.store.buildPayload().distanceMiles, 0.7671)
    }

    func testPayloadJSONMatchesContract() throws {
        let p = WalkPayload(clientWalkId: "a", routeJson: "[]", h3Cells: [], distanceMiles: 0.1, partySize: 1, campusId: nil,
                            neighborhood: nil, reflection: nil, startedAt: "s", endedAt: "e")
        let obj = try JSONSerialization.jsonObject(with: JSONEncoder().encode(p)) as! [String: Any]
        XCTAssertTrue(obj["campusId"] is NSNull)
        XCTAssertTrue(obj["reflection"] is NSNull)
        XCTAssertEqual(obj["routeJson"] as? String, "[]")
        XCTAssertEqual(Set(obj.keys), ["clientWalkId", "routeJson", "h3Cells", "distanceMiles", "partySize", "campusId", "neighborhood", "reflection", "startedAt", "endedAt"])
    }
}

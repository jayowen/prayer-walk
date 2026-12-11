import XCTest
@testable import PrayerWalk

/// Ports of outbox-retry, walk-actions and account-deletion (state) tests.
@MainActor
final class OutboxRetryTests: XCTestCase {
    var h: Harness!
    let t0 = Date(timeIntervalSince1970: 1_790_000_000).timeIntervalSince1970 * 1000

    override func setUp() async throws { h = Harness(t0: t0) }

    func failWith(_ status: Int) async throws -> OutboxItem {
        try h.store.enqueueWalk(payload("w-\(status)"))
        h.uploader.failOnce(status)
        await h.outbox.flush()
        return h.outbox.item(id: "w-\(status)")!
    }

    func testPermanentStatuses() async throws {
        for status in [400, 413, 422] {
            h = Harness(t0: t0)
            let item = try await failWith(status)
            XCTAssertEqual(item.isPermanentFailure, true)
            XCTAssertEqual(item.nextAttemptAt, WalkStore.neverRetryAt)
            try h.store.flushStorage()
            let persisted = ((h.files.json(WalkPersistence.outboxKey)!["state"] as! [String: Any])["outbox"] as! [[String: Any]])[0]
            XCTAssertEqual((persisted["nextAttemptAt"] as? NSNumber)?.doubleValue, WalkStore.neverRetryAt)
        }
    }

    func testOther4xxRetryAtMax() async throws {
        for status in [401, 403, 404, 409] {
            h = Harness(t0: t0)
            let item = try await failWith(status)
            XCTAssertEqual(item.isPermanentFailure, false)
            XCTAssertEqual(item.nextAttemptAt, t0 + WalkStore.outboxMaxBackoffMs)
        }
    }

    func testTransientExponential() async throws {
        for status in [0, 408, 429, 500, 503] {
            h = Harness(t0: t0)
            let item = try await failWith(status)
            XCTAssertEqual(item.isPermanentFailure, false, "\(status)")
            XCTAssertEqual(item.nextAttemptAt, t0 + WalkStore.outboxBaseBackoffMs, "\(status)")
        }
    }

    func testBackoffDoublesAndCaps() async throws {
        try h.store.enqueueWalk(payload("b"))
        h.uploader.failAlways(503)
        var waits: [Double] = []
        for _ in 0..<8 {
            await h.outbox.flush()
            let next = h.outbox.item(id: "b")!.nextAttemptAt
            waits.append(next - h.clock.t)
            h.clock.t = next
        }
        XCTAssertEqual(waits, [30_000, 60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000])
    }

    func testErrorWithoutStatusIsRetryable() async throws {
        try h.store.enqueueWalk(payload("net"))
        h.uploader.enqueue { _ in throw URLError(.notConnectedToInternet) }
        await h.outbox.flush()
        XCTAssertEqual(h.store.outbox[0].isPermanentFailure, false)
        XCTAssertEqual(h.store.outbox[0].lastStatus, 0)
    }

    func testWalkQueuedDuringFlightIsUploaded() async throws {
        let gate = Gate()
        h.uploader.blockOnce(gate)
        try h.store.enqueueWalk(payload("first"))
        let outbox = h.outbox
        let flush = Task { await outbox.flush() }
        await eventually { self.h.uploader.callCount == 1 }
        try h.store.enqueueWalk(payload("second"))
        let joined = Task { await outbox.flush() }
        gate.open()
        let result = await flush.value
        _ = await joined.value
        XCTAssertEqual(h.uploader.callCount, 2)
        XCTAssertEqual(result.uploaded, 2)
        XCTAssertTrue(h.store.outbox.isEmpty)
    }

    func testFailedItemNotRetriedTwiceInOneFlush() async throws {
        h.uploader.failAlways(503)
        try h.store.enqueueWalk(payload("x"))
        await h.outbox.flush()
        XCTAssertEqual(h.uploader.callCount, 1)
    }

    func testNextAttemptIgnoresPermanent() {
        let items = [
            OutboxItem(id: "a", payload: payload("a"), attempts: 1, nextAttemptAt: WalkStore.neverRetryAt, isPermanentFailure: true),
            OutboxItem(id: "b", payload: payload("b"), attempts: 1, nextAttemptAt: t0 + 5_000),
            OutboxItem(id: "c", payload: payload("c"), attempts: 1, nextAttemptAt: t0 + 2_000),
        ]
        XCTAssertEqual(WalkStore.nextOutboxAttemptAt(items), t0 + 2_000)
        XCTAssertNil(WalkStore.nextOutboxAttemptAt([]))
    }

    func testTimerDelay() {
        let item = { (at: Double) in OutboxItem(id: "\(at)", payload: payload("z"), attempts: 1, nextAttemptAt: at) }
        XCTAssertEqual(Outbox.timerDelay([item(t0 + 45_000)], now: t0), 45_000)
        XCTAssertEqual(Outbox.timerDelay([item(t0 - 5_000)], now: t0), Outbox.minTimerMs)
        XCTAssertEqual(Outbox.timerDelay([item(t0 + 3 * 60 * 60_000)], now: t0), Outbox.maxTimerMs)
        XCTAssertNil(Outbox.timerDelay([], now: t0))
    }

    func testSchedulerFlushesNowAndAgainAfterBackoff() async throws {
        try h.store.enqueueWalk(payload("later"))
        h.uploader.failOnce(503)
        h.uploader.succeedOnce()
        var slept: [Double] = []
        let clock = h.clock
        h.outbox.sleep = { ms in
            slept.append(ms)
            clock.t += ms
            await Task.yield()
        }
        h.outbox.startScheduler()
        await eventually { self.h.store.outbox.isEmpty }
        h.outbox.stopScheduler()
        XCTAssertEqual(h.uploader.callCount, 2)
        XCTAssertEqual(slept.first, WalkStore.outboxBaseBackoffMs)
    }

    func testResetBackoffOnlyAffectsNetworkFailures() async throws {
        try h.store.enqueueWalk(payload("net"))
        try h.store.enqueueWalk(payload("srv"))
        h.uploader.failOnce(0)
        h.uploader.failOnce(503)
        await h.outbox.flush()
        XCTAssertEqual(h.uploader.callCount, 2)
        await h.outbox.flush()
        XCTAssertEqual(h.uploader.callCount, 2)
        let result = await h.outbox.flush(resetBackoff: true)
        XCTAssertEqual(h.uploader.callCount, 3)
        XCTAssertEqual(result.uploaded, 1)
        XCTAssertEqual(h.store.outbox.map(\.id), ["srv"])
    }

    func testOnlyIds() async throws {
        try h.store.enqueueWalk(payload("old"))
        try h.store.enqueueWalk(payload("new"))
        await h.outbox.flush(onlyIds: ["new"])
        XCTAssertEqual(h.uploader.calls.map(\.clientWalkId), ["new"])
        XCTAssertEqual(h.store.outbox.map(\.id), ["old"])
    }

    func testRetryWithUpdatedReflection() async throws {
        try h.store.enqueueWalk(payload("mine"))
        try h.store.enqueueWalk(payload("other"))
        h.uploader.failAlways(503)
        await h.outbox.flush()
        h.uploader.reset()
        try h.store.updateOutboxReflection(id: "mine", reflection: "Edited after failure")
        await h.outbox.retry(ids: ["mine"])
        XCTAssertEqual(h.uploader.callCount, 1)
        XCTAssertEqual(h.uploader.calls[0].clientWalkId, "mine")
        XCTAssertEqual(h.uploader.calls[0].reflection, "Edited after failure")
        XCTAssertEqual(h.store.outbox.map(\.id), ["other"])
    }

    func testUploadObserverFires() async throws {
        var uploaded = 0
        h.outbox.addUploadObserver { uploaded += $0 }
        try h.store.enqueueWalk(payload("a"))
        try h.store.enqueueWalk(payload("b"))
        await h.outbox.flush()
        XCTAssertEqual(uploaded, 2)
    }

    func testEnqueueIsIdempotent() throws {
        try h.store.enqueueWalk(payload("same"))
        try h.store.enqueueWalk(payload("same"))
        XCTAssertEqual(h.store.outbox.count, 1)
    }
}

@MainActor
final class WalkActionsTests: XCTestCase {
    var h: Harness!
    let t0 = Date(timeIntervalSince1970: 1_791_471_600).timeIntervalSince1970 * 1000

    override func setUp() async throws { h = Harness(t0: t0) }

    func interruptedWalk() {
        let t0 = self.t0
        h.store.setState { s in
            s.isTracking = true
            s.isPaused = true
            s.wasInterrupted = true
            s.startedAt = t0 - 40 * 60_000
            s.lastResumeAt = nil
            s.walkId = "old-walk"
            s.walkSaved = false
            s.routePoints = [RoutePoint(lat: 39.33, lng: -94.65, timestamp: t0 - 40 * 60_000),
                             RoutePoint(lat: 39.331, lng: -94.65, timestamp: t0 - 30 * 60_000)]
            s.h3Cells = ["h2_1_1"]
            s.distanceMeters = 110
            s.reflectionDraft = "Draft words"
        }
    }

    func testEndInterruptedAtLastActivity() {
        interruptedWalk()
        XCTAssertTrue(h.store.endWalkInProgress())
        XCTAssertFalse(h.store.isTracking)
        XCTAssertEqual(h.store.endedAt, t0 - 30 * 60_000)
        XCTAssertFalse(h.store.wasInterrupted)
    }

    func testEndWithoutWalk() {
        XCTAssertFalse(h.store.endWalkInProgress())
    }

    func testEndAndQueue() async throws {
        interruptedWalk()
        let gate = Gate()
        h.uploader.blockOnce(gate)
        XCTAssertEqual(try h.outbox.endWalkAndQueue(campusId: "campus-1"), .queued)
        XCTAssertFalse(h.store.isTracking)
        XCTAssertNil(h.store.startedAt)
        XCTAssertEqual(h.store.outbox.count, 1)
        let p = h.store.outbox[0].payload
        XCTAssertEqual(p.clientWalkId, "old-walk")
        XCTAssertEqual(p.campusId, "campus-1")
        XCTAssertEqual(p.reflection, "Draft words")
        await eventually { self.h.uploader.callCount == 1 }
        gate.open()
        await eventually { self.h.store.outbox.isEmpty }
    }

    func testEndAndQueueDropsEmptyWalk() throws {
        interruptedWalk()
        h.store.setState { $0.routePoints = [] }
        XCTAssertEqual(try h.outbox.endWalkAndQueue(campusId: nil), .empty)
        XCTAssertTrue(h.store.outbox.isEmpty)
        XCTAssertNil(h.store.startedAt)
    }

    func testUploadQueuedWalkOnlyThatWalk() async throws {
        try h.store.enqueueWalk(payload("older"))
        try h.store.enqueueWalk(payload("mine"))
        let outcome = await h.outbox.uploadQueuedWalk(id: "mine")
        XCTAssertEqual(outcome, .uploaded)
        XCTAssertEqual(h.uploader.callCount, 1)
        XCTAssertEqual(h.store.outbox.map(\.id), ["older"])
    }

    func testUploadQueuedWalkTimesOut() async throws {
        let gate = Gate()
        h.uploader.blockOnce(gate)
        try h.store.enqueueWalk(payload("slow"))
        let outcome = await h.outbox.uploadQueuedWalk(id: "slow", timeoutMs: 20)
        XCTAssertEqual(outcome, .queued)
        gate.open()
        await eventually { self.h.store.outbox.isEmpty }
    }

    func testUploadQueuedWalkRejected() async throws {
        h.uploader.failOnce(422)
        try h.store.enqueueWalk(payload("bad"))
        let outcome = await h.outbox.uploadQueuedWalk(id: "bad")
        XCTAssertEqual(outcome, .failed)
    }

    func testRetryAfterRejection() async throws {
        h.uploader.failOnce(400)
        try h.store.enqueueWalk(payload("rejected"))
        await h.outbox.flush()
        XCTAssertEqual(h.outbox.item(id: "rejected")?.isPermanentFailure, true)
        let outcome = await h.outbox.uploadQueuedWalk(id: "rejected", retry: true)
        XCTAssertEqual(outcome, .uploaded)
    }
}

@MainActor
final class AccountDeletionStateTests: XCTestCase {
    var h: Harness!
    override func setUp() async throws { h = Harness() }

    func testPurgeEmptiesOutboxAndDisk() throws {
        try h.store.enqueueWalk(payload("w1"))
        h.store.startWalk()
        h.store.purgeAllData()
        XCTAssertTrue(h.store.outbox.isEmpty)
        XCTAssertNil(h.files.files[WalkPersistence.walkKey])
        XCTAssertNil(h.files.files[WalkPersistence.outboxKey])
        try h.store.flushStorage()
        XCTAssertNil(h.files.files[WalkPersistence.walkKey])
        XCTAssertTrue(h.relaunch().store.outbox.isEmpty)
    }

    func testSuspendBlocksUploads() async throws {
        try h.store.enqueueWalk(payload("w2"))
        await h.outbox.suspendUploads()
        await h.outbox.flush()
        XCTAssertEqual(h.uploader.callCount, 0)
    }

    func testSuspendWaitsForInFlightAndBlocksRest() async throws {
        let gate = Gate()
        h.uploader.blockOnce(gate)
        try h.store.enqueueWalk(payload("w3"))
        try h.store.enqueueWalk(payload("w4"))
        let outbox = h.outbox
        let flush = Task { await outbox.flush() }
        await eventually { self.h.uploader.callCount == 1 }
        var suspended = false
        let suspend = Task { await outbox.suspendUploads(); suspended = true }
        await Task.yield()
        XCTAssertFalse(suspended)
        gate.open()
        _ = await flush.value
        await suspend.value
        XCTAssertTrue(suspended)
        XCTAssertEqual(h.uploader.callCount, 1)
        await h.outbox.flush()
        XCTAssertEqual(h.uploader.callCount, 1)
    }

    func testSuspensionPersistsAcrossLaunch() async {
        let flags = MemoryStringStore()
        let o1 = Outbox(store: h.store, uploader: h.uploader, flags: flags)
        await o1.suspendUploads()
        let o2 = Outbox(store: h.store, uploader: h.uploader, flags: flags)
        XCTAssertTrue(o2.uploadsSuspended)
        o2.resumeUploads()
        XCTAssertFalse(Outbox(store: h.store, uploader: h.uploader, flags: flags).uploadsSuspended)
    }

    func testStorageFailureBlocksUpload() async {
        h.files.failNextWrites = [WalkStorageError(message: "storage full")]
        XCTAssertThrowsError(try h.store.enqueueWalk(payload("storage-failure")))
        XCTAssertEqual(h.uploader.callCount, 0)
        XCTAssertEqual(h.store.outbox.count, 1)
    }

    func testRejectedWalkKeptForRetry() async throws {
        h.uploader.failOnce(400, message: "invalid walk")
        try h.store.enqueueWalk(payload("rejected-walk"))
        await h.outbox.flush()
        let r = h.outbox.item(id: "rejected-walk")
        XCTAssertEqual(r?.isPermanentFailure, true)
        XCTAssertEqual(r?.nextAttemptAt, WalkStore.neverRetryAt)
        await h.outbox.retry()
        XCTAssertTrue(h.store.outbox.isEmpty)
    }
}

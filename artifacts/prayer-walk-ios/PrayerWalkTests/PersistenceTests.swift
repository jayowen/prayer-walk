import XCTest
@testable import PrayerWalk

/// Port of walk-store-persistence.test.ts.
@MainActor
final class WalkPersistenceTests: XCTestCase {
    func item(_ id: String) -> [String: Any] {
        ["id": id, "payload": ["clientWalkId": id, "routeJson": "[]", "h3Cells": [], "distanceMiles": 0.5, "partySize": 1,
                               "campusId": NSNull(), "neighborhood": NSNull(), "reflection": NSNull(),
                               "startedAt": "2026-10-01T12:00:00.000Z", "endedAt": "2026-10-01T12:01:00.000Z"],
         "attempts": 0, "nextAttemptAt": 0]
    }

    func json(_ obj: Any) -> String { String(decoding: try! JSONSerialization.data(withJSONObject: obj), as: UTF8.self) }

    func testThrottledWritesDoNotSerializeEveryUpdate() throws {
        let h = Harness()
        h.store.startWalk(partySize: 1)
        try h.store.flushStorage()
        let before = h.store.persistence.serializeCount
        for i in 0..<25 { h.store.setPartySize(i % 5 + 1) }
        XCTAssertEqual(h.store.persistence.serializeCount, before)
        try h.store.flushStorage()
        XCTAssertEqual(h.store.persistence.serializeCount, before + 1) // walk key only
    }

    func testOutboxUnderItsOwnKey() throws {
        let h = Harness()
        try h.store.enqueueWalk(payload("w1"))
        let walk = h.files.json(WalkPersistence.walkKey)!
        let outbox = h.files.json(WalkPersistence.outboxKey)!
        XCTAssertNil((walk["state"] as! [String: Any])["outbox"])
        XCTAssertEqual(walk["version"] as? Int, 1)
        XCTAssertEqual(((outbox["state"] as! [String: Any])["outbox"] as! [[String: Any]]).map { $0["id"] as! String }, ["w1"])
    }

    func testReflectionDraftPersists() throws {
        let h = Harness()
        h.store.setReflectionDraft("Prayed for the school")
        try h.store.flushStorage()
        XCTAssertEqual((h.files.json(WalkPersistence.walkKey)!["state"] as! [String: Any])["reflectionDraft"] as? String, "Prayed for the school")
        h.store.setState { $0.reflectionDraft = "" }
        h.store.rehydrate()
        XCTAssertEqual(h.store.reflectionDraft, "Prayed for the school")
    }

    func testLegacyCombinedFormatLoadsAndRewritesSplit() throws {
        let files = MemoryWalkFileStore()
        files.setString(WalkPersistence.walkKey, json(["state": ["isTracking": false, "partySize": 3, "outbox": [item("legacy")]], "version": 0]))
        let h = Harness(files: files)
        XCTAssertEqual(h.store.outbox.map(\.id), ["legacy"])
        XCTAssertEqual(h.store.partySize, 3)
        try h.store.flushStorage()
        XCTAssertEqual(((files.json(WalkPersistence.outboxKey)!["state"] as! [String: Any])["outbox"] as! [[String: Any]]).first?["id"] as? String, "legacy")
        XCTAssertNil((files.json(WalkPersistence.walkKey)!["state"] as! [String: Any])["outbox"])
        XCTAssertEqual(files.json(WalkPersistence.walkKey)!["version"] as? Int, 1)
    }

    func testOutboxKeyWinsOverLegacyCopy() {
        let files = MemoryWalkFileStore()
        files.setString(WalkPersistence.walkKey, json(["state": ["outbox": [item("old")]], "version": 0]))
        files.setString(WalkPersistence.outboxKey, json(["state": ["outbox": [item("new")]], "version": 1]))
        XCTAssertEqual(Harness(files: files).store.outbox.map(\.id), ["new"])
    }

    func testNewerVersionKeepsOnlyOutbox() {
        let files = MemoryWalkFileStore()
        files.setString(WalkPersistence.walkKey, json(["state": ["isTracking": true, "routePoints": [["lat": 1, "lng": 2]], "outbox": [item("keep")]], "version": 2]))
        let s = Harness(files: files).store
        XCTAssertEqual(s.outbox.map(\.id), ["keep"])
        XCTAssertFalse(s.isTracking)
        XCTAssertTrue(s.routePoints.isEmpty)
    }

    func testCorruptWalkStillLoadsOutbox() {
        let files = MemoryWalkFileStore()
        files.setString(WalkPersistence.walkKey, "{not json")
        files.setString(WalkPersistence.outboxKey, json(["state": ["outbox": [item("safe")]], "version": 1]))
        let s = Harness(files: files).store
        XCTAssertFalse(s.isTracking)
        XCTAssertTrue(s.hydrationFailed)
        XCTAssertEqual(s.outbox.map(\.id), ["safe"])
    }

    func testEverythingCorruptStartsEmpty() {
        let files = MemoryWalkFileStore()
        files.setString(WalkPersistence.walkKey, "garbage")
        files.setString(WalkPersistence.outboxKey, "{")
        XCTAssertTrue(Harness(files: files).store.outbox.isEmpty)
    }

    func testMalformedOutboxEntriesDropped() {
        let files = MemoryWalkFileStore()
        files.setString(WalkPersistence.outboxKey, json(["state": ["outbox": [NSNull(), ["id": "x"], item("ok")]], "version": 1]))
        XCTAssertEqual(Harness(files: files).store.outbox.map(\.id), ["ok"])
    }

    func testNullNextAttemptAtRepaired() {
        let files = MemoryWalkFileStore()
        var p = item("p"); p["nextAttemptAt"] = NSNull(); p["isPermanentFailure"] = true; p["attempts"] = 1
        var r = item("r"); r["nextAttemptAt"] = NSNull(); r["attempts"] = 1
        files.setString(WalkPersistence.walkKey, json(["state": ["outbox": [p, r]], "version": 0]))
        let s = Harness(files: files).store
        XCTAssertEqual(s.outbox[0].nextAttemptAt, WalkStore.neverRetryAt)
        XCTAssertEqual(s.outbox[1].nextAttemptAt, 0)
    }

    func testOlderBuildMissingFieldsFilled() {
        let files = MemoryWalkFileStore()
        files.setString(WalkPersistence.walkKey, json(["state": ["isTracking": false, "startedAt": 1000, "routePoints": [["lat": 39.3, "lng": -94.6, "timestamp": 2000.5]]], "version": 0]))
        let s = Harness(files: files).store
        XCTAssertNil(s.endedAt)
        XCTAssertNil(s.walkId)
        XCTAssertFalse(s.walkSaved)
        XCTAssertEqual(s.reflectionDraft, "")
        XCTAssertEqual(s.routePoints.first?.timestamp, 2000.5)
        XCTAssertTrue(s.hasUnsavedEndedWalk)
    }

    func testStorageFailureSurfacesOnEnqueue() {
        let h = Harness()
        h.files.failNextWrites = [WalkStorageError(message: "storage full")]
        XCTAssertThrowsError(try h.store.enqueueWalk(payload("x"))) { e in
            XCTAssertEqual((e as? WalkStorageError)?.message, "storage full")
        }
        XCTAssertEqual(h.store.outbox.count, 1)
        // Next flush retries the write.
        XCTAssertNoThrow(try h.store.flushStorage())
        XCTAssertNotNil(h.files.json(WalkPersistence.outboxKey))
    }

    func testDiskStoreRoundTrip() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let disk = DiskWalkFileStore(directory: dir)
        try disk.write("k", Data("v".utf8))
        XCTAssertEqual(try disk.read("k"), Data("v".utf8))
        try disk.remove("k")
        XCTAssertNil(try disk.read("k"))
        try? FileManager.default.removeItem(at: dir)
    }
}

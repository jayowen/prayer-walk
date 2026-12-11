import Foundation
import XCTest
@testable import PrayerWalk

/// Settable clock in epoch ms (vi.setSystemTime).
final class TestClock: @unchecked Sendable {
    var t: Double
    init(_ t: Double) { self.t = t }
    func callAsFunction() -> Double { t }
}

struct StatusError: Error, HTTPStatusProviding, LocalizedError {
    let status: Int
    var message = "nope"
    var errorDescription: String? { message }
}

/// One-shot latch an async test can wait on and release.
final class Gate: @unchecked Sendable {
    private let lock = NSLock()
    private var opened = false
    private var waiters: [CheckedContinuation<Void, Never>] = []

    func wait() async {
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            lock.lock()
            if opened { lock.unlock(); c.resume(); return }
            waiters.append(c)
            lock.unlock()
        }
    }

    func open() {
        lock.lock()
        opened = true
        let w = waiters
        waiters = []
        lock.unlock()
        w.forEach { $0.resume() }
    }
}

func makeWalk(_ p: WalkPayload) -> Walk {
    Walk(id: UUID().uuidString, clientWalkId: p.clientWalkId, distanceMiles: p.distanceMiles, partySize: p.partySize,
         campusId: p.campusId, neighborhood: p.neighborhood, reflection: p.reflection, cellCount: 1,
         startedAt: p.startedAt, endedAt: p.endedAt)
}

/// Scripted createWalk: queued handlers run in order, then `fallback`.
final class StubUploader: WalkUploading, @unchecked Sendable {
    typealias Handler = @Sendable (WalkPayload) async throws -> Walk
    private let lock = NSLock()
    private var _calls: [WalkPayload] = []
    private var queue: [Handler] = []
    var fallback: Handler = { makeWalk($0) }

    var calls: [WalkPayload] { lock.lock(); defer { lock.unlock() }; return _calls }
    var callCount: Int { calls.count }

    func enqueue(_ h: @escaping Handler) { lock.lock(); queue.append(h); lock.unlock() }
    func failOnce(_ status: Int, message: String = "nope") { enqueue { _ in throw StatusError(status: status, message: message) } }
    func succeedOnce() { enqueue { makeWalk($0) } }
    func blockOnce(_ gate: Gate) { enqueue { p in await gate.wait(); return makeWalk(p) } }
    func failAlways(_ status: Int) { fallback = { _ in throw StatusError(status: status) } }
    func reset() { lock.lock(); _calls = []; queue = []; lock.unlock(); fallback = { makeWalk($0) } }

    func createWalk(_ payload: WalkPayload) async throws -> Walk {
        lock.lock()
        _calls.append(payload)
        let h = queue.isEmpty ? fallback : queue.removeFirst()
        lock.unlock()
        return try await h(payload)
    }
}

/// Polls until `condition` holds (vi.waitFor).
@MainActor
func eventually(timeout: TimeInterval = 3, _ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
    let end = Date().addingTimeInterval(timeout)
    while !condition() {
        if Date() > end { XCTFail("condition not met in time", file: file, line: line); return }
        try? await Task.sleep(nanoseconds: 5_000_000)
    }
}

func payload(_ id: String, startedAt: String = "2026-10-01T12:00:00.000Z", endedAt: String = "2026-10-01T12:01:00.000Z",
             reflection: String? = nil) -> WalkPayload {
    WalkPayload(clientWalkId: id, routeJson: "[]", h3Cells: [], distanceMiles: 0.5, partySize: 1, campusId: nil,
                neighborhood: nil, reflection: reflection, startedAt: startedAt, endedAt: endedAt)
}

/// A walk store over in-memory files with a controllable clock.
@MainActor
struct Harness {
    let clock: TestClock
    let files: MemoryWalkFileStore
    let store: WalkStore
    let uploader: StubUploader
    let flags: MemoryStringStore
    let outbox: Outbox

    init(t0: Double = Date(timeIntervalSince1970: 1_791_000_000).timeIntervalSince1970 * 1000,
         files: MemoryWalkFileStore = MemoryWalkFileStore()) {
        clock = TestClock(t0)
        self.files = files
        let c = clock
        var n = 0
        store = WalkStore(fileStore: files, now: { c.t }, makeId: { n += 1; return "walk-\(n)" })
        uploader = StubUploader()
        flags = MemoryStringStore()
        outbox = Outbox(store: store, uploader: uploader, flags: flags)
    }

    /// Simulates a relaunch over the same files.
    func relaunch() -> Harness { Harness(t0: clock.t, files: files) }
}

/// Any point works; the tests only measure distances from it.
let testLat = 39.3322
let testLng = -94.6557
func north(_ lat: Double, _ meters: Double) -> Double { lat + meters / 111_320 }
func east(_ lng: Double, _ meters: Double) -> Double { lng + meters / (111_320 * cos(testLat * .pi / 180)) }

import Foundation

/// Durable key -> bytes store for the walk state and the outbox.
protocol WalkFileStore: AnyObject {
    func read(_ key: String) throws -> Data?
    func write(_ key: String, _ data: Data) throws
    func remove(_ key: String) throws
}

/// Files in `Application Support/<bundleId>/PrayerWalkStore/<key>.json`,
/// written atomically with `completeUntilFirstUserAuthentication`
/// protection so a locked-phone walk can still save.
final class DiskWalkFileStore: WalkFileStore {
    let directory: URL

    init(directory: URL? = nil) {
        if let directory {
            self.directory = directory
        } else {
            let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? URL(fileURLWithPath: NSTemporaryDirectory())
            self.directory = support
                .appendingPathComponent(Bundle.main.bundleIdentifier ?? "PrayerWalk", isDirectory: true)
                .appendingPathComponent("PrayerWalkStore", isDirectory: true)
        }
    }

    private func url(_ key: String) -> URL { directory.appendingPathComponent("\(key).json") }

    func read(_ key: String) throws -> Data? {
        let u = url(key)
        guard FileManager.default.fileExists(atPath: u.path) else { return nil }
        return try Data(contentsOf: u)
    }

    func write(_ key: String, _ data: Data) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var dir = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        try data.write(to: url(key), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    func remove(_ key: String) throws {
        let u = url(key)
        if FileManager.default.fileExists(atPath: u.path) { try FileManager.default.removeItem(at: u) }
    }
}

/// In-memory store for tests, with write-failure injection.
final class MemoryWalkFileStore: WalkFileStore {
    var files: [String: Data] = [:]
    /// Errors thrown by the next writes, consumed in order.
    var failNextWrites: [Error] = []
    private(set) var writeCount = 0

    init() {}

    func read(_ key: String) throws -> Data? { files[key] }
    func write(_ key: String, _ data: Data) throws {
        if !failNextWrites.isEmpty { throw failNextWrites.removeFirst() }
        writeCount += 1
        files[key] = data
    }
    func remove(_ key: String) throws { files[key] = nil }

    func string(_ key: String) -> String? { files[key].map { String(decoding: $0, as: UTF8.self) } }
    func setString(_ key: String, _ value: String) { files[key] = Data(value.utf8) }
    func json(_ key: String) -> [String: Any]? {
        files[key].flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
    }
}

struct WalkStorageError: Error, LocalizedError, Equatable {
    let message: String
    var errorDescription: String? { message }
    nonisolated static let generic = WalkStorageError(message: "Unable to save walk data on this device.")
}

/// Split, throttled persistence (lib/state/split-persist-storage.ts). The
/// outbox lives under its own key and is rewritten only when it changed.
/// Format matches the RN app byte-for-byte in shape:
/// `{"state": {...}, "version": 1}` for both keys.
@MainActor
final class WalkPersistence {
    nonisolated static let walkKey = "prayer-walk-store"
    nonisolated static let outboxKey = "prayer-walk-outbox"
    nonisolated static let version = 1
    nonisolated static let throttleMs: Double = 4_000

    let store: WalkFileStore
    let throttleMs: Double
    private let now: () -> EpochMs
    /// Supplies the newest state when a write commits (lazy serialization).
    var snapshot: (() -> (PersistedWalkState, [OutboxItem]))?

    private var walkDirty = false
    private var outboxDirty = false
    private var lastWriteAt: EpochMs = 0
    private var timer: Task<Void, Never>?
    private(set) var lastError: Error?
    /// JSON serializations so far (tests).
    private(set) var serializeCount = 0

    init(store: WalkFileStore, throttleMs: Double = WalkPersistence.throttleMs, now: @escaping () -> EpochMs) {
        self.store = store
        self.throttleMs = throttleMs
        self.now = now
    }

    var hasPendingWrite: Bool { walkDirty || outboxDirty }

    /// Queues a write. `immediate` commits now (route points, lifecycle
    /// changes) instead of waiting for the throttle window.
    /// `deferred`: the caller calls `flush()` right away and wants its error.
    func markDirty(outboxChanged: Bool, immediate: Bool = false, deferred: Bool = false) {
        walkDirty = true
        if outboxChanged { outboxDirty = true }
        if deferred { return }
        if immediate {
            try? commit()
            return
        }
        let elapsed = max(0, now() - lastWriteAt)
        if elapsed >= throttleMs {
            try? commit()
        } else if timer == nil {
            let delay = throttleMs - elapsed
            timer = Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000))
                guard let self, !Task.isCancelled else { return }
                self.timer = nil
                try? self.commit()
            }
        }
    }

    /// Writes any pending state now. Throws the storage error if the write
    /// failed (the state stays queued).
    func flush() throws {
        timer?.cancel()
        timer = nil
        if hasPendingWrite { try commit() }
        if let lastError { throw lastError }
    }

    /// Drops any pending write.
    func discardPending() {
        timer?.cancel()
        timer = nil
        walkDirty = false
        outboxDirty = false
        lastError = nil
    }

    /// Erases both keys (account deletion).
    func removeAll() {
        discardPending()
        try? store.remove(Self.outboxKey)
        try? store.remove(Self.walkKey)
    }

    private func commit() throws {
        guard hasPendingWrite, let snapshot else { return }
        let (state, outbox) = snapshot()
        lastWriteAt = now()
        do {
            // Outbox first: if the app dies between writes, the outbox key wins on read.
            if outboxDirty {
                serializeCount += 1
                let data = try Self.encodeOutbox(outbox)
                try store.write(Self.outboxKey, data)
                outboxDirty = false
            }
            serializeCount += 1
            let data = try Self.encodeWalk(state)
            try store.write(Self.walkKey, data)
            walkDirty = false
            lastError = nil
        } catch {
            // Keep it queued. An explicit save surfaces the failure.
            walkDirty = true
            lastError = error
            throw error
        }
    }

    // MARK: Encoding

    private struct Envelope<S: Encodable>: Encodable { let state: S; let version: Int }
    private struct OutboxState: Encodable { let outbox: [OutboxItem] }

    private struct WalkStateFile: Encodable {
        let s: PersistedWalkState
        enum K: String, CodingKey {
            case isTracking, isPaused, routePoints, segmentBreaks, h3Cells, distanceMeters, partySize, startedAt, endedAt,
                 walkId, walkSaved, activeMsBase, lastResumeAt, pausedByUser, lastFixAt, reflectionDraft
        }
        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: K.self)
            try c.encode(s.isTracking, forKey: .isTracking)
            try c.encode(s.isPaused, forKey: .isPaused)
            try c.encode(s.routePoints, forKey: .routePoints)
            try c.encode(s.segmentBreaks, forKey: .segmentBreaks)
            try c.encode(s.h3Cells, forKey: .h3Cells)
            try c.encode(s.distanceMeters, forKey: .distanceMeters)
            try c.encode(s.partySize, forKey: .partySize)
            try c.encode(s.startedAt, forKey: .startedAt)
            try c.encode(s.endedAt, forKey: .endedAt)
            try c.encode(s.walkId, forKey: .walkId)
            try c.encode(s.walkSaved, forKey: .walkSaved)
            try c.encode(s.activeMsBase, forKey: .activeMsBase)
            try c.encode(s.lastResumeAt, forKey: .lastResumeAt)
            try c.encode(s.pausedByUser, forKey: .pausedByUser)
            try c.encode(s.lastFixAt, forKey: .lastFixAt)
            try c.encode(s.reflectionDraft, forKey: .reflectionDraft)
        }
    }

    static func encodeWalk(_ state: PersistedWalkState) throws -> Data {
        try JSONEncoder().encode(Envelope(state: WalkStateFile(s: state), version: version))
    }

    static func encodeOutbox(_ outbox: [OutboxItem]) throws -> Data {
        try JSONEncoder().encode(Envelope(state: OutboxState(outbox: outbox), version: version))
    }

    // MARK: Loading

    struct Loaded {
        /// The walk fields; nil when nothing usable was stored.
        var state: PersistedWalkState?
        var outbox: [OutboxItem]
        var version: Int
        /// The walk key was present but unreadable.
        var walkCorrupt: Bool
        /// Anything was read (so the next write rewrites both keys).
        var foundAnything: Bool
    }

    /// Reads both keys. Never throws: corrupt JSON reads as missing.
    func load() -> Loaded {
        let walkRaw = try? store.read(Self.walkKey)
        let outboxRaw = try? store.read(Self.outboxKey)
        let walkEntry = walkRaw.flatMap { Self.parseEntry($0) }
        let outboxEntry = outboxRaw.flatMap { Self.parseEntry($0) }
        let walkCorrupt = walkRaw != nil && walkEntry == nil

        var outboxList: [Any]?
        if let list = (outboxEntry?["state"] as? [String: Any])?["outbox"] as? [Any] {
            outboxList = list
        } else if let list = (walkEntry?["state"] as? [String: Any])?["outbox"] as? [Any] {
            outboxList = list // legacy combined format
        }
        let version = (walkEntry?["version"] as? NSNumber)?.intValue
            ?? (outboxEntry?["version"] as? NSNumber)?.intValue ?? 0

        var state: PersistedWalkState?
        if let s = walkEntry?["state"] as? [String: Any], version <= Self.version {
            state = Self.parseWalkState(s)
        }
        let outbox = Self.parseOutbox(outboxList ?? [])
        return Loaded(state: state, outbox: outbox, version: version, walkCorrupt: walkCorrupt,
                      foundAnything: walkEntry != nil || outboxEntry != nil)
    }

    static func parseEntry(_ data: Data) -> [String: Any]? {
        var d = data
        if d.count >= 3 && Array(d.prefix(3)) == [0xEF, 0xBB, 0xBF] { d = d.dropFirst(3) }
        return (try? JSONSerialization.jsonObject(with: d)) as? [String: Any]
    }

    static func number(_ v: Any?) -> Double? {
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }

    static func bool(_ v: Any?) -> Bool? {
        guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
        return n.boolValue
    }

    static func parseRoutePoint(_ v: Any) -> RoutePoint? {
        guard let d = v as? [String: Any], let lat = number(d["lat"]), let lng = number(d["lng"]) else { return nil }
        return RoutePoint(lat: lat, lng: lng, timestamp: number(d["timestamp"]), accuracy: number(d["accuracy"]))
    }

    /// Fills fields older builds never wrote (repairRehydratedState, part 1).
    static func parseWalkState(_ d: [String: Any]) -> PersistedWalkState {
        var s = PersistedWalkState()
        s.isTracking = bool(d["isTracking"]) ?? false
        s.isPaused = bool(d["isPaused"]) ?? false
        s.routePoints = (d["routePoints"] as? [Any])?.compactMap(parseRoutePoint) ?? []
        s.segmentBreaks = (d["segmentBreaks"] as? [Any])?.compactMap { number($0).map { Int($0) } } ?? []
        s.h3Cells = (d["h3Cells"] as? [Any])?.compactMap { $0 as? String } ?? []
        s.distanceMeters = number(d["distanceMeters"]) ?? 0
        s.partySize = number(d["partySize"]).map { Party.clamp($0) } ?? 1
        s.startedAt = number(d["startedAt"])
        s.endedAt = number(d["endedAt"])
        s.walkId = d["walkId"] as? String
        s.walkSaved = bool(d["walkSaved"]) ?? false
        s.activeMsBase = number(d["activeMsBase"]) ?? 0
        s.lastResumeAt = number(d["lastResumeAt"])
        s.pausedByUser = bool(d["pausedByUser"]) ?? false
        s.lastFixAt = number(d["lastFixAt"])
        s.reflectionDraft = d["reflectionDraft"] as? String ?? ""
        return s
    }

    /// Drops malformed items; JSON stored Infinity as null, so a missing
    /// `nextAttemptAt` becomes never (permanent) or due now.
    static func parseOutbox(_ list: [Any]) -> [OutboxItem] {
        list.compactMap { raw -> OutboxItem? in
            guard let d = raw as? [String: Any], let id = d["id"] as? String, !id.isEmpty,
                  let payloadObj = d["payload"] as? [String: Any],
                  let payloadData = try? JSONSerialization.data(withJSONObject: payloadObj),
                  let payload = try? JSONDecoder().decode(WalkPayload.self, from: payloadData) else { return nil }
            let permanent = bool(d["isPermanentFailure"])
            let next = number(d["nextAttemptAt"]) ?? (permanent == true ? WalkStore.neverRetryAt : 0)
            return OutboxItem(id: id, payload: payload,
                              attempts: number(d["attempts"]).map { Int($0) } ?? 0,
                              nextAttemptAt: next,
                              lastError: d["lastError"] as? String,
                              isPermanentFailure: permanent,
                              lastStatus: number(d["lastStatus"]).map { Int($0) })
        }
    }
}

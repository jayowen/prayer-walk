import Foundation
import Observation

/// The live walk state machine and the offline outbox data
/// (lib/state/walk-store.ts). GPS filtering with a jump anchor, segment
/// breaks, crash recovery and split persistence. Uploading lives in
/// `Outbox`; location delivery lives in `WalkRecorder`.
///
/// Every mutating method persists: accepted route points and lifecycle
/// changes are written to disk immediately (force-quit recovery), other
/// changes are throttled to one write per 4 s, and outbox changes are made
/// durable before the method returns.
@Observable
@MainActor
final class WalkStore {
    // MARK: Constants (same values as the RN app)

    nonisolated static let maxRoutePoints = 5000
    nonisolated static let maxRouteJSONLength = 1_000_000
    nonisolated static let outboxBaseBackoffMs: Double = 30_000
    nonisolated static let outboxMaxBackoffMs: Double = 30 * 60_000
    /// An interrupted walk idle longer than this asks before resuming.
    nonisolated static let staleWalkMs: Double = 2 * 60 * 60_000
    /// A 25 m+ fix is ordinary walking when believable and at most this late.
    nonisolated static let sparseFixMaxGapMs: Double = 60_000
    /// Stand-in for "never" (JS Number.MAX_SAFE_INTEGER).
    nonisolated static let neverRetryAt: Double = 9_007_199_254_740_991
    /// Payload rejections that a retry can't fix.
    nonisolated static let validationStatuses: Set<Int> = [400, 413, 422]

    static func isTransientStatus(_ status: Int) -> Bool {
        status == 0 || status == 408 || status == 429 || status >= 500
    }

    // MARK: State

    var isTracking = false
    var isPaused = false
    var routePoints: [RoutePoint] = []
    /// Indexes into routePoints where a new segment starts.
    var segmentBreaks: [Int] = []
    var h3Cells: [String] = []
    var distanceMeters: Double = 0
    /// Blue dot (not persisted).
    var currentLat: Double?
    var currentLng: Double?
    var partySize = 1
    var startedAt: EpochMs?
    /// Set by endWalk(). Nil while tracking, and for walks ended by older builds.
    var endedAt: EpochMs?
    /// Stable clientWalkId for the current walk.
    var walkId: String?
    /// True once the ended walk is durably queued in the outbox.
    var walkSaved = false
    /// Active time from completed run intervals.
    var activeMsBase: Double = 0
    /// When the current active interval began.
    var lastResumeAt: EpochMs?
    /// True when the member tapped Pause (not an automatic pause).
    var pausedByUser = false
    /// Most recent accepted fix, moving or not.
    var lastFixAt: EpochMs?
    /// The app was killed mid-walk (derived on load, not persisted).
    var wasInterrupted = false
    /// Unsent reflection text on the summary screen; survives an app kill.
    var reflectionDraft = ""
    var outbox: [OutboxItem] = []
    /// A suspicious fix held for confirmation (not persisted).
    var jumpAnchor: RoutePoint?
    /// Stored data could not be read; started empty (outbox kept).
    private(set) var hydrationFailed = false

    // MARK: Wiring

    @ObservationIgnored let persistence: WalkPersistence
    @ObservationIgnored var now: () -> EpochMs
    @ObservationIgnored var makeId: () -> String
    @ObservationIgnored private var recordingObservers: [(Bool) -> Void] = []
    @ObservationIgnored private var outboxObservers: [() -> Void] = []
    @ObservationIgnored private var wasRecording = false

    init(fileStore: WalkFileStore = DiskWalkFileStore(),
         now: @escaping () -> EpochMs = { Date().timeIntervalSince1970 * 1000 },
         makeId: @escaping () -> String = { UUID().uuidString.lowercased() }) {
        self.now = now
        self.makeId = makeId
        persistence = WalkPersistence(store: fileStore, now: now)
        persistence.snapshot = { [unowned self] in (self.persistedState, self.outbox) }
        hydrate()
    }

    var isRecording: Bool { isTracking && !isPaused }

    /// Called with `false` whenever recording stops (pause, end, discard,
    /// reset, purge) and `true` when it starts.
    func addRecordingObserver(_ observer: @escaping (Bool) -> Void) { recordingObservers.append(observer) }
    /// Called after every outbox change.
    func addOutboxObserver(_ observer: @escaping () -> Void) { outboxObservers.append(observer) }

    var persistedState: PersistedWalkState {
        PersistedWalkState(isTracking: isTracking, isPaused: isPaused, routePoints: routePoints, segmentBreaks: segmentBreaks,
                           h3Cells: h3Cells, distanceMeters: distanceMeters, partySize: partySize, startedAt: startedAt,
                           endedAt: endedAt, walkId: walkId, walkSaved: walkSaved, activeMsBase: activeMsBase,
                           lastResumeAt: lastResumeAt, pausedByUser: pausedByUser, lastFixAt: lastFixAt,
                           reflectionDraft: reflectionDraft)
    }

    private func changed(outbox outboxChanged: Bool = false, immediate: Bool = false, flushing: Bool = false) {
        persistence.markDirty(outboxChanged: outboxChanged, immediate: immediate, deferred: flushing)
        let rec = isRecording
        if rec != wasRecording {
            wasRecording = rec
            for o in recordingObservers { o(rec) }
        }
        if outboxChanged { for o in outboxObservers { o() } }
    }

    /// Applies arbitrary changes (tests, previews), then persists.
    func setState(_ body: (WalkStore) -> Void) {
        let before = outbox
        body(self)
        changed(outbox: before != outbox)
    }

    // MARK: Hydration (repairRehydratedState)

    private func hydrate() {
        let loaded = persistence.load()
        outbox = loaded.outbox
        if let s = loaded.state {
            apply(s)
            if isTracking {
                let r = Self.recoverInterruptedWalk(self.persistedState)
                isPaused = r.isPaused
                pausedByUser = r.pausedByUser
                activeMsBase = r.activeMsBase
                lastResumeAt = r.lastResumeAt
                wasInterrupted = r.wasInterrupted
            } else {
                isPaused = false
                lastResumeAt = nil
                pausedByUser = false
            }
        } else if loaded.walkCorrupt {
            hydrationFailed = true
        }
        wasRecording = isRecording
        // Rewrite in the current split format.
        if loaded.foundAnything { persistence.markDirty(outboxChanged: true) }
    }

    /// Re-reads storage (tests: simulates a relaunch).
    func rehydrate() {
        persistence.discardPending()
        resetFields()
        outbox = []
        hydrationFailed = false
        hydrate()
    }

    private func apply(_ s: PersistedWalkState) {
        isTracking = s.isTracking
        isPaused = s.isPaused
        routePoints = s.routePoints
        segmentBreaks = s.segmentBreaks
        h3Cells = s.h3Cells
        distanceMeters = s.distanceMeters
        partySize = s.partySize
        startedAt = s.startedAt
        endedAt = s.endedAt
        walkId = s.walkId
        walkSaved = s.walkSaved
        activeMsBase = s.activeMsBase
        lastResumeAt = s.lastResumeAt
        pausedByUser = s.pausedByUser
        lastFixAt = s.lastFixAt
        reflectionDraft = s.reflectionDraft
    }

    struct Recovery: Equatable {
        var isPaused: Bool
        var pausedByUser: Bool
        var activeMsBase: Double
        var lastResumeAt: EpochMs?
        var wasInterrupted: Bool
    }

    /// Crash recovery for a walk that was active when the app died. Credits
    /// active time up to the last moment the walk was known to be running,
    /// then parks it paused. A deliberate pause stays paused, not interrupted.
    static func recoverInterruptedWalk(_ s: PersistedWalkState) -> Recovery {
        if s.isPaused && s.pausedByUser {
            return Recovery(isPaused: true, pausedByUser: true, activeMsBase: s.activeMsBase, lastResumeAt: nil, wasInterrupted: false)
        }
        var base = s.activeMsBase
        if !s.isPaused, let resume = s.lastResumeAt {
            let lastSeen = max(resume, s.lastFixAt ?? 0, s.routePoints.last?.timestamp ?? 0)
            base += max(0, lastSeen - resume)
        }
        return Recovery(isPaused: true, pausedByUser: false, activeMsBase: base, lastResumeAt: nil, wasInterrupted: true)
    }

    // MARK: Walk lifecycle

    func startWalk(partySize: Int = 1) {
        let t = now()
        isTracking = true
        isPaused = false
        routePoints = []
        segmentBreaks = []
        h3Cells = []
        distanceMeters = 0
        self.partySize = Party.clamp(partySize)
        startedAt = t
        endedAt = nil
        walkId = makeId()
        walkSaved = false
        activeMsBase = 0
        lastResumeAt = t
        pausedByUser = false
        lastFixAt = nil
        wasInterrupted = false
        reflectionDraft = ""
        jumpAnchor = nil
        changed(immediate: true)
    }

    private func appendCell(_ cells: [String], _ lat: Double, _ lng: Double) -> [String] {
        let cell = HexGrid.cellId(lat: lat, lng: lng)
        return cells.contains(cell) ? cells : cells + [cell]
    }

    private func withBreak(_ breaks: [Int], _ idx: Int) -> [Int] {
        if idx <= 0 || breaks.last == idx { return breaks }
        return breaks + [idx]
    }

    /// Feeds one fix through the GPS filter (FEATURES.md 5.5).
    func addPoint(lat: Double, lng: Double, accuracy: Double? = nil, timestamp: EpochMs? = nil) {
        guard isTracking, !isPaused else { return }
        if let accuracy, accuracy > Geo.maxAccuracyMeters { return }
        let t = now()
        let ts = timestamp ?? t
        // Cached fix from before this walk (or the last resume). A fix that
        // arrives late is kept: locked-screen fixes can be handed over in
        // batches well after they were taken. The speed and gap checks below
        // use each fix's own timestamp, so late fixes are judged by when they
        // were taken, not when they arrived.
        if let activeSince = lastResumeAt ?? startedAt, ts < activeSince { return }
        let pt = RoutePoint(lat: lat, lng: lng, timestamp: ts, accuracy: accuracy)
        let last = routePoints.last
        // Out-of-order delivery.
        if let lastTs = last?.timestamp, ts < lastTs { return }

        guard let last else {
            routePoints = [pt]
            h3Cells = appendCell(h3Cells, lat, lng)
            currentLat = lat
            currentLng = lng
            lastFixAt = ts
            jumpAnchor = nil
            changed(immediate: true)
            return
        }

        let d = Geo.haversineMeters(last.lat, last.lng, lat, lng)

        if let anchor = jumpAnchor {
            let dToAnchor = Geo.haversineMeters(anchor.lat, anchor.lng, lat, lng)
            if dToAnchor < Geo.jumpMinMeters {
                // Confirmed relocation: break the segment, no distance across the gap.
                let idx = routePoints.count
                routePoints = routePoints + [anchor, pt]
                segmentBreaks = withBreak(segmentBreaks, idx)
                h3Cells = appendCell(appendCell(h3Cells, anchor.lat, anchor.lng), lat, lng)
                distanceMeters += dToAnchor >= Geo.minMovementMeters ? dToAnchor : 0
                currentLat = lat
                currentLng = lng
                lastFixAt = ts
                jumpAnchor = nil
                changed(immediate: true)
            } else if d < Geo.jumpMinMeters {
                // Back near the real position: the anchor was spurious.
                jumpAnchor = nil
                addPoint(lat: lat, lng: lng, accuracy: accuracy, timestamp: ts)
            } else {
                // Somewhere else again: the new fix becomes the anchor.
                jumpAnchor = pt
                currentLat = lat
                currentLng = lng
                lastFixAt = ts
                changed()
            }
            return
        }

        // Stationary drift inside either reading's error radius.
        let minMove = max(Geo.minMovementMeters, last.accuracy ?? 0, accuracy ?? 0)
        if d < minMove {
            currentLat = lat
            currentLng = lng
            lastFixAt = ts
            changed()
            return
        }

        let dtMs: Double? = last.timestamp.map { ts - $0 }
        let speed: Double? = (dtMs.map { $0 > 0 } ?? false) ? d / (dtMs! / 1000) : nil
        let believable = speed == nil || speed! <= Geo.maxWalkSpeedMps

        if d >= Geo.jumpMinMeters {
            let sparseWalk = dtMs != nil && dtMs! > 0 && dtMs! <= Self.sparseFixMaxGapMs && believable
            if !sparseWalk {
                jumpAnchor = pt
                currentLat = lat
                currentLng = lng
                lastFixAt = ts
                changed()
                return
            }
        } else if !believable {
            return
        }

        routePoints.append(pt)
        h3Cells = appendCell(h3Cells, lat, lng)
        distanceMeters += d
        currentLat = lat
        currentLng = lng
        lastFixAt = ts
        changed(immediate: true)
    }

    func setPartySize(_ n: Int) {
        partySize = Party.clamp(n)
        changed()
    }

    func setReflectionDraft(_ text: String) {
        reflectionDraft = text
        changed()
    }

    private func foldActive() -> Double {
        activeMsBase + (lastResumeAt.map { max(0, now() - $0) } ?? 0)
    }

    /// `byUser == false` marks an automatic pause (location access lost).
    func pauseWalk(byUser: Bool = true) {
        guard isTracking, !isPaused else { return }
        activeMsBase = foldActive()
        isPaused = true
        pausedByUser = byUser
        lastResumeAt = nil
        segmentBreaks = withBreak(segmentBreaks, routePoints.count)
        jumpAnchor = nil
        changed(immediate: true)
    }

    func resumeWalk() {
        guard isTracking, isPaused else { return }
        isPaused = false
        pausedByUser = false
        lastResumeAt = now()
        segmentBreaks = withBreak(segmentBreaks, routePoints.count)
        jumpAnchor = nil
        changed(immediate: true)
    }

    func markSegmentBreak() {
        guard isTracking else { return }
        let next = withBreak(segmentBreaks, routePoints.count)
        if next.count == segmentBreaks.count { return }
        segmentBreaks = next
        jumpAnchor = nil
        changed()
    }

    /// `at` lets a stale interrupted walk end at its last activity, not now.
    func endWalk(at: EpochMs? = nil) {
        guard isTracking else { return }
        let t = now()
        let start = startedAt ?? t
        let ended = max(start, min(at ?? t, t))
        activeMsBase = foldActive()
        isTracking = false
        isPaused = false
        pausedByUser = false
        endedAt = ended
        lastResumeAt = nil
        jumpAnchor = nil
        changed(immediate: true)
    }

    private func resetFields() {
        isTracking = false
        isPaused = false
        routePoints = []
        segmentBreaks = []
        h3Cells = []
        distanceMeters = 0
        currentLat = nil
        currentLng = nil
        partySize = 1
        startedAt = nil
        endedAt = nil
        walkId = nil
        walkSaved = false
        activeMsBase = 0
        lastResumeAt = nil
        pausedByUser = false
        lastFixAt = nil
        wasInterrupted = false
        reflectionDraft = ""
        jumpAnchor = nil
    }

    /// Clears the walk (keeps the outbox).
    func reset() {
        resetFields()
        changed(immediate: true)
    }

    func clearInterrupted() {
        wasInterrupted = false
    }

    /// Account deletion: wipes ALL walk data including the outbox, and erases
    /// the stored copy so nothing can be re-uploaded under a new identity.
    func purgeAllData() {
        persistence.discardPending()
        resetFields()
        outbox = []
        persistence.removeAll()
        let rec = isRecording
        if rec != wasRecording {
            wasRecording = rec
            for o in recordingObservers { o(rec) }
        }
        for o in outboxObservers { o() }
    }

    /// Ends the walk in progress. An interrupted or paused walk ends at its
    /// last recorded activity. False when no walk was in progress.
    @discardableResult
    func endWalkInProgress() -> Bool {
        guard isTracking else { return false }
        let endAt = (wasInterrupted || isPaused) ? lastWalkActivityAt : nil
        clearInterrupted()
        endWalk(at: endAt)
        return true
    }

    /// Forces pending state to disk (call when the app backgrounds).
    func flushStorage() throws {
        try persistence.flush()
    }

    // MARK: Selectors

    /// Most recent moment the walk was known to be active.
    var lastWalkActivityAt: EpochMs? {
        let candidates = [startedAt, routePoints.last?.timestamp].compactMap { $0 }.filter { $0.isFinite }
        return candidates.max()
    }

    /// endedAt for the payload: recorded End time (or last fix for older
    /// builds), clamped to [startedAt, now].
    func resolveEndedAt(now t: EpochMs? = nil) -> EpochMs {
        let n = t ?? now()
        let start = startedAt ?? n
        let raw = endedAt ?? lastWalkActivityAt ?? n
        return max(min(start, n), min(raw, n))
    }

    /// A walk with no GPS points can only be discarded.
    var canSaveWalk: Bool { !routePoints.isEmpty }
    var hasActiveWalk: Bool { isTracking }
    /// Ended but never queued (app killed on the summary screen).
    var hasUnsavedEndedWalk: Bool { !isTracking && startedAt != nil && !routePoints.isEmpty && !walkSaved }

    func isStaleInterruptedWalk(now t: EpochMs? = nil) -> Bool {
        guard isTracking, wasInterrupted, let last = lastWalkActivityAt else { return false }
        return (t ?? now()) - last > Self.staleWalkMs
    }

    /// Active time (pauses excluded), for the walk timer.
    func activeMs(now t: EpochMs? = nil) -> Double {
        activeMsBase + ((isTracking && !isPaused) ? (lastResumeAt.map { (t ?? now()) - $0 } ?? 0) : 0)
    }

    var distanceMiles: Double { Geo.metersToMiles(distanceMeters) }

    func summary() -> WalkSummaryData {
        WalkSummaryData(walkId: walkId, startedAt: startedAt, endedAt: endedAt, activeMs: activeMs(),
                        distanceMeters: distanceMeters, distanceMiles: distanceMiles, partySize: partySize,
                        routePoints: routePoints, segmentBreaks: segmentBreaks, h3Cells: h3Cells,
                        canSave: canSaveWalk, reflectionDraft: reflectionDraft)
    }

    static func isValidationFailure(_ item: OutboxItem?) -> Bool {
        guard let item, item.permanentlyFailed else { return false }
        return validationStatuses.contains(item.lastStatus ?? 0)
    }

    /// Earliest time a non-permanent item is due, or nil.
    static func nextOutboxAttemptAt(_ outbox: [OutboxItem]) -> EpochMs? {
        outbox.filter { !$0.permanentlyFailed && $0.nextAttemptAt.isFinite }.map(\.nextAttemptAt).min()
    }

    // MARK: Payload

    static func routeJSON(_ points: [RoutePoint]) -> String {
        var s = "["
        s.reserveCapacity(points.count * 80)
        for (i, p) in points.enumerated() {
            if i > 0 { s += "," }
            s += "{\"lat\":\(JSNumber.string(p.lat)),\"lng\":\(JSNumber.string(p.lng))"
            if let t = p.timestamp, t.isFinite { s += ",\"timestamp\":\(JSNumber.string(t))" }
            if let a = p.accuracy, a.isFinite { s += ",\"accuracy\":\(JSNumber.string(a))" }
            s += "}"
        }
        return s + "]"
    }

    /// Decimates to 5000 points, then halves until the JSON fits 1,000,000 chars.
    static func decimatedRouteJSON(_ all: [RoutePoint]) -> String {
        var pts = all
        if pts.count > maxRoutePoints {
            let step = Int((Double(pts.count) / Double(maxRoutePoints)).rounded(.up))
            let lastIdx = all.count - 1
            pts = all.enumerated().filter { $0.offset % step == 0 || $0.offset == lastIdx }.map(\.element)
        }
        var json = routeJSON(pts)
        while json.utf16.count > maxRouteJSONLength && pts.count > 2 {
            let lastIdx = pts.count - 1
            pts = pts.enumerated().filter { $0.offset % 2 == 0 || $0.offset == lastIdx }.map(\.element)
            json = routeJSON(pts)
        }
        return json
    }

    func buildPayload(reflection: String? = nil, campusId: String? = nil, neighborhood: String? = nil) -> WalkPayload {
        let t = now()
        return WalkPayload(
            clientWalkId: walkId ?? makeId(),
            routeJson: Self.decimatedRouteJSON(routePoints),
            h3Cells: Array(h3Cells.prefix(5000)),
            distanceMiles: HexGrid.jsRound(Geo.metersToMiles(distanceMeters) * 10000) / 10000,
            partySize: partySize,
            campusId: campusId,
            neighborhood: neighborhood,
            reflection: reflection,
            startedAt: WalkFormat.isoString(epochMs: startedAt ?? t),
            endedAt: WalkFormat.isoString(epochMs: resolveEndedAt(now: t)))
    }

    // MARK: Outbox data

    /// Queues the walk and makes the queue durable before returning. Throws
    /// if it can't be written (the item stays in memory; never upload then).
    func enqueueWalk(_ payload: WalkPayload) throws {
        if payload.clientWalkId == walkId { walkSaved = true }
        if !outbox.contains(where: { $0.id == payload.clientWalkId }) {
            outbox.append(OutboxItem(id: payload.clientWalkId, payload: payload))
            changed(outbox: true, flushing: true)
        } else {
            changed(flushing: true)
        }
        try persistence.flush()
    }

    /// Replaces the reflection on a queued walk (Retry Save after an edit).
    func updateOutboxReflection(id: String, reflection: String?) throws {
        guard let i = outbox.firstIndex(where: { $0.id == id }), outbox[i].payload.reflection != reflection else { return }
        outbox[i].payload.reflection = reflection
        changed(outbox: true, flushing: true)
        try persistence.flush()
    }

    /// Re-queues a failed item for a background retry after the max backoff.
    func deferOutboxItem(id: String) throws {
        guard let i = outbox.firstIndex(where: { $0.id == id }) else { return }
        outbox[i].isPermanentFailure = false
        outbox[i].nextAttemptAt = now() + Self.outboxMaxBackoffMs
        changed(outbox: true, flushing: true)
        try persistence.flush()
    }

    /// Drops one item (member discarded a walk that won't save).
    func removeOutboxItem(id: String) throws {
        outbox.removeAll { $0.id == id }
        changed(outbox: true, flushing: true)
        try persistence.flush()
    }

    /// Clears permanent flags (all permanent items plus `ids`) so they retry now.
    func clearFailures(ids: [String]?) throws {
        let only = ids.map(Set.init)
        for i in outbox.indices where outbox[i].permanentlyFailed || (only?.contains(outbox[i].id) ?? false) {
            outbox[i].isPermanentFailure = false
            outbox[i].nextAttemptAt = 0
            outbox[i].lastError = nil
        }
        changed(outbox: true, flushing: true)
        try persistence.flush()
    }

    /// Network back / foreground: items that failed only for being offline
    /// become due now.
    func resetNetworkBackoff() {
        let t = now()
        var any = false
        for i in outbox.indices where !outbox[i].permanentlyFailed && outbox[i].lastStatus == 0 && outbox[i].nextAttemptAt > t {
            outbox[i].nextAttemptAt = 0
            any = true
        }
        if any { changed(outbox: true) }
    }

    func markUploaded(id: String) {
        outbox.removeAll { $0.id == id }
        changed(outbox: true)
    }

    func markFailed(id: String, status: Int, message: String?) {
        guard let i = outbox.firstIndex(where: { $0.id == id }) else { return }
        let attempts = outbox[i].attempts + 1
        outbox[i].attempts = attempts
        outbox[i].lastStatus = status
        if Self.validationStatuses.contains(status) {
            outbox[i].nextAttemptAt = Self.neverRetryAt
            outbox[i].isPermanentFailure = true
            outbox[i].lastError = message ?? "The server couldn't save this walk."
        } else {
            let backoff = Self.isTransientStatus(status)
                ? min(Self.outboxBaseBackoffMs * pow(2, Double(attempts - 1)), Self.outboxMaxBackoffMs)
                : Self.outboxMaxBackoffMs
            outbox[i].nextAttemptAt = now() + backoff
            outbox[i].isPermanentFailure = false
            outbox[i].lastError = message ?? "unknown"
        }
        changed(outbox: true)
    }

    var queuedCount: Int { outbox.filter { !$0.permanentlyFailed }.count }
    var failedCount: Int { outbox.filter { $0.permanentlyFailed }.count }
}

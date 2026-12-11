import Foundation
import Network
import Observation

/// An error that carries an HTTP status (0 = no response).
protocol HTTPStatusProviding { var status: Int { get } }
extension APIError: HTTPStatusProviding {}

/// Uploads queued walks (walk-store.ts flushOutbox, outbox-scheduler.ts,
/// walk-actions.ts). One flush at a time; concurrent callers join it.
/// Permanent failures (400/413/422) wait for the member; transient ones
/// (0/408/429/5xx) back off 30 s doubling to 30 min; other 4xx retry every
/// 30 min. Flushes on launch, on a timer to the earliest retry, on
/// foreground and when the network comes back. Observers hear about
/// uploads so screens can refresh.
@Observable
@MainActor
final class Outbox {
    nonisolated static let minTimerMs: Double = 1_000
    nonisolated static let maxTimerMs: Double = 30 * 60_000
    /// Save never keeps the member waiting longer than this.
    nonisolated static let saveUploadTimeoutMs: Double = 25_000
    nonisolated static let suspendedKey = "pw.outbox.uploadsSuspended"

    enum QueuedWalkOutcome: String, Sendable { case uploaded, queued, failed }
    enum EndAndQueueOutcome: String, Sendable { case queued, empty }

    @ObservationIgnored let store: WalkStore
    @ObservationIgnored private let uploader: WalkUploading
    @ObservationIgnored private let flags: StringStore
    /// Waits `ms` milliseconds (injectable for tests).
    @ObservationIgnored var sleep: (Double) async throws -> Void = { ms in
        try await Task.sleep(nanoseconds: UInt64(max(0, ms) * 1_000_000))
    }

    /// True while a flush is running.
    private(set) var isFlushing = false
    /// Uploads are stopped (account deletion in progress or unresolved).
    /// Persisted so a relaunch keeps them stopped until the check resolves.
    private(set) var uploadsSuspended: Bool
    /// Last known network reachability (NWPathMonitor).
    private(set) var isOnline = true

    @ObservationIgnored private var inFlight: Task<OutboxFlushResult, Never>?
    @ObservationIgnored private var inFlightId = 0
    @ObservationIgnored private var schedulerRunning = false
    @ObservationIgnored private var timer: Task<Void, Never>?
    @ObservationIgnored private var uploadObservers: [(Int) -> Void] = []
    @ObservationIgnored private var pathMonitor: NWPathMonitor?

    init(store: WalkStore, uploader: WalkUploading, flags: StringStore = UserDefaultsStringStore()) {
        self.store = store
        self.uploader = uploader
        self.flags = flags
        uploadsSuspended = flags.string(forKey: Self.suspendedKey) == "1"
        store.addOutboxObserver { [weak self] in self?.outboxChanged() }
    }

    // MARK: Read-only views

    var items: [OutboxItem] { store.outbox }
    var queuedCount: Int { store.queuedCount }
    var failedCount: Int { store.failedCount }
    func item(id: String) -> OutboxItem? { store.outbox.first { $0.id == id } }

    /// Called with the upload count after any flush that uploaded walks.
    func addUploadObserver(_ observer: @escaping (Int) -> Void) { uploadObservers.append(observer) }

    private func summarize(uploaded: Int = 0) -> OutboxFlushResult {
        OutboxFlushResult(uploaded: uploaded, queued: store.queuedCount, failed: store.failedCount)
    }

    // MARK: Flush

    /// `resetBackoff`: items that failed only for being offline become due now
    /// (applied even when joining a flush). `onlyIds`: upload just those.
    @discardableResult
    func flush(resetBackoff: Bool = false, onlyIds: [String]? = nil) async -> OutboxFlushResult {
        if resetBackoff { store.resetNetworkBackoff() }
        if let inFlight { return await inFlight.value }
        if uploadsSuspended { return summarize() }
        let only = onlyIds.map(Set.init)
        inFlightId += 1
        let myId = inFlightId
        let task = Task { @MainActor [weak self] () -> OutboxFlushResult in
            guard let self else { return OutboxFlushResult(uploaded: 0, queued: 0, failed: 0) }
            return await self.run(only: only)
        }
        inFlight = task
        isFlushing = true
        let result = await task.value
        if inFlightId == myId {
            inFlight = nil
            isFlushing = false
        }
        if result.uploaded > 0 { for o in uploadObservers { o(result.uploaded) } }
        return result
    }

    private func run(only: Set<String>?) async -> OutboxFlushResult {
        // Make the newest queue durable before any network side effect.
        do { try store.flushStorage() } catch { return summarize() }
        var uploaded = 0
        var attempted = Set<String>()
        func takeDue() -> [OutboxItem] {
            let t = store.now()
            return store.outbox.filter {
                !$0.permanentlyFailed && $0.nextAttemptAt <= t && !attempted.contains($0.id) && (only?.contains($0.id) ?? true)
            }
        }
        var due = takeDue()
        while !due.isEmpty && !uploadsSuspended {
            for item in due {
                if uploadsSuspended { break }
                attempted.insert(item.id)
                guard let current = store.outbox.first(where: { $0.id == item.id }) else { continue }
                do {
                    _ = try await uploader.createWalk(current.payload)
                    store.markUploaded(id: item.id)
                    uploaded += 1
                } catch {
                    let status = (error as? HTTPStatusProviding)?.status ?? 0
                    let message: String
                    if let api = error as? APIError { message = api.message } else { message = (error as NSError).localizedDescription }
                    store.markFailed(id: item.id, status: status, message: message)
                }
            }
            due = takeDue()
        }
        try? store.flushStorage()
        return summarize(uploaded: uploaded)
    }

    /// Clears failures (every permanent item, plus `ids`) and uploads
    /// (only `ids` when given).
    @discardableResult
    func retry(ids: [String]? = nil) async -> OutboxFlushResult {
        do { try store.clearFailures(ids: ids) } catch { return summarize() }
        return await flush(onlyIds: ids)
    }

    /// Uploads one queued walk (the one just saved), waiting at most
    /// `timeoutMs`. The upload keeps going in the background.
    func uploadQueuedWalk(id: String, retry: Bool = false, timeoutMs: Double = Outbox.saveUploadTimeoutMs) async -> QueuedWalkOutcome {
        let upload = Task { @MainActor [weak self] in
            guard let self else { return }
            if retry { await self.retry(ids: [id]) } else { await self.flush(onlyIds: [id]) }
        }
        // Whichever finishes first resumes; the upload keeps running.
        let sleeper = sleep
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            let once = ResumeOnce(cont)
            Task { @MainActor in await upload.value; once.resume() }
            Task { @MainActor in try? await sleeper(timeoutMs); once.resume() }
        }
        guard let item = store.outbox.first(where: { $0.id == id }) else { return .uploaded }
        return item.permanentlyFailed ? .failed : .queued
    }

    /// "End it and start new": ends the old walk and queues it (with its
    /// reflection draft), then clears it. A walk with no points is dropped.
    /// Throws if the queue can't be written; the walk stays ended and unsaved.
    func endWalkAndQueue(campusId: String?) throws -> EndAndQueueOutcome {
        store.endWalkInProgress()
        if store.startedAt == nil || store.walkSaved || !store.canSaveWalk {
            store.reset()
            return .empty
        }
        let draft = store.reflectionDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        let payload = store.buildPayload(reflection: draft.isEmpty ? nil : draft, campusId: campusId)
        try store.enqueueWalk(payload)
        store.reset()
        Task { @MainActor [weak self] in await self?.flush(onlyIds: [payload.clientWalkId]) }
        return .queued
    }

    // MARK: Suspension (account deletion)

    /// Stops uploads and waits out an in-flight flush. Await this BEFORE
    /// sending the delete request. Persisted across launches.
    func suspendUploads() async {
        uploadsSuspended = true
        flags.set("1", forKey: Self.suspendedKey)
        if let inFlight { _ = await inFlight.value }
    }

    func resumeUploads() {
        uploadsSuspended = false
        flags.set(nil, forKey: Self.suspendedKey)
    }

    // MARK: Scheduler

    /// Delay until the next flush is due, clamped to 1 s...30 min, or nil.
    static func timerDelay(_ outbox: [OutboxItem], now: EpochMs) -> Double? {
        guard let next = WalkStore.nextOutboxAttemptAt(outbox) else { return nil }
        return min(maxTimerMs, max(minTimerMs, next - now))
    }

    /// Flushes now, then whenever the earliest retry comes due, rescheduling
    /// on every outbox change, until `stopScheduler()`.
    func startScheduler() {
        schedulerRunning = true
        Task { @MainActor [weak self] in
            await self?.flush()
            self?.schedule()
        }
    }

    func stopScheduler() {
        schedulerRunning = false
        timer?.cancel()
        timer = nil
    }

    private func outboxChanged() {
        if schedulerRunning && !isFlushing { schedule() }
    }

    private func schedule() {
        timer?.cancel()
        timer = nil
        guard schedulerRunning, let delay = Self.timerDelay(store.outbox, now: store.now()) else { return }
        let sleeper = sleep
        timer = Task { @MainActor [weak self] in
            do { try await sleeper(delay) } catch { return }
            guard let self, !Task.isCancelled, self.schedulerRunning else { return }
            self.timer = nil
            await self.flush()
            self.schedule()
        }
    }

    /// Foreground: stop the timer, flush with reset backoff, restart.
    /// Background: stop the timer.
    func appDidBecomeActive() {
        stopScheduler()
        schedulerRunning = true
        Task { @MainActor [weak self] in
            await self?.flush(resetBackoff: true)
            self?.schedule()
        }
    }

    func appDidEnterBackground() {
        stopScheduler()
        try? store.flushStorage()
    }

    /// Starts NWPathMonitor; a satisfied path flushes with reset backoff.
    func startNetworkMonitor() {
        guard pathMonitor == nil else { return }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.isOnline = online
                if online { await self.flush(resetBackoff: true) }
            }
        }
        monitor.start(queue: DispatchQueue(label: "pw.outbox.network"))
        pathMonitor = monitor
    }

    func stopNetworkMonitor() {
        pathMonitor?.cancel()
        pathMonitor = nil
    }
}

/// Resumes a continuation exactly once.
private final class ResumeOnce: @unchecked Sendable {
    private let lock = NSLock()
    private var cont: CheckedContinuation<Void, Never>?
    init(_ cont: CheckedContinuation<Void, Never>) { self.cont = cont }
    func resume() {
        lock.lock()
        let c = cont
        cont = nil
        lock.unlock()
        c?.resume()
    }
}

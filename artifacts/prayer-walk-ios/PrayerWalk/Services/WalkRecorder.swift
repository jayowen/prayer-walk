import Foundation
import CoreLocation
import Observation

/// Location delivery for walks (lib/location/walk-location-task.ts and the
/// Walk screen's lifecycle rules). When In Use permission only. Background
/// updates are allowed only while a walk is recording, with the blue status
/// bar pill. No significant-location-change monitoring (DECISIONS.md 8).
///
/// Updates stop automatically on any transition out of recording (pause,
/// end, discard, reset, account deletion), whichever screen caused it.
@Observable
@MainActor
final class WalkRecorder: NSObject {
    enum Permission: Equatable, Sendable {
        case notDetermined, denied, restricted, whenInUse, always
        var isGranted: Bool { self == .whenInUse || self == .always }
    }

    @ObservationIgnored let store: WalkStore
    @ObservationIgnored private let manager: CLLocationManager
    @ObservationIgnored private var permissionWaiters: [CheckedContinuation<Permission, Never>] = []
    @ObservationIgnored private var oneShotWaiters: [CheckedContinuation<CLLocation?, Never>] = []
    @ObservationIgnored private var quality = GPSQualityTracker()

    /// Current authorization.
    private(set) var permission: Permission = .notDetermined
    /// False when the member turned Precise Location off.
    private(set) var hasPreciseLocation = true
    /// True while walk location updates are running.
    private(set) var isUpdating = false
    /// Walk-screen GPS banner state; nil until the first relevant fix.
    private(set) var status: WalkLocationStatus?
    /// Latest raw fix (any accuracy), for pre-centering maps.
    private(set) var lastLocation: CLLocation?

    init(store: WalkStore, manager: CLLocationManager = CLLocationManager()) {
        self.store = store
        self.manager = manager
        super.init()
        manager.delegate = self
        permission = Self.map(manager.authorizationStatus)
        hasPreciseLocation = manager.accuracyAuthorization == .fullAccuracy
        store.addRecordingObserver { [weak self] recording in
            if !recording { self?.stopUpdates() }
        }
    }

    private static func map(_ s: CLAuthorizationStatus) -> Permission {
        switch s {
        case .notDetermined: return .notDetermined
        case .restricted: return .restricted
        case .denied: return .denied
        case .authorizedAlways: return .always
        case .authorizedWhenInUse: return .whenInUse
        @unknown default: return .denied
        }
    }

    // MARK: Permission

    /// Asks for When In Use access if not decided. Never starts updates.
    func requestPermission() async -> Permission {
        let current = Self.map(manager.authorizationStatus)
        guard current == .notDetermined else {
            permission = current
            return current
        }
        return await withCheckedContinuation { cont in
            permissionWaiters.append(cont)
            manager.requestWhenInUseAuthorization()
        }
    }

    // MARK: Walk actions (store + updates together)

    /// Starts a new walk and its location updates. Returns false when
    /// location access is not granted (the walk is not started).
    @discardableResult
    func beginWalk(partySize: Int) async -> Bool {
        guard await requestPermission().isGranted else { return false }
        store.startWalk(partySize: partySize)
        startUpdates()
        return true
    }

    /// Member tapped Pause. The GPS quality banner clears with it (walk.tsx).
    func pause() {
        store.pauseWalk(byUser: true)
        status = nil
    }

    /// Member tapped Resume.
    @discardableResult
    func resume() async -> Bool {
        guard await requestPermission().isGranted else { return false }
        store.resumeWalk()
        startUpdates()
        return true
    }

    /// Interrupted walk (app was killed): clear the flag, resume, break the
    /// segment, restart updates. Resume first so the first fix is not older
    /// than the resume.
    @discardableResult
    func resumeInterruptedWalk() async -> Bool {
        guard await requestPermission().isGranted else { return false }
        store.clearInterrupted()
        store.resumeWalk()
        store.markSegmentBreak()
        startUpdates()
        return true
    }

    /// Ends the walk (updates stop via the recording observer) and returns
    /// the summary.
    func endWalk(at: EpochMs? = nil) -> WalkSummaryData {
        store.endWalk(at: at)
        return store.summary()
    }

    // MARK: Updates

    /// Starts walk location updates. Assumes permission is granted. Resets
    /// the GPS quality tracker and banner status.
    func startUpdates() {
        quality.reset()
        status = nil
        manager.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        manager.distanceFilter = 5
        manager.activityType = .fitness
        manager.pausesLocationUpdatesAutomatically = false
        if Self.hasLocationBackgroundMode {
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
        }
        manager.startUpdatingLocation()
        isUpdating = true
    }

    /// Stops every walk location source. Safe when nothing is running.
    func stopUpdates() {
        manager.stopUpdatingLocation()
        if Self.hasLocationBackgroundMode {
            manager.allowsBackgroundLocationUpdates = false
        }
        isUpdating = false
    }

    /// Launch cleanup: if no walk is actively recording, make sure nothing
    /// is collecting location.
    func stopUpdatesIfIdle() {
        if !store.isRecording { stopUpdates() }
    }

    /// App returned to the foreground mid-walk: if updates are not running,
    /// break the segment (never bridge the gap) and restart them.
    func appDidBecomeActive() {
        guard store.isRecording else { return }
        if !isUpdating {
            store.markSegmentBreak()
            startUpdates()
        }
    }

    /// App went to the background: force the walk to disk.
    func appDidEnterBackground() {
        try? store.flushStorage()
    }

    /// One-shot fix for centering a map (Balanced = hundred meters). Nil when
    /// denied or unavailable.
    func currentLocation() async -> CLLocation? {
        guard Self.map(manager.authorizationStatus).isGranted else { return nil }
        if isUpdating, let lastLocation, Date().timeIntervalSince(lastLocation.timestamp) < 30 { return lastLocation }
        return await withCheckedContinuation { cont in
            oneShotWaiters.append(cont)
            if !isUpdating { manager.desiredAccuracy = kCLLocationAccuracyHundredMeters }
            manager.requestLocation()
        }
    }

    static var hasLocationBackgroundMode: Bool {
        (Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])?.contains("location") ?? false
    }

    // MARK: Feeding (testable without CoreLocation)

    /// Applies a delivery: oldest first into the walk store, then updates the
    /// GPS quality banner (emitted only when it changes).
    func feed(_ fixes: [LocationFix]) {
        guard !fixes.isEmpty else { return }
        LocationFix.applyBatch(fixes) { lat, lng, acc, ts in
            store.addPoint(lat: lat, lng: lng, accuracy: acc, timestamp: ts)
        }
        var accepted = false
        for f in fixes {
            quality.observe(f.accuracy)
            if GPSQualityTracker.isAccuracyAcceptable(f.accuracy) { accepted = true }
        }
        let q = quality.quality
        if accepted {
            emit(WalkLocationStatus(ok: true, message: nil, quality: .good))
        } else if q == .approximate {
            emit(WalkLocationStatus(ok: false, message: WalkLocationStatus.preciseLocationOffMessage, quality: q))
        } else if q == .weak {
            emit(WalkLocationStatus(ok: false, message: WalkLocationStatus.weakGPSMessage, quality: q))
        }
    }

    private func emit(_ s: WalkLocationStatus) {
        if status != s { status = s }
    }

    fileprivate func handle(locations: [CLLocation]) {
        if let last = locations.last { lastLocation = last }
        if !oneShotWaiters.isEmpty, let last = locations.last {
            let waiters = oneShotWaiters
            oneShotWaiters = []
            waiters.forEach { $0.resume(returning: last) }
        }
        guard isUpdating else { return }
        feed(locations.map(LocationFix.init))
    }

    fileprivate func handle(error: Error) {
        if !oneShotWaiters.isEmpty {
            let waiters = oneShotWaiters
            oneShotWaiters = []
            waiters.forEach { $0.resume(returning: nil) }
        }
        guard isUpdating else { return }
        if GPSQualityTracker.isTransientLocationError(error) { return }
        emit(WalkLocationStatus(ok: false, message: WalkLocationStatus.failedMessage, quality: nil))
    }

    fileprivate func handleAuthorizationChange() {
        let p = Self.map(manager.authorizationStatus)
        permission = p
        hasPreciseLocation = manager.accuracyAuthorization == .fullAccuracy
        if p != .notDetermined {
            let waiters = permissionWaiters
            permissionWaiters = []
            waiters.forEach { $0.resume(returning: p) }
        }
        // Access lost mid-walk: automatic pause (resumable, not by user).
        if !p.isGranted && p != .notDetermined && store.isRecording {
            store.pauseWalk(byUser: false)
        }
    }
}

extension WalkRecorder: CLLocationManagerDelegate {
    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        MainActor.assumeIsolated { self.handle(locations: locations) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        MainActor.assumeIsolated { self.handle(error: error) }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated { self.handleAuthorizationChange() }
    }
}

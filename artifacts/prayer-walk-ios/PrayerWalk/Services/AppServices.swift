import Foundation
import SwiftUI
import Observation

/// Wires every core service together. Create one at app launch, inject it
/// with `.environment(services)` (or the individual stores), call
/// `bootstrap()` once, and forward scene phase changes.
@Observable
@MainActor
final class AppServices {
    let identity: DeviceIdentity
    let api: APIClient
    let walkStore: WalkStore
    let outbox: Outbox
    let recorder: WalkRecorder
    let session: SessionStore
    let data: DataStore
    let speech: SpeechService

    @ObservationIgnored private var bootstrapped = false

    init(settings: StringStore = UserDefaultsStringStore(),
         fileStore: WalkFileStore = DiskWalkFileStore(),
         baseURL: URL = APIConfig.baseURL) {
        let identity = DeviceIdentity(fallback: settings)
        self.identity = identity
        api = APIClient(baseURL: baseURL) { await identity.deviceId() }
        walkStore = WalkStore(fileStore: fileStore)
        outbox = Outbox(store: walkStore, uploader: api, flags: settings)
        recorder = WalkRecorder(store: walkStore)
        session = SessionStore(api: api, identity: identity, settings: settings, walkStore: walkStore, outbox: outbox)
        data = DataStore(api: api)
        speech = SpeechService()

        outbox.addUploadObserver { [weak self] _ in
            guard let self else { return }
            Task { await self.data.refreshAfterUpload() }
        }
        session.onProfileChanged = { [weak self] profile in
            self?.data.campaignCampusId = profile?.campusId.flatMap { $0.isEmpty ? nil : $0 }
        }
        session.onAccountDeleted = { [weak self] in
            self?.data.clearAll()
        }
    }

    /// Launch work: stop stray location updates, resolve an unconfirmed
    /// deletion, start the outbox scheduler and network monitor, load the
    /// profile.
    func bootstrap() async {
        guard !bootstrapped else { return }
        bootstrapped = true
        recorder.stopUpdatesIfIdle()
        outbox.startNetworkMonitor()
        await session.resolvePendingDeletionIfNeeded()
        outbox.startScheduler()
        data.startBoundaryRefresh()
        await session.loadProfile()
    }

    /// Forward `@Environment(\.scenePhase)` changes here.
    func scenePhaseChanged(_ phase: ScenePhase) {
        switch phase {
        case .active:
            recorder.appDidBecomeActive()
            outbox.appDidBecomeActive()
            data.startBoundaryRefresh()
            Task {
                await session.loadProfile()
                await data.refreshLoaded()
            }
        case .background:
            recorder.appDidEnterBackground()
            outbox.appDidEnterBackground()
            data.stopBoundaryRefresh()
        case .inactive:
            try? walkStore.flushStorage()
        @unknown default:
            break
        }
    }
}

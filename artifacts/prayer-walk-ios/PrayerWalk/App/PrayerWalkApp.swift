import SwiftUI

/// App entry. Builds the core services once (which also runs the one-time
/// import of the RN app's data before the walk store loads), injects every
/// store into the environment, runs launch work (stray location cleanup,
/// pending deletion check, outbox scheduler and network monitor, 10-minute
/// public data refresh, profile load) and forwards scene phase changes
/// (foreground: flush outbox with reset backoff, restart dead walk updates,
/// refetch; background: write the walk to disk, stop timers).
@main
struct PrayerWalkApp: App {
    @State private var services = AppServices()
    @State private var router = AppRouter()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        TabBarAppearance.apply()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(services)
                .environment(services.session)
                .environment(services.data)
                .environment(services.walkStore)
                .environment(services.recorder)
                .environment(services.outbox)
                .environment(services.speech)
                .environment(router)
                .preferredColorScheme(.dark)
                .tint(Theme.Colors.accent)
                .task { await services.bootstrap() }
        }
        .onChange(of: scenePhase) { _, phase in
            services.scenePhaseChanged(phase)
            if phase == .background {
                // Walk screen rule (FEATURES 4.7): flush the outbox on background
                // while a walk exists. Location background mode keeps a
                // recording walk alive long enough to finish.
                if services.walkStore.isTracking {
                    Task { await services.outbox.flush() }
                }
            }
        }
    }
}

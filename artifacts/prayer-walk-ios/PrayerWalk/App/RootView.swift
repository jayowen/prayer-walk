import SwiftUI
import UIKit

/// Root gate (FEATURES 2.1): the tabs show at launch; once `GET /users/me`
/// loads with no campus the root swaps to Register (registration never shown)
/// or Onboarding. These are root replacements with no back gesture.
struct RootView: View {
    @Environment(SessionStore.self) private var session
    @Environment(AppRouter.self) private var router

    enum Route: Equatable { case tabs, register, onboarding }

    @State private var route: Route = .tabs

    var body: some View {
        ZStack {
            Theme.Colors.background.ignoresSafeArea()
            switch route {
            case .tabs:
                MainTabView(onAccountDeleted: {
                    router.dismissToTabs()
                    route = .register
                })
                .transition(.opacity)
            case .register:
                RegisterView(onContinue: { route = .onboarding })
                    .transition(.opacity)
            case .onboarding:
                OnboardingView(onComplete: {
                    route = .tabs
                    Task { await session.loadProfile() }
                })
                .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: route)
        .onAppear { applyEntryRoute(session.entryRoute) }
        .onChange(of: session.entryRoute) { _, r in applyEntryRoute(r) }
    }

    private func applyEntryRoute(_ r: SessionStore.EntryRoute) {
        guard route == .tabs else { return }
        switch r {
        case .register: route = .register
        case .onboarding: route = .onboarding
        case .home, .unknown: break
        }
    }
}

/// Five tabs in order: Map, Prompts, Walks, Stories, Profile. The walk flow (Walk then
/// Summary) is a full-screen cover so the tab bar never stacks twice.
struct MainTabView: View {
    var onAccountDeleted: () -> Void

    @Environment(AppRouter.self) private var router
    @Environment(SpeechService.self) private var speech

    var body: some View {
        @Bindable var router = router
        TabView(selection: $router.selectedTab) {
            MapTabView()
                .tabItem { Label("Map", systemImage: router.selectedTab == .map ? "map.fill" : "map") }
                .tag(AppRouter.Tab.map)
            PromptsTabView()
                .tabItem { Label("Prompts", systemImage: router.selectedTab == .prompts ? "book.fill" : "book") }
                .tag(AppRouter.Tab.prompts)
            WalksTabView()
                .tabItem { Label("Walks", systemImage: "figure.walk") }
                .tag(AppRouter.Tab.walks)
            StoriesTabView()
                .tabItem { Label("Stories", systemImage: router.selectedTab == .stories ? "text.bubble.fill" : "text.bubble") }
                .tag(AppRouter.Tab.stories)
            ProfileTabView(onAccountDeleted: onAccountDeleted)
                .tabItem { Label("Profile", systemImage: router.selectedTab == .profile ? "person.fill" : "person") }
                .tag(AppRouter.Tab.profile)
        }
        // Tabs stay mounted; read-aloud must not keep playing over another tab.
        .onChange(of: router.selectedTab) { _, _ in speech.stop() }
        .fullScreenCover(item: $router.walkRoute) { route in
            WalkFlowView(route: route)
        }
    }
}

/// Hosts the Walk screen or the Summary inside the full-screen cover. Swapping
/// the route is the RN `replace`; swipe-back is not possible on either.
struct WalkFlowView: View {
    let route: AppRouter.WalkRoute

    var body: some View {
        ZStack {
            Theme.Colors.background.ignoresSafeArea()
            switch route {
            case .walk: WalkScreenView()
            case .summary: WalkSummaryView()
            }
        }
        // Already full screen: its modals are overlays, so they never fight
        // the party size and prompts sheets for the presenter.
        .environment(\.appModalPresentation, .overlay)
        .preferredColorScheme(.dark)
    }
}

/// Older iOS: blurred dark bar, active = brand accent, inactive = muted. iOS 26 keeps
/// the system Liquid Glass bar untouched.
enum TabBarAppearance {
    static func apply() {
        if #available(iOS 26, *) { return }
        let appearance = UITabBarAppearance()
        appearance.configureWithTransparentBackground()
        appearance.backgroundEffect = UIBlurEffect(style: .systemChromeMaterialDark)
        appearance.shadowColor = .clear
        let inactive = UIColor(Theme.Colors.mutedForeground)
        let active = UIColor(Theme.Colors.accent)
        for layout in [appearance.stackedLayoutAppearance, appearance.inlineLayoutAppearance, appearance.compactInlineLayoutAppearance] {
            layout.normal.iconColor = inactive
            layout.normal.titleTextAttributes = [.foregroundColor: inactive]
            layout.selected.iconColor = active
            layout.selected.titleTextAttributes = [.foregroundColor: active]
        }
        UITabBar.appearance().standardAppearance = appearance
        UITabBar.appearance().scrollEdgeAppearance = appearance
    }
}

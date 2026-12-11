import SwiftUI
import Observation

/// App navigation (FEATURES 2). The walk flow (Walk screen, then Summary) is a
/// full-screen cover over the tab bar; "replace" swaps the route in place and
/// "dismiss to tabs" clears it, so a second tab bar is never stacked.
@Observable
@MainActor
final class AppRouter {
    enum WalkRoute: String, Identifiable {
        case walk, summary
        var id: String { rawValue }
    }

    enum Tab: Hashable { case map, prompts, walks, stories, profile }

    /// iOS can't present a second modal while one is animating out.
    static let modalDismissDelay: Duration = .milliseconds(350)

    var walkRoute: WalkRoute?
    var selectedTab: Tab = .map

    func openWalk() { walkRoute = .walk }
    func openSummary() { walkRoute = .summary }
    func dismissToTabs() { walkRoute = nil }
}

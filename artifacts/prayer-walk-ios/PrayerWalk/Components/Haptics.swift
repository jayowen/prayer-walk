import UIKit

/// Thin wrapper over UIKit feedback generators (the RN app used expo-haptics).
enum Haptics {
    /// Haptics.selectionAsync()
    static func selection() {
        UISelectionFeedbackGenerator().selectionChanged()
    }

    /// Haptics.impactAsync(style)
    static func impact(_ style: UIImpactFeedbackGenerator.FeedbackStyle = .medium) {
        UIImpactFeedbackGenerator(style: style).impactOccurred()
    }

    /// Haptics.notificationAsync(type)
    static func notify(_ type: UINotificationFeedbackGenerator.FeedbackType) {
        UINotificationFeedbackGenerator().notificationOccurred(type)
    }

    static func success() { notify(.success) }
}

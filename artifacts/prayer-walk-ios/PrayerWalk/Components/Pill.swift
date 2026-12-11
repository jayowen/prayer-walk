import SwiftUI

/// Port of components/Pill.tsx. Passing `onPress` makes it tappable.
/// `isActive` nil means a plain (non-selectable) pill; true/false sets the selected trait.
struct Pill<Icon: View>: View {
    let label: String
    var isActive: Bool?
    var onPress: (() -> Void)?
    @ViewBuilder var icon: () -> Icon

    init(_ label: String, isActive: Bool? = nil, onPress: (() -> Void)? = nil, @ViewBuilder icon: @escaping () -> Icon) {
        self.label = label
        self.isActive = isActive
        self.onPress = onPress
        self.icon = icon
    }

    var body: some View {
        if let onPress {
            Button(action: onPress) { content }
                .buttonStyle(PillPressStyle())
                .accessibilityLabel(label)
                .accessibilityAddTraits(isActive == true ? [.isButton, .isSelected] : .isButton)
        } else {
            content
        }
    }

    private var content: some View {
        HStack(spacing: 6) {
            icon()
            Text(label)
                .font(Typography.font(.medium, size: 14, relativeTo: .subheadline))
                .foregroundStyle(isActive == true ? Theme.Colors.primaryForeground : Theme.Colors.foreground)
        }
        .padding(.vertical, 8)
        .padding(.horizontal, 16)
        .background(isActive == true ? Theme.Colors.accent : Theme.Colors.secondary, in: Capsule())
    }
}

extension Pill where Icon == EmptyView {
    init(_ label: String, isActive: Bool? = nil, onPress: (() -> Void)? = nil) {
        self.init(label, isActive: isActive, onPress: onPress) { EmptyView() }
    }
}

private struct PillPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.8 : 1)
    }
}

#Preview("Pill") {
    HStack {
        Pill("All", isActive: true) {}
        Pill("Nearby", isActive: false) {}
        Pill("Static")
        Pill("Icon") { Image(systemName: "mappin").foregroundStyle(Theme.Colors.foreground) }
    }
    .padding()
    .background(Theme.Colors.background)
}

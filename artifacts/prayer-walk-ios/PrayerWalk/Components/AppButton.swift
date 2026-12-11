import SwiftUI

enum AppButtonVariant {
    case primary, secondary, outline, ghost
    /// Filled destructive. The RN app used `outline` with destructive label text; see `destructiveOutline`.
    case destructive
    /// Outline with destructive-colored label (the "Discard Walk" pattern).
    case destructiveOutline
}

enum AppButtonSize {
    case regular, small, large, icon
}

/// Port of components/Button.tsx, plus loading and haptics.
struct AppButton<Label: View>: View {
    var variant: AppButtonVariant
    var size: AppButtonSize
    var isLoading: Bool
    var isDisabled: Bool
    var haptic: Bool
    var action: () -> Void
    @ViewBuilder var label: () -> Label

    init(
        variant: AppButtonVariant = .primary,
        size: AppButtonSize = .regular,
        isLoading: Bool = false,
        isDisabled: Bool = false,
        haptic: Bool = true,
        action: @escaping () -> Void,
        @ViewBuilder label: @escaping () -> Label
    ) {
        self.variant = variant
        self.size = size
        self.isLoading = isLoading
        self.isDisabled = isDisabled
        self.haptic = haptic
        self.action = action
        self.label = label
    }

    var body: some View {
        Button {
            guard !isLoading else { return }
            if haptic { Haptics.impact(.light) }
            action()
        } label: {
            ZStack {
                label().opacity(isLoading ? 0 : 1)
                if isLoading {
                    ProgressView().tint(labelColor)
                }
            }
        }
        .buttonStyle(AppButtonStyle(variant: variant, size: size, labelColor: labelColor))
        .disabled(isDisabled || isLoading)
        .opacity(isDisabled ? 0.5 : 1)
        .accessibilityAddTraits(.isButton)
    }

    private var labelColor: Color {
        switch variant {
        case .primary: return Theme.Colors.primaryForeground
        case .destructive: return Theme.Colors.destructiveForeground
        case .destructiveOutline: return Theme.Colors.accentText
        case .secondary, .outline, .ghost: return Theme.Colors.foreground
        }
    }
}

extension AppButton where Label == Text {
    /// Text-label convenience. Uses Inter SemiBold 16 (primary) or Medium 16 (others) like the RN app.
    init(
        _ title: String,
        variant: AppButtonVariant = .primary,
        size: AppButtonSize = .regular,
        isLoading: Bool = false,
        isDisabled: Bool = false,
        haptic: Bool = true,
        action: @escaping () -> Void
    ) {
        let weight: InterWeight = (variant == .primary || variant == .destructive) ? .semibold : .medium
        self.init(
            variant: variant, size: size, isLoading: isLoading, isDisabled: isDisabled,
            haptic: haptic, action: action
        ) {
            Text(title).font(Typography.font(weight, size: 16))
        }
    }
}

struct AppButtonStyle: ButtonStyle {
    let variant: AppButtonVariant
    let size: AppButtonSize
    let labelColor: Color

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous)
        configuration.label
            .foregroundStyle(labelColor)
            .multilineTextAlignment(.center)
            .padding(.vertical, vPad)
            .padding(.horizontal, hPad)
            .frame(width: size == .icon ? 44 : nil, height: size == .icon ? 44 : nil)
            .frame(maxWidth: size == .icon ? nil : .infinity)
            .background(background, in: shape)
            .overlay { if bordered { shape.strokeBorder(borderColor, lineWidth: 1) } }
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.8 : 1)
    }

    private var vPad: CGFloat {
        switch size {
        case .regular: return 14
        case .small: return 8
        case .large: return 18
        case .icon: return 0
        }
    }

    private var hPad: CGFloat {
        switch size {
        case .regular: return 24
        case .small: return 16
        case .large: return 32
        case .icon: return 0
        }
    }

    private var background: Color {
        switch variant {
        case .primary: return Theme.Colors.accent
        case .destructive: return Theme.Colors.destructive
        case .secondary: return Theme.Colors.card
        case .outline, .ghost, .destructiveOutline: return .clear
        }
    }

    private var bordered: Bool { variant == .outline || variant == .destructiveOutline }
    private var borderColor: Color { Theme.Colors.border }
}

#Preview("AppButton") {
    ScrollView {
        VStack(spacing: 12) {
            AppButton("Primary") {}
            AppButton("Secondary", variant: .secondary) {}
            AppButton("Outline", variant: .outline) {}
            AppButton("Ghost", variant: .ghost) {}
            AppButton("Delete", variant: .destructive) {}
            AppButton("Discard Walk", variant: .destructiveOutline) {}
            AppButton("Loading", isLoading: true) {}
            AppButton("Disabled", isDisabled: true) {}
            HStack {
                AppButton("Small", size: .small) {}
                AppButton("Large", size: .large) {}
                AppButton(size: .icon) {} label: { Image(systemName: "xmark") }
            }
        }
        .padding()
    }
    .background(Theme.Colors.background)
}

import SwiftUI

enum AppCardVariant { case `default`, elevated }

/// Port of components/Card.tsx: card background, 16 radius, 16 padding, clipped.
struct AppCard<Content: View>: View {
    var variant: AppCardVariant
    @ViewBuilder var content: () -> Content

    init(variant: AppCardVariant = .default, @ViewBuilder content: @escaping () -> Content) {
        self.variant = variant
        self.content = content
    }

    var body: some View {
        content()
            .padding(Theme.Spacing.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Colors.card)
            .clipShape(RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
            .shadow(
                color: variant == .elevated ? .black.opacity(0.1) : .clear,
                radius: variant == .elevated ? 8 : 0, x: 0, y: variant == .elevated ? 2 : 0
            )
    }
}

#Preview("AppCard") {
    VStack(spacing: 16) {
        AppCard { AppText("Default card") }
        AppCard(variant: .elevated) { AppText("Elevated card") }
    }
    .padding()
    .background(Theme.Colors.background)
}

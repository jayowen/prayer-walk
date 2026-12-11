import SwiftUI

enum AppTextColor {
    case `default`, muted, accent
    /// Text-safe red. `accentLight` in the RN app rendered the same red.
    case accentText

    static let accentLight: AppTextColor = .accentText

    var color: Color {
        switch self {
        case .default: return Theme.Colors.text
        case .muted: return Theme.Colors.mutedForeground
        case .accent: return Theme.Colors.accent
        case .accentText: return Theme.Colors.accentText
        }
    }
}

/// Port of components/Text.tsx.
struct AppText: View {
    let text: String
    var variant: TextVariant
    var color: AppTextColor
    var weight: InterWeight?

    init(_ text: String, variant: TextVariant = .body, color: AppTextColor = .default, weight: InterWeight? = nil) {
        self.text = text
        self.variant = variant
        self.color = color
        self.weight = weight
    }

    var body: some View {
        let w = weight ?? variant.defaultWeight
        Text(text)
            .font(Typography.font(w, size: variant.size, relativeTo: variant.textStyle))
            .lineSpacing(Typography.lineSpacing(weight: w, size: variant.size, lineHeight: variant.lineHeight))
            .foregroundStyle(color.color)
    }
}

#Preview("AppText") {
    VStack(alignment: .leading, spacing: 8) {
        AppText("Heading one", variant: .h1)
        AppText("Heading two", variant: .h2)
        AppText("Heading three", variant: .h3)
        AppText("Body text for prayer walk copy.")
        AppText("Small body text", variant: .bodySm, color: .muted)
        AppText("CAPTION", variant: .caption, color: .accentText)
        AppText("Bold body", weight: .bold)
    }
    .padding()
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Theme.Colors.background)
}

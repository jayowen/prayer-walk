import SwiftUI
import UIKit

/// Inter weights used by the Expo app: Inter_400Regular, 500Medium, 600SemiBold, 700Bold.
/// Font files live in Resources/Fonts and are registered through UIAppFonts in Info.plist.
enum InterWeight {
    case regular, medium, semibold, bold

    /// PostScript name of the bundled .ttf.
    var fontName: String {
        switch self {
        case .regular: return "Inter-Regular"
        case .medium: return "Inter-Medium"
        case .semibold: return "Inter-SemiBold"
        case .bold: return "Inter-Bold"
        }
    }
}

/// Text variants from components/Text.tsx.
enum TextVariant {
    case h1, h2, h3, body, bodySm, caption

    var size: CGFloat {
        switch self {
        case .h1: return 32
        case .h2: return 24
        case .h3: return 20
        case .body: return 16
        case .bodySm: return 14
        case .caption: return 12
        }
    }

    var lineHeight: CGFloat {
        switch self {
        case .h1: return 40
        case .h2: return 32
        case .h3: return 28
        case .body: return 24
        case .bodySm: return 20
        case .caption: return 16
        }
    }

    var defaultWeight: InterWeight {
        switch self {
        case .h1: return .bold
        case .h2, .h3: return .semibold
        case .body, .bodySm: return .regular
        case .caption: return .medium
        }
    }

    var textStyle: Font.TextStyle {
        switch self {
        case .h1: return .largeTitle
        case .h2: return .title
        case .h3: return .title3
        case .body: return .body
        case .bodySm: return .subheadline
        case .caption: return .caption
        }
    }
}

enum Typography {
    /// Inter at a fixed base size that still scales with Dynamic Type.
    static func font(_ weight: InterWeight, size: CGFloat, relativeTo style: Font.TextStyle = .body) -> Font {
        .custom(weight.fontName, size: size, relativeTo: style)
    }

    /// Extra spacing between lines so Inter at `size` matches an RN `lineHeight`.
    static func lineSpacing(weight: InterWeight, size: CGFloat, lineHeight: CGFloat) -> CGFloat {
        let natural = UIFont(name: weight.fontName, size: size)?.lineHeight ?? size * 1.21
        return max(0, lineHeight - natural)
    }
}

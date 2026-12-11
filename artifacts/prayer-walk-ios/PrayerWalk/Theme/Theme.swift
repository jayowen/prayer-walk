import SwiftUI

/// Design tokens ported from the Expo app (constants/colors.ts, hooks/useColors.ts).
/// Brand colors come from `ChurchConfig.Brand` (generated from the `brand`
/// section of lib/church-config/church.json). The app is dark-only (Info.plist
/// forces UIUserInterfaceStyle = Dark), so there is a single palette.
enum Theme {

    // MARK: Colors

    enum Colors {
        static let text = Color(hex: ChurchConfig.Brand.text)
        static let background = Color(hex: ChurchConfig.Brand.background)
        static let foreground = Color(hex: ChurchConfig.Brand.text)

        static let card = Color(hex: ChurchConfig.Brand.card)
        static let cardForeground = Color(hex: ChurchConfig.Brand.text)

        static let primary = Color(hex: ChurchConfig.Brand.accent)
        static let primaryForeground = Color(hex: ChurchConfig.Brand.text)

        static let secondary = Color(hex: 0x414042)
        static let secondaryForeground = Color(hex: ChurchConfig.Brand.text)

        static let muted = Color(hex: 0x414042)
        /// Small text on cards and the background. Keep it at 4.5:1 or more
        /// against both (WCAG AA).
        static let mutedForeground = Color(hex: ChurchConfig.Brand.muted)

        static let accent = Color(hex: ChurchConfig.Brand.accent)
        /// Fills and borders only; usually too dark for text.
        static let accentLight = Color(hex: ChurchConfig.Brand.accentLight)
        /// Text-safe accent for errors, links and stat numbers. Keep it at
        /// 4.5:1 or more against the background.
        static let accentText = Color(hex: ChurchConfig.Brand.accentText)
        static let accentForeground = Color(hex: ChurchConfig.Brand.text)

        static let destructive = Color(hex: ChurchConfig.Brand.accent)
        static let destructiveForeground = Color(hex: ChurchConfig.Brand.text)

        static let border = Color(hex: 0x414042)
        static let input = Color(hex: 0x414042)

        /// Backdrop behind modals and sheets: rgba(0,0,0,0.6).
        static let scrim = Color.black.opacity(0.6)
    }

    // MARK: Radius

    enum Radius {
        static let sheet: CGFloat = 24
        static let card: CGFloat = 16
        static let button: CGFloat = 12
        static let full: CGFloat = 9999
    }

    // MARK: Spacing (the RN app used raw numbers; these name the common ones)

    enum Spacing {
        static let xxs: CGFloat = 4
        static let xs: CGFloat = 8
        static let sm: CGFloat = 12
        static let md: CGFloat = 16
        static let lg: CGFloat = 24
        static let xl: CGFloat = 32
    }
}

extension Color {
    /// Build a color from a 0xRRGGBB integer.
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }

    /// Build a color from a "#RRGGBB" string (the format church.json uses).
    /// An unreadable string gives mid gray; scripts/apply-church-config.mjs
    /// rejects bad colors before they get here.
    init(hex: String, opacity: Double = 1) {
        var digits = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        if digits.hasPrefix("#") { digits.removeFirst() }
        let value: UInt32 = digits.count == 6 ? (UInt32(digits, radix: 16) ?? 0x808080) : 0x808080
        self.init(hex: value, opacity: opacity)
    }
}

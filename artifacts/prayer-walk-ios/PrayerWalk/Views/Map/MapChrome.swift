import SwiftUI

// Pure UI pieces of the Map tab (FEATURES 3.1, 3.3). They take plain values so the
// screen owns all state and data loading.

enum MapColors {
    static let communitySwatch = Color(.sRGB, red: 50 / 255, green: 120 / 255, blue: 200 / 255, opacity: 0.85)
    static let personalSwatch = Color(.sRGB, red: 180 / 255, green: 50 / 255, blue: 35 / 255, opacity: 0.85)
    static func community(_ alpha: Double) -> Color {
        Color(.sRGB, red: 50 / 255, green: 120 / 255, blue: 200 / 255, opacity: alpha)
    }
    static func personal(_ alpha: Double) -> Color {
        Color(.sRGB, red: 180 / 255, green: 50 / 255, blue: 35 / 255, opacity: alpha)
    }
    /// Live and summary walk hexes: brand accent at 0.3 fill, 0.6 stroke.
    static let walkHexFill = Color(hex: ChurchConfig.Brand.accent, opacity: 0.3)
    static let walkHexStroke = Color(hex: ChurchConfig.Brand.accent, opacity: 0.6)
}

/// Generic chip shadow: #000, (0,2), 0.25, r4.
extension View {
    func chipShadow() -> some View { shadow(color: .black.opacity(0.25), radius: 4, x: 0, y: 2) }
}

struct ConnectionErrorCard: View {
    let onRetry: () -> Void

    var body: some View {
        AppCard {
            VStack(alignment: .leading, spacing: 0) {
                AppText("Can't reach \(ChurchConfig.appName)", variant: .bodySm, weight: .semibold)
                    .padding(.bottom, 4)
                AppText("Your walks are saved on this device and will sync once you're back online.",
                        variant: .caption, color: .muted)
                    .padding(.bottom, 12)
                Button(action: onRetry) {
                    AppText("TRY AGAIN", variant: .caption, weight: .bold)
                        .padding(.vertical, 8)
                        .padding(.horizontal, 16)
                        .background(Theme.Colors.accent, in: Capsule())
                }
                .buttonStyle(PressOpacityStyle())
                .accessibilityLabel("Retry connection")
                .accessibilityIdentifier("home-connection-retry")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("home-connection-error")
    }
}

struct CampaignCard: View {
    let name: String?
    let progressPct: Double
    let coveredCount: Int
    let targetCount: Int

    @State private var shownPct: Double = 0

    var body: some View {
        AppCard {
            VStack(alignment: .leading, spacing: 0) {
                AppText((name?.isEmpty == false ? name! : "Active Campaign"), variant: .bodySm, weight: .semibold)
                    .padding(.bottom, 8)
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        RoundedRectangle(cornerRadius: 4).fill(Theme.Colors.secondary)
                        RoundedRectangle(cornerRadius: 4).fill(Theme.Colors.accent)
                            .frame(width: geo.size.width * CGFloat(min(max(shownPct, 0), 100) / 100))
                    }
                }
                .frame(height: 8)
                .accessibilityHidden(true)
                HStack {
                    AppText("\(coveredCount) / \(targetCount) cells", variant: .caption, color: .muted)
                    Spacer()
                    AppText("\(Int(progressPct.rounded()))%", variant: .caption, color: .accentText, weight: .bold)
                }
                .padding(.top, 8)
            }
        }
        .accessibilityElement(children: .combine)
        .onAppear { animate(to: progressPct) }
        .onChange(of: progressPct) { _, v in animate(to: v) }
    }

    private func animate(to v: Double) {
        withAnimation(.easeInOut(duration: 1.0)) { shownPct = v }
    }
}

struct LegendChip: View {
    let label: String
    let a11yLabel: String
    let swatch: Color
    let isOn: Bool
    let identifier: String
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                RoundedRectangle(cornerRadius: 3).fill(swatch).frame(width: 12, height: 12)
                AppText(label, variant: .caption, weight: .semibold)
            }
            .padding(.vertical, 6)
            .padding(.horizontal, 12)
            .background(Theme.Colors.card, in: Capsule())
            .chipShadow()
            .opacity(isOn ? 1 : 0.45)
        }
        .buttonStyle(PressOpacityStyle())
        .accessibilityLabel(a11yLabel)
        .accessibilityValue(isOn ? "On" : "Off")
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }
}

struct RecenterButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "location")
                .font(.system(size: 18, weight: .regular))
                .foregroundStyle(Theme.Colors.foreground)
                .frame(width: 44, height: 44)
                .background(Theme.Colors.card, in: Circle())
                .chipShadow()
        }
        .buttonStyle(PressOpacityStyle())
        .accessibilityLabel("Recenter map")
        .accessibilityIdentifier("recenter-button")
    }
}

struct WalkInProgressCard: View {
    let startLabel: String
    let wasInterrupted: Bool
    let isPaused: Bool
    let onResume: () -> Void
    let onEnd: () -> Void

    var body: some View {
        AppCard {
            VStack(alignment: .leading, spacing: 0) {
                AppText("Walk in progress", variant: .bodySm, weight: .semibold)
                    .padding(.bottom, 4)
                AppText(detail, variant: .caption, color: .muted)
                    .padding(.bottom, 12)
                HStack(spacing: 12) {
                    AppButton("Resume", variant: .primary, size: .small, action: onResume)
                        .accessibilityIdentifier("walk-in-progress-resume")
                    AppButton("End", variant: .secondary, size: .small, action: onEnd)
                        .accessibilityIdentifier("walk-in-progress-end")
                }
            }
        }
        .frame(maxWidth: 400)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("walk-in-progress-card")
    }

    private var detail: String {
        "Started \(startLabel)"
            + (wasInterrupted ? ". Recording stopped when the app closed." : isPaused ? ". Paused." : "")
    }
}

struct BeginWalkButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: "play")
                    .font(.system(size: 18, weight: .semibold))
                AppText("Begin Walk", variant: .h3)
            }
            .foregroundStyle(Theme.Colors.foreground)
            .padding(.vertical, 16)
            .padding(.horizontal, 32)
            .background(Theme.Colors.accent, in: Capsule())
            .shadow(color: Theme.Colors.accent.opacity(0.4), radius: 12, x: 0, y: 4)
        }
        .buttonStyle(PressOpacityStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Begin Walk")
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("begin-walk-button")
    }
}

/// `3:42 PM` if today, else `Oct 6, 3:42 PM`, `earlier` if unknown (formatWalkStartTime).
enum WalkStartFormat {
    static func label(_ date: Date?) -> String {
        guard let date else { return "earlier" }
        let time = date.formatted(date: .omitted, time: .shortened)
        if Calendar.current.isDateInToday(date) { return time }
        let day = date.formatted(.dateTime.month(.abbreviated).day())
        return "\(day), \(time)"
    }
}

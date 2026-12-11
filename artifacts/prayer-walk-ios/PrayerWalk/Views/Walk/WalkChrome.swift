import SwiftUI

// Pure UI pieces of the Walk screen (FEATURES 4.3, 4.4).

/// Keeps the three-across stats from wrapping at the largest text sizes.
let statMaxDynamicType: DynamicTypeSize = .accessibility1 // about 1.4x

enum PartyFormat {
    /// Summary group card copy (FEATURES 10.1).
    static func summary(_ size: Int) -> String {
        if size <= 1 { return "You walked this one on your own" }
        return "You walked with \(size - 1) other \(size == 2 ? "person" : "people")"
    }
}

enum WalkTimeFormat {
    /// `m:ss`, minutes not capped at 60.
    static func clock(_ ms: Double) -> String {
        let total = Int(max(0, ms) / 1000)
        return "\(total / 60):" + String(format: "%02d", total % 60)
    }

    /// `Xm` or `Hh Mm`.
    static func duration(_ ms: Double) -> String {
        let mins = Int(max(0, ms) / 60000)
        if mins < 60 { return "\(mins)m" }
        return "\(mins / 60)h \(mins % 60)m"
    }

    /// Distance in the phone's unit (miles or kilometres), 2 decimals.
    static func miles(_ meters: Double) -> String { String(format: "%.2f", DistanceUnits.fromMeters(meters)) }
}

enum PartySheetMode { case start, edit }

struct PartySizeSheet: View {
    let mode: PartySheetMode
    let initialSize: Int
    let onConfirm: (Int) -> Void

    @State private var size: Int = 1

    var body: some View {
        VStack(spacing: 0) {
            AppText(mode == .start ? "Who's walking?" : "Change group size", variant: .h2)
                .padding(.bottom, 8)
                .accessibilityAddTraits(.isHeader)
            AppText("Count everyone praying with you, including yourself.", variant: .bodySm, color: .muted)
                .multilineTextAlignment(.center)
                .padding(.bottom, 32)

            HStack(spacing: 32) {
                stepButton("minus", label: "Decrease party size", disabled: size <= 1) { change(size - 1) }
                Text("\(size)")
                    .font(Typography.font(.bold, size: 48, relativeTo: .largeTitle))
                    .foregroundStyle(Theme.Colors.foreground)
                    .frame(minWidth: 80)
                    .dynamicTypeSize(...statMaxDynamicType)
                    .accessibilityLabel("\(size)")
                stepButton("plus", label: "Increase party size", disabled: size >= 100) { change(size + 1) }
            }
            .padding(.bottom, 32)

            HStack(spacing: 12) {
                ForEach(Party.presets, id: \.self) { p in
                    Button { change(p) } label: {
                        AppText(p == 1 ? "Just me" : "\(p)", variant: .bodySm, weight: .medium)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                            .background(size == p ? Theme.Colors.accent : Theme.Colors.secondary, in: Capsule())
                    }
                    .buttonStyle(PressOpacityStyle())
                    .accessibilityLabel("Set size to \(p)")
                    .accessibilityAddTraits(size == p ? [.isButton, .isSelected] : .isButton)
                }
            }
            .padding(.bottom, 32)

            AppText(Party.describe(size), color: .muted)
                .multilineTextAlignment(.center)
                .padding(.bottom, 24)

            AppButton(mode == .start ? "Start Walking" : "Save", size: .large) { onConfirm(size) }
                .accessibilityIdentifier("party-size-confirm")
        }
        .padding(.horizontal, 24)
        .padding(.top, 24)
        .padding(.bottom, 16)
        .onAppear { size = Party.clamp(initialSize) }
    }

    private func change(_ n: Int) {
        size = Party.clamp(n)
        Haptics.selection()
    }

    private func stepButton(_ symbol: String, label: String, disabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 22, weight: .medium))
                .foregroundStyle(Theme.Colors.foreground)
                .frame(width: 44, height: 44)
                .background(Theme.Colors.secondary, in: Circle())
        }
        .buttonStyle(PressOpacityStyle())
        .disabled(disabled)
        .opacity(disabled ? 0.5 : 1)
        .accessibilityLabel(label)
    }
}

struct WalkStatusPill: View {
    let isPaused: Bool

    var body: some View {
        HStack(spacing: 8) {
            Circle().fill(isPaused ? Theme.Colors.mutedForeground : Theme.Colors.accent).frame(width: 8, height: 8)
            AppText(isPaused ? "PAUSED" : "WALKING", variant: .caption, weight: .bold)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// Which banner shows under the top bar, in priority order (FEATURES 4.4).
enum WalkBanner: Equatable {
    case gpsError(String)
    case preciseOff
    case weakGPS
    case resumed

    /// Banner priority (FEATURES 4.4): GPS error, Precise Location off, weak
    /// GPS, then the 5 s "Walk resumed" note when nothing else shows.
    static func select(gpsError: String?, status: WalkLocationStatus?, hasPreciseLocation: Bool,
                       permissionGranted: Bool, resumedUntil: Date?, now: Date) -> WalkBanner? {
        if let gpsError { return .gpsError(gpsError) }
        if let s = status, !s.ok {
            switch s.quality {
            case .approximate: return .preciseOff
            case .weak: return .weakGPS
            case nil: return .gpsError(s.message ?? WalkLocationStatus.failedMessage)
            default: break
            }
        }
        // iOS reduced accuracy (Precise Location off) is known up front.
        if !hasPreciseLocation && permissionGranted { return .preciseOff }
        if let resumedUntil, now < resumedUntil { return .resumed }
        return nil
    }
}

struct WalkBannerView: View {
    let banner: WalkBanner
    let onRetryGPS: () -> Void
    let onOpenSettings: () -> Void

    var body: some View {
        Group {
            switch banner {
            case .gpsError(let message):
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle").font(.system(size: 14))
                    AppText(message, variant: .bodySm).frame(maxWidth: .infinity, alignment: .leading)
                    Button(action: onRetryGPS) { AppText("RETRY", variant: .bodySm, weight: .bold) }
                        .buttonStyle(PressOpacityStyle())
                        .accessibilityLabel("Retry GPS")
                }
                .foregroundStyle(Theme.Colors.foreground)
                .bannerBox(Theme.Colors.destructive)
            case .preciseOff:
                HStack(spacing: 8) {
                    Image(systemName: "mappin").font(.system(size: 14))
                    AppText("Precise Location is off. Turn it on in Settings to record your route.", variant: .bodySm)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button(action: onOpenSettings) { AppText("OPEN SETTINGS", variant: .bodySm, weight: .bold) }
                        .buttonStyle(PressOpacityStyle())
                        .accessibilityLabel("Open Settings")
                }
                .foregroundStyle(Theme.Colors.foreground)
                .bannerBox(Theme.Colors.destructive)
                .accessibilityIdentifier("precise-location-banner")
            case .weakGPS:
                AppText("Weak GPS signal. Your route will fill in when it improves.", variant: .caption, color: .muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .bannerBox(Theme.Colors.secondary)
                    .accessibilityIdentifier("weak-gps-note")
            case .resumed:
                AppText("Walk resumed. Time while the app was closed wasn't counted.", variant: .bodySm)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .bannerBox(Theme.Colors.secondary)
            }
        }
        .onAppear { announce() }
        .onChange(of: banner) { _, _ in announce() }
    }

    private func announce() {
        let text: String
        switch banner {
        case .gpsError(let m): text = m
        case .preciseOff: text = "Precise Location is off. Turn it on in Settings to record your route."
        case .weakGPS: text = "Weak GPS signal. Your route will fill in when it improves."
        case .resumed: text = "Walk resumed. Time while the app was closed wasn't counted."
        }
        AccessibilityNotification.Announcement(text).post()
    }
}

private extension View {
    func bannerBox(_ color: Color) -> some View {
        padding(12).background(color, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

struct WalkStat: View {
    let value: String
    let label: String

    var body: some View {
        VStack(spacing: 0) {
            AppText(value, variant: .h1).monospacedDigit()
            AppText(label, variant: .caption, color: .muted)
        }
        .frame(maxWidth: .infinity)
        .dynamicTypeSize(...statMaxDynamicType)
        .accessibilityElement(children: .combine)
    }
}

struct WalkPanel: View {
    let timeText: String
    let milesText: String
    let areas: Int
    let partySize: Int
    let isPaused: Bool
    let onEditParty: () -> Void
    let onPrompts: () -> Void
    let onPauseToggle: () -> Void
    let onEnd: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                WalkStat(value: timeText, label: "Time")
                WalkStat(value: milesText, label: DistanceUnits.label())
                WalkStat(value: "\(areas)", label: "Areas")
            }
            .padding(.bottom, 24)

            Button(action: onEditParty) {
                HStack {
                    AppText(Party.describe(partySize), variant: .bodySm, weight: .medium)
                    Spacer()
                    AppText("CHANGE", variant: .bodySm, color: .accentText, weight: .bold)
                }
                .padding(16)
                .background(Theme.Colors.secondary, in: Capsule())
            }
            .buttonStyle(PressOpacityStyle())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Edit party size")
            .accessibilityValue(Party.describe(partySize))
            .accessibilityAddTraits(.isButton)
            .padding(.bottom, 16)

            AppText("Your walk keeps recording when your phone is locked. Tap Pause or End Walk when you stop.",
                    variant: .caption, color: .muted)
                .multilineTextAlignment(.center)
                .padding(.bottom, 16)

            AppButton(variant: .secondary, action: onPrompts) {
                Text("Prayer Prompts").font(Typography.font(.medium, size: 16))
                    .frame(maxWidth: .infinity)
            }
            .background(Theme.Colors.background, in: RoundedRectangle(cornerRadius: Theme.Radius.button))
            .padding(.bottom, 16)

            HStack(spacing: 12) {
                AppButton(variant: isPaused ? .primary : .secondary, haptic: false, action: onPauseToggle) {
                    HStack(spacing: 8) {
                        Image(systemName: isPaused ? "play" : "pause").font(.system(size: 18))
                        Text(isPaused ? "Resume" : "Pause").font(Typography.font(.semibold, size: 16))
                    }
                }
                .accessibilityIdentifier("pause-walk-button")
                AppButton(variant: .outline, action: onEnd) {
                    Text("End Walk").font(Typography.font(.semibold, size: 16))
                        .foregroundStyle(Theme.Colors.accentText)
                }
                .overlay(RoundedRectangle(cornerRadius: Theme.Radius.button).strokeBorder(Theme.Colors.accent, lineWidth: 1))
                .accessibilityIdentifier("end-walk-button")
            }
        }
        .padding(24)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.sheet, style: .continuous))
        .shadow(color: .black.opacity(0.25), radius: 8, x: 0, y: -2)
    }
}

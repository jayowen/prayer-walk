import SwiftUI

/// Port of app/(tabs)/prompts.tsx (tab label "Prompts"): offline Bible passage
/// list with a theme filter and a reader with read-aloud.
struct PromptsTabView: View {
    @Environment(SpeechService.self) private var speech
    @State private var selectedTheme: String?
    @State private var selectedPassageID: String?
    @State private var guideOpen = false

    private var filtered: [BiblePassage] {
        guard let selectedTheme else { return ContentLibrary.passages }
        return ContentLibrary.passages.filter { $0.theme == selectedTheme }
    }

    /// Runs of blank lines collapse to one blank line (`/\n\s*\n/g`).
    private func displayText(_ id: String) -> String {
        (ContentLibrary.passageText(for: id) ?? "")
            .replacingOccurrences(of: "\n\\s*\n", with: "\n\n", options: .regularExpression)
    }

    var body: some View {
        ZStack {
            Theme.Colors.background.ignoresSafeArea()
            if let id = selectedPassageID, let meta = ContentLibrary.passages.first(where: { $0.id == id }) {
                reader(meta)
            } else {
                list
            }
        }
        // Tabs stay mounted; stop read-aloud whenever this tab loses focus.
        .onDisappear { speech.stop() }
        .sheet(isPresented: $guideOpen) {
            GuideView { guideOpen = false }
                .preferredColorScheme(.dark)
        }
    }

    // MARK: List

    private var list: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText("Passages", variant: .h2)
                .padding(.horizontal, 24)
                .padding(.top, 16)
                .padding(.bottom, 16)
                .accessibilityAddTraits(.isHeader)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    Pill("All", isActive: selectedTheme == nil) { selectedTheme = nil }
                    ForEach(ContentLibrary.passageThemes, id: \.self) { theme in
                        Pill(theme, isActive: selectedTheme == theme) { selectedTheme = theme }
                    }
                }
                .padding(.horizontal, 24)
            }
            .padding(.bottom, 16)

            ScrollView {
                LazyVStack(spacing: 12) {
                    guideCard
                    ForEach(filtered) { p in
                        AppButton(variant: .secondary, haptic: false) {
                            selectedPassageID = p.id
                        } label: {
                            HStack(spacing: 12) {
                                VStack(alignment: .leading, spacing: 0) {
                                    Text(p.theme.uppercased())
                                        .font(Typography.font(.medium, size: 12, relativeTo: .caption))
                                        .tracking(1)
                                        .foregroundStyle(Theme.Colors.accentText)
                                        .padding(.bottom, 4)
                                    AppText(p.title, variant: .h3)
                                        .padding(.bottom, 4)
                                    AppText(p.ref, variant: .bodySm, color: .muted)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .multilineTextAlignment(.leading)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 17, weight: .regular))
                                    .foregroundStyle(Theme.Colors.mutedForeground)
                            }
                            // AppButton pads 14 x 24; the RN card pads 20 all round.
                            .padding(.vertical, 6)
                            .padding(.horizontal, -4)
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel("\(p.theme), \(p.title), \(p.ref)")
                    }
                }
                .padding(.horizontal, 24)
                .padding(.bottom, 120)
            }
        }
    }

    private var guideCard: some View {
        AppButton(variant: .secondary, haptic: false) {
            speech.stop()
            guideOpen = true
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    AppText(ContentLibrary.guide.title, variant: .h3)
                    AppText("What it is, how to do it, and what to pray", variant: .bodySm, color: .muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .multilineTextAlignment(.leading)
                Image(systemName: "chevron.right")
                    .font(.system(size: 17, weight: .regular))
                    .foregroundStyle(Theme.Colors.mutedForeground)
            }
            .padding(.vertical, 6)
            .padding(.horizontal, -4)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(ContentLibrary.guide.title)
        .accessibilityIdentifier("open-guide")
    }

    // MARK: Reader

    private func reader(_ meta: BiblePassage) -> some View {
        VStack(spacing: 0) {
            HStack {
                Button { back() } label: {
                    Image(systemName: "arrow.left")
                        .font(.system(size: 20, weight: .regular))
                        .foregroundStyle(Theme.Colors.foreground)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressOpacityStyle())
                .accessibilityLabel("Back")
                AppText(referenceTitle(meta), variant: .h3)
                    .frame(maxWidth: .infinity)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                Color.clear.frame(width: 44, height: 44)
            }
            .padding(.horizontal, 8)
            .padding(.top, 8)
            .padding(.bottom, 12)
            .overlay(alignment: .bottom) {
                Rectangle().fill(Theme.Colors.border).frame(height: 1 / UIScreen.main.scale)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .top, spacing: 12) {
                        AppText(meta.title, variant: .h2)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        // Optional: only when Resources/Audio/passage-<id>.m4a exists.
                        if speech.hasRecording(passageId: meta.id) {
                            Button { toggleSpeech(meta) } label: {
                                Image(systemName: speech.isSpeaking ? "square" : "speaker.wave.2")
                                    .font(.system(size: 18, weight: .regular))
                                    .foregroundStyle(Theme.Colors.foreground)
                                    .frame(width: 44, height: 44)
                                    .background(Theme.Colors.card, in: Circle())
                            }
                            .buttonStyle(PressOpacityStyle())
                            .accessibilityLabel(speech.isSpeaking ? "Stop reading" : "Read aloud")
                        }
                    }
                    .padding(.bottom, 24)

                    Text(displayText(meta.id))
                        .font(Typography.font(.regular, size: 18, relativeTo: .body))
                        .lineSpacing(Typography.lineSpacing(weight: .regular, size: 18, lineHeight: 28))
                        .foregroundStyle(Theme.Colors.foreground)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)

                    AppText(ContentLibrary.passageTranslation, variant: .caption, color: .muted)
                        .padding(.top, 32)
                    AppText(ContentLibrary.passageNotice, variant: .caption, color: .muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 8)
                    if let url = ContentLibrary.passageURL {
                        Link(url.host ?? url.absoluteString, destination: url)
                            .font(Typography.font(.medium, size: 12, relativeTo: .caption))
                            .foregroundStyle(Theme.Colors.accentText)
                            .padding(.top, 8)
                    }
                }
                .padding(24)
                .padding(.bottom, 96)
            }
        }
    }

    /// "Psalm 23 BSB": the reference plus the configured translation abbreviation.
    private func referenceTitle(_ meta: BiblePassage) -> String {
        let abbreviation = ContentLibrary.passageAbbreviation
        return abbreviation.isEmpty ? meta.ref : "\(meta.ref) \(abbreviation)"
    }

    private func toggleSpeech(_ meta: BiblePassage) {
        if speech.isSpeaking {
            speech.stop()
        } else {
            speech.speak(passageId: meta.id)
        }
    }

    private func back() {
        speech.stop()
        selectedPassageID = nil
    }
}

import SwiftUI

/// Port of app/walk-prompts.tsx: swipeable guided prayer cards shown as a page sheet
/// during a walk. Read-aloud stops on close, filter change, page change and toggle.
struct WalkPromptsView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(SpeechService.self) private var speech

    @State private var selectedThemes: [String] = []
    @State private var currentIndex = 0
    @State private var scrolledID: String?

    private var filtered: [PrayerPrompt] { ContentLibrary.prompts(themes: Set(selectedThemes)) }

    var body: some View {
        ZStack(alignment: .bottom) {
            LinearGradient(
                colors: [PromptColors.gradientTop, PromptColors.gradientMid, PromptColors.gradientBottom],
                startPoint: .top, endPoint: .bottom
            )
            .ignoresSafeArea()

            VStack(spacing: 0) {
                header
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 16)
                filters
                    .padding(.bottom, 16)
                Text(ContentLibrary.guide.whatToPray)
                    .font(Typography.font(.regular, size: 14, relativeTo: .footnote))
                    .foregroundStyle(PromptColors.body)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 32)
                pager
            }

            footer
                .padding(.horizontal, 32)
                .padding(.bottom, 40)
                .ignoresSafeArea(edges: .bottom)
        }
        .onDisappear { speech.stop() }
        .onChange(of: selectedThemes) { _, _ in
            currentIndex = 0
            scrolledID = filtered.first?.id
            speech.stop()
        }
        .onChange(of: scrolledID) { _, id in
            guard let id, let idx = filtered.firstIndex(where: { $0.id == id }) else { return }
            if idx != currentIndex {
                currentIndex = idx
                speech.stop()
            }
        }
        .onAppear { scrolledID = filtered.first?.id }
    }

    // MARK: Header

    private var header: some View {
        HStack {
            iconButton("xmark", size: 22, label: "Close") { dismiss() }
            Spacer()
            Text("\(min(currentIndex + 1, max(filtered.count, 1))) OF \(filtered.count)")
                .font(Typography.font(.medium, size: 12, relativeTo: .caption))
                .tracking(2)
                .foregroundStyle(PromptColors.gold)
            Spacer()
            if currentHasRecording {
                iconButton(
                    isSpeakingHere ? "square" : "speaker.wave.2",
                    size: 22,
                    label: isSpeakingHere ? "Stop reading" : "Read prompt"
                ) { toggleSpeech() }
                .accessibilityIdentifier("speak-button-main")
            } else {
                // No recording for this prompt: keep the title centered.
                Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
            }
        }
    }

    private var isSpeakingHere: Bool { speech.isSpeaking }

    /// Read-aloud is optional: shown only when the current prompt has a
    /// bundled recording (Resources/Audio/prompt-<id>.m4a).
    private var currentHasRecording: Bool {
        guard filtered.indices.contains(currentIndex) else { return false }
        return speech.hasRecording(prompt: filtered[currentIndex])
    }

    private func toggleSpeech() {
        if speech.isSpeaking {
            speech.stop()
            return
        }
        guard filtered.indices.contains(currentIndex) else { return }
        speech.speak(prompt: filtered[currentIndex])
    }

    // MARK: Filters

    private var filters: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                goldPill("All", active: selectedThemes.isEmpty) { selectedThemes = [] }
                ForEach(ContentLibrary.promptThemes, id: \.self) { theme in
                    goldPill(theme, active: selectedThemes.contains(theme)) {
                        if let i = selectedThemes.firstIndex(of: theme) {
                            selectedThemes.remove(at: i)
                        } else {
                            selectedThemes.append(theme)
                        }
                    }
                }
            }
            .padding(.horizontal, 24)
        }
    }

    private func goldPill(_ label: String, active: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(Typography.font(.medium, size: 14, relativeTo: .subheadline))
                .foregroundStyle(Theme.Colors.foreground)
                .padding(.vertical, 8)
                .padding(.horizontal, 16)
                .background(active ? PromptColors.gold : .clear, in: Capsule())
                .overlay(Capsule().strokeBorder(active ? PromptColors.gold : PromptColors.goldFaint, lineWidth: 1))
        }
        .buttonStyle(PressOpacityStyle())
        .accessibilityLabel(label)
        .accessibilityAddTraits(active ? [.isButton, .isSelected] : .isButton)
    }

    // MARK: Pager

    private var pager: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: 0) {
                ForEach(filtered) { prompt in
                    PromptCard(prompt: prompt)
                        .containerRelativeFrame(.horizontal)
                        .id(prompt.id)
                }
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging)
        .scrollPosition(id: $scrolledID)
        .id(selectedThemes) // filter change resets to card 0 without animation
    }

    // MARK: Footer

    private var footer: some View {
        HStack {
            iconButton("chevron.left", size: 28, label: "Previous prompt") { go(-1) }
                .disabled(currentIndex == 0)
                .opacity(currentIndex == 0 ? 0.3 : 1)
                .accessibilityIdentifier("prompts-prev")
            Spacer()
            let atEnd = currentIndex >= filtered.count - 1
            iconButton("chevron.right", size: 28, label: "Next prompt") { go(1) }
                .disabled(atEnd)
                .opacity(atEnd ? 0.3 : 1)
                .accessibilityIdentifier("prompts-next")
        }
    }

    private func go(_ delta: Int) {
        let next = currentIndex + delta
        guard filtered.indices.contains(next) else { return }
        withAnimation(.easeInOut(duration: 0.3)) { scrolledID = filtered[next].id }
    }

    private func iconButton(_ symbol: String, size: CGFloat, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: size, weight: .regular))
                .foregroundStyle(PromptColors.gold)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressOpacityStyle())
        .accessibilityLabel(label)
    }
}

/// One full-width prayer card.
private struct PromptCard: View {
    let prompt: PrayerPrompt

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Spacer(minLength: 0)
            // Guide topics use the theme as the title, so skip the repeat.
            if prompt.theme != prompt.title {
                Text(prompt.theme.uppercased())
                    .font(Typography.font(.medium, size: 12, relativeTo: .caption))
                    .tracking(2)
                    .foregroundStyle(PromptColors.gold)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(PromptColors.gold, lineWidth: 1))
                    .padding(.bottom, 24)
            }

            Text(prompt.title)
                .font(Typography.font(.bold, size: 36, relativeTo: .largeTitle))
                .lineSpacing(Typography.lineSpacing(weight: .bold, size: 36, lineHeight: 44))
                .foregroundStyle(Theme.Colors.foreground)
                .padding(.bottom, 24)

            Text(prompt.body)
                .font(Typography.font(.regular, size: 18, relativeTo: .body))
                .lineSpacing(Typography.lineSpacing(weight: .regular, size: 18, lineHeight: 28))
                .foregroundStyle(PromptColors.body)
                .padding(.bottom, 40)

            Spacer(minLength: 0)

            if let scripture = prompt.scripture, !scripture.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    Rectangle().fill(PromptColors.goldFaint).frame(height: 1)
                    Text("\"\(scripture)\"")
                        .font(Typography.font(.regular, size: 16, relativeTo: .body).italic())
                        .lineSpacing(Typography.lineSpacing(weight: .regular, size: 16, lineHeight: 26))
                        .foregroundStyle(PromptColors.gold)
                        .padding(.vertical, 16)
                    Text((prompt.scriptureRef ?? "").uppercased())
                        .font(Typography.font(.medium, size: 12, relativeTo: .caption))
                        .tracking(1)
                        .foregroundStyle(PromptColors.goldRef)
                    Rectangle().fill(PromptColors.goldFaint).frame(height: 1).padding(.top, 16)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .padding(.horizontal, 32)
        .padding(.bottom, 80)
    }
}

enum PromptColors {
    static let gold = Color(hex: 0xC9A87C)
    static let goldFaint = Color(hex: 0xC9A87C, opacity: 0.3)
    static let goldRef = Color(hex: 0xC9A87C, opacity: 0.8)
    static let body = Color(hex: 0xF9F7F4, opacity: 0.8)
    static let gradientTop = Color(hex: 0x1A1520)
    static let gradientMid = Color(hex: 0x110E18)
    static let gradientBottom = Color(hex: 0x0A080E)
}

/// Pressed opacity 0.8, like RN Pressable.
struct PressOpacityStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.8 : 1)
    }
}

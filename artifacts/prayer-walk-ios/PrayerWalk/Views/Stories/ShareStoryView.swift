import SwiftUI

/// Port of app/share-story.tsx: guidelines the first time, then the story
/// form. Every story waits for staff review before it shows in Stories.
struct ShareStoryView: View {
    var onClose: () -> Void

    @Environment(AppServices.self) private var services
    @Environment(SessionStore.self) private var session

    @State private var accepted = StoryRules.hasAcceptedGuidelines()
    @State private var agreeChecked = false
    @State private var text = ""
    @State private var showName = false
    @State private var isSending = false
    @State private var error: String?
    @State private var done = false

    private var name: String? { StoryRules.firstName(session.profile?.name) }
    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(spacing: 0) {
            header
            if accepted { form } else { guidelines }
        }
        .background(Theme.Colors.background.ignoresSafeArea())
        .appModal(isPresented: $done, dismissOnBackdrop: false) {
            VStack(alignment: .leading, spacing: 0) {
                AppText("Thank You", variant: .h2)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.bottom, 12)
                AppText("Your story is with our staff. Once they review it, it will show in Stories. You can see its status under Mine.", color: .muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 24)
                AppButton("Done") {
                    done = false
                    onClose()
                }
            }
        }
    }

    private var header: some View {
        HStack {
            AppButton(variant: .ghost, size: .icon, action: onClose) {
                Image(systemName: "xmark")
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(Theme.Colors.foreground)
            }
            .accessibilityLabel("Close")
            Spacer()
            AppText("Share a Story", variant: .h3)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.Colors.border).frame(height: 0.5) }
    }

    // MARK: Guidelines

    private var guidelines: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                AppText("Story Guidelines", variant: .h2)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.bottom, 8)
                AppText("Stories help our church see what God is doing through prayer walks. Before you share, please read these.", color: .muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 20)
                ForEach(StoryRules.guidelines, id: \.self) { line in
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: "checkmark")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(Theme.Colors.accentText)
                            .padding(.top, 3)
                            .accessibilityHidden(true)
                        AppText(line)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.bottom, 14)
                }
                Button {
                    agreeChecked.toggle()
                } label: {
                    HStack(alignment: .top, spacing: 12) {
                        Image(systemName: agreeChecked ? "checkmark.square.fill" : "square")
                            .font(.system(size: 22))
                            .foregroundStyle(agreeChecked ? Theme.Colors.accent : Theme.Colors.mutedForeground)
                        AppText("I agree to these guidelines. I understand there is no place in Stories for objectionable content or abuse.")
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(agreeChecked ? [.isSelected] : [])
                .accessibilityIdentifier("story-guidelines-agree")
                .padding(.top, 12)

                AppButton("Continue", isDisabled: !agreeChecked) {
                    StoryRules.acceptGuidelines()
                    accepted = true
                }
                .padding(.top, 24)
            }
            .padding(24)
        }
    }

    // MARK: Form

    private var form: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    AppText("What did God do on your walk? Staff read every story before it appears in Stories.", color: .muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.bottom, 16)
                    ZStack(alignment: .topLeading) {
                        if text.isEmpty {
                            Text("A prayer answered, a neighbor you met, something you sensed...")
                                .font(Typography.font(.regular, size: 16))
                                .foregroundStyle(Theme.Colors.mutedForeground)
                                .padding(.horizontal, 21)
                                .padding(.vertical, 24)
                                .accessibilityHidden(true)
                        }
                        TextEditor(text: $text)
                            .font(Typography.font(.regular, size: 16))
                            .foregroundStyle(Theme.Colors.foreground)
                            .scrollContentBackground(.hidden)
                            .padding(16)
                            .frame(minHeight: 180)
                            .accessibilityLabel("Your story")
                            .accessibilityIdentifier("story-body-input")
                            .onChange(of: text) { _, value in
                                if value.count > StoryRules.maxLength { text = String(value.prefix(StoryRules.maxLength)) }
                            }
                    }
                    .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Theme.Colors.border, lineWidth: 1))

                    AppText("\(text.count) / \(StoryRules.maxLength)", variant: .caption, color: .muted)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                        .padding(.top, 6)

                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            AppText(name.map { "Show my first name (\($0))" } ?? "Show my first name", weight: .medium)
                            AppText(
                                name == nil
                                    ? "Add your name in Profile to use this. For now it will say \"A walker\"."
                                    : "Off, it says \"A walker\". Your campus and the month are shown either way.",
                                variant: .bodySm, color: .muted
                            )
                            .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 0)
                        Toggle("Show my first name", isOn: $showName)
                            .labelsHidden()
                            .tint(Theme.Colors.accent)
                            .disabled(name == nil)
                    }
                    .padding(16)
                    .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
                    .padding(.top, 20)

                    if let error {
                        AppText(error, variant: .bodySm, color: .accentText)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, 16)
                    }
                }
                .padding(24)
            }
            .scrollDismissesKeyboard(.interactively)

            AppButton(isSending ? "Sharing..." : "Share for Review", isLoading: isSending, isDisabled: trimmed.isEmpty) {
                Task { await submit() }
            }
            .accessibilityIdentifier("story-submit")
            .padding(.horizontal, 24)
            .padding(.vertical, 16)
            .overlay(alignment: .top) { Rectangle().fill(Theme.Colors.border).frame(height: 0.5) }
        }
    }

    private func submit() async {
        error = nil
        isSending = true
        defer { isSending = false }
        do {
            _ = try await services.api.createStory(StoryInput(
                body: trimmed,
                walkId: nil,
                showName: showName && name != nil,
                guidelinesVersion: StoryRules.guidelinesVersion
            ))
            done = true
        } catch let apiError as APIError {
            switch apiError {
            case .http(let status, let serverMessage, _) where status == 400 || status == 429:
                error = serverMessage ?? "We couldn't share this story."
            case .network:
                error = "You're offline. Please try again when you have a connection."
            default:
                error = "We couldn't share this story right now. Please try again."
            }
        } catch {
            self.error = "We couldn't share this story right now. Please try again."
        }
    }
}

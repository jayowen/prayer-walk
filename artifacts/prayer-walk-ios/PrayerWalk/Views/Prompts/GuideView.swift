import SwiftUI

/// The Prayer Walk Guide. Text comes from Resources/Data/guide.json
/// (`content/guide.json` at the repo root); prayer topics come from
/// prompts.json.
struct GuideView: View {
    let onClose: () -> Void
    private var guide: PrayerGuide { ContentLibrary.guide }

    /// "Joshua 1:3 BSB": the guide's reference plus the configured translation.
    private var verseReference: String {
        let abbreviation = ContentLibrary.passageAbbreviation
        return abbreviation.isEmpty ? guide.verseRef : "\(guide.verseRef) \(abbreviation)"
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 20, weight: .regular))
                        .foregroundStyle(Theme.Colors.foreground)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressOpacityStyle())
                .accessibilityLabel("Close")
                Spacer()
            }
            .padding(.horizontal, 8)
            .padding(.top, 8)

            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    AppText(guide.title, variant: .h1)
                        .accessibilityAddTraits(.isHeader)
                        .padding(.bottom, 24)

                    heading("What is prayer walking?")
                    VStack(alignment: .leading, spacing: 8) {
                        Text("\"\(guide.verse)\"")
                            .font(Typography.font(.regular, size: 18, relativeTo: .body).italic())
                            .lineSpacing(Typography.lineSpacing(weight: .regular, size: 18, lineHeight: 28))
                            .foregroundStyle(PromptColors.gold)
                        Text(verseReference.uppercased())
                            .font(Typography.font(.medium, size: 12, relativeTo: .caption))
                            .tracking(1)
                            .foregroundStyle(PromptColors.goldRef)
                    }
                    .accessibilityElement(children: .combine)
                    .padding(.bottom, 16)
                    paragraph(guide.promise)
                    paragraph(guide.intro)

                    heading("How do I prayer walk?")
                    paragraph(guide.appLine)
                    AppText("Then pick the kind of walk that fits you", weight: .medium)
                        .padding(.bottom, 12)
                    ForEach(guide.walks, id: \.name) { walk in
                        VStack(alignment: .leading, spacing: 4) {
                            AppText(walk.name, weight: .semibold)
                                .fixedSize(horizontal: false, vertical: true)
                            AppText(walk.text, variant: .bodySm, color: .muted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(Theme.Spacing.md)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
                        .accessibilityElement(children: .combine)
                        .padding(.bottom, 12)
                    }

                    heading("What do I pray?")
                    paragraph(guide.whatToPray)
                    AppText("Topics to pray through as you walk", weight: .medium)
                        .padding(.bottom, 12)
                    ForEach(ContentLibrary.prompts) { topic in
                        VStack(alignment: .leading, spacing: 4) {
                            AppText(topic.title, weight: .semibold)
                            AppText(topic.body, variant: .bodySm, color: .muted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .accessibilityElement(children: .combine)
                        .padding(.bottom, 16)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.bottom, 48)
            }
        }
        .background(Theme.Colors.background.ignoresSafeArea())
    }

    private func heading(_ text: String) -> some View {
        AppText(text, variant: .h2)
            .accessibilityAddTraits(.isHeader)
            .padding(.top, 16)
            .padding(.bottom, 16)
    }

    private func paragraph(_ text: String) -> some View {
        AppText(text)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.bottom, 16)
    }
}

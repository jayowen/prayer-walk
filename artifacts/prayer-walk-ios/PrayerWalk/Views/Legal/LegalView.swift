import SwiftUI

/// Port of app/legal.tsx (Privacy & Legal, presented as a page sheet).
/// Keep it in step with the Expo app and the public privacy page
/// (artifacts/privacy-policy). Church name and emails come from church.json.
struct LegalView: View {
    /// Optional close hook. When nil the view calls the environment `dismiss`.
    var onClose: (() -> Void)?

    @Environment(\.dismiss) private var dismiss

    /// From church.json `privacy.effectiveDate` (shared with the Android app
    /// and the web privacy page).
    static let effectiveDate = ChurchConfig.Privacy.effectiveDate.isEmpty ? "not yet set" : ChurchConfig.Privacy.effectiveDate
    static let contactEmail = ChurchConfig.privacyEmail

    init(onClose: (() -> Void)? = nil) {
        self.onClose = onClose
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    AppText("Privacy Policy", variant: .h2)
                        .padding(.bottom, 8)
                        .accessibilityAddTraits(.isHeader)
                    AppText("\(ChurchConfig.churchName) \(ChurchConfig.appName) app\nEffective \(Self.effectiveDate)", variant: .bodySm, color: .muted)
                        .padding(.bottom, 32)

                    ForEach(LegalCopy.sections, id: \.title) { section in
                        VStack(alignment: .leading, spacing: 0) {
                            AppText(section.title, variant: .h3)
                                .padding(.bottom, 8)
                                .accessibilityAddTraits(.isHeader)
                            ForEach(section.paragraphs, id: \.self) { paragraph in
                                AppText(paragraph, color: .muted)
                                    .fixedSize(horizontal: false, vertical: true)
                                    .padding(.bottom, 12)
                            }
                        }
                        .padding(.bottom, 24)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(24)
                .padding(.bottom, 36) // 60 total with the 24 padding
            }
        }
        .background(Theme.Colors.background.ignoresSafeArea())
    }

    private var header: some View {
        HStack {
            AppButton(variant: .ghost, size: .icon, haptic: false) {
                if let onClose { onClose() } else { dismiss() }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 20, weight: .medium))
                    .foregroundStyle(Theme.Colors.foreground)
            }
            .accessibilityLabel("Close")
            Spacer()
            AppText("Privacy & Legal", variant: .h3)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, 8)
        .padding(.top, 12)
        .padding(.bottom, 12)
        .overlay(alignment: .bottom) {
            Rectangle().fill(Theme.Colors.border).frame(height: 1 / UIScreen.main.scale)
        }
    }
}

enum LegalCopy {
    struct Section {
        let title: String
        let paragraphs: [String]
    }

    /// Where the API and database run, from church.json `privacy.hostingProvider`.
    static let hostingNote = ChurchConfig.Privacy.hostingProvider

    /// "The Bible passages and the verse in the Prayer Walk Guide are from the
    /// <translation>." plus "Learn more at <url>." when a URL is set.
    static var scriptureSourceLine: String {
        let base = "The Bible passages and the verse in the Prayer Walk Guide are from the \(ChurchConfig.Scripture.translation)."
        let url = ChurchConfig.Scripture.url.trimmingCharacters(in: .whitespacesAndNewlines)
        return url.isEmpty ? base : "\(base) Learn more at \(url)."
    }

    static let sections: [Section] = [
        Section(title: "What We Collect", paragraphs: [
            "Signing up is optional. You can tap \u{201C}Continue without signing in\u{201D} and use the app without giving us any contact details. If you do sign up, the form asks for your name, email address, phone number, and ZIP or postal code, and all four are required to finish. It also asks for your date of birth, because you must be \(AgePolicy.minimumProfileAge) or older to create a profile. We keep your date of birth so we can check whether you are \(AgePolicy.hostMinimumAge) or older, the minimum age to host a group walk. It is never shown to anyone else. Anyone under \(AgePolicy.minimumProfileAge) can still record walks without signing up, but cannot add a name or contact details. You can add, change, or clear them later in Profile.",
            "When you first open the app, you choose your home campus. Your choice is saved to our servers, whether or not you sign up, so your walks count toward that campus.",
            "When you record a prayer walk, we collect your GPS route, the neighborhood areas (hex cells) you covered, distance, duration, group size, and any private reflection you write.",
            "The first time it opens, the app creates a random device identifier. It is sent with every request to our servers. When you choose a campus or save a walk, a user record is created for you there, even if you never sign up. That record holds no name or contact details unless you add them. The identifier is not your name or a password. We do not collect advertising identifiers, and we do not track you across other apps or websites.",
        ]),
        Section(title: "How We Use It", paragraphs: [
            "Contact info helps \(ChurchConfig.churchName) follow up with prayer-walk participants and understand which communities are engaged. Walk data powers your personal stats and the community coverage map.",
            "We never sell your data, and we never share it with third parties for marketing or advertising. The app's servers and database are hosted by \(LegalCopy.hostingNote), and maps are provided by Apple Maps.",
        ]),
        Section(title: "Location Data", paragraphs: [
            "Your route is recorded only while a walk is active, from the moment you tap Begin Walk until you pause or end it. Recording continues if you lock your phone during a walk, and iPhone shows a location indicator while it does. The app never uses your location when no walk is running. When you save a walk, the route and the areas you covered are uploaded to our servers.",
            "Your individual route is never shown to other users. The community map shows only anonymous, combined coverage: the hex cells the community has walked.",
            // Matches what GET /api/walks/community sends.
            "The public walk feed shows each walk\u{2019}s distance, length rounded to 5 minutes, group size, and campus, with only the date of the walk, not the time of day. It never shows your name or your route.",
        ]),
        Section(title: "Reflections", paragraphs: [
            "Reflections you write at the end of a walk are completely private and never appear on the community feed.",
        ]),
        Section(title: "Stories", paragraphs: [
            "If you share a story, we store its text, your campus, whether you chose to show your first name, and when you shared it. Church staff read every story before it appears in the Stories tab. Other walkers see only the story, your first name or \"A walker\", your campus, and the month. Never your route, neighborhood, contact details, or the date and time of your walk.",
            "If you report a story or block someone, we store that with your device identifier so the story stays hidden for you. The person you block is never told. You can delete any of your stories at any time from Stories \u{2192} Mine.",
        ]),
        Section(title: "Offline Mode", paragraphs: [
            "If you end a walk while offline, the app keeps it on your device and uploads it once you are back online. A walk is uploaded only after you save it. Your device identifier and campus choice are sent to our servers as you use the app, as described above.",
        ]),
        Section(title: "Retention & Deletion", paragraphs: [
            "We keep your data for as long as your account exists. You can delete your account at any time from Profile \u{2192} Delete Account. This permanently removes your profile, contact info, walks, routes, reflections, and stories from our servers.",
            "When you delete your account, your walks are also removed from the combined community map: each map area you walked loses your walks from its count, and areas only you walked disappear.",
            "You can also request deletion or a copy of your data by contacting us at the email below.",
        ]),
        Section(title: "Scripture", paragraphs: [
            ChurchConfig.Scripture.notice,
            LegalCopy.scriptureSourceLine,
        ]),
        Section(title: "Contact Us", paragraphs: [
            "Questions about privacy or your data? Reach out to \(ChurchConfig.churchName) at \(ChurchConfig.privacyEmail), or through \(ChurchConfig.website).",
        ]),
    ]
}

#Preview("LegalView") {
    LegalView()
}

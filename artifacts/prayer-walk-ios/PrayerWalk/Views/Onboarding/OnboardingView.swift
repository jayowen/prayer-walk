import SwiftUI

/// Port of app/onboarding.tsx (FEATURES.md 14.2): pick a home campus from
/// `GET /campuses` (the church's campus list). Calls `onComplete` after the campus
/// is saved; the shell should then show the tabs (`replace('/(tabs)')`).
struct OnboardingView: View {
    var onComplete: () -> Void

    /// Names the first campus without coordinates (an online campus, say) as
    /// the choice for people far away; leaves that sentence out if there is none.
    static var hint: String {
        let base = "This helps us see where the church is praying."
        guard let anywhere = ChurchConfig.campuses.first(where: { $0.coordinate == nil }) else { return base }
        return "\(base) Anywhere else in the world? Choose \(anywhere.name)."
    }

    init(onComplete: @escaping () -> Void) {
        self.onComplete = onComplete
    }

    var body: some View {
        ScreensBackendReader { backend in
            OnboardingContent(backend: backend, onComplete: onComplete)
        }
    }
}

@MainActor
@Observable
final class OnboardingModel {
    var selected: String?
    private(set) var isSaving = false
    private(set) var saveError: String?
    private(set) var hasTriedLoad = false

    let backend: any ScreensBackend

    init(backend: any ScreensBackend) {
        self.backend = backend
    }

    var campuses: [ScreenCampus] { backend.cachedCampuses }
    var isLoading: Bool { backend.isLoadingCampuses || !hasTriedLoad }

    /// Error, or zero campuses after a load: show the retry card, never a blank list.
    var loadFailed: Bool { !isLoading && (backend.campusesFailed || campuses.isEmpty) }

    func load() async {
        hasTriedLoad = true
        await backend.loadCampuses()
    }

    func save() async -> Bool {
        guard let selected, !isSaving else { return false }
        saveError = nil
        isSaving = true
        defer { isSaving = false }
        do {
            try await backend.setCampus(selected)
            return true
        } catch {
            let message = "We couldn't save your campus. Check your connection and try again."
            saveError = message
            ScreenAnnounce.post(message)
            return false
        }
    }
}

private struct OnboardingContent: View {
    @State var model: OnboardingModel
    let onComplete: () -> Void

    init(backend: any ScreensBackend, onComplete: @escaping () -> Void) {
        _model = State(initialValue: OnboardingModel(backend: backend))
        self.onComplete = onComplete
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                AppText("Which campus do you attend?", variant: .h3)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.bottom, 4)
                AppText(OnboardingView.hint, variant: .bodySm, color: .muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 16)

                if model.isLoading {
                    ProgressView()
                        .controlSize(.large)
                        .tint(Theme.Colors.accent)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 40)
                        .accessibilityLabel("Loading campuses")
                } else if model.loadFailed {
                    errorCard
                } else {
                    VStack(spacing: 12) {
                        ForEach(model.campuses) { campus in
                            campusButton(campus)
                        }
                    }
                }
            }
            .padding(24)
            .padding(.top, 8)
            .padding(.bottom, 96)
        }
        .background(Theme.Colors.background.ignoresSafeArea())
        .safeAreaInset(edge: .bottom, spacing: 0) { footer }
        .task { await model.load() }
    }

    private var errorCard: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText("We couldn't load the campus list", weight: .medium)
                .padding(.bottom, 8)
            AppText("This needs an internet connection. Check your signal or Wi-Fi and try again.", variant: .bodySm, color: .muted)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, 20)
            AppButton("Try Again") {
                Task { await model.load() }
            }
            .accessibilityIdentifier("onboarding-retry")
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
    }

    private func campusButton(_ campus: ScreenCampus) -> some View {
        let selected = model.selected == campus.id
        return AppButton(variant: selected ? .primary : .secondary) {
            model.selected = campus.id
        } label: {
            Text(campus.name)
                .font(Typography.font(selected ? .semibold : .medium, size: 16))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, -4) // 20 pt from the edge, like the RN button
        }
        .accessibilityLabel(campus.name)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var footer: some View {
        VStack(spacing: 0) {
            if let error = model.saveError {
                // Text-safe accent color (4.5:1), not the fill accent.
                AppText(error, variant: .bodySm, color: .accentText)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 12)
            }
            AppButton(
                model.isSaving ? "Saving..." : "Continue",
                size: .large,
                isDisabled: model.selected == nil || model.isSaving
            ) {
                Task { if await model.save() { onComplete() } }
            }
        }
        .padding(.horizontal, 24)
        .padding(.top, 24)
        .padding(.bottom, 16)
        .background(Theme.Colors.background.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) {
            Rectangle().fill(Theme.Colors.border).frame(height: 1)
        }
    }
}

#Preview("Onboarding") {
    OnboardingView {}
        .environment(\.screensBackend, PreviewScreensBackend.sample())
}

#Preview("Onboarding, campuses failed") {
    OnboardingView {}
        .environment(\.screensBackend, PreviewScreensBackend.sample(failing: true))
}

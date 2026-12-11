import SwiftUI

/// Port of app/(tabs)/profile.tsx (FEATURES.md section 13).
struct ProfileTabView: View {
    /// Called after Delete Account succeeds and local data is purged.
    /// The shell should show RegisterView (FEATURES 2.1: `replace('/register')`).
    var onAccountDeleted: () -> Void = {}

    init(onAccountDeleted: @escaping () -> Void = {}) {
        self.onAccountDeleted = onAccountDeleted
    }

    var body: some View {
        ScreensBackendReader { backend in
            ProfileTabContent(backend: backend, onAccountDeleted: onAccountDeleted)
        }
    }
}

private struct ProfileTabContent: View {
    @State var model: ProfileModel
    let onAccountDeleted: () -> Void

    @State private var editOpen = false
    @State private var campusOpen = false
    @State private var deleteOpen = false
    @State private var legalOpen = false
    @State private var unblockOpen = false
    @State private var unblockDone = false
    @State private var unblocking = false
    @Environment(AppServices.self) private var services
    init(backend: any ScreensBackend, onAccountDeleted: @escaping () -> Void) {
        _model = State(initialValue: ProfileModel(backend: backend))
        self.onAccountDeleted = onAccountDeleted
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText("Profile", variant: .h1)
                .accessibilityAddTraits(.isHeader)
                .padding(.horizontal, 24)
                .padding(.top, 16)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    header.padding(.bottom, 40)
                    AppText("All-Time Impact", variant: .h3)
                        .accessibilityAddTraits(.isHeader)
                        .padding(.bottom, 16)
                    statsGrid
                    AppText("Settings", variant: .h3)
                        .accessibilityAddTraits(.isHeader)
                        .padding(.top, 24)
                        .padding(.bottom, 16)
                    settingsCard
                    deleteCard.padding(.top, 16)
                }
                .padding(24)
                .padding(.bottom, 120)
            }
        }
        .background(Theme.Colors.background.ignoresSafeArea())
        .task { await model.load() }
        // Foreground refetch and post-upload refresh are done by AppServices/DataStore.
        .appSheet(isPresented: $editOpen, detents: [.large]) {
            EditProfileSheet(model: model) { editOpen = false }
        }
        .appSheet(isPresented: $campusOpen, detents: [.medium, .large]) {
            CampusPickerSheet(model: model) { campusOpen = false }
        }
        .sheet(isPresented: $legalOpen) {
            LegalView { legalOpen = false }
                .preferredColorScheme(.dark)
        }
        .appModal(isPresented: $deleteOpen, dismissOnBackdrop: !model.isDeleting) {
            deleteModal
        }
        .background {
            // Its own view, so it never shares a presenter with the delete modal.
            Color.clear.appModal(isPresented: $unblockOpen) { unblockModal }
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 0) {
                AppText(displayName, variant: .h2)
                AppText(model.currentCampusName ?? "No campus selected", variant: .bodySm, color: .muted)
            }
            .accessibilityElement(children: .combine)
            Spacer()
            AppButton(variant: .secondary, size: .icon) {
                model.openEditor()
                editOpen = true
            } label: {
                Image(systemName: "pencil")
                    .font(.system(size: 18, weight: .medium))
                    .foregroundStyle(Theme.Colors.foreground)
            }
            .accessibilityLabel("Edit profile")
        }
    }

    private var displayName: String {
        let name = model.profile?.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "Anonymous Walker" : name
    }

    // MARK: Stats

    private var statsGrid: some View {
        let s = model.stats
        let columns = [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)]
        return LazyVGrid(columns: columns, alignment: .leading, spacing: 12) {
            ProfileStatCard(value: s.map { "\($0.totalWalks)" } ?? "-", label: "Walks")
            ProfileStatCard(value: s.map { String(format: "%.1f", DistanceUnits.fromMiles($0.totalMiles)) } ?? "-", label: DistanceUnits.label())
            ProfileStatCard(value: s.map { "\($0.totalMinutes)" } ?? "-", label: "Minutes")
            ProfileStatCard(value: s.map { "\($0.totalCells)" } ?? "-", label: "Areas")
            ProfileStatCard(value: s.map { "\($0.currentStreak)" } ?? "-", label: "Streak")
        }
    }

    // MARK: Settings

    private var settingsCard: some View {
        VStack(spacing: 0) {
            ProfileRow(icon: "mappin", title: "Campus", value: model.currentCampusName ?? "None") {
                model.openCampusPicker()
                campusOpen = true
            }
            .accessibilityLabel("Campus, \(model.currentCampusName ?? "None")")
            .accessibilityHint("Opens the campus list")

            Rectangle().fill(Theme.Colors.border).frame(height: 1).padding(.leading, 52)

            ProfileRow(icon: "nosign", title: "Blocked in Stories") {
                unblockDone = false
                unblockOpen = true
            }
            .accessibilityHint("Lets you unblock everyone you blocked in Stories")

            Rectangle().fill(Theme.Colors.border).frame(height: 1).padding(.leading, 52)

            ProfileRow(icon: "shield", title: "Privacy & Legal") {
                legalOpen = true
            }
            .accessibilityLabel("Privacy and legal")
        }
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
    }

    private var deleteCard: some View {
        ProfileRow(icon: "trash", title: "Delete Account", tint: Theme.Colors.accentText) {
            model.openDeleteConfirm()
            deleteOpen = true
        }
        .accessibilityLabel("Delete account")
        .accessibilityIdentifier("delete-account-button")
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
    }

    // MARK: Unblock modal

    private var unblockModal: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText(unblockDone ? "Done" : "Unblock Everyone?", variant: .h2)
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, 12)
            AppText(
                unblockDone
                    ? "Stories from people you blocked will show again."
                    : "If you blocked anyone in Stories, their stories will show again. We don't show who you blocked, to keep everyone anonymous.",
                color: .muted
            )
            .fixedSize(horizontal: false, vertical: true)
            .padding(.bottom, 24)
            VStack(spacing: 12) {
                if !unblockDone {
                    AppButton("Unblock Everyone", variant: .outline, isLoading: unblocking) {
                        Task {
                            unblocking = true
                            defer { unblocking = false }
                            if (try? await services.api.clearStoryBlocks()) != nil { unblockDone = true }
                        }
                    }
                }
                AppButton(unblockDone ? "OK" : "Cancel") { unblockOpen = false }
            }
        }
    }

    // MARK: Delete modal

    private var deleteModal: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText("Delete Account?", variant: .h2)
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, 12)
            AppText(
                "This permanently deletes your name, email, phone, ZIP or postal code, and all of your walks, routes, reflections and stories from our servers, and removes your walks from the community map. This can't be undone.",
                color: .muted
            )
            .fixedSize(horizontal: false, vertical: true)
            .padding(.bottom, 24)
            if let error = model.deleteError {
                AppText(error, variant: .bodySm, color: .accentText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 16)
            }
            VStack(spacing: 12) {
                AppButton(variant: .ghost, isDisabled: model.isDeleting) {
                    Task {
                        if await model.deleteAccount() {
                            deleteOpen = false
                            onAccountDeleted()
                        }
                    }
                } label: {
                    Text(model.isDeleting ? "Deleting..." : "Delete Everything")
                        .font(Typography.font(.medium, size: 16))
                        .foregroundStyle(Theme.Colors.accentText)
                }
                .overlay {
                    RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous)
                        .strokeBorder(Theme.Colors.accentText, lineWidth: 1)
                        .opacity(model.isDeleting ? 0.5 : 1)
                        .allowsHitTesting(false)
                }
                .accessibilityIdentifier("delete-account-confirm")

                AppButton("Keep My Account", variant: .primary, isDisabled: model.isDeleting) {
                    deleteOpen = false
                }
            }
        }
        .interactiveDismissDisabled(model.isDeleting)
    }
}

// MARK: Pieces

struct ProfileStatCard: View {
    let value: String
    let label: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText(value, variant: .h2, color: .accentText)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            AppText(label, variant: .caption, color: .muted)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(Theme.Spacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label): \(value)")
    }
}

struct ProfileRow: View {
    let icon: String
    let title: String
    var value: String?
    var tint: Color = Theme.Colors.foreground
    let action: () -> Void

    init(icon: String, title: String, value: String? = nil, tint: Color = Theme.Colors.foreground, action: @escaping () -> Void) {
        self.icon = icon
        self.title = title
        self.value = value
        self.tint = tint
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 20))
                    .foregroundStyle(tint == Theme.Colors.foreground ? Theme.Colors.mutedForeground : tint)
                    .frame(width: 20)
                Text(title)
                    .font(Typography.font(.medium, size: 16))
                    .foregroundStyle(tint)
                Spacer(minLength: 8)
                if let value {
                    AppText(value, variant: .bodySm, color: .muted)
                        .lineLimit(1)
                }
                Image(systemName: "chevron.right")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(Theme.Colors.mutedForeground)
            }
            .padding(.vertical, 16)
            .padding(.horizontal, 20)
            .contentShape(Rectangle())
        }
        .buttonStyle(ProfileRowStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
    }
}

private struct ProfileRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.8 : 1)
    }
}

// MARK: Previews

#Preview("Profile") {
    ProfileTabView()
        .environment(\.screensBackend, PreviewScreensBackend.sample())
}

#Preview("Profile, loading") {
    ProfileTabView()
        .environment(\.screensBackend, PreviewScreensBackend.sample(failing: true, anonymous: true))
}

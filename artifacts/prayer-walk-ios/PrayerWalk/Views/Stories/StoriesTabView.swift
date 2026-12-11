import SwiftUI

/// Port of app/(tabs)/stories.tsx: approved stories (All or Campus), the
/// walker's own stories with status (Mine), Share a Story, and report or block
/// on every story (App Store Guideline 1.2).
struct StoriesTabView: View {
    @Environment(AppServices.self) private var services
    @Environment(SessionStore.self) private var session

    enum Filter: Hashable { case all, campus, mine }

    @State private var filter: Filter = .all
    @State private var stories: [Story] = []
    @State private var page = 0
    @State private var totalPages = 1
    @State private var mine: [MyStory] = []
    @State private var isLoading = false
    @State private var loadError = false

    @State private var shareOpen = false
    @State private var menuStory: Story?
    @State private var menuOpen = false
    @State private var menuStep: MenuStep = .menu
    @State private var menuDoneText = ""
    @State private var menuError: String?
    @State private var menuBusy = false
    @State private var deleteTarget: MyStory?
    @State private var deleteOpen = false

    enum MenuStep { case menu, report, block, done }

    private static let pageSize = 20

    private var campusId: String? {
        guard let id = session.profile?.campusId, !id.isEmpty else { return nil }
        return id
    }

    var body: some View {
        VStack(spacing: 0) {
            topBar
            list
        }
        .background(Theme.Colors.background.ignoresSafeArea())
        .task(id: filter) { await reload() }
        .sheet(isPresented: $shareOpen, onDismiss: { Task { await reload() } }) {
            ShareStoryView { shareOpen = false }
                .preferredColorScheme(.dark)
        }
        .appModal(isPresented: $menuOpen) { menuContent }
    }

    // MARK: Header

    private var topBar: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                AppText("Stories", variant: .h1)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                AppButton("Share a Story", size: .small) { shareOpen = true }
                    .accessibilityIdentifier("share-story-button")
            }
            HStack(spacing: 0) {
                segment("All", .all)
                if campusId != nil { segment("Campus", .campus) }
                segment("Mine", .mine)
            }
            .padding(4)
            .background(Theme.Colors.secondary, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .accessibilityElement(children: .contain)
            .accessibilityAddTraits(.isTabBar)
        }
        .padding(.horizontal, 24)
        .padding(.top, 16)
        .padding(.bottom, 16)
    }

    private func segment(_ label: String, _ target: Filter) -> some View {
        let selected = filter == target
        return AppButton(label, variant: selected ? .primary : .ghost, size: .small) { filter = target }
            .frame(maxWidth: .infinity)
            .opacity(selected ? 1 : 0.7)
            .accessibilityAddTraits(selected ? .isSelected : [])
    }

    // MARK: List

    private var list: some View {
        ScrollView {
            LazyVStack(spacing: 12) {
                if filter == .mine {
                    if mine.isEmpty { emptyState } else {
                        ForEach(mine) { story in myCard(story) }
                    }
                } else if stories.isEmpty {
                    emptyState
                } else {
                    ForEach(stories) { story in storyCard(story) }
                    if page < totalPages {
                        AppButton(isLoading ? "Loading..." : "Load More", variant: .secondary, isDisabled: isLoading) {
                            Task { await loadMore() }
                        }
                        .padding(.top, 16)
                    }
                }
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 120)
        }
        .refreshable { await reload() }
        // On the list, not the root, so it never shares a presenter with the menu modal.
        .confirmModal(
            isPresented: $deleteOpen,
            title: "Delete Story?",
            message: "This removes your story from the app for good.",
            confirmLabel: "Delete",
            cancelLabel: "Keep It",
            isDestructive: true
        ) {
            if let target = deleteTarget { Task { await delete(target) } }
        }
    }

    @ViewBuilder
    private var emptyState: some View {
        if isLoading {
            ProgressView()
                .controlSize(.large)
                .tint(Theme.Colors.accent)
                .padding(.top, 40)
                .accessibilityLabel("Loading stories")
        } else if loadError {
            VStack(spacing: 12) {
                AppText("We couldn't load stories right now.", color: .muted)
                    .multilineTextAlignment(.center)
                AppButton("Try Again", variant: .secondary) { Task { await reload() } }
            }
            .padding(.top, 60)
        } else {
            AppText(
                filter == .mine
                    ? "You haven't shared a story yet."
                    : "No stories yet. Be the first to share what God did on your walk.",
                color: .muted
            )
            .multilineTextAlignment(.center)
            .padding(.top, 60)
        }
    }

    private func storyCard(_ story: Story) -> some View {
        var meta = story.authorLabel
        if let campus = story.campusName, !campus.isEmpty { meta += " · \(campus)" }
        meta += " · \(StoryRules.formatSharedMonth(story.sharedMonth))"
        return VStack(alignment: .leading, spacing: 12) {
            AppText(story.body)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 12) {
                AppText(meta, variant: .caption, color: .muted)
                Spacer(minLength: 0)
                Button {
                    menuStory = story
                    menuStep = .menu
                    menuError = nil
                    menuOpen = true
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(Theme.Colors.mutedForeground)
                        .frame(width: 44, height: 32)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Report or block")
                .accessibilityIdentifier("story-more")
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
    }

    private func myCard(_ story: MyStory) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                AppText(StoryRules.statusLabel(story.status), variant: .caption, weight: .medium)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(Theme.Colors.secondary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                Spacer()
                AppText(ScreenWalkFormat.cardDate(story.createdAt, isCommunity: false), variant: .caption, color: .muted)
            }
            AppText(story.body)
                .fixedSize(horizontal: false, vertical: true)
            if story.status == "declined" {
                AppText("Staff didn't share this one. Only you can see it.", variant: .bodySm, color: .muted)
            }
            AppButton("Delete", variant: .destructiveOutline, size: .small) {
                deleteTarget = story
                deleteOpen = true
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
    }

    // MARK: Report and block

    @ViewBuilder
    private var menuContent: some View {
        VStack(alignment: .leading, spacing: 0) {
            switch menuStep {
            case .menu:
                AppText("This Story", variant: .h2).padding(.bottom, 16)
                VStack(spacing: 12) {
                    AppButton("Report Story", variant: .outline) { menuStep = .report }
                    AppButton("Block This Person", variant: .outline) { menuStep = .block }
                    AppButton("Cancel") { menuOpen = false }
                }
            case .report:
                AppText("Report Story", variant: .h2).padding(.bottom, 8)
                AppText("It will be hidden until our staff review it. What's wrong with it?", color: .muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 16)
                VStack(spacing: 10) {
                    ForEach(StoryReportReason.allCases) { reason in
                        AppButton(reason.label, variant: .outline, isDisabled: menuBusy) {
                            Task { await report(reason) }
                        }
                    }
                    AppButton("Cancel", variant: .ghost) { menuOpen = false }
                }
            case .block:
                AppText("Block This Person?", variant: .h2).padding(.bottom, 8)
                AppText("You won't see any of their stories. They won't be told.", color: .muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 16)
                VStack(spacing: 12) {
                    AppButton("Block", variant: .destructiveOutline, isDisabled: menuBusy) {
                        Task { await block() }
                    }
                    AppButton("Cancel") { menuOpen = false }
                }
            case .done:
                AppText("Done", variant: .h2).padding(.bottom, 12)
                AppText(menuDoneText, color: .muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 24)
                AppButton("OK") { menuOpen = false }
            }
            if let menuError {
                AppText(menuError, variant: .bodySm, color: .accentText).padding(.top, 12)
            }
        }
    }

    private func report(_ reason: StoryReportReason) async {
        guard let story = menuStory else { return }
        menuBusy = true
        defer { menuBusy = false }
        do {
            try await services.api.reportStory(id: story.id, reason: reason)
            stories.removeAll { $0.id == story.id }
            menuDoneText = "Thanks for letting us know. This story is hidden until our staff review it."
            menuStep = .done
        } catch {
            menuError = "We couldn't send the report. Please try again."
        }
    }

    private func block() async {
        guard let story = menuStory else { return }
        menuBusy = true
        defer { menuBusy = false }
        do {
            try await services.api.blockStoryAuthor(id: story.id)
            menuDoneText = "You won't see stories from this person anymore. You can undo this in Profile."
            menuStep = .done
            await reload()
        } catch {
            menuError = "We couldn't block this person. Please try again."
        }
    }

    private func delete(_ story: MyStory) async {
        do {
            try await services.api.deleteStory(id: story.id)
            mine.removeAll { $0.id == story.id }
            stories.removeAll { $0.id == story.id }
        } catch {
            // Leave it in the list; pull to refresh shows the real state.
        }
    }

    // MARK: Loading

    private func reload() async {
        isLoading = true
        loadError = false
        defer { isLoading = false }
        do {
            if filter == .mine {
                mine = try await services.api.listMyStories()
            } else {
                let result = try await services.api.listStories(
                    page: 1, limit: Self.pageSize, campusId: filter == .campus ? campusId : nil)
                stories = result.stories
                page = result.page
                totalPages = result.totalPages
            }
        } catch is CancellationError {
            return
        } catch {
            loadError = true
        }
    }

    private func loadMore() async {
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let result = try await services.api.listStories(
                page: page + 1, limit: Self.pageSize, campusId: filter == .campus ? campusId : nil)
            let seen = Set(stories.map(\.id))
            stories += result.stories.filter { !seen.contains($0.id) }
            page = result.page
            totalPages = result.totalPages
        } catch {
            // The button stays so the walker can try again.
        }
    }
}

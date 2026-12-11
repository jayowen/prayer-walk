import SwiftUI

/// Port of app/(tabs)/walks.tsx: community feed with community totals, the member's
/// own history, and the offline outbox status (FEATURES.md section 12).
struct WalksTabView: View {
    var body: some View {
        ScreensBackendReader { backend in
            WalksTabContent(backend: backend)
        }
    }
}

private struct WalksTabContent: View {
    let backend: any ScreensBackend
    @State private var tab: ScreenFeedKind = .community
    @State private var discardItem: ScreenOutboxItem?
    @State private var outboxError: String?

    var body: some View {
        VStack(spacing: 0) {
            topBar
            list
        }
        .background(Theme.Colors.background.ignoresSafeArea())
        .outboxDiscardModal(backend: backend, item: $discardItem, rowError: $outboxError)
        // The outbox row hides when empty; a stale error must not return with the next queued walk.
        .onChange(of: backend.outboxItems.isEmpty) { _, empty in if empty { outboxError = nil } }
        .task { await backend.loadCoverageStats() }
        .task(id: tab) { await backend.loadFeedIfNeeded(tab) }
        // Foreground refetch and post-upload refresh are done by AppServices/DataStore.
    }

    private var topBar: some View {
        VStack(alignment: .leading, spacing: 16) {
            AppText("Walks", variant: .h1)
                .accessibilityAddTraits(.isHeader)
            segmentedControl
            OutboxStatusSection(backend: backend, discardItem: $discardItem, rowError: $outboxError)
        }
        .padding(.horizontal, 24)
        .padding(.top, 16)
        .padding(.bottom, 16)
    }

    private var segmentedControl: some View {
        HStack(spacing: 0) {
            segment("All Walks", tab: .community)
            segment("My Walks", tab: .personal)
        }
        .padding(4)
        .background(Theme.Colors.secondary, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isTabBar)
    }

    private func segment(_ label: String, tab target: ScreenFeedKind) -> some View {
        let selected = tab == target
        return AppButton(label, variant: selected ? .primary : .ghost, size: .small) {
            tab = target
        }
        .opacity(selected ? 1 : 0.7)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var list: some View {
        let kind = tab
        let feed = backend.feed(kind)
        let isCommunity = kind == .community
        return ScrollView {
            LazyVStack(spacing: 12) {
                if isCommunity, let stats = backend.coverageStats {
                    CommunityStatsCard(stats: stats)
                        .padding(.bottom, 4)
                }
                if feed.walks.isEmpty {
                    emptyState(feed: feed, kind: kind)
                } else {
                    ForEach(feed.walks) { walk in
                        WalkCardView(walk: walk, isCommunity: isCommunity)
                    }
                    footer(feed: feed, kind: kind)
                }
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 120)
        }
        .refreshable {
            // Only a user-started refresh shows the spinner.
            if isCommunity { await backend.loadCoverageStats() }
            await backend.refreshFeed(kind)
        }
    }

    private func retry(_ feed: ScreenFeedState, _ kind: ScreenFeedKind) {
        Task {
            if feed.isLoadMoreError { await backend.loadMoreFeed(kind) } else { await backend.refreshFeed(kind) }
        }
    }

    @ViewBuilder
    private func emptyState(feed: ScreenFeedState, kind: ScreenFeedKind) -> some View {
        if feed.isLoading || !feed.hasLoaded {
            ProgressView()
                .controlSize(.large)
                .tint(Theme.Colors.accent)
                .padding(.top, 40)
                .accessibilityLabel("Loading walks")
        } else if feed.isError {
            VStack(spacing: 12) {
                AppText("We couldn't load walks right now.", color: .muted)
                    .multilineTextAlignment(.center)
                AppButton("Try Again", variant: .secondary) { retry(feed, kind) }
            }
            .padding(.top, 60)
        } else {
            AppText(kind == .community ? "No community walks yet." : "No saved walks yet.", color: .muted)
                .padding(.top, 60)
        }
    }

    @ViewBuilder
    private func footer(feed: ScreenFeedState, kind: ScreenFeedKind) -> some View {
        if feed.isError {
            VStack(spacing: 12) {
                AppText("We couldn't load more walks.", variant: .bodySm, color: .muted)
                    .multilineTextAlignment(.center)
                AppButton("Try Again", variant: .secondary) { retry(feed, kind) }
            }
            .padding(.top, 16)
        } else if feed.hasMore {
            AppButton(
                feed.isLoadingMore ? "Loading..." : "Load More",
                variant: .secondary,
                isDisabled: feed.isLoadingMore
            ) {
                Task { await backend.loadMoreFeed(kind) }
            }
            .padding(.top, 16)
        }
    }
}

// MARK: Cards

/// A stat value plus caption, capped at 1.4x Dynamic Type.
struct ScreenStatColumn: View {
    let value: String
    let label: String
    var valueColor: AppTextColor = .default

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText(value, variant: .h2, color: valueColor)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            AppText(label, variant: .caption, color: .muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityElement(children: .combine)
    }
}

struct CommunityStatsCard: View {
    let stats: ScreenCoverageStats

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 8) {
                Image(systemName: "globe")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.Colors.accent)
                    .accessibilityHidden(true)
                AppText("Community Stats", variant: .bodySm, weight: .semibold)
                    .accessibilityAddTraits(.isHeader)
            }
            HStack(alignment: .top, spacing: 0) {
                ScreenStatColumn(value: "\(stats.totalWalks)", label: "Walks")
                ScreenStatColumn(value: "\(stats.totalWalkers)", label: "People")
                ScreenStatColumn(value: ScreenWalkFormat.distance(stats.totalMiles), label: "Walked")
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("community-stats-card")
    }
}

struct WalkCardView: View {
    let walk: ScreenWalkCard
    let isCommunity: Bool

    var body: some View {
        let duration = ScreenWalkFormat.durationBetween(walk.startedAt, walk.endedAt)
        let cells = ScreenWalkFormat.displayCellCount(walk.cellCount)
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                AppText(ScreenWalkFormat.cardDate(walk.startedAt, isCommunity: isCommunity), variant: .bodySm, color: .muted, weight: .medium)
                Spacer()
                if walk.partySize > 1 {
                    HStack(spacing: 4) {
                        Image(systemName: "person.2")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.Colors.foreground)
                        AppText("\(walk.partySize)", variant: .caption)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Theme.Colors.secondary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Group of \(walk.partySize)")
                }
            }
            .padding(.bottom, 16)

            HStack(alignment: .top, spacing: 0) {
                ScreenStatColumn(value: ScreenWalkFormat.distance(walk.distanceMiles), label: "Distance")
                if let duration {
                    ScreenStatColumn(value: duration, label: "Duration")
                }
                if let cells {
                    ScreenStatColumn(value: "\(cells)", label: "Areas")
                }
            }

            if isCommunity, let campusName = walk.campusName, !campusName.isEmpty {
                AppText(campusName, variant: .caption, color: .muted)
                    .padding(.top, 12)
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.card, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

// MARK: Previews

#Preview("Walks tab") {
    WalksTabView()
        .environment(\.screensBackend, PreviewScreensBackend.sample())
}

#Preview("Walks tab, outbox failures") {
    WalksTabView()
        .environment(\.screensBackend, PreviewScreensBackend.sample(outbox: [
            ScreenOutboxItem(id: "a", startedAt: "2026-10-08T14:03:12.000Z", isPermanentFailure: false),
            ScreenOutboxItem(id: "b", startedAt: "2026-10-06T14:03:12.000Z", isPermanentFailure: true),
        ]))
}

#Preview("Walks tab, error") {
    WalksTabView()
        .environment(\.screensBackend, PreviewScreensBackend.sample(failing: true))
}

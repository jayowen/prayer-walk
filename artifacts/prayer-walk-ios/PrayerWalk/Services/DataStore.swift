import Foundation
import Observation

/// Loading state for one server read.
struct Resource<Value> {
    var value: Value?
    var error: APIError?
    var isLoading = false
    /// When the last successful load finished.
    var loadedAt: Date?

    var hasLoaded: Bool { loadedAt != nil }
}

/// A paged list (my walks, community feed) with infinite scroll.
struct PagedList<Item> {
    var items: [Item] = []
    var page = 0
    var totalPages = 1
    var total = 0
    var isLoading = false
    var isLoadingMore = false
    var error: APIError?
    var loadedAt: Date?

    var hasMore: Bool { page < totalPages }
    var hasLoaded: Bool { loadedAt != nil }
}

/// Server data the screens show: my walks, stats, coverage layers, the
/// community feed and totals, and the active campaign. Refreshes after
/// uploads, on foreground, and (for snapshot-backed public data) on the
/// server's fixed 10-minute boundaries while the app is active.
@Observable
@MainActor
final class DataStore {
    nonisolated static let pageSize = 20
    /// Public snapshots expire on :00, :10, :20...
    nonisolated static let snapshotIntervalSec: Double = 600
    /// Refetch a little after the boundary so the new snapshot exists.
    nonisolated static let boundaryLagSec: Double = 5

    var myWalks = PagedList<Walk>()
    var stats = Resource<WalkStats>()
    var personalCoverage = Resource<[CoverageCell]>()
    var communityCoverage = Resource<[CoverageCell]>()
    var coverageStats = Resource<CoverageStats>()
    var communityWalks = PagedList<CommunityWalk>()
    var campaign = Resource<ActiveCampaign>()
    /// Campaign campus. Nil asks for the org-wide campaign (DECISIONS.md 6).
    var campaignCampusId: String?

    @ObservationIgnored private let api: PrayerWalkAPI
    @ObservationIgnored private var boundaryTask: Task<Void, Never>?
    @ObservationIgnored var tzOffsetMinutes: () -> Int = { TimeZone.current.secondsFromGMT() / 60 }
    @ObservationIgnored var nowDate: () -> Date = { Date() }

    init(api: PrayerWalkAPI) {
        self.api = api
    }

    // MARK: Single resources

    private func load<V>(_ keyPath: ReferenceWritableKeyPath<DataStore, Resource<V>>, _ op: @escaping @MainActor () async throws -> V) async {
        self[keyPath: keyPath].isLoading = true
        do {
            let v = try await withOneRetry(op)
            self[keyPath: keyPath].value = v
            self[keyPath: keyPath].error = nil
            self[keyPath: keyPath].loadedAt = nowDate()
        } catch is CancellationError {
        } catch {
            self[keyPath: keyPath].error = error as? APIError ?? .network(timedOut: false, message: "Network request failed")
        }
        self[keyPath: keyPath].isLoading = false
    }

    func loadStats() async { await load(\.stats) { [api, tzOffsetMinutes] in try await api.getWalkStats(tzOffsetMinutes: tzOffsetMinutes()) } }
    func loadPersonalCoverage() async { await load(\.personalCoverage) { [api] in try await api.getCoverage(personal: true, campusId: nil) } }
    /// One shared citywide layer, never filtered by campus.
    func loadCommunityCoverage() async { await load(\.communityCoverage) { [api] in try await api.getCoverage(personal: false, campusId: nil) } }
    func loadCoverageStats() async { await load(\.coverageStats) { [api] in try await api.getCoverageStats(campusId: nil) } }
    func loadCampaign() async {
        let campus = campaignCampusId
        await load(\.campaign) { [api] in try await api.getActiveCampaign(campusId: campus) }
    }

    /// Both map layers.
    func loadCoverage() async {
        async let a: Void = loadPersonalCoverage()
        async let b: Void = loadCommunityCoverage()
        _ = await (a, b)
    }

    // MARK: Paged lists

    private struct PageResult<Item> { let items: [Item]; let page: Int; let totalPages: Int; let total: Int }

    /// Refetches every page loaded so far (React Query infinite-query refetch),
    /// at least page 1. Items are replaced only when every page succeeds.
    private func refreshPaged<Item: Identifiable>(_ keyPath: ReferenceWritableKeyPath<DataStore, PagedList<Item>>,
                                                  _ fetch: @escaping @MainActor (Int) async throws -> PageResult<Item>) async {
        self[keyPath: keyPath].isLoading = true
        self[keyPath: keyPath].error = nil
        let loadedPages = max(1, self[keyPath: keyPath].page)
        do {
            var items: [Item] = []
            var seen = Set<Item.ID>()
            var last: PageResult<Item>?
            var page = 1
            while page <= loadedPages {
                let current = page
                let r = try await withOneRetry { try await fetch(current) }
                for item in r.items where !seen.contains(item.id) { seen.insert(item.id); items.append(item) }
                last = r
                if r.page >= r.totalPages { break }
                page += 1
            }
            if let last {
                self[keyPath: keyPath].items = items
                self[keyPath: keyPath].page = min(last.page, max(1, last.totalPages))
                self[keyPath: keyPath].totalPages = max(1, last.totalPages)
                self[keyPath: keyPath].total = last.total
                self[keyPath: keyPath].loadedAt = nowDate()
            }
        } catch is CancellationError {
        } catch {
            self[keyPath: keyPath].error = error as? APIError ?? .network(timedOut: false, message: "Network request failed")
        }
        self[keyPath: keyPath].isLoading = false
    }

    /// Next page for infinite scroll. No-op when loading, at the end, or
    /// before the first load. Clears the previous error first.
    private func loadMorePaged<Item: Identifiable>(_ keyPath: ReferenceWritableKeyPath<DataStore, PagedList<Item>>,
                                                   _ fetch: @escaping @MainActor (Int) async throws -> PageResult<Item>) async {
        let list = self[keyPath: keyPath]
        guard list.hasMore, !list.isLoading, !list.isLoadingMore, list.page > 0 else { return }
        self[keyPath: keyPath].error = nil
        self[keyPath: keyPath].isLoadingMore = true
        do {
            let r = try await fetch(list.page + 1)
            let seen = Set(self[keyPath: keyPath].items.map(\.id))
            self[keyPath: keyPath].items += r.items.filter { !seen.contains($0.id) }
            self[keyPath: keyPath].page = r.page
            self[keyPath: keyPath].totalPages = max(1, r.totalPages)
            self[keyPath: keyPath].total = r.total
        } catch is CancellationError {
        } catch {
            self[keyPath: keyPath].error = error as? APIError ?? .network(timedOut: false, message: "Network request failed")
        }
        self[keyPath: keyPath].isLoadingMore = false
    }

    private func fetchMyWalks(_ page: Int) async throws -> PageResult<Walk> {
        let p = try await api.listMyWalks(page: page, limit: Self.pageSize)
        return PageResult(items: p.walks, page: p.page, totalPages: p.totalPages, total: p.total)
    }

    private func fetchCommunityWalks(_ page: Int) async throws -> PageResult<CommunityWalk> {
        let p = try await api.listCommunityWalks(page: page, limit: Self.pageSize)
        return PageResult(items: p.walks, page: p.page, totalPages: p.totalPages, total: p.total)
    }

    /// Pull to refresh / after upload: refetches every loaded page.
    func refreshMyWalks() async { await refreshPaged(\.myWalks) { [unowned self] in try await self.fetchMyWalks($0) } }
    func loadMoreMyWalks() async { await loadMorePaged(\.myWalks) { [unowned self] in try await self.fetchMyWalks($0) } }
    func refreshCommunityWalks() async { await refreshPaged(\.communityWalks) { [unowned self] in try await self.fetchCommunityWalks($0) } }
    func loadMoreCommunityWalks() async { await loadMorePaged(\.communityWalks) { [unowned self] in try await self.fetchCommunityWalks($0) } }

    // MARK: Refresh groups

    /// Everything an uploaded walk changes (lib/refresh-after-upload.ts).
    func refreshAfterUpload() async {
        async let a: Void = refreshMyWalks()
        async let b: Void = loadStats()
        async let c: Void = loadCoverage()
        async let d: Void = loadCoverageStats()
        async let e: Void = refreshCommunityWalks()
        async let f: Void = loadCampaign()
        _ = await (a, b, c, d, e, f)
    }

    /// Snapshot-backed public data (community layer, totals, feed, campaign).
    func refreshPublic() async {
        async let a: Void = loadCommunityCoverage()
        async let b: Void = loadCoverageStats()
        async let c: Void = communityWalks.hasLoaded ? refreshCommunityWalks() : ()
        async let d: Void = loadCampaign()
        _ = await (a, b, c, d)
    }

    /// Foreground: refetch whatever has been loaded before (mounted queries).
    func refreshLoaded() async {
        await withTaskGroup(of: Void.self) { g in
            if myWalks.loadedAt != nil { g.addTask { await self.refreshMyWalks() } }
            if stats.hasLoaded { g.addTask { await self.loadStats() } }
            if personalCoverage.hasLoaded { g.addTask { await self.loadPersonalCoverage() } }
            if communityCoverage.hasLoaded { g.addTask { await self.loadCommunityCoverage() } }
            if coverageStats.hasLoaded { g.addTask { await self.loadCoverageStats() } }
            if communityWalks.loadedAt != nil { g.addTask { await self.refreshCommunityWalks() } }
            if campaign.hasLoaded { g.addTask { await self.loadCampaign() } }
        }
    }

    /// Account deletion: drop everything (React Query `clear()`).
    func clearAll() {
        myWalks = PagedList()
        stats = Resource()
        personalCoverage = Resource()
        communityCoverage = Resource()
        coverageStats = Resource()
        communityWalks = PagedList()
        campaign = Resource()
        campaignCampusId = nil
    }

    // MARK: 10-minute boundary refresh

    /// Seconds from `date` to the next :00/:10/:20... boundary plus lag.
    static func secondsUntilNextBoundary(from date: Date) -> Double {
        let t = date.timeIntervalSince1970
        let next = (floor(t / snapshotIntervalSec) + 1) * snapshotIntervalSec
        return next - t + boundaryLagSec
    }

    /// While active, refresh public data just after each snapshot boundary.
    func startBoundaryRefresh() {
        stopBoundaryRefresh()
        boundaryTask = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                let wait = Self.secondsUntilNextBoundary(from: self.nowDate())
                do { try await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)) } catch { return }
                await self.refreshPublic()
            }
        }
    }

    func stopBoundaryRefresh() {
        boundaryTask?.cancel()
        boundaryTask = nil
    }
}

import SwiftUI
import MapKit

/// Port of app/walk-summary.tsx: review the ended walk, add a private
/// reflection, save (or queue) it through the outbox, or discard it.
struct WalkSummaryView: View {
    @Environment(WalkStore.self) private var store
    @Environment(Outbox.self) private var outbox
    @Environment(SessionStore.self) private var session
    @Environment(DataStore.self) private var data
    @Environment(AppRouter.self) private var router

    enum SaveState { case idle, saved, queued, failed }

    static let maxReflectionLength = 5000
    static let keyboardGap: CGFloat = 32
    static let mapHeight: CGFloat = 250
    static let failedSaveMessage = "We couldn't save this walk. Tap Retry or contact the church."
    static let storageFailureMessage = "We couldn't secure this walk on your device. Please keep this screen open and try again."

    @State private var saveState: SaveState = .idle
    @State private var shareStoryOpen = false
    @State private var isSaving = false
    @State private var saveError: String?
    @State private var canKeepForLater = false
    @State private var queuedWalkId: String?
    @State private var showDiscard = false
    @State private var reflection = ""
    @State private var position: MapCameraPosition = .automatic
    @State private var didFitRoute = false
    @FocusState private var reflectionFocused: Bool

    private var canSave: Bool { store.canSaveWalk }

    var body: some View {
        ZStack(alignment: .bottom) {
            Theme.Colors.background.ignoresSafeArea()

            VStack(spacing: 0) {
                GeometryReader { geo in
                    summaryMap
                        // RN onMapReady: fit the route with 40 pt padding, no animation.
                        .onAppear { fitRoute(in: geo.size) }
                        .onChange(of: geo.size) { _, size in fitRoute(in: size) }
                }
                .frame(height: Self.mapHeight)
                ScrollViewReader { proxy in
                    ScrollView {
                        content
                            .padding(24)
                            .padding(.bottom, 120 + 60)
                            .contentShape(Rectangle())
                            // Tapping outside the box or scrolling closes the keyboard,
                            // which brings the Save footer back.
                            .onTapGesture { reflectionFocused = false }
                    }
                    .scrollDismissesKeyboard(.immediately)
                    .onChange(of: reflectionFocused) { _, focused in
                        guard focused else { return }
                        Task {
                            try? await Task.sleep(for: .milliseconds(350))
                            withAnimation { proxy.scrollTo("reflection-bottom", anchor: .bottom) }
                        }
                    }
                }
            }
            .ignoresSafeArea(edges: .top)

            // The footer steps aside while typing so the keyboard never covers
            // the reflection box (scrolled 32 pt above the keyboard).
            if !reflectionFocused {
                footer
            }
        }
        .onAppear {
            reflection = store.reflectionDraft
            if store.walkSaved { queuedWalkId = store.walkId }
            if !didFitRoute { position = .region(initialRegion.mkRegion) }
        }
        .appModal(isPresented: $showDiscard) { discardModal }
        .sheet(isPresented: $shareStoryOpen) {
            ShareStoryView { shareStoryOpen = false }
                .preferredColorScheme(.dark)
        }
    }

    // MARK: Map (static, FEATURES 9.3)

    private var initialRegion: MapRegionSpec {
        MapGeometry.regionForRoute(store.routePoints,
                                   fallback: CampusCoordinates.coordinate(for: session.campusId) ?? CampusCoordinates.defaultCenter)
    }

    private func fitRoute(in size: CGSize) {
        guard let rect = MapGeometry.fittedMapRect(store.routePoints, size: size) else { return }
        didFitRoute = true
        position = .rect(rect)
    }

    private var summaryMap: some View {
        Map(position: $position, interactionModes: []) {
            ForEach(store.h3Cells, id: \.self) { id in
                MapPolygon(coordinates: HexGrid.cornerCoordinates(id))
                    .foregroundStyle(MapColors.walkHexFill)
                    .stroke(MapColors.walkHexStroke, lineWidth: 1)
            }
            ForEach(Array(MapGeometry.splitRouteSegments(store.routePoints, segmentBreaks: store.segmentBreaks).enumerated()),
                    id: \.offset) { _, seg in
                MapPolyline(coordinates: seg).stroke(Theme.Colors.accent, lineWidth: 4)
            }
        }
        .mapStyle(.standard(emphasis: .muted))
        .mapControls { }
        .environment(\.colorScheme, .dark)
        .accessibilityLabel("Map of this walk's route")
    }

    // MARK: Content

    private var content: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText("Walk Complete", variant: .h1)
                .padding(.bottom, 24)
                .accessibilityAddTraits(.isHeader)

            HStack(spacing: 12) {
                statCard(WalkTimeFormat.miles(store.distanceMeters), DistanceUnits.label())
                statCard(WalkTimeFormat.duration(store.activeMs()), "Duration")
                statCard("\(store.h3Cells.count)", "Areas")
            }
            .padding(.bottom, 16)

            AppCard {
                AppText(PartyFormat.summary(store.partySize), weight: .medium)
                    .frame(maxWidth: .infinity)
                    .multilineTextAlignment(.center)
            }
            .padding(.bottom, 32)

            AppText("Reflection (Optional)", variant: .h3)
                .padding(.bottom, 8)
            AppText("Private notes from your walk. Not visible to the community.", variant: .bodySm, color: .muted)
                .padding(.bottom, 16)

            reflectionField
            Color.clear.frame(height: Self.keyboardGap).id("reflection-bottom")

            VStack(spacing: 12) {
                if !outbox.isOnline { notice("Offline. Saving will queue this walk on your device.") }
                if saveState == .saved { notice("Walk saved to your history.") }
                if saveState == .queued {
                    notice("Walk saved on this device. We'll upload it automatically when you're online.")
                }
                if !canSave && saveState == .idle {
                    notice("No GPS points were recorded on this walk, so there is nothing to save. Please discard it.")
                }
            }

            if let saveError {
                AppText(saveError, variant: .bodySm, color: .accentText)
                    .padding(.top, 12)
                    .accessibilityAddTraits(.updatesFrequently)
            }
        }
    }

    private var reflectionField: some View {
        ZStack(alignment: .topLeading) {
            if reflection.isEmpty {
                Text("What did you pray for? Who did you meet?")
                    .font(Typography.font(.regular, size: 16))
                    .foregroundStyle(Theme.Colors.mutedForeground)
                    .padding(.horizontal, 16 + 5)
                    .padding(.vertical, 16 + 8)
                    .accessibilityHidden(true)
            }
            TextEditor(text: $reflection)
                .font(Typography.font(.regular, size: 16))
                .foregroundStyle(Theme.Colors.foreground)
                .scrollContentBackground(.hidden)
                .padding(16)
                .frame(minHeight: 120)
                .focused($reflectionFocused)
                .accessibilityLabel("Reflection, optional")
                .accessibilityHint("Private notes from your walk. Not visible to the community.")
                .onChange(of: reflection) { _, text in
                    if text.count > Self.maxReflectionLength {
                        reflection = String(text.prefix(Self.maxReflectionLength))
                        return
                    }
                    store.setReflectionDraft(text)
                }
        }
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Theme.Colors.border, lineWidth: 1))
    }

    private func statCard(_ value: String, _ label: String) -> some View {
        VStack(spacing: 0) {
            AppText(value, variant: .h2)
            AppText(label, variant: .caption, color: .muted)
        }
        .padding(16)
        .frame(maxWidth: .infinity)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .dynamicTypeSize(...statMaxDynamicType)
        .accessibilityElement(children: .combine)
    }

    private func notice(_ text: String) -> some View {
        AppText(text, variant: .bodySm, color: .muted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(16)
            .background(Theme.Colors.secondary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    // MARK: Footer

    private var footer: some View {
        VStack(spacing: 8) {
            FlexRow(spacing: 12) {
                if (saveState == .idle || saveState == .failed) && canSave {
                    AppButton(variant: .ghost, isDisabled: isSaving) { showDiscard = true } label: {
                        Text("Discard").font(Typography.font(.medium, size: 16)).foregroundStyle(Theme.Colors.accentText)
                    }
                    .layoutValue(key: FlexWeight.self, value: 1)
                }
                if !canSave && saveState == .idle {
                    AppButton("Discard Walk") { showDiscard = true }
                        .layoutValue(key: FlexWeight.self, value: 2)
                        .accessibilityIdentifier("discard-empty-walk-button")
                } else {
                    AppButton(primaryLabel, isDisabled: isSaving) {
                        if saveState == .saved || saveState == .queued { done() } else { Task { await save() } }
                    }
                    .layoutValue(key: FlexWeight.self, value: 2)
                    .accessibilityIdentifier("save-walk-button")
                }
            }
            if saveState == .saved {
                AppButton("Share a Story from This Walk", variant: .ghost) { shareStoryOpen = true }
                    .accessibilityIdentifier("summary-share-story")
            }
            if saveState == .failed && canKeepForLater && !isSaving {
                AppButton("Keep on device and retry later", variant: .ghost) { Task { await keepForLater() } }
            }
        }
        .padding(.horizontal, 24)
        .padding(.top, 24)
        .padding(.bottom, 16)
        .background(alignment: .top) {
            Theme.Colors.background
                .overlay(alignment: .top) { Rectangle().fill(Theme.Colors.border).frame(height: 1) }
                .ignoresSafeArea(edges: .bottom)
        }
    }

    private var primaryLabel: String {
        if isSaving { return "Saving..." }
        switch saveState {
        case .saved, .queued: return "Done"
        case .failed: return "Retry Save"
        case .idle: return "Save Walk"
        }
    }

    // MARK: Save (FEATURES 10.2)

    private func save() async {
        guard !isSaving else { return }
        guard store.canSaveWalk else {
            showDiscard = true
            return
        }
        reflectionFocused = false
        isSaving = true
        saveError = nil
        canKeepForLater = false
        defer { isSaving = false }
        do {
            let trimmed = store.reflectionDraft.trimmingCharacters(in: .whitespacesAndNewlines)
            let text: String? = trimmed.isEmpty ? nil : trimmed
            let retrying = queuedWalkId != nil
            if let id = queuedWalkId {
                // Retry Save sends what the box says now.
                try store.updateOutboxReflection(id: id, reflection: text)
            } else {
                let payload = store.buildPayload(reflection: text, campusId: session.campusId)
                queuedWalkId = payload.clientWalkId
                try store.enqueueWalk(payload)
            }
            try store.flushStorage()
            guard let id = queuedWalkId else { return }
            let outcome = await outbox.uploadQueuedWalk(id: id, retry: retrying)
            switch outcome {
            case .failed:
                let item = outbox.item(id: id)
                saveState = .failed
                canKeepForLater = !WalkStore.isValidationFailure(item)
                // DECISIONS 4: plain text for members; the raw error stays in the item.
                saveError = Self.failedSaveMessage
            case .uploaded:
                saveState = .saved
                Task { await data.refreshAfterUpload() }
            case .queued:
                saveState = .queued
            }
        } catch {
            saveState = .failed
            saveError = Self.storageFailureMessage
        }
    }

    private func done() {
        store.reset()
        router.dismissToTabs()
    }

    private func discard() {
        if let id = queuedWalkId { try? store.removeOutboxItem(id: id) }
        store.reset()
        showDiscard = false
        router.dismissToTabs()
    }

    private func keepForLater() async {
        guard let id = queuedWalkId else { return }
        do {
            try store.deferOutboxItem(id: id)
        } catch {
            saveError = Self.storageFailureMessage
            return
        }
        done()
    }

    private var discardModal: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText("Discard Walk?", variant: .h2)
                .padding(.bottom, 12)
                .accessibilityAddTraits(.isHeader)
            AppText("This deletes your walk permanently. It won't be saved to your history or the community map.", color: .muted)
                .padding(.bottom, 24)
            VStack(spacing: 12) {
                AppButton("Discard", variant: .destructiveOutline) { discard() }
                AppButton("Cancel") { showDiscard = false }
            }
        }
    }
}

/// RN `flex: n` for a row: children share the width by their FlexWeight.
private struct FlexWeight: LayoutValueKey { static let defaultValue: CGFloat = 1 }

private struct FlexRow: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        let frames = widths(width, subviews)
        let height = zip(subviews, frames).map { $0.sizeThatFits(.init(width: $1, height: nil)).height }.max() ?? 0
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        for (view, w) in zip(subviews, widths(bounds.width, subviews)) {
            view.place(at: CGPoint(x: x, y: bounds.minY), proposal: .init(width: w, height: bounds.height))
            x += w + spacing
        }
    }

    private func widths(_ total: CGFloat, _ subviews: Subviews) -> [CGFloat] {
        let weights = subviews.map { $0[FlexWeight.self] }
        let sum = max(weights.reduce(0, +), 1)
        let free = max(0, total - spacing * CGFloat(max(subviews.count - 1, 0)))
        return weights.map { free * $0 / sum }
    }
}

import SwiftUI
import MapKit

/// Port of app/(tabs)/index.tsx: the home map with community and personal
/// coverage hexes, the campaign card, layer toggles, recenter, the walk in
/// progress card and Begin Walk.
struct MapTabView: View {
    @Environment(SessionStore.self) private var session
    @Environment(DataStore.self) private var data
    @Environment(WalkStore.self) private var store
    @Environment(WalkRecorder.self) private var recorder
    @Environment(Outbox.self) private var outbox
    @Environment(AppRouter.self) private var router
    @Environment(\.openURL) private var openURL

    @State private var position: MapCameraPosition = .region(MapRegionSpec.defaultRegion.mkRegion)
    /// Drives hex culling. Set directly on programmatic moves too, because a
    /// programmatic camera change may not report a settled region.
    @State private var region: MapRegionSpec = .defaultRegion
    @State private var didInitialCenter = false
    @State private var showsUserLocation = false

    /// Map width in points, for sizing hotspot bins.
    @State private var mapWidth: Double = 390

    @State private var showPersonal = true
    @State private var showCommunity = true

    @State private var showResumePrompt = false
    @State private var endingOldWalk = false
    @State private var showLocationOff = false

    var body: some View {
        ZStack {
            Theme.Colors.background.ignoresSafeArea()
            map.ignoresSafeArea()

            VStack(spacing: 0) {
                topChrome
                Spacer(minLength: 0)
                bottomChrome
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 16)
        }
        .task {
            async let a: Void = data.loadCoverage()
            async let b: Void = data.loadCampaign()
            _ = await (a, b)
        }
        .onAppear { refreshBlueDot() }
        .onChange(of: session.profile?.id) { _, _ in initialCenter() }
        .onChange(of: data.campaignCampusId) { _, _ in Task { await data.loadCampaign() } }
        .onChange(of: recorder.permission) { _, _ in refreshBlueDot() }
        .onAppear { if session.profile != nil { initialCenter() } }
        .appModal(isPresented: $showResumePrompt, dismissOnBackdrop: !endingOldWalk) { resumePrompt }
        .appModal(isPresented: $showLocationOff) { locationOffModal }
    }

    // MARK: Map

    /// Zoomed out past a neighborhood, hexes are a few points wide, so the
    /// map shows hotspots instead (MapHotspots).
    private var useHotspots: Bool { MapHotspots.shouldUse(region) }

    private var communityPolygons: [MapGeometry.CellPolygon] {
        guard showCommunity, !useHotspots, let cells = data.communityCoverage.value else { return [] }
        return MapGeometry.processCells(cells, region: region)
    }

    private var personalPolygons: [MapGeometry.CellPolygon] {
        guard showPersonal, !useHotspots, let cells = data.personalCoverage.value else { return [] }
        return MapGeometry.processCells(cells, region: region)
    }

    private var communityHotspots: [MapHotspots.Hotspot] {
        guard showCommunity, useHotspots, let cells = data.communityCoverage.value else { return [] }
        return MapHotspots.build(cells, region: region, screenWidth: mapWidth)
    }

    private var personalHotspots: [MapHotspots.Hotspot] {
        guard showPersonal, useHotspots, let cells = data.personalCoverage.value else { return [] }
        return MapHotspots.build(cells, region: region, screenWidth: mapWidth)
    }

    private var map: some View {
        Map(position: $position) {
            if showsUserLocation { UserAnnotation() }
            // Community first, personal drawn on top. No strokes.
            ForEach(communityPolygons) { p in
                MapPolygon(coordinates: p.coordinates)
                    .foregroundStyle(MapColors.community(p.alpha))
            }
            ForEach(personalPolygons) { p in
                MapPolygon(coordinates: p.coordinates)
                    .foregroundStyle(MapColors.personal(p.alpha))
            }
            // Hotspots: a faint glow with a stronger core, so busy areas read
            // as heat. Glows first so every core draws on top.
            let comm = communityHotspots, pers = personalHotspots
            ForEach(comm) { h in
                MapCircle(center: h.center, radius: h.radius)
                    .foregroundStyle(MapColors.community(0.18 + 0.22 * h.intensity))
            }
            ForEach(comm) { h in
                MapCircle(center: h.center, radius: h.coreRadius)
                    .foregroundStyle(MapColors.community(0.5 + 0.4 * h.intensity))
            }
            ForEach(pers) { h in
                MapCircle(center: h.center, radius: h.radius)
                    .foregroundStyle(MapColors.personal(0.18 + 0.22 * h.intensity))
            }
            ForEach(pers) { h in
                MapCircle(center: h.center, radius: h.coreRadius)
                    .foregroundStyle(MapColors.personal(0.5 + 0.4 * h.intensity))
            }
        }
        .mapStyle(.standard(emphasis: .muted))
        .mapControls { }
        .environment(\.colorScheme, .dark)
        .tint(.blue) // system blue dot, not the app accent
        .onMapCameraChange(frequency: .onEnd) { ctx in
            region = MapRegionSpec(ctx.region)
        }
        .background(GeometryReader { geo in
            Color.clear
                .onAppear { mapWidth = max(1, geo.size.width) }
                .onChange(of: geo.size.width) { _, w in mapWidth = max(1, w) }
        })
    }

    // MARK: Chrome

    private var topChrome: some View {
        VStack(spacing: 0) {
            if session.profileError != nil && !session.isLoadingProfile {
                ConnectionErrorCard { Task { await session.loadProfile() } }
                    .padding(.bottom, 10)
            }
            if let c = data.campaign.value, c.hasCampaign {
                CampaignCard(name: c.name, progressPct: c.progressPct, coveredCount: c.coveredCount, targetCount: c.targetCount)
            }
            HStack(spacing: 8) {
                LegendChip(label: "My walks", a11yLabel: "My walks layer", swatch: MapColors.personalSwatch,
                           isOn: showPersonal, identifier: "legend-my-walks") { showPersonal.toggle() }
                LegendChip(label: "Community", a11yLabel: "Community walks layer", swatch: MapColors.communitySwatch,
                           isOn: showCommunity, identifier: "legend-community") { showCommunity.toggle() }
            }
            .padding(.top, 10)
        }
        .frame(maxWidth: 400)
    }

    private var bottomChrome: some View {
        VStack(spacing: 16) {
            HStack { Spacer(); RecenterButton { Task { await recenter() } } }
                .frame(maxWidth: 400)
            if store.isTracking {
                WalkInProgressCard(
                    startLabel: WalkFormat.formatWalkStartTime(store.startedAt),
                    wasInterrupted: store.wasInterrupted,
                    isPaused: store.isPaused,
                    onResume: { router.openWalk() },
                    onEnd: { if store.endWalkInProgress() { router.openSummary() } }
                )
            }
            BeginWalkButton { beginWalk() }
        }
    }

    // MARK: Behavior

    private func refreshBlueDot() {
        if recorder.permission.isGranted { showsUserLocation = true }
    }

    /// Once, after the profile loads. Never asks for permission.
    private func initialCenter() {
        guard !didInitialCenter, session.profile != nil else { return }
        didInitialCenter = true
        Task {
            if recorder.permission.isGranted {
                showsUserLocation = true
                let loc: CLLocation?
                if let last = recorder.lastLocation { loc = last } else { loc = await recorder.currentLocation() }
                if let loc {
                    center(on: loc.coordinate, duration: 0.6)
                    return
                }
            }
            if let campus = CampusCoordinates.coordinate(for: session.campusId) {
                center(on: campus, duration: 0.6)
            }
        }
    }

    private func center(on c: CLLocationCoordinate2D, duration: Double) {
        let target = MapRegionSpec(latitude: c.latitude, longitude: c.longitude,
                                   latitudeDelta: MapGeometry.defaultDelta, longitudeDelta: MapGeometry.defaultDelta)
        region = target
        withAnimation(.easeInOut(duration: duration)) { position = .region(target.mkRegion) }
    }

    /// The intended moment for the location prompt.
    private func recenter() async {
        let p = await recorder.requestPermission()
        guard p.isGranted else {
            showLocationOff = true
            return
        }
        showsUserLocation = true
        if let loc = await recorder.currentLocation() {
            center(on: loc.coordinate, duration: 1.0)
        }
    }

    private func beginWalk() {
        if store.isTracking {
            showResumePrompt = true
        } else {
            router.openWalk()
        }
    }

    private func afterPromptCloses(_ action: @escaping () -> Void) {
        guard showResumePrompt else { return action() }
        showResumePrompt = false
        Task {
            try? await Task.sleep(for: AppRouter.modalDismissDelay)
            action()
        }
    }

    private func endAndStartNew() {
        guard !endingOldWalk else { return }
        endingOldWalk = true
        do {
            _ = try outbox.endWalkAndQueue(campusId: session.campusId)
            endingOldWalk = false
            afterPromptCloses { router.openWalk() }
        } catch {
            // The old walk is ended but not queued; its summary can still save it.
            endingOldWalk = false
            afterPromptCloses { router.openSummary() }
        }
    }

    // MARK: Modals (FEATURES 3.4)

    private var resumePrompt: some View {
        VStack(spacing: 0) {
            AppText("Walk in Progress", variant: .h2)
                .multilineTextAlignment(.center)
                .padding(.bottom, 8)
                .accessibilityAddTraits(.isHeader)
            AppText("Resume your walk from \(WalkFormat.formatWalkStartTime(store.startedAt))?", color: .muted)
                .multilineTextAlignment(.center)
                .padding(.bottom, 24)
            VStack(spacing: 12) {
                AppButton("Resume", isDisabled: endingOldWalk) { afterPromptCloses { router.openWalk() } }
                    .accessibilityIdentifier("resume-prompt-resume")
                AppButton(endingOldWalk ? "Saving..." : "End it and start new", variant: .secondary,
                          isDisabled: endingOldWalk) { endAndStartNew() }
                    .accessibilityIdentifier("resume-prompt-end-start-new")
                AppButton("Cancel", variant: .ghost, isDisabled: endingOldWalk) { showResumePrompt = false }
            }
        }
    }

    private var locationOffModal: some View {
        VStack(spacing: 0) {
            AppText("Location Is Off", variant: .h2)
                .multilineTextAlignment(.center)
                .padding(.bottom, 8)
                .accessibilityAddTraits(.isHeader)
            AppText("To center the map on where you are, allow location access for \(ChurchConfig.appName) in Settings.", color: .muted)
                .multilineTextAlignment(.center)
                .padding(.bottom, 24)
            VStack(spacing: 12) {
                AppButton("Open Settings") {
                    showLocationOff = false
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
                .accessibilityIdentifier("location-off-settings")
                AppButton("Not now", variant: .ghost) { showLocationOff = false }
            }
        }
    }
}

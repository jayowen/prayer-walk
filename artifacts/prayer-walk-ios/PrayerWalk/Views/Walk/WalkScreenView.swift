import SwiftUI
import MapKit

/// Port of app/walk.tsx: records an active prayer walk with a live map, timer,
/// distance, areas, group size, pause/resume, prayer prompts, end and discard.
/// Recording keeps going with the screen locked (WalkRecorder runs background
/// location updates while a walk is recording).
struct WalkScreenView: View {
    @Environment(WalkStore.self) private var store
    @Environment(WalkRecorder.self) private var recorder
    @Environment(AppRouter.self) private var router
    @Environment(SessionStore.self) private var session
    @Environment(\.openURL) private var openURL

    static let resumedBannerSeconds: Double = 5
    static let topBarClearance: CGFloat = 56
    static let startDelta = 0.01

    @State private var position: MapCameraPosition = .automatic
    @State private var didInit = false
    @State private var didInitialCenter = false
    @State private var lastAutoRecenter = Date.distantPast

    @State private var mapHeight: CGFloat = 0
    @State private var panelHeight: CGFloat = 0
    @State private var safeTop: CGFloat = 0

    @State private var showPartySheet = false
    @State private var partyMode: PartySheetMode = .start
    @State private var partyConfirmed = false
    @State private var pendingStartSize: Int?

    @State private var showLocationRequired = false
    @State private var locationCanAskAgain = true
    @State private var showDiscard = false
    @State private var showEnd = false
    @State private var showStale = false
    @State private var showPrompts = false
    /// The resumed banner shows until this time (5 s after an auto resume).
    @State private var resumedBannerUntil: Date?
    @State private var gpsError: String?

    @State private var now = Date()

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .top) {
                Theme.Colors.background.ignoresSafeArea()
                map
                    .ignoresSafeArea()

                if store.isTracking {
                    topBar
                        .padding(.horizontal, 16)
                        .padding(.top, 12)

                    if let banner {
                        WalkBannerView(banner: banner, onRetryGPS: retryGPS, onOpenSettings: openSettings)
                            .padding(.horizontal, 16)
                            .padding(.top, 68)
                            .transition(.opacity)
                    }

                    VStack(spacing: 16) {
                        Spacer()
                        HStack { Spacer(); RecenterButton(action: { recenter(animated: true) }) }
                        WalkPanel(
                            timeText: WalkTimeFormat.clock(store.activeMs(now: now.timeIntervalSince1970 * 1000)),
                            milesText: WalkTimeFormat.miles(store.distanceMeters),
                            areas: store.h3Cells.count,
                            partySize: store.partySize,
                            isPaused: store.isPaused,
                            onEditParty: { partyMode = .edit; partyConfirmed = false; showPartySheet = true },
                            onPrompts: { showPrompts = true },
                            onPauseToggle: { Task { await pauseToggle() } },
                            onEnd: { showEnd = true }
                        )
                        .background(GeometryReader { g in
                            Color.clear.onAppear { panelHeight = g.size.height + 16 + geo.safeAreaInsets.bottom }
                                .onChange(of: g.size.height) { _, h in panelHeight = h + 16 + geo.safeAreaInsets.bottom }
                        })
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 16)
                }
            }
            .onAppear {
                mapHeight = geo.size.height + geo.safeAreaInsets.top + geo.safeAreaInsets.bottom
                safeTop = geo.safeAreaInsets.top
            }
        }
        .animation(.easeInOut(duration: 0.2), value: banner)
        .task { await initialize() }
        .task(id: store.isRecording) {
            now = Date()
            guard store.isRecording else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                now = Date()
            }
        }
        .onChange(of: store.currentLat) { _, _ in autoRecenter() }
        .onChange(of: store.currentLng) { _, _ in autoRecenter() }
        .onChange(of: panelHeight) { old, new in
            if old == 0 && new > 0 { recenter(animated: true) }
        }
        .onChange(of: recorder.status) { _, s in if s?.ok == true { gpsError = nil } }
        .appSheet(isPresented: $showPartySheet, detents: [.height(560), .large]) {
            PartySizeSheet(mode: partyMode, initialSize: pendingStartSize ?? store.partySize) { size in
                partyConfirmed = true
                if partyMode == .start { Task { await startWalk(size) } } else { editParty(size) }
            }
        }
        .onChange(of: showPartySheet) { _, open in
            // Backdrop or swipe-down cancel. Start mode leaves the Walk screen.
            if !open && !partyConfirmed && partyMode == .start && !store.isTracking && !showLocationRequired {
                pendingStartSize = nil
                router.dismissToTabs()
            }
        }
        .sheet(isPresented: $showPrompts) {
            WalkPromptsView().preferredColorScheme(.dark)
        }
        .appModal(isPresented: $showDiscard) { discardModal }
        .appModal(isPresented: $showEnd) { endModal }
        .appModal(isPresented: $showStale, dismissOnBackdrop: false) { staleModal }
        .appModal(isPresented: $showLocationRequired, dismissOnBackdrop: false) { locationRequiredModal }
        .statusBarHidden(false)
    }

    // MARK: Map

    private var segments: [[CLLocationCoordinate2D]] {
        MapGeometry.splitRouteSegments(store.routePoints, segmentBreaks: store.segmentBreaks)
    }

    private var map: some View {
        Map(position: $position, interactionModes: .all) {
            UserAnnotation()
            ForEach(store.h3Cells, id: \.self) { id in
                MapPolygon(coordinates: HexGrid.cornerCoordinates(id))
                    .foregroundStyle(MapColors.walkHexFill)
                    .stroke(MapColors.walkHexStroke, lineWidth: 1)
            }
            ForEach(Array(segments.enumerated()), id: \.offset) { _, seg in
                MapPolyline(coordinates: seg)
                    .stroke(Theme.Colors.accent, lineWidth: 4)
            }
        }
        .mapStyle(.standard(emphasis: .muted))
        .mapControls { }
        .environment(\.colorScheme, .dark)
        .tint(.blue) // system blue dot, not the app accent
    }

    private var topBar: some View {
        HStack {
            Button { showDiscard = true } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Theme.Colors.foreground)
                    .frame(width: 44, height: 44)
                    .background(Theme.Colors.card, in: Circle())
            }
            .buttonStyle(PressOpacityStyle())
            .accessibilityLabel("Close walk")
            Spacer()
            WalkStatusPill(isPaused: store.isPaused)
            Spacer()
            Color.clear.frame(width: 44, height: 44)
        }
    }

    // MARK: Banner

    private var banner: WalkBanner? {
        WalkBanner.select(gpsError: gpsError, status: recorder.status, hasPreciseLocation: recorder.hasPreciseLocation,
                          permissionGranted: recorder.permission.isGranted, resumedUntil: resumedBannerUntil, now: now)
    }

    // MARK: Entry (FEATURES 4.2)

    private func initialize() async {
        guard !didInit else { return }
        didInit = true
        position = .region(MapGeometry.region(initialCenter, delta: Self.startDelta))
        precenter()

        if store.isTracking {
            if store.wasInterrupted {
                if store.isStaleInterruptedWalk() {
                    showStale = true
                    return
                }
                await resumeInterrupted()
            } else if !store.isPaused {
                if await ensurePermission() { startUpdates() }
            }
        } else if store.hasUnsavedEndedWalk {
            router.openSummary()
        } else {
            partyMode = .start
            partyConfirmed = false
            showPartySheet = true
        }
    }

    private var initialCenter: CLLocationCoordinate2D {
        if let lat = store.currentLat, let lng = store.currentLng { return .init(latitude: lat, longitude: lng) }
        if let last = store.routePoints.last { return .init(latitude: last.lat, longitude: last.lng) }
        return CampusCoordinates.coordinate(for: session.campusId) ?? CampusCoordinates.defaultCenter
    }

    /// Jumps to the last known position when location is already allowed.
    /// Never asks for permission.
    private func precenter() {
        guard store.currentLat == nil, store.routePoints.isEmpty, !didInitialCenter else { return }
        Task {
            if recorder.permission.isGranted {
                let loc: CLLocation?
                if let last = recorder.lastLocation { loc = last } else { loc = await recorder.currentLocation() }
                if let loc, store.currentLat == nil {
                    didInitialCenter = true
                    withAnimation(.easeInOut(duration: 0.6)) {
                        position = .region(MapGeometry.region(loc.coordinate, delta: Self.startDelta))
                    }
                    return
                }
            }
            if let campus = CampusCoordinates.coordinate(for: session.campusId), store.currentLat == nil {
                didInitialCenter = true
                withAnimation(.easeInOut(duration: 0.6)) {
                    position = .region(MapGeometry.region(campus, delta: Self.startDelta))
                }
            }
        }
    }

    // MARK: Permission (ensureLocationPermission)

    /// Asks for When In Use access when needed. On denial an active walk is
    /// paused (not by the member) and the Location Required modal shows, after
    /// closing the party sheet first.
    private func ensurePermission() async -> Bool {
        if recorder.permission.isGranted { return true }
        let before = recorder.permission
        let result = await recorder.requestPermission()
        if result.isGranted { return true }
        if store.isRecording { store.pauseWalk(byUser: false) }
        // iOS asks only once; after a denial the way back is Settings.
        locationCanAskAgain = before == .notDetermined && result == .notDetermined
        if showPartySheet {
            showPartySheet = false
            try? await Task.sleep(for: AppRouter.modalDismissDelay)
        }
        showLocationRequired = true
        return false
    }

    private func startUpdates() {
        gpsError = nil
        recorder.startUpdates()
    }

    private func retryGPS() {
        gpsError = nil
        recorder.stopUpdates()
        if store.isRecording { recorder.startUpdates() }
    }

    private func openSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }

    // MARK: Actions

    private func startWalk(_ size: Int) async {
        pendingStartSize = Party.clamp(size)
        guard await ensurePermission() else { return }
        store.startWalk(partySize: Party.clamp(size))
        pendingStartSize = nil
        showPartySheet = false
        // After startWalk so the first fix counts.
        startUpdates()
    }

    private func editParty(_ size: Int) {
        store.setPartySize(size)
        showPartySheet = false
    }

    private func resumeInterrupted() async {
        guard await ensurePermission() else { return }
        store.clearInterrupted()
        store.resumeWalk()
        store.markSegmentBreak()
        now = Date()
        resumedBannerUntil = now.addingTimeInterval(Self.resumedBannerSeconds)
        startUpdates()
    }

    private func pauseToggle() async {
        Haptics.impact(.medium)
        if store.isPaused {
            guard await ensurePermission() else { return }
            store.resumeWalk()
            startUpdates()
        } else {
            recorder.pause()
            recorder.stopUpdates()
        }
    }

    private func confirmEnd() {
        Haptics.success()
        _ = recorder.endWalk()
        recorder.stopUpdates()
        showEnd = false
        router.openSummary()
    }

    private func discard() {
        store.reset()
        recorder.stopUpdates()
        showDiscard = false
        router.dismissToTabs()
    }

    // MARK: Centering (FEATURES 4.5)

    private func centerLatitude(_ lat: Double, delta: Double) -> Double {
        guard mapHeight > 0, panelHeight > 0 else { return lat }
        let visibleTop = safeTop + Self.topBarClearance
        let visibleBottom = mapHeight - panelHeight
        guard visibleBottom > visibleTop else { return lat }
        let offset = mapHeight / 2 - (visibleTop + visibleBottom) / 2
        return lat - Double(offset / mapHeight) * delta
    }

    private func recenter(animated: Bool) {
        guard let lat = store.currentLat, let lng = store.currentLng else { return }
        let target = MKCoordinateRegion(
            center: .init(latitude: centerLatitude(lat, delta: MapGeometry.walkDelta), longitude: lng),
            span: .init(latitudeDelta: MapGeometry.walkDelta, longitudeDelta: MapGeometry.walkDelta))
        if animated {
            withAnimation(.easeInOut(duration: 1.0)) { position = .region(target) }
        } else {
            position = .region(target)
        }
    }

    private func autoRecenter() {
        guard store.currentLat != nil, !store.isPaused else { return }
        guard Date().timeIntervalSince(lastAutoRecenter) > 5 else { return }
        lastAutoRecenter = Date()
        recenter(animated: true)
    }

    // MARK: Modals (FEATURES 4.6)

    private var discardModal: some View {
        modalBody(title: "Discard Walk?",
                  message: "This deletes everything you've tracked on this walk. This can't be undone.") {
            AppButton("Discard Walk", variant: .destructiveOutline) { discard() }
            AppButton("Keep Walking") { showDiscard = false }
        }
    }

    private var endModal: some View {
        modalBody(title: "End Walk?", message: "Finish this prayer walk and review your summary?") {
            AppButton("End Walk", haptic: false) { confirmEnd() }
            AppButton("Keep Walking", variant: .secondary) { showEnd = false }
        }
    }

    private var staleModal: some View {
        modalBody(title: "Still walking?",
                  message: "This walk was interrupted more than two hours ago. Pick up where you left off, or end it and review your summary.") {
            AppButton("Resume walk") {
                showStale = false
                Task {
                    try? await Task.sleep(for: AppRouter.modalDismissDelay)
                    await resumeInterrupted()
                }
            }
            AppButton("End and review", variant: .secondary) {
                showStale = false
                let endAt = store.lastWalkActivityAt
                store.clearInterrupted()
                store.endWalk(at: endAt)
                router.openSummary()
            }
        }
    }

    private var locationRequiredModal: some View {
        modalBody(title: "Location Required",
                  message: "We need location access to track your walk and map the areas you pray over.") {
            if locationCanAskAgain {
                AppButton("Allow Location") {
                    showLocationRequired = false
                    Task { await allowLocationAgain() }
                }
            } else {
                AppButton("Open Settings") {
                    openSettings()
                    showLocationRequired = false
                    leaveIfIdle()
                }
            }
            AppButton("Not now", variant: .ghost) {
                pendingStartSize = nil
                showLocationRequired = false
                router.dismissToTabs()
            }
        }
    }

    private func allowLocationAgain() async {
        guard await ensurePermission() else { return }
        if let size = pendingStartSize, !store.isTracking {
            store.startWalk(partySize: size)
            pendingStartSize = nil
            startUpdates()
        } else if store.isTracking && store.isPaused {
            store.resumeWalk()
            startUpdates()
        }
    }

    private func leaveIfIdle() {
        router.dismissToTabs()
    }

    private func modalBody<B: View>(title: String, message: String, @ViewBuilder buttons: () -> B) -> some View {
        VStack(spacing: 0) {
            AppText(title, variant: .h2)
                .multilineTextAlignment(.center)
                .padding(.bottom, 8)
                .accessibilityAddTraits(.isHeader)
            AppText(message, color: .muted)
                .multilineTextAlignment(.center)
                .padding(.bottom, 24)
            VStack(spacing: 12) { buttons() }
        }
    }
}

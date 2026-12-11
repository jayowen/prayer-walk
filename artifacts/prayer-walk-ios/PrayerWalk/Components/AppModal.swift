import SwiftUI

/// Port of components/Modal.tsx: centered card (max 400 wide, radius 24, padding 24)
/// over a 60% black scrim with a fade. Tapping the scrim calls `onClose` when set.
struct AppModal<Content: View>: View {
    @Binding var isPresented: Bool
    var onClose: (() -> Void)?
    @ViewBuilder var content: () -> Content

    var body: some View {
        content()
            .padding(Theme.Spacing.lg)
            .frame(maxWidth: 400)
            .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.sheet, style: .continuous))
            .shadow(color: .black.opacity(0.25), radius: 16, x: 0, y: 4)
            .padding(Theme.Spacing.lg)
            .accessibilityAddTraits(.isModal)
    }
}

/// How `appModal` presents. The RN Modal covered the whole window, tab bar
/// included, so tab screens present through a clear full-screen cover
/// (`.window`, the default). Screens that already fill the window (the Walk
/// flow, itself a full-screen cover) draw the modal as an overlay
/// (`.overlay`), so it never competes with their sheets for the presenter.
enum AppModalPresentation {
    case window, overlay
}

private struct AppModalPresentationKey: EnvironmentKey {
    static let defaultValue: AppModalPresentation = .window
}

extension EnvironmentValues {
    var appModalPresentation: AppModalPresentation {
        get { self[AppModalPresentationKey.self] }
        set { self[AppModalPresentationKey.self] = newValue }
    }
}

/// Scrim plus card. `visible` drives the fade.
private struct AppModalLayer<ModalContent: View>: View {
    @Binding var isPresented: Bool
    var dismissOnBackdrop: Bool
    var visible: Bool
    @ViewBuilder var modalContent: () -> ModalContent

    var body: some View {
        ZStack {
            Theme.Colors.scrim
                .ignoresSafeArea()
                .contentShape(Rectangle())
                .onTapGesture { if dismissOnBackdrop { isPresented = false } }
                .accessibilityHidden(true)
            AppModal(isPresented: $isPresented) { modalContent() }
                // VoiceOver two-finger scrub closes it, like the RN escape gesture.
                .accessibilityAction(.escape) { if dismissOnBackdrop { isPresented = false } }
        }
        .opacity(visible ? 1 : 0)
    }
}

private struct AppModalModifier<ModalContent: View>: ViewModifier {
    @Binding var isPresented: Bool
    var dismissOnBackdrop: Bool
    @ViewBuilder var modalContent: () -> ModalContent

    @Environment(\.appModalPresentation) private var presentation
    /// Window mode: the cover itself (shown and removed without the slide).
    @State private var coverShown = false
    /// Window mode: the fade inside the cover.
    @State private var faded = false

    static var fade: Animation { .easeInOut(duration: 0.2) }

    func body(content: Content) -> some View {
        switch presentation {
        case .overlay:
            content.overlay {
                if isPresented {
                    AppModalLayer(isPresented: $isPresented, dismissOnBackdrop: dismissOnBackdrop, visible: true,
                                  modalContent: modalContent)
                        .transition(.opacity)
                        .zIndex(1)
                }
            }
            .animation(.easeInOut(duration: 0.25), value: isPresented)
        case .window:
            content
                .fullScreenCover(isPresented: $coverShown) {
                    AppModalLayer(isPresented: $isPresented, dismissOnBackdrop: dismissOnBackdrop, visible: faded,
                                  modalContent: modalContent)
                        .presentationBackground(.clear)
                        .preferredColorScheme(.dark)
                        .onAppear { withAnimation(Self.fade) { faded = isPresented } }
                }
                .onAppear { if isPresented { show() } }
                .onChange(of: isPresented) { _, open in open ? show() : hide() }
        }
    }

    private func show() {
        guard !coverShown else {
            withAnimation(Self.fade) { faded = true }
            return
        }
        var t = Transaction()
        t.disablesAnimations = true
        withTransaction(t) { coverShown = true }
    }

    /// Fades the card out, then removes the cover without its slide, well
    /// inside the 350 ms the screens wait before presenting something else.
    private func hide() {
        withAnimation(Self.fade) { faded = false }
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(200))
            guard !isPresented else { return }
            var t = Transaction()
            t.disablesAnimations = true
            withTransaction(t) { coverShown = false }
        }
    }
}

extension View {
    /// Show custom content in a centered modal that covers the whole window.
    func appModal<M: View>(
        isPresented: Binding<Bool>,
        dismissOnBackdrop: Bool = true,
        @ViewBuilder content: @escaping () -> M
    ) -> some View {
        modifier(AppModalModifier(isPresented: isPresented, dismissOnBackdrop: dismissOnBackdrop, modalContent: content))
    }

    /// Confirm dialog built on `appModal`: title, message, Cancel + confirm buttons.
    func confirmModal(
        isPresented: Binding<Bool>,
        title: String,
        message: String? = nil,
        confirmLabel: String = "Confirm",
        cancelLabel: String = "Cancel",
        isDestructive: Bool = false,
        onConfirm: @escaping () -> Void
    ) -> some View {
        appModal(isPresented: isPresented) {
            VStack(spacing: Theme.Spacing.md) {
                AppText(title, variant: .h3)
                    .multilineTextAlignment(.center)
                if let message {
                    AppText(message, variant: .bodySm, color: .muted)
                        .multilineTextAlignment(.center)
                }
                VStack(spacing: Theme.Spacing.xs) {
                    AppButton(confirmLabel, variant: isDestructive ? .destructive : .primary) {
                        isPresented.wrappedValue = false
                        onConfirm()
                    }
                    AppButton(cancelLabel, variant: .ghost, haptic: false) {
                        isPresented.wrappedValue = false
                    }
                }
            }
        }
    }
}

#Preview("Confirm modal") {
    struct Demo: View {
        @State var show = true
        var body: some View {
            Theme.Colors.background.ignoresSafeArea()
                .confirmModal(
                    isPresented: $show, title: "Discard walk?",
                    message: "Your route and prayers from this walk will be lost.",
                    confirmLabel: "Discard", isDestructive: true
                ) {}
        }
    }
    return Demo()
}

import SwiftUI

/// Walks saved on this phone that have not reached the server (FEATURES.md 12.2).
/// Waiting items are summarized; permanently failed items get Retry and Discard.
/// The Discard confirm is a full-screen modal, so the host passes `discardItem`
/// and attaches `outboxDiscardModal` at screen level.
struct OutboxStatusSection: View {
    let backend: any ScreensBackend
    @Binding var discardItem: ScreenOutboxItem?
    @Binding var rowError: String?
    @State private var busyId: String?

    var body: some View {
        let outbox = backend.outboxItems
        let waiting = outbox.filter { !$0.isPermanentFailure }
        let failed = outbox.filter(\.isPermanentFailure)
        // Hidden when nothing is waiting (RN: `outbox.length === 0 && !discardItem`).
        if !outbox.isEmpty || discardItem != nil {
            VStack(alignment: .leading, spacing: 8) {
                if !waiting.isEmpty {
                    waitingRow(count: waiting.count)
                }
                ForEach(failed) { item in
                    failedRow(item)
                }
                if let rowError {
                    AppText(rowError, variant: .caption, color: .accentText)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .onChange(of: rowError) { _, message in
                if let message { ScreenAnnounce.post(message) }
            }
        }
    }

    private func waitingRow(count: Int) -> some View {
        let label = "\(count) \(count == 1 ? "walk" : "walks") saved on this phone, waiting to upload"
        return HStack(spacing: 10) {
            Image(systemName: "icloud.and.arrow.up")
                .font(.system(size: 16))
                .foregroundStyle(Theme.Colors.mutedForeground)
            AppText("\(label). We'll keep trying.", variant: .bodySm, color: .muted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 12)
        .padding(.horizontal, 16)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label). \(count == 1 ? "It uploads" : "They upload") automatically; nothing is lost.")
        .accessibilityIdentifier("outbox-row")
        .onChange(of: count) { _, newCount in
            // Polite live region: announce changes to the count.
            ScreenAnnounce.post("\(newCount) \(newCount == 1 ? "walk" : "walks") saved on this phone, waiting to upload.")
        }
    }

    private func failedRow(_ item: ScreenOutboxItem) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "exclamationmark.circle")
                    .font(.system(size: 16))
                    .foregroundStyle(Theme.Colors.accentText)
                    .accessibilityHidden(true)
                AppText(
                    "\(ScreenWalkFormat.outboxItemLabel(startedAt: item.startedAt)) couldn't upload. It's still saved on this phone.",
                    variant: .bodySm
                )
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 12) {
                AppButton(
                    busyId == item.id ? "Retrying..." : "Retry",
                    variant: .secondary, size: .small, isDisabled: busyId != nil
                ) {
                    Task { await retry(item) }
                }
                .accessibilityIdentifier("outbox-retry")
                AppButton(variant: .ghost, size: .small, isDisabled: busyId != nil) {
                    discardItem = item
                } label: {
                    // Text-safe accent color keeps 4.5:1 contrast.
                    Text("Discard")
                        .font(Typography.font(.medium, size: 16))
                        .foregroundStyle(Theme.Colors.accentText)
                }
                .accessibilityLabel("Discard")
                .accessibilityIdentifier("outbox-discard")
            }
        }
        .padding(.vertical, 12)
        .padding(.horizontal, 16)
        .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("outbox-failed-row")
    }

    private func retry(_ item: ScreenOutboxItem) async {
        guard busyId == nil else { return }
        busyId = item.id
        rowError = nil
        defer { busyId = nil }
        do {
            try await backend.retryOutbox(ids: [item.id])
            if backend.outboxItems.first(where: { $0.id == item.id })?.isPermanentFailure == true {
                rowError = "That walk still couldn't upload. You can try again later or discard it."
            }
        } catch {
            rowError = "We couldn't retry right now. Please try again."
        }
    }
}

extension View {
    /// The "Discard Walk?" confirm for an outbox item. Attach at screen level.
    func outboxDiscardModal(
        backend: any ScreensBackend,
        item: Binding<ScreenOutboxItem?>,
        rowError: Binding<String?>
    ) -> some View {
        let isPresented = Binding<Bool>(
            get: { item.wrappedValue != nil },
            set: { if !$0 { item.wrappedValue = nil } }
        )
        return appModal(isPresented: isPresented) {
            VStack(alignment: .leading, spacing: 0) {
                AppText("Discard Walk?", variant: .h2)
                    .padding(.bottom, 12)
                    .accessibilityAddTraits(.isHeader)
                AppText(
                    "This deletes the walk from this phone. It won't be saved to your history or the community map. This can't be undone.",
                    color: .muted
                )
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, 24)
                VStack(spacing: 12) {
                    AppButton("Discard Walk", variant: .destructiveOutline) {
                        let target = item.wrappedValue
                        item.wrappedValue = nil
                        guard let target else { return }
                        Task { @MainActor in
                            do {
                                try await backend.removeOutboxItem(id: target.id)
                            } catch {
                                rowError.wrappedValue = "We couldn't discard that walk. Please try again."
                            }
                        }
                    }
                    .accessibilityIdentifier("outbox-discard-confirm")
                    AppButton("Keep It", variant: .primary) {
                        item.wrappedValue = nil
                    }
                }
            }
        }
    }
}

/// VoiceOver announcements (stand-in for RN accessibilityLiveRegion="polite").
enum ScreenAnnounce {
    static func post(_ message: String) {
        UIAccessibility.post(notification: .announcement, argument: message)
    }
}

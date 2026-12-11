import SwiftUI

/// Port of components/ErrorFallback.tsx. Shows "Something went wrong" with a Try Again
/// button. In DEBUG builds a top-right button opens the error details in a sheet.
struct ErrorFallbackView: View {
    let error: Error
    let onRetry: () -> Void
    @State private var showDetails = false

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Theme.Colors.background.ignoresSafeArea()

            VStack(spacing: Theme.Spacing.md) {
                Text("Something went wrong")
                    .font(Typography.font(.bold, size: 28, relativeTo: .title))
                    .foregroundStyle(Theme.Colors.foreground)
                    .multilineTextAlignment(.center)
                AppText("Please reload the app to continue.", color: .muted)
                    .multilineTextAlignment(.center)
                AppButton("Try Again", action: onRetry)
                    .frame(minWidth: 200, maxWidth: 280)
            }
            .frame(maxWidth: 600, maxHeight: .infinity)
            .padding(Theme.Spacing.lg)

            #if DEBUG
            Button { showDetails = true } label: {
                Image(systemName: "exclamationmark.circle")
                    .font(.system(size: 20))
                    .foregroundStyle(Theme.Colors.foreground)
                    .frame(width: 44, height: 44)
                    .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            .padding(Theme.Spacing.md)
            .accessibilityLabel("View error details")
            .sheet(isPresented: $showDetails) { details }
            #endif
        }
    }

    #if DEBUG
    private var details: some View {
        VStack(spacing: 0) {
            HStack {
                AppText("Error Details", variant: .h3)
                Spacer()
                Button { showDetails = false } label: {
                    Image(systemName: "xmark").font(.system(size: 20))
                        .foregroundStyle(Theme.Colors.foreground)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel("Close error details")
            }
            .padding(.horizontal, Theme.Spacing.md)
            .padding(.top, Theme.Spacing.xs)
            Divider().overlay(Theme.Colors.border)
            ScrollView {
                Text("Error: \(error.localizedDescription)\n\n\(String(describing: error))")
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(Theme.Colors.foreground)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(Theme.Spacing.md)
                    .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .padding(Theme.Spacing.md)
            }
        }
        .background(Theme.Colors.background)
        .presentationDetents([.large])
        .presentationCornerRadius(16)
    }
    #endif
}

#Preview("ErrorFallbackView") {
    struct Sample: LocalizedError { var errorDescription: String? { "Sample failure" } }
    return ErrorFallbackView(error: Sample()) {}
}

import SwiftUI

/// Port of components/Sheet.tsx: bottom sheet, card background, 24 top radius,
/// drag handle, 60% scrim (system), max height 90%.
extension View {
    func appSheet<S: View>(
        isPresented: Binding<Bool>,
        detents: Set<PresentationDetent> = [.medium, .large],
        @ViewBuilder content: @escaping () -> S
    ) -> some View {
        sheet(isPresented: isPresented) {
            VStack(spacing: 0) {
                content()
            }
            .frame(maxWidth: .infinity, alignment: .top)
            .presentationDetents(detents)
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(Theme.Radius.sheet)
            .presentationBackground(Theme.Colors.card)
            .preferredColorScheme(.dark)
        }
    }
}

#Preview("Sheet") {
    struct Demo: View {
        @State var show = true
        var body: some View {
            Theme.Colors.background.ignoresSafeArea()
                .appSheet(isPresented: $show, detents: [.height(260)]) {
                    VStack(alignment: .leading, spacing: 8) {
                        AppText("Party size", variant: .h2).padding(.top, 24)
                        AppText("How many people are walking?", color: .muted)
                        Spacer()
                        AppButton("Done") { show = false }
                    }
                    .padding(.horizontal, 24)
                    .padding(.bottom, 16)
                }
        }
    }
    return Demo()
}

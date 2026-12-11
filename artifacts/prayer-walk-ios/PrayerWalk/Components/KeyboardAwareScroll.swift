import SwiftUI

/// Replacement for KeyboardAwareScrollViewCompat. SwiftUI scroll views already avoid the
/// keyboard; this adds the "handled" tap behavior (taps still reach controls) and
/// interactive keyboard dismissal on drag.
struct KeyboardAwareScroll<Content: View>: View {
    var axes: Axis.Set = .vertical
    @ViewBuilder var content: () -> Content

    var body: some View {
        ScrollView(axes) { content() }
            .scrollDismissesKeyboard(.interactively)
    }
}

#Preview("KeyboardAwareScroll") {
    KeyboardAwareScroll {
        VStack(spacing: 12) {
            ForEach(0..<6) { i in TextField("Field \(i)", text: .constant("")).textFieldStyle(.roundedBorder) }
        }
        .padding()
    }
    .background(Theme.Colors.background)
}

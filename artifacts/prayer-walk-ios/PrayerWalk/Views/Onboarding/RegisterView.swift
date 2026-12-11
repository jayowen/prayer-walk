import SwiftUI

/// Port of app/register.tsx (FEATURES.md 14.1). Shown once when the member has no
/// campus and no registration status. Both Get Started (after a successful save) and
/// "Continue without signing in" store the status, then call `onContinue`; the shell
/// should then show OnboardingView (`replace('/onboarding')`).
struct RegisterView: View {
    var onContinue: () -> Void

    init(onContinue: @escaping () -> Void) {
        self.onContinue = onContinue
    }

    var body: some View {
        ScreensBackendReader { backend in
            RegisterContent(backend: backend, onContinue: onContinue)
        }
    }
}

@MainActor
@Observable
final class RegisterModel {
    enum Field: Hashable { case name, birthDate, email, phone, zip }

    var name = "" { didSet { if name != oldValue { clearError(.name) } } }
    var birthDate = "" { didSet { if birthDate != oldValue { clearError(.birthDate) } } }
    var email = "" { didSet { if email != oldValue { clearError(.email) } } }
    var phone = "" { didSet { if phone != oldValue { clearError(.phone) } } }
    var zip = "" { didSet { if zip != oldValue { clearError(.zip) } } }

    private(set) var errors: [Field: String] = [:]
    private(set) var formError: String?
    private(set) var isSaving = false
    /// Under the minimum age: the form is replaced by a notice, remembered on the device.
    private(set) var isUnderage: Bool

    private let backend: any ScreensBackend

    init(backend: any ScreensBackend) {
        self.backend = backend
        isUnderage = backend.isAgeGateBlocked
    }

    private func blockForAge() {
        backend.markAgeGateBlocked()
        isUnderage = true
        ScreenAnnounce.post(AgePolicy.underageMessage)
    }

    private func clearError(_ field: Field) {
        if errors[field] != nil || formError != nil {
            errors[field] = nil
            formError = nil
        }
    }

    /// Validates and saves. Returns true when the shell should move on.
    func submit() async -> Bool {
        guard !isSaving else { return false }
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let phoneDigits = ScreenContactRules.digits(phone)
        let trimmedZip = zip.trimmingCharacters(in: .whitespacesAndNewlines)

        var next: [Field: String] = [:]
        if trimmedName.isEmpty { next[.name] = "Please enter your name." }
        else if trimmedName.count > ContactFormat.nameMaxLength { next[.name] = ContactFormat.nameTooLongMessage }

        let birth = AgePolicy.check(birthDate)
        if birth == .underage {
            blockForAge()
            return false
        }
        var birthISO: String?
        if case .ok(let iso) = birth { birthISO = iso } else { next[.birthDate] = AgePolicy.message(for: birth) }

        if trimmedEmail.isEmpty { next[.email] = "Please enter your email address." }
        else if trimmedEmail.count > ContactFormat.emailMaxLength { next[.email] = ContactFormat.emailTooLongMessage }
        else if !ScreenContactRules.isValidEmail(trimmedEmail) { next[.email] = ScreenContactRules.emailInvalid }

        if phoneDigits.isEmpty { next[.phone] = "Please enter your phone number." }
        else if let msg = ScreenContactRules.phoneError(phone) { next[.phone] = msg }

        // ZIP or postal code, same message as Profile.
        if trimmedZip.isEmpty { next[.zip] = "Please enter your ZIP or postal code." }
        else if !ScreenContactRules.isValidZip(trimmedZip) { next[.zip] = ScreenContactRules.zipInvalid }

        errors = next
        formError = nil
        if let first = [Field.name, .birthDate, .email, .phone, .zip].compactMap({ next[$0] }).first {
            ScreenAnnounce.post(first)
            return false
        }
        guard let birthISO else { return false }

        isSaving = true
        defer { isSaving = false }
        do {
            // Stores trimmed fields and the formatted phone, then marks `registered`.
            try await backend.register(name: trimmedName, email: trimmedEmail, phone: phone, zip: trimmedZip,
                                       birthDate: birthISO)
            return true
        } catch {
            if AgePolicy.isUnderageError(error) {
                blockForAge()
                return false
            }
            let message = "Something went wrong saving your info. Please try again."
            formError = message
            ScreenAnnounce.post(message)
            return false
        }
    }

    func skip() {
        backend.skipRegistration()
    }
}

private struct RegisterContent: View {
    let onContinue: () -> Void
    @State private var model: RegisterModel
    @State private var legalOpen = false
    @FocusState private var focused: RegisterModel.Field?

    init(backend: any ScreensBackend, onContinue: @escaping () -> Void) {
        self.onContinue = onContinue
        _model = State(initialValue: RegisterModel(backend: backend))
    }

    var body: some View {
        KeyboardAwareScroll {
            VStack(spacing: 0) {
                header.padding(.bottom, 40)

                if model.isUnderage {
                    underageNotice
                } else {
                    form
                }

                legalNote.padding(.top, 24)
            }
            .padding(24)
            .padding(.top, 8)  // 32 total from the safe area top
            .padding(.bottom, 8)
        }
        .background(Theme.Colors.background.ignoresSafeArea())
        .sheet(isPresented: $legalOpen) {
            LegalView { legalOpen = false }
                .preferredColorScheme(.dark)
        }
    }

    private var underageNotice: some View {
        VStack(spacing: 24) {
            AppText(AgePolicy.underageMessage)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            AppButton("Continue", size: .large) {
                model.skip()
                onContinue()
            }
            .accessibilityIdentifier("register-underage-continue")
        }
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("register-underage")
    }

    @ViewBuilder private var form: some View {
                RegisterField(
                    label: "NAME", a11yLabel: "Name", placeholder: "Your name",
                    text: $model.name, error: model.errors[.name]
                )
                .textInputAutocapitalization(.words)
                .textContentType(.name)
                .submitLabel(.next)
                .focused($focused, equals: .name)
                .onSubmit { focused = .birthDate }
                .accessibilityIdentifier("register-name")

                RegisterField(
                    label: "DATE OF BIRTH", a11yLabel: "Date of birth, month, day, year", placeholder: "MM/DD/YYYY",
                    text: Binding(get: { model.birthDate }, set: { model.birthDate = AgePolicy.formatInput($0) }),
                    error: model.errors[.birthDate]
                )
                .keyboardType(.numberPad)
                .textContentType(.birthdate)
                .focused($focused, equals: .birthDate)
                .accessibilityIdentifier("register-birthdate")

                RegisterField(
                    label: "EMAIL ADDRESS", a11yLabel: "Email address", placeholder: "your@email.com",
                    text: $model.email, error: model.errors[.email]
                )
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textContentType(.emailAddress)
                .submitLabel(.next)
                .focused($focused, equals: .email)
                .onSubmit { focused = .phone }
                .accessibilityIdentifier("register-email")

                RegisterField(
                    label: "PHONE NUMBER", a11yLabel: "Phone number", placeholder: "(555) 555-5555 or +44 20 ...",
                    text: Binding(get: { model.phone }, set: { model.phone = ScreenContactRules.formatPhone($0) }),
                    error: model.errors[.phone]
                )
                .keyboardType(.phonePad)
                .textContentType(.telephoneNumber)
                .focused($focused, equals: .phone)
                .accessibilityIdentifier("register-phone")

                RegisterField(
                    label: "ZIP OR POSTAL CODE", a11yLabel: "ZIP or postal code", placeholder: "32202",
                    text: Binding(get: { model.zip }, set: { model.zip = ScreenContactRules.filterZipInput($0) }),
                    error: model.errors[.zip]
                )
                .keyboardType(.default)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .textContentType(.postalCode)
                .focused($focused, equals: .zip)
                .accessibilityIdentifier("register-zip")

                if let formError = model.formError {
                    AppText(formError, variant: .bodySm, color: .accentText)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.bottom, 12)
                        .accessibilityIdentifier("register-form-error")
                }

                AppButton(model.isSaving ? "Saving..." : "Get Started", size: .large, isDisabled: model.isSaving) {
                    focused = nil
                    Task { if await model.submit() { onContinue() } }
                }
                .padding(.top, 8)
                .accessibilityIdentifier("register-submit")

                Button {
                    model.skip()
                    onContinue()
                } label: {
                    AppText("Continue without signing in", variant: .bodySm, color: .muted)
                        .padding(.vertical, 12)
                        .frame(maxWidth: .infinity)
                        .contentShape(Rectangle())
                }
                .buttonStyle(RegisterLinkStyle())
                .padding(.top, 8)
                .accessibilityLabel("Continue without signing in")
                .accessibilityIdentifier("register-skip")
    }

    private var header: some View {
        VStack(spacing: 0) {
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .fill(Theme.Colors.accent)
                .frame(width: 72, height: 72)
                .overlay {
                    Image(systemName: "mappin")
                        .font(.system(size: 34, weight: .medium))
                        .foregroundStyle(Theme.Colors.primaryForeground)
                }
                .accessibilityHidden(true)
                .padding(.bottom, 28)
            Text(ChurchConfig.churchName.uppercased())
                .font(Typography.font(.bold, size: 40, relativeTo: .largeTitle))
                .tracking(2)
                .foregroundStyle(Theme.Colors.foreground)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(0.5)
                .accessibilityLabel(ChurchConfig.churchName)
                .accessibilityAddTraits(.isHeader)
            AppText(ChurchConfig.appName, variant: .h3, color: .muted, weight: .regular)
                .padding(.top, 4)
            AppText("Cover your city in prayer, together.")
                .multilineTextAlignment(.center)
                .padding(.top, 28)
        }
        .frame(maxWidth: .infinity)
    }

    /// App Store guideline 5.1.1(i): the privacy policy is reachable where data is collected.
    private var legalNote: some View {
        VStack(spacing: 4) {
            AppText("We use this to follow up with prayer-walk participants. We never sell your data.", variant: .caption, color: .muted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Button {
                legalOpen = true
            } label: {
                AppText("Read our Privacy Policy", variant: .caption, color: .accentText, weight: .semibold)
                    .padding(.vertical, 8)
                    .contentShape(Rectangle())
            }
            .buttonStyle(RegisterLinkStyle())
            .accessibilityLabel("Read the privacy policy")
            .accessibilityAddTraits(.isLink)
            .accessibilityRemoveTraits(.isButton)
            .accessibilityIdentifier("register-privacy-link")
        }
        .frame(maxWidth: .infinity)
    }
}

/// Uppercase caption label (hidden from VoiceOver), card-colored input with a red
/// border and caption on error. The error is also the field's accessibility hint.
struct RegisterField: View {
    let label: String
    let a11yLabel: String
    let placeholder: String
    @Binding var text: String
    var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText(label, variant: .caption, color: .muted)
                .tracking(1)
                .padding(.bottom, 8)
                .accessibilityHidden(true)
            TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(Theme.Colors.mutedForeground))
                .font(Typography.font(.regular, size: 16))
                .foregroundStyle(Theme.Colors.foreground)
                .tint(Theme.Colors.accentText)
                .padding(16)
                .background(Theme.Colors.card, in: RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous)
                        .strokeBorder(error == nil ? Color.clear : Theme.Colors.accentText, lineWidth: 1)
                }
                .accessibilityLabel(a11yLabel)
                .accessibilityHint(error ?? "")
            if let error {
                AppText(error, variant: .caption, color: .accentText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 6)
                    .accessibilityHidden(true) // read through the field hint and the announcement
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 20)
    }
}

private struct RegisterLinkStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.6 : 1)
    }
}

#Preview("Register") {
    RegisterView {}
        .environment(\.screensBackend, PreviewScreensBackend.sample(anonymous: true))
}

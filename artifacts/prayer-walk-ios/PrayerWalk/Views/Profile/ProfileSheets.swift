import SwiftUI

/// Edit Profile sheet (FEATURES.md 13.1). All fields optional; empty clears the field.
struct EditProfileSheet: View {
    @Bindable var model: ProfileModel
    let onClose: () -> Void

    var body: some View {
        KeyboardAwareScroll {
            VStack(alignment: .leading, spacing: 0) {
                AppText("Edit Profile", variant: .h2)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.bottom, 24)

                if model.isAgeBlocked {
                    AppText(AgePolicy.underageMessage)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.bottom, 24)
                        .accessibilityIdentifier("profile-underage")
                    AppButton("Close") { onClose() }
                } else {
                    form
                }
            }
            .padding(24)
            .padding(.top, 8)
        }
        .interactiveDismissDisabled(model.isSavingProfile)
    }

    @ViewBuilder private var form: some View {
                ProfileFormField(label: "Name", a11yLabel: "Name", placeholder: "Anonymous", text: $model.editName)
                    .textInputAutocapitalization(.words)
                    .textContentType(.name)

                if model.needsAgeCheck {
                    ProfileFormField(
                        label: "Date of Birth", a11yLabel: "Date of birth, month, day, year", placeholder: "MM/DD/YYYY",
                        text: Binding(
                            get: { model.editBirthDate },
                            set: { model.editBirthDate = AgePolicy.formatInput($0) }
                        ),
                        error: model.fieldError(.birthDate)
                    )
                    .keyboardType(.numberPad)
                    .textContentType(.birthdate)
                    .accessibilityIdentifier("profile-birthdate")
                }

                ProfileFormField(
                    label: "Email", a11yLabel: "Email", placeholder: "your@email.com",
                    text: $model.editEmail, error: model.fieldError(.email)
                )
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textContentType(.emailAddress)
                .accessibilityIdentifier("profile-email")

                ProfileFormField(
                    label: "Phone Number", a11yLabel: "Phone number", placeholder: "(555) 123-4567",
                    text: Binding(
                        get: { model.editPhone },
                        set: { model.editPhone = ScreenContactRules.formatPhone($0) }
                    ),
                    error: model.fieldError(.phone)
                )
                .keyboardType(.phonePad)
                .textContentType(.telephoneNumber)

                ProfileFormField(
                    label: "ZIP or Postal Code", a11yLabel: "ZIP or postal code", placeholder: "32224",
                    text: Binding(
                        get: { model.editZip },
                        set: { model.editZip = ScreenContactRules.filterZipInput($0) }
                    ),
                    error: model.fieldError(.zip)
                )
                .keyboardType(.default)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .textContentType(.postalCode)

                if let error = model.profileError {
                    AppText(error, variant: .bodySm, color: .accentText)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.bottom, 12)
                }

                AppButton(model.isSavingProfile ? "Saving..." : "Save", isDisabled: model.isSavingProfile) {
                    Task {
                        if await model.saveProfile() { onClose() }
                    }
                }
                .padding(.top, 12)
    }
}

/// Caption label (hidden from VoiceOver) above a 52 pt input on the screen background.
struct ProfileFormField: View {
    let label: String
    let a11yLabel: String
    let placeholder: String
    @Binding var text: String
    var error: String?

    init(label: String, a11yLabel: String, placeholder: String, text: Binding<String>, error: String? = nil) {
        self.label = label
        self.a11yLabel = a11yLabel
        self.placeholder = placeholder
        _text = text
        self.error = error
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            AppText(label, variant: .caption, color: .muted)
                .accessibilityHidden(true)
            TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(Theme.Colors.mutedForeground))
                .font(Typography.font(.regular, size: 16))
                .foregroundStyle(Theme.Colors.foreground)
                .tint(Theme.Colors.accentText)
                .padding(.horizontal, 16)
                .frame(minHeight: 52)
                .background(Theme.Colors.background, in: RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous))
                .overlay {
                    RoundedRectangle(cornerRadius: Theme.Radius.button, style: .continuous)
                        .strokeBorder(Theme.Colors.border, lineWidth: 1)
                }
                .accessibilityLabel(a11yLabel)
                .accessibilityHint(error ?? "")
        }
        .padding(.bottom, 16)
    }
}

/// Select Campus sheet (FEATURES.md 13.2).
struct CampusPickerSheet: View {
    let model: ProfileModel
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            AppText("Select Campus", variant: .h2)
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, 24)
            if let error = model.campusError {
                AppText(error, variant: .bodySm, color: .accentText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 12)
                    .accessibilityIdentifier("campus-error")
            }
            let campuses = model.backend.cachedCampuses
            if campuses.isEmpty {
                if model.backend.isLoadingCampuses || !model.backend.campusesFailed {
                    ProgressView()
                        .controlSize(.large)
                        .tint(Theme.Colors.accent)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 24)
                } else {
                    // Not in the RN app (it showed an empty list); reuses Onboarding's copy.
                    VStack(alignment: .leading, spacing: 12) {
                        AppText("We couldn't load the campus list", weight: .medium)
                        AppButton("Try Again", variant: .secondary) {
                            Task { await model.backend.loadCampuses() }
                        }
                    }
                }
            }
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(campuses) { campus in
                        campusRow(campus)
                    }
                }
            }
            .frame(maxHeight: 400)
        }
        .padding(24)
        .padding(.top, 8)
        .interactiveDismissDisabled(model.isSavingCampus)
    }

    private func campusRow(_ campus: ScreenCampus) -> some View {
        let selected = campus.id == model.profile?.campusId
        return Button {
            Task { if await model.saveCampus(campus.id) { onClose() } }
        } label: {
            HStack {
                Text(campus.name)
                    .font(Typography.font(.medium, size: 16))
                    .foregroundStyle(Theme.Colors.foreground)
                Spacer()
                if selected {
                    Image(systemName: "checkmark")
                        .font(.system(size: 20, weight: .semibold))
                        .foregroundStyle(Theme.Colors.accent)
                }
            }
            .padding(.vertical, 16)
            .padding(.horizontal, 8)
            .contentShape(Rectangle())
            .overlay(alignment: .bottom) {
                Rectangle().fill(Theme.Colors.border).frame(height: 1 / UIScreen.main.scale)
            }
        }
        .buttonStyle(.plain)
        .disabled(model.isSavingCampus)
        .opacity(model.isSavingCampus ? 0.5 : 1)
        .accessibilityLabel(campus.name)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

#Preview("Edit Profile sheet") {
    let model = ProfileModel(backend: PreviewScreensBackend.sample())
    model.openEditor()
    return Theme.Colors.background.ignoresSafeArea()
        .sheet(isPresented: .constant(true)) {
            EditProfileSheet(model: model) {}
                .presentationBackground(Theme.Colors.card)
                .preferredColorScheme(.dark)
        }
}

#Preview("Campus picker sheet") {
    let backend = PreviewScreensBackend.sample()
    return Theme.Colors.background.ignoresSafeArea()
        .sheet(isPresented: .constant(true)) {
            CampusPickerSheet(model: ProfileModel(backend: backend)) {}
                .presentationBackground(Theme.Colors.card)
                .presentationDetents([.medium, .large])
                .preferredColorScheme(.dark)
        }
}

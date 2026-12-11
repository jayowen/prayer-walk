import Foundation

/// Story guidelines, labels and formatting. Same rules as the Expo app's
/// lib/stories.ts and the server's lib/stories.ts.
enum StoryRules {
    /// Must match STORY_GUIDELINES_VERSION on the server.
    static let guidelinesVersion = 1
    static let maxLength = 1000
    static let acceptedKey = "prayer-walk-story-guidelines-accepted"

    static let guidelines: [String] = [
        "Share what God did: an answered prayer, a conversation, a neighbor you met, or something you sensed while you prayed.",
        "Protect people's privacy. Don't include anyone's full name, address, phone number, health details or other personal information without their permission.",
        "Keep it kind and honest. No hateful, sexual, violent or harassing words, no ads, and no links.",
        "Church staff read every story before it's shared. They may decline a story that doesn't fit these guidelines.",
        "Other walkers can report a story or block its author. A reported story comes down until staff look at it again.",
    ]

    static func hasAcceptedGuidelines(_ defaults: UserDefaults = .standard) -> Bool {
        defaults.integer(forKey: acceptedKey) >= guidelinesVersion
    }

    static func acceptGuidelines(_ defaults: UserDefaults = .standard) {
        defaults.set(guidelinesVersion, forKey: acceptedKey)
    }

    private static let months = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
    ]

    /// "2026-12" -> "December 2026". Anything else comes back unchanged.
    static func formatSharedMonth(_ value: String) -> String {
        let parts = value.split(separator: "-")
        guard parts.count == 2, parts[0].count == 4, parts[1].count == 2,
              let year = Int(parts[0]), let month = Int(parts[1]),
              (1...12).contains(month) else { return value }
        return "\(months[month - 1]) \(year)"
    }

    /// First word of a profile name, letters only, at most 30 characters.
    static func firstName(_ name: String?) -> String? {
        let first = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: { $0.isWhitespace }).first.map(String.init) ?? ""
        let cleaned = first.unicodeScalars.filter {
            CharacterSet.letters.contains($0) || CharacterSet.nonBaseCharacters.contains($0) || "'.-".unicodeScalars.contains($0)
        }
        let result = String(String.UnicodeScalarView(cleaned))
        return result.isEmpty ? nil : String(result.prefix(30))
    }

    /// What a walker sees on their own story.
    static func statusLabel(_ status: String) -> String {
        switch status {
        case "pending": return "Waiting for review"
        case "approved": return "Shared in Stories"
        case "declined": return "Not shared"
        case "reported": return "Under review again"
        default: return ""
        }
    }
}

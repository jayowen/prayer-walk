import Foundation

// Bundled content: prayer prompts, Bible passages, passage text and the
// Prayer Walk Guide (Resources/Data/*.json). The single source is /content at
// the repo root; `pnpm run church:apply` copies it here. Works offline.

struct PrayerPrompt: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let theme: String
    let title: String
    let body: String
    let scripture: String?
    let scriptureRef: String?

    /// Text read aloud: "<title>. <body>", plus " Scripture: <scripture>" when the prompt has one.
    var speechText: String {
        var text = "\(title). \(body)"
        if let scripture, !scripture.isEmpty { text += " Scripture: \(scripture)" }
        return text
    }
}

/// The Prayer Walk Guide (Resources/Data/guide.json).
struct PrayerGuide: Codable, Hashable, Sendable {
    struct Walk: Codable, Hashable, Sendable {
        let name: String
        let text: String
    }

    let title: String
    let intro: String
    let verse: String
    let verseRef: String
    let promise: String
    let appLine: String
    let whatToPray: String
    let walks: [Walk]

    /// Used only if guide.json is missing or unreadable.
    static let fallback = PrayerGuide(
        title: "Prayer Walk Guide",
        intro: "Prayer walking is simply praying for the places and people around you as you walk past them.",
        verse: "I have given you every place where the sole of your foot will tread, just as I promised to Moses.",
        verseRef: "Joshua 1:3",
        promise: "As we walk and pray, we ask God to bring His peace and goodness to every street we cover.",
        appLine: "This app maps your route as you walk and shows where you have prayed, along with where others from your church have prayed.",
        whatToPray: "Pray as the Spirit leads as you pass each home. If you know the people who live there, pray for them by name.",
        walks: [
            Walk(name: "With neighbors or friends", text: "Pick a regular day, time, and starting spot, then walk and pray through your streets together."),
            Walk(name: "With your family", text: "Pray together for the other families and people in your neighborhood."),
            Walk(name: "Alone", text: "Walk your neighborhood and pray on your own, whenever it fits your schedule."),
        ])
}

struct BiblePassage: Codable, Identifiable, Hashable, Sendable {
    let id: String
    let theme: String
    let title: String
    /// Human-readable reference, e.g. "Psalm 23".
    let ref: String
}

/// Loads the bundled JSON once.
enum ContentLibrary {
    private struct PromptFile: Decodable { let themes: [String]; let prompts: [PrayerPrompt] }
    private struct PassageFile: Decodable { let themes: [String]; let passages: [BiblePassage] }
    private struct TextFile: Decodable { let translation: String; let text: [String: String] }

    private final class BundleToken {}

    private static func load<T: Decodable>(_ name: String, as: T.Type) -> T? {
        let bundles = [Bundle.main, Bundle(for: BundleToken.self)]
        for bundle in bundles {
            if let url = bundle.url(forResource: name, withExtension: "json"),
               let data = try? Data(contentsOf: url),
               let value = try? JSONDecoder().decode(T.self, from: data) {
                return value
            }
        }
        return nil
    }

    private static let promptFile = load("prompts", as: PromptFile.self)
    private static let passageFile = load("passages", as: PassageFile.self)
    private static let textFile = load("passage-text", as: TextFile.self)
    private static let guideFile = load("guide", as: PrayerGuide.self)

    /// Prompt themes in guide order.
    static var promptThemes: [String] { promptFile?.themes ?? [] }
    /// Prompts in guide order.
    static var prompts: [PrayerPrompt] { promptFile?.prompts ?? [] }
    /// Passage themes in first-seen order.
    static var passageThemes: [String] { passageFile?.themes ?? [] }
    /// Passages in source order.
    static var passages: [BiblePassage] { passageFile?.passages ?? [] }
    /// Translation name shown with the passages (`scripture.translation` in church.json).
    static var passageTranslation: String { ChurchConfig.Scripture.translation }
    /// Short name shown after a reference, e.g. "Psalm 23 BSB" (`scripture.abbreviation`).
    static var passageAbbreviation: String { ChurchConfig.Scripture.abbreviation }
    /// Copyright or public-domain notice shown with the passages and in
    /// Privacy & Legal (`scripture.notice`).
    static var passageNotice: String { ChurchConfig.Scripture.notice }
    /// Link shown with the notice (`scripture.url`); nil when not set.
    static var passageURL: URL? {
        let raw = ChurchConfig.Scripture.url.trimmingCharacters(in: .whitespacesAndNewlines)
        return raw.isEmpty ? nil : URL(string: raw)
    }

    /// The Prayer Walk Guide, or a short built-in fallback.
    static var guide: PrayerGuide { guideFile ?? PrayerGuide.fallback }

    /// Bundled text for a passage id, with `\n` line breaks.
    static func passageText(for id: String) -> String? { textFile?.text[id] }

    /// Prompts filtered by a multi-select theme set. Empty set = all prompts.
    static func prompts(themes: Set<String>) -> [PrayerPrompt] {
        themes.isEmpty ? prompts : prompts.filter { themes.contains($0.theme) }
    }
}

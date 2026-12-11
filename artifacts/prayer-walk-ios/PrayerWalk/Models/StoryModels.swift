import Foundation

// Walker stories (GET/POST /api/stories ...). Mirrors the OpenAPI schemas
// Story, StoryPage, MyStory, StoryInput and StoryReportInput on main.

/// An approved story on the feed. Never carries a user id, walk id or date
/// finer than the month.
struct Story: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let body: String
    /// A first name, or "A walker".
    let authorLabel: String
    let campusName: String?
    /// YYYY-MM (US Eastern).
    let sharedMonth: String
}

struct StoryPage: Codable, Equatable, Sendable {
    let stories: [Story]
    let page: Int
    let totalPages: Int
    let total: Int
}

/// One of the caller's own stories, in any status.
struct MyStory: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let body: String
    let walkId: String?
    /// pending, approved, declined or reported.
    let status: String
    let showName: Bool
    let createdAt: String
}

struct StoryInput: Codable, Equatable, Sendable {
    let body: String
    var walkId: String?
    let showName: Bool
    let guidelinesVersion: Int
}

enum StoryReportReason: String, Codable, CaseIterable, Identifiable, Sendable {
    case inappropriate
    case privateInfo = "private_info"
    case spam
    case other

    var id: String { rawValue }

    var label: String {
        switch self {
        case .inappropriate: return "Offensive or inappropriate"
        case .privateInfo: return "Shares someone's private information"
        case .spam: return "Spam or advertising"
        case .other: return "Something else"
        }
    }
}

struct StoryReportInput: Codable, Equatable, Sendable {
    let reason: StoryReportReason
}

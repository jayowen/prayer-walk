import Foundation

/// Story endpoints. Kept out of `PrayerWalkAPI` so the existing test stubs
/// don't need to implement them.
protocol StoriesAPI: Sendable {
    func listStories(page: Int, limit: Int, campusId: String?) async throws -> StoryPage
    func listMyStories() async throws -> [MyStory]
    func createStory(_ input: StoryInput) async throws -> MyStory
    func deleteStory(id: String) async throws
    func reportStory(id: String, reason: StoryReportReason) async throws
    func blockStoryAuthor(id: String) async throws
    func clearStoryBlocks() async throws
}

extension APIClient: StoriesAPI {
    func listStories(page: Int = 1, limit: Int = 20, campusId: String? = nil) async throws -> StoryPage {
        var q = [URLQueryItem(name: "page", value: String(page)), URLQueryItem(name: "limit", value: String(limit))]
        if let campusId, !campusId.isEmpty { q.append(URLQueryItem(name: "campusId", value: campusId)) }
        let (data, status) = try await raw("GET", "/api/stories", query: q, body: nil)
        return try Self.decodeStory(data, status: status)
    }

    func listMyStories() async throws -> [MyStory] {
        let (data, status) = try await raw("GET", "/api/stories/mine", query: [], body: nil)
        return try Self.decodeStory(data, status: status)
    }

    func createStory(_ input: StoryInput) async throws -> MyStory {
        let body = try Self.encodeStory(input)
        let (data, status) = try await raw("POST", "/api/stories", query: [], body: body)
        return try Self.decodeStory(data, status: status)
    }

    func deleteStory(id: String) async throws {
        try await raw("DELETE", "/api/stories/\(Self.escape(id))", query: [], body: nil)
    }

    func reportStory(id: String, reason: StoryReportReason) async throws {
        let body = try Self.encodeStory(StoryReportInput(reason: reason))
        try await raw("POST", "/api/stories/\(Self.escape(id))/report", query: [], body: body)
    }

    func blockStoryAuthor(id: String) async throws {
        try await raw("POST", "/api/stories/\(Self.escape(id))/block", query: [], body: nil)
    }

    func clearStoryBlocks() async throws {
        try await raw("DELETE", "/api/stories/blocks", query: [], body: nil)
    }

    private static func escape(_ id: String) -> String {
        id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
    }

    private static func encodeStory<B: Encodable>(_ body: B) throws -> Data {
        do { return try JSONEncoder().encode(body) } catch {
            throw APIError.decoding(status: 0, message: "Could not encode request")
        }
    }

    private static func decodeStory<T: Decodable>(_ data: Data?, status: Int) throws -> T {
        guard let data, !data.isEmpty else {
            throw APIError.decoding(status: status, message: "Empty response body")
        }
        do { return try JSONDecoder().decode(T.self, from: data) } catch {
            throw APIError.decoding(status: status, message: "Could not read the server response")
        }
    }
}

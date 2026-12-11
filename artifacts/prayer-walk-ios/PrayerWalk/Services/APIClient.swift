import Foundation

/// Typed API failure. `status` is 0 when there was no HTTP response
/// (timeout or transport failure), which retry logic treats as offline.
enum APIError: Error, Equatable, LocalizedError, Sendable {
    /// Non-2xx response. `serverMessage` is the body's `message` when present.
    case http(status: Int, serverMessage: String?, message: String)
    /// No response: timed out or the network failed.
    case network(timedOut: Bool, message: String)
    /// A 2xx body that could not be decoded.
    case decoding(status: Int, message: String)
    /// The base URL or path could not form a URL.
    case invalidURL

    var status: Int {
        switch self {
        case .http(let status, _, _): return status
        case .decoding(let status, _): return status
        case .network, .invalidURL: return 0
        }
    }

    /// Network-layer text like the RN app's ("HTTP 400 Bad Request: ...").
    /// Show plain copy to members instead (DECISIONS.md item 4).
    var message: String {
        switch self {
        case .http(_, _, let m), .network(_, let m), .decoding(_, let m): return m
        case .invalidURL: return "Invalid request URL"
        }
    }

    var errorDescription: String? { message }

    var isNetworkFailure: Bool { if case .network = self { return true } else { return false } }
}

/// Where the API lives. Read from Info.plist key `APIBaseURL` (build setting
/// API_BASE_URL from Config/Church.xcconfig). Both that and the fallback come
/// from `api.domain` in lib/church-config/church.json.
enum APIConfig {
    static let productionBaseURL = ChurchConfig.apiBaseURL

    /// The configured base, with `https://` added to a bare host and trailing
    /// slashes removed (app/_layout.tsx behavior).
    static var baseURL: URL {
        #if DEBUG
        // Debug builds only: `-PWAPIBaseURL https://host` at launch points the
        // app at another server (used to test offline saves against an
        // unreachable host). Release builds always use Info.plist.
        if let override = UserDefaults.standard.string(forKey: "PWAPIBaseURL"), !override.isEmpty,
           let url = normalize(override) {
            return url
        }
        #endif
        let raw = (Bundle.main.object(forInfoDictionaryKey: "APIBaseURL") as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let usable = raw.isEmpty || raw.contains("$(") ? productionBaseURL : raw
        guard let url = normalize(usable) else { return URL(string: productionBaseURL)! }
        #if !DEBUG
        // Release: a dev or plain-HTTP host in the build setting falls back to production.
        if !isAllowedForRelease(url) { return URL(string: productionBaseURL)! }
        #endif
        return url
    }

    static func normalize(_ raw: String) -> URL? {
        var s = raw.hasPrefix("http") ? raw : "https://\(raw)"
        while s.hasSuffix("/") { s.removeLast() }
        return URL(string: s)
    }

    /// Release builds must never point at localhost, a LAN IP, `.local`, ngrok
    /// or an Expo tunnel (scripts/preflight.js equivalent).
    static func isAllowedForRelease(_ url: URL) -> Bool {
        guard url.scheme == "https", let host = url.host?.lowercased(), !host.isEmpty else { return false }
        if host == "localhost" || host.hasSuffix(".local") || host.contains("ngrok") || host.contains("exp.direct")
            || host.contains("exp.host") { return false }
        let parts = host.split(separator: ".")
        if parts.count == 4, parts.allSatisfy({ Int($0) != nil }) { return false }
        if host.contains(":") { return false }
        return true
    }
}

/// Something that can upload a walk. The outbox depends on this so tests
/// can stub uploads.
protocol WalkUploading: AnyObject, Sendable {
    func createWalk(_ payload: WalkPayload) async throws -> Walk
}

/// async/await client for every endpoint in CONTRACTS.md section 3.
/// Bearer device id on every request, 25 s timeout covering the body, no
/// HTTP cache, `{"message"}` errors.
final class APIClient: WalkUploading, @unchecked Sendable {
    static let defaultTimeout: TimeInterval = 25

    let baseURL: URL
    let timeout: TimeInterval
    private let session: URLSession
    private let tokenProvider: @Sendable () async -> String?

    /// - Parameter tokenProvider: returns the device id (bearer token).
    init(baseURL: URL = APIConfig.baseURL,
         timeout: TimeInterval = APIClient.defaultTimeout,
         protocolClasses: [AnyClass]? = nil,
         tokenProvider: @escaping @Sendable () async -> String?) {
        self.baseURL = baseURL
        self.timeout = timeout
        self.tokenProvider = tokenProvider
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = timeout
        config.timeoutIntervalForResource = timeout
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.waitsForConnectivity = false
        if let protocolClasses { config.protocolClasses = protocolClasses }
        session = URLSession(configuration: config)
    }

    // MARK: Endpoints

    func health() async throws -> HealthStatus { try await get("/api/healthz") }

    func listCampuses() async throws -> [Campus] { try await get("/api/campuses") }

    func getCurrentUser() async throws -> UserProfile { try await get("/api/users/me") }

    func updateCurrentUser(_ update: UserProfileUpdate) async throws -> UserProfile {
        try await send("PATCH", "/api/users/me", body: update)
    }

    func deleteCurrentUser() async throws {
        _ = try await raw("DELETE", "/api/users/me", query: [], body: nil)
    }

    func createWalk(_ payload: WalkPayload) async throws -> Walk {
        try await send("POST", "/api/walks", body: payload)
    }

    func listMyWalks(page: Int = 1, limit: Int = 20) async throws -> WalkPage {
        try await get("/api/walks", query: [URLQueryItem(name: "page", value: String(page)), URLQueryItem(name: "limit", value: String(limit))])
    }

    /// `tzOffsetMinutes` is minutes east of UTC (US Eastern Daylight Time = -240).
    func getWalkStats(tzOffsetMinutes: Int = TimeZone.current.secondsFromGMT() / 60) async throws -> WalkStats {
        try await get("/api/walks/stats", query: [URLQueryItem(name: "tzOffsetMinutes", value: String(tzOffsetMinutes))])
    }

    func listCommunityWalks(page: Int = 1, limit: Int = 20) async throws -> CommunityWalkPage {
        try await get("/api/walks/community", query: [URLQueryItem(name: "page", value: String(page)), URLQueryItem(name: "limit", value: String(limit))])
    }

    func getWalk(id: String) async throws -> WalkDetail {
        let escaped = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        return try await get("/api/walks/\(escaped)")
    }

    /// Community coverage when `personal` is false (the parameter is left
    /// out, as the app does); personal uses the bearer token.
    func getCoverage(personal: Bool, campusId: String? = nil) async throws -> [CoverageCell] {
        var q: [URLQueryItem] = []
        if personal { q.append(URLQueryItem(name: "personal", value: "true")) }
        if let campusId { q.append(URLQueryItem(name: "campusId", value: campusId)) }
        return try await get("/api/coverage", query: q)
    }

    func getCoverageStats(campusId: String? = nil) async throws -> CoverageStats {
        try await get("/api/coverage/stats", query: campusId.map { [URLQueryItem(name: "campusId", value: $0)] } ?? [])
    }

    /// Without a campus the server returns the org-wide campaign (DECISIONS 6).
    func getActiveCampaign(campusId: String?) async throws -> ActiveCampaign {
        var q: [URLQueryItem] = []
        if let campusId, !campusId.isEmpty { q.append(URLQueryItem(name: "campusId", value: campusId)) }
        return try await get("/api/campaigns/active", query: q)
    }

    // MARK: Transport

    private func get<T: Decodable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
        let (data, status) = try await raw("GET", path, query: query, body: nil)
        return try decode(data, status: status)
    }

    private func send<T: Decodable, B: Encodable>(_ method: String, _ path: String, body: B) async throws -> T {
        let encoded: Data
        do { encoded = try JSONEncoder().encode(body) } catch { throw APIError.decoding(status: 0, message: "Could not encode request") }
        let (data, status) = try await raw(method, path, query: [], body: encoded)
        return try decode(data, status: status)
    }

    private func decode<T: Decodable>(_ data: Data?, status: Int) throws -> T {
        guard let data, !data.isEmpty else {
            throw APIError.decoding(status: status, message: "Empty response body")
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw APIError.decoding(status: status, message: "Could not read the server response")
        }
    }

    /// Returns the body (nil for 204/205/304 or empty) and status.
    @discardableResult
    func raw(_ method: String, _ path: String, query: [URLQueryItem], body: Data?) async throws -> (Data?, Int) {
        guard var comps = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else { throw APIError.invalidURL }
        comps.path = (comps.path.hasSuffix("/") ? String(comps.path.dropLast()) : comps.path) + path
        if !query.isEmpty { comps.queryItems = query }
        guard let url = comps.url else { throw APIError.invalidURL }

        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = method
        request.setValue("application/json, application/problem+json", forHTTPHeaderField: "Accept")
        if let token = await tokenProvider(), !token.isEmpty {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch let error as URLError {
            let timedOut = error.code == .timedOut
            throw APIError.network(timedOut: timedOut,
                                   message: timedOut ? "Request timed out after \(Int(timeout))s" : "Network request failed")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw APIError.network(timedOut: false, message: "Network request failed")
        }

        guard let http = response as? HTTPURLResponse else {
            throw APIError.network(timedOut: false, message: "Network request failed")
        }
        let status = http.statusCode
        let cleaned = Self.stripBOM(data)
        let noBody = [204, 205, 304].contains(status) || cleaned.isEmpty || method == "HEAD"

        guard (200..<300).contains(status) else {
            let serverMessage = noBody ? nil : Self.messageField(cleaned)
            throw APIError.http(status: status, serverMessage: serverMessage,
                                message: Self.errorMessage(status: status, body: noBody ? nil : cleaned))
        }
        return (noBody ? nil : cleaned, status)
    }

    static func stripBOM(_ data: Data) -> Data {
        let bom: [UInt8] = [0xEF, 0xBB, 0xBF]
        if data.count >= 3 && Array(data.prefix(3)) == bom { return data.dropFirst(3) }
        return data
    }

    static func messageField(_ data: Data) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        for key in ["message", "error_description", "error"] {
            if let s = obj[key] as? String, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return s.trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
        return nil
    }

    /// `HTTP <status> <statusText>: <detail or message or title>`.
    static func errorMessage(status: Int, body: Data?) -> String {
        let text = HTTPURLResponse.localizedString(forStatusCode: status).capitalized
        let prefix = "HTTP \(status) \(text)"
        guard let body else { return prefix }
        if let obj = try? JSONSerialization.jsonObject(with: body) as? [String: Any] {
            func field(_ k: String) -> String? {
                guard let s = obj[k] as? String else { return nil }
                let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
                return t.isEmpty ? nil : t
            }
            let title = field("title"), detail = field("detail")
            let message = field("message") ?? field("error_description") ?? field("error")
            if let title, let detail { return "\(prefix): \(title) \u{2014} \(detail)" }
            if let detail { return "\(prefix): \(detail)" }
            if let message { return "\(prefix): \(message)" }
            if let title { return "\(prefix): \(title)" }
            return prefix
        }
        let s = String(decoding: body, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return prefix }
        return "\(prefix): \(s.count > 300 ? String(s.prefix(299)) + "\u{2026}" : s)"
    }
}

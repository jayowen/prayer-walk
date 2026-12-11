import XCTest
@testable import PrayerWalk

/// Ports of device-id, custom-fetch-timeout and account-deletion-check
/// tests, plus API transport, SessionStore deletion flow and DataStore.
final class DeviceIdentityTests: XCTestCase {
    final class Counter: @unchecked Sendable { var n = 0 }

    func make(keychain: MemoryKeychain, fallback: MemoryStringStore, counter: Counter = Counter()) -> DeviceIdentity {
        DeviceIdentity(keychain: keychain, fallback: fallback,
                       makeId: { counter.n += 1; return "dev_uuid-\(counter.n)" })
    }

    func testMovesPlainCopyIntoKeychainOnce() async {
        let kc = MemoryKeychain(), fb = MemoryStringStore([DeviceIdentity.key: "dev_existing-tester"])
        let id = make(keychain: kc, fallback: fb)
        let got = await id.deviceId()
        XCTAssertEqual(got, "dev_existing-tester")
        XCTAssertEqual(kc.stored, "dev_existing-tester")
        XCTAssertNil(fb.string(forKey: DeviceIdentity.key))
        await id.resetCacheForTests()
        let again = await make(keychain: kc, fallback: fb).deviceId()
        XCTAssertEqual(again, "dev_existing-tester")
    }

    func testKeepsPlainCopyWhenKeychainFails() async {
        let kc = MemoryKeychain(), fb = MemoryStringStore()
        kc.writeFails = true
        let got = await make(keychain: kc, fallback: fb).deviceId()
        XCTAssertEqual(got, "dev_uuid-1")
        XCTAssertEqual(fb.string(forKey: DeviceIdentity.key), "dev_uuid-1")
        kc.writeFails = false
        let later = await make(keychain: kc, fallback: fb).deviceId()
        XCTAssertEqual(later, "dev_uuid-1")
        XCTAssertEqual(kc.stored, "dev_uuid-1")
        XCTAssertNil(fb.string(forKey: DeviceIdentity.key))
    }

    func testKeychainWins() async {
        let got = await make(keychain: MemoryKeychain("dev_keychain"), fallback: MemoryStringStore([DeviceIdentity.key: "dev_stale"])).deviceId()
        XCTAssertEqual(got, "dev_keychain")
    }

    func testConcurrentFirstLaunchMintsOne() async {
        let kc = MemoryKeychain(), fb = MemoryStringStore()
        let id = make(keychain: kc, fallback: fb)
        async let a = id.deviceId()
        async let b = id.deviceId()
        async let c = id.deviceId()
        let all = await [a, b, c]
        XCTAssertEqual(all, ["dev_uuid-1", "dev_uuid-1", "dev_uuid-1"])
        XCTAssertEqual(kc.stored, "dev_uuid-1")
        XCTAssertNil(fb.string(forKey: DeviceIdentity.key))
    }

    func testClearWipesAndMintsNew() async {
        let kc = MemoryKeychain("dev_old"), fb = MemoryStringStore([DeviceIdentity.key: "dev_older"])
        let id = make(keychain: kc, fallback: fb)
        await id.clear()
        XCTAssertNil(kc.stored)
        XCTAssertNil(fb.string(forKey: DeviceIdentity.key))
        let fresh = await id.deviceId()
        XCTAssertEqual(fresh, "dev_uuid-1")
    }

    func testDefaultFormat() async {
        let id = DeviceIdentity(keychain: MemoryKeychain(), fallback: MemoryStringStore())
        let v = await id.deviceId()
        XCTAssertTrue(v.hasPrefix("dev_"))
        XCTAssertEqual(v.count, 40)
        XCTAssertEqual(v, v.lowercased())
        XCTAssertTrue(DeviceIdentity.isValidFormat(v))
    }

    /// Real Keychain, with the exact item shape expo-secure-store writes.
    func testRealKeychainReadsExpoSecureStoreItem() throws {
        let kc = SecureStoreKeychain(key: "prayer-walk-device-id-test-\(UUID().uuidString.prefix(6))")
        defer { kc.delete() }
        let encodedKey = Data(kc.key.utf8)
        let add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "app:no-auth",
            kSecAttrGeneric as String: encodedKey,
            kSecAttrAccount as String: encodedKey,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
            kSecValueData as String: Data("dev_from_rn".utf8),
        ]
        let status = SecItemAdd(add as CFDictionary, nil)
        if status == errSecMissingEntitlement || status == -34018 {
            throw XCTSkip("Keychain not available in this test host (\(status))")
        }
        XCTAssertEqual(status, errSecSuccess)
        XCTAssertEqual(try kc.read(), "dev_from_rn")
        try kc.write("dev_updated")
        XCTAssertEqual(try kc.read(), "dev_updated")
        kc.delete()
        XCTAssertNil(try kc.read())
    }
}

/// URLProtocol stub for APIClient tests.
final class StubURLProtocol: URLProtocol {
    struct Response { var status: Int; var body: Data; var headers: [String: String] = ["Content-Type": "application/json"]; var delay: TimeInterval = 0 }
    nonisolated(unsafe) static var handler: ((URLRequest) -> Response?)?
    nonisolated(unsafe) static var lastRequest: URLRequest?
    nonisolated(unsafe) static var lastBody: Data?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.lastRequest = request
        if let stream = request.httpBodyStream {
            stream.open()
            var data = Data()
            var buf = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable { let n = stream.read(&buf, maxLength: buf.count); if n <= 0 { break }; data.append(buf, count: n) }
            stream.close()
            Self.lastBody = data
        } else {
            Self.lastBody = request.httpBody
        }
        guard let r = Self.handler?(request) else {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let send = {
            let resp = HTTPURLResponse(url: self.request.url!, statusCode: r.status, httpVersion: "HTTP/1.1", headerFields: r.headers)!
            self.client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
            self.client?.urlProtocol(self, didLoad: r.body)
            self.client?.urlProtocolDidFinishLoading(self)
        }
        if r.delay > 0 { DispatchQueue.global().asyncAfter(deadline: .now() + r.delay, execute: send) } else { send() }
    }

    override func stopLoading() {}
}

final class APIClientTests: XCTestCase {
    func client(timeout: TimeInterval = 25) -> APIClient {
        APIClient(baseURL: URL(string: "https://api.example.test/")!, timeout: timeout, protocolClasses: [StubURLProtocol.self]) { "dev_token123" }
    }

    override func tearDown() { StubURLProtocol.handler = nil }

    func testHeadersAndPath() async throws {
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data(#"[{"id":"main","name":"Main Campus"}]"#.utf8)) }
        let campuses = try await client().listCampuses()
        XCTAssertEqual(campuses, [Campus(id: "main", name: "Main Campus")])
        let req = StubURLProtocol.lastRequest!
        XCTAssertEqual(req.url?.absoluteString, "https://api.example.test/api/campuses")
        XCTAssertEqual(req.value(forHTTPHeaderField: "Authorization"), "Bearer dev_token123")
        XCTAssertNil(req.value(forHTTPHeaderField: "Content-Type"))
    }

    func testPostBodyAndContentType() async throws {
        StubURLProtocol.handler = { _ in .init(status: 201, body: Data(#"{"id":"s","clientWalkId":"a","distanceMiles":0.1,"partySize":1,"campusId":null,"neighborhood":null,"reflection":null,"cellCount":1,"startedAt":"x","endedAt":"y"}"#.utf8)) }
        let w = try await client().createWalk(payload("a"))
        XCTAssertEqual(w.clientWalkId, "a")
        XCTAssertEqual(StubURLProtocol.lastRequest?.httpMethod, "POST")
        XCTAssertEqual(StubURLProtocol.lastRequest?.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let body = try JSONSerialization.jsonObject(with: StubURLProtocol.lastBody!) as! [String: Any]
        XCTAssertEqual(body["clientWalkId"] as? String, "a")
    }

    func testHTTPErrorKeepsStatusAndMessage() async {
        StubURLProtocol.handler = { _ in .init(status: 422, body: Data(#"{"message":"Too many cells for the walk distance"}"#.utf8)) }
        do {
            _ = try await client().createWalk(payload("a"))
            XCTFail()
        } catch let e as APIError {
            XCTAssertEqual(e.status, 422)
            guard case .http(_, let server, let message) = e else { return XCTFail() }
            XCTAssertEqual(server, "Too many cells for the walk distance")
            XCTAssertTrue(message.hasPrefix("HTTP 422 "))
            XCTAssertTrue(message.hasSuffix(": Too many cells for the walk distance"))
        } catch { XCTFail("\(error)") }
    }

    func testTextErrorBody() async {
        StubURLProtocol.handler = { _ in .init(status: 422, body: Data("bad".utf8), headers: ["Content-Type": "text/plain"]) }
        do { _ = try await client().getCurrentUser(); XCTFail() } catch let e as APIError {
            XCTAssertEqual(e.status, 422)
        } catch { XCTFail() }
    }

    func testNetworkFailureIsStatusZero() async {
        StubURLProtocol.handler = { _ in nil }
        do { _ = try await client().getCurrentUser(); XCTFail() } catch let e as APIError {
            XCTAssertEqual(e.status, 0)
            XCTAssertEqual(e, .network(timedOut: false, message: "Network request failed"))
        } catch { XCTFail("\(error)") }
    }

    func testTimeoutIsStatusZero() async {
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data("{}".utf8), delay: 3) }
        do { _ = try await client(timeout: 0.5).getCurrentUser(); XCTFail() } catch let e as APIError {
            XCTAssertEqual(e.status, 0)
            XCTAssertTrue(e.isNetworkFailure)
            if case .network(let timedOut, _) = e { XCTAssertTrue(timedOut) }
        } catch { XCTFail("\(error)") }
        XCTAssertEqual(APIClient.defaultTimeout, 25)
    }

    func testNoContentAndBOM() async throws {
        StubURLProtocol.handler = { _ in .init(status: 204, body: Data()) }
        try await client().deleteCurrentUser()
        XCTAssertEqual(StubURLProtocol.lastRequest?.httpMethod, "DELETE")
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data([0xEF, 0xBB, 0xBF]) + Data(#"{"totalCells":1,"totalWalks":1,"totalMiles":0.13,"totalWalkers":1}"#.utf8)) }
        let s = try await client().getCoverageStats(campusId: nil)
        XCTAssertEqual(s.totalMiles, 0.13)
    }

    func testQueries() async throws {
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data("[]".utf8)) }
        _ = try await client().getCoverage(personal: false, campusId: nil)
        XCTAssertNil(StubURLProtocol.lastRequest?.url?.query)
        _ = try await client().getCoverage(personal: true, campusId: nil)
        XCTAssertEqual(StubURLProtocol.lastRequest?.url?.query, "personal=true")
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data(#"{"hasCampaign":false,"id":null,"name":null,"goalPct":null,"campusId":null,"progressPct":0,"coveredCount":0,"targetCount":0,"zoneH3Cells":[]}"#.utf8)) }
        let c = try await client().getActiveCampaign(campusId: nil)
        XCTAssertFalse(c.hasCampaign)
        XCTAssertNil(StubURLProtocol.lastRequest?.url?.query)
        _ = try await client().getActiveCampaign(campusId: "main")
        XCTAssertEqual(StubURLProtocol.lastRequest?.url?.query, "campusId=main")
        StubURLProtocol.handler = { _ in .init(status: 200, body: Data(#"{"totalWalks":12,"totalMiles":14.37,"totalMinutes":412,"totalCells":96,"currentStreak":3}"#.utf8)) }
        _ = try await client().getWalkStats(tzOffsetMinutes: -240)
        XCTAssertEqual(StubURLProtocol.lastRequest?.url?.query, "tzOffsetMinutes=-240")
    }

    func testContractSamplesDecode() throws {
        let page = #"{"walks":[{"id":"7f","distanceMiles":0.1342,"partySize":1,"campusId":"north","campusName":"North Campus","startedAt":"2026-10-08T12:00:00.000Z","endedAt":"2026-10-08T12:00:00.000Z"}],"page":1,"totalPages":1,"total":1}"#
        let p = try JSONDecoder().decode(CommunityWalkPage.self, from: Data(page.utf8))
        XCTAssertNil(p.walks[0].cellCount)
        let profile = try JSONDecoder().decode(UserProfile.self, from: Data(#"{"id":"dev_x","name":null,"campusId":null,"email":null,"phoneNumber":null,"zipCode":null}"#.utf8))
        XCTAssertFalse(profile.hasDetails)
    }

    func testBaseURLRules() {
        XCTAssertEqual(APIConfig.normalize("prayer-walk.example.org/")?.absoluteString, "https://prayer-walk.example.org")
        XCTAssertEqual(APIConfig.normalize("http://localhost:8080")?.absoluteString, "http://localhost:8080")
        XCTAssertTrue(APIConfig.isAllowedForRelease(URL(string: APIConfig.productionBaseURL)!))
        XCTAssertFalse(APIConfig.isAllowedForRelease(URL(string: "http://localhost:8080")!))
        XCTAssertFalse(APIConfig.isAllowedForRelease(URL(string: "https://192.168.1.4:8080")!))
        XCTAssertFalse(APIConfig.isAllowedForRelease(URL(string: "https://mac.local")!))
        XCTAssertFalse(APIConfig.isAllowedForRelease(URL(string: "https://abc.ngrok.io")!))
        // The configured app build points at production.
        XCTAssertTrue(APIConfig.isAllowedForRelease(APIConfig.baseURL))
    }
}

/// Stub API for SessionStore / DataStore.
final class StubAPI: PrayerWalkAPI, @unchecked Sendable {
    var me: () throws -> UserProfile = { UserProfile(id: "dev_x") }
    var deleteResult: () throws -> Void = {}
    var deleteCalls = 0
    var walkPages: [Int: WalkPage] = [:]
    var failNextWalkPage = false
    var walkPageCalls: [Int] = []
    var campaignCampus: [String?] = []
    var patches: [UserProfileUpdate] = []

    func createWalk(_ payload: WalkPayload) async throws -> Walk { makeWalk(payload) }
    func listCampuses() async throws -> [Campus] { [Campus(id: "main", name: "Main Campus")] }
    func getCurrentUser() async throws -> UserProfile { try me() }
    func updateCurrentUser(_ update: UserProfileUpdate) async throws -> UserProfile {
        patches.append(update)
        var p = try me()
        if case .set(let c) = update.campusId { p.campusId = c }
        return p
    }
    func deleteCurrentUser() async throws { deleteCalls += 1; try deleteResult() }
    func listMyWalks(page: Int, limit: Int) async throws -> WalkPage {
        walkPageCalls.append(page)
        if failNextWalkPage { failNextWalkPage = false; throw APIError.network(timedOut: false, message: "x") }
        return walkPages[page] ?? WalkPage(walks: [], page: page, totalPages: 1, total: 0)
    }
    func getWalkStats(tzOffsetMinutes: Int) async throws -> WalkStats { WalkStats(totalWalks: 1, totalMiles: 1, totalMinutes: 1, totalCells: 1, currentStreak: 1) }
    func listCommunityWalks(page: Int, limit: Int) async throws -> CommunityWalkPage { CommunityWalkPage(walks: [], page: page, totalPages: 1, total: 0) }
    func getCoverage(personal: Bool, campusId: String?) async throws -> [CoverageCell] { [] }
    func getCoverageStats(campusId: String?) async throws -> CoverageStats { CoverageStats(totalCells: 0, totalWalks: 0, totalMiles: 0, totalWalkers: 0) }
    func getActiveCampaign(campusId: String?) async throws -> ActiveCampaign { campaignCampus.append(campusId); return .none }
}

final class AccountDeletionCheckTests: XCTestCase {
    func testGoneStatuses() async {
        for s in [404, 410] {
            let r = await AccountDeletionCheck.check { throw StatusError(status: s) }
            XCTAssertEqual(r, .deleted)
        }
    }

    func testEmptyProfile() async {
        let r1 = await AccountDeletionCheck.check { UserProfile(id: "x", name: nil, campusId: nil, email: "", phoneNumber: nil, zipCode: nil) }
        XCTAssertEqual(r1, .deleted)
        let r2 = await AccountDeletionCheck.check { nil }
        XCTAssertEqual(r2, .deleted)
    }

    func testExists() async {
        let r = await AccountDeletionCheck.check { UserProfile(id: "x", name: "Sam", campusId: "beaches") }
        XCTAssertEqual(r, .exists)
    }

    func testUnknown() async {
        let r1 = await AccountDeletionCheck.check { throw APIError.network(timedOut: false, message: "Network request failed") }
        XCTAssertEqual(r1, .unknown)
        let r2 = await AccountDeletionCheck.check { throw StatusError(status: 500) }
        XCTAssertEqual(r2, .unknown)
    }
}

@MainActor
final class SessionStoreTests: XCTestCase {
    var h: Harness!
    var api: StubAPI!
    var kc: MemoryKeychain!
    var settings: MemoryStringStore!
    var session: SessionStore!

    override func setUp() async throws {
        h = Harness()
        api = StubAPI()
        kc = MemoryKeychain("dev_member")
        settings = h.flags
        settings.set("registered", forKey: SessionStore.registrationKey)
        let identity = DeviceIdentity(keychain: kc, fallback: settings)
        session = SessionStore(api: api, identity: identity, settings: settings, walkStore: h.store, outbox: h.outbox)
    }

    func testDeleteSuccessWipesEverything() async throws {
        try h.store.enqueueWalk(payload("q"))
        let outcome = await session.deleteAccount()
        XCTAssertEqual(outcome, .deleted)
        XCTAssertTrue(h.store.outbox.isEmpty)
        XCTAssertNil(kc.stored)
        XCTAssertNil(session.registrationStatus)
        XCTAssertFalse(h.outbox.uploadsSuspended)
        XCTAssertEqual(h.uploader.callCount, 0)
        XCTAssertEqual(session.entryRoute, .unknown)
    }

    func testDeleteFailedButAccountGone() async {
        api.deleteResult = { throw APIError.network(timedOut: true, message: "t") }
        api.me = { UserProfile(id: "dev_member") }
        let outcome = await session.deleteAccount()
        XCTAssertEqual(outcome, .deleted)
        XCTAssertNil(kc.stored)
    }

    func testDeleteFailedAccountExistsResumes() async {
        api.deleteResult = { throw StatusError(status: 500) }
        api.me = { UserProfile(id: "dev_member", name: "Sam") }
        let outcome = await session.deleteAccount()
        XCTAssertEqual(outcome, .failed(message: SessionStore.deleteFailedMessage))
        XCTAssertFalse(h.outbox.uploadsSuspended)
        XCTAssertEqual(kc.stored, "dev_member")
    }

    func testDeleteUnknownKeepsUploadsStoppedAcrossLaunch() async throws {
        api.deleteResult = { throw APIError.network(timedOut: true, message: "t") }
        api.me = { throw APIError.network(timedOut: false, message: "offline") }
        try h.store.enqueueWalk(payload("q"))
        let outcome = await session.deleteAccount()
        XCTAssertEqual(outcome, .unconfirmed(message: SessionStore.deleteUnconfirmedMessage))
        XCTAssertTrue(h.outbox.uploadsSuspended)
        await h.outbox.flush()
        XCTAssertEqual(h.uploader.callCount, 0)

        // Relaunch: still suspended; the check now says the account exists.
        let outbox2 = Outbox(store: h.store, uploader: h.uploader, flags: settings)
        XCTAssertTrue(outbox2.uploadsSuspended)
        api.me = { UserProfile(id: "dev_member", campusId: "main") }
        let s2 = SessionStore(api: api, identity: DeviceIdentity(keychain: kc, fallback: settings),
                              settings: settings, walkStore: h.store, outbox: outbox2)
        await s2.resolvePendingDeletionIfNeeded()
        XCTAssertFalse(outbox2.uploadsSuspended)
    }

    func testEntryRoute() async {
        api.me = { UserProfile(id: "x") }
        await session.loadProfile()
        XCTAssertEqual(session.entryRoute, .onboarding)
        session.clearRegistrationStatus()
        XCTAssertEqual(session.entryRoute, .register)
        try? await session.setCampus("main")
        XCTAssertEqual(session.entryRoute, .home)
        XCTAssertEqual(session.campusId, "main")
    }

    func testContactSaveSendsNullForCleared() async throws {
        try await session.saveContactDetails(name: " Jane ", email: "", phone: "5555551234", zip: "")
        let obj = try JSONSerialization.jsonObject(with: JSONEncoder().encode(api.patches[0])) as! [String: Any]
        XCTAssertEqual(obj["name"] as? String, "Jane")
        XCTAssertTrue(obj["email"] is NSNull)
        XCTAssertTrue(obj["zipCode"] is NSNull)
        XCTAssertEqual(obj["phoneNumber"] as? String, "(555) 555-1234")
        XCTAssertNil(obj["campusId"])
    }
}

@MainActor
final class DataStoreTests: XCTestCase {
    func walk(_ id: String) -> Walk {
        Walk(id: id, clientWalkId: id, distanceMiles: 1, partySize: 1, campusId: nil, neighborhood: nil, reflection: nil, cellCount: 1, startedAt: "", endedAt: "")
    }

    func testRefreshRefetchesEveryLoadedPage() async {
        let api = StubAPI()
        api.walkPages = [1: WalkPage(walks: [walk("a")], page: 1, totalPages: 3, total: 3),
                         2: WalkPage(walks: [walk("b")], page: 2, totalPages: 3, total: 3),
                         3: WalkPage(walks: [walk("c")], page: 3, totalPages: 3, total: 3)]
        let data = DataStore(api: api)
        await data.refreshMyWalks()
        await data.loadMoreMyWalks()
        XCTAssertEqual(data.myWalks.items.map(\.id), ["a", "b"])
        api.walkPageCalls = []
        api.walkPages[1] = WalkPage(walks: [walk("new"), walk("a")], page: 1, totalPages: 3, total: 4)
        await data.refreshMyWalks()
        XCTAssertEqual(api.walkPageCalls, [1, 2])
        XCTAssertEqual(data.myWalks.items.map(\.id), ["new", "a", "b"])
        XCTAssertEqual(data.myWalks.page, 2)
    }

    func testLoadMoreClearsError() async {
        let api = StubAPI()
        api.walkPages = [1: WalkPage(walks: [walk("a")], page: 1, totalPages: 2, total: 2),
                         2: WalkPage(walks: [walk("b")], page: 2, totalPages: 2, total: 2)]
        let data = DataStore(api: api)
        await data.refreshMyWalks()
        api.failNextWalkPage = true
        await data.loadMoreMyWalks()
        XCTAssertNotNil(data.myWalks.error)
        await data.loadMoreMyWalks()
        XCTAssertNil(data.myWalks.error)
        XCTAssertEqual(data.myWalks.items.map(\.id), ["a", "b"])
        XCTAssertFalse(data.myWalks.hasMore)
    }

    func testCampaignWithoutCampusAsksOrgWide() async {
        let api = StubAPI()
        let data = DataStore(api: api)
        await data.loadCampaign()
        data.campaignCampusId = "main"
        await data.loadCampaign()
        XCTAssertEqual(api.campaignCampus, [nil, "main"])
        XCTAssertEqual(data.campaign.value, ActiveCampaign.none)
    }

    func testBoundaryMath() {
        let d = Date(timeIntervalSince1970: 1_791_468_000 + 125) // 2:05 past a 10-minute mark
        XCTAssertEqual(DataStore.secondsUntilNextBoundary(from: d), 600 - 125 + DataStore.boundaryLagSec, accuracy: 1e-6)
    }
}

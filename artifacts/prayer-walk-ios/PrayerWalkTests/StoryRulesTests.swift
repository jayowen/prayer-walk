import XCTest
@testable import PrayerWalk

final class StoryRulesTests: XCTestCase {
    func testFormatSharedMonth() {
        XCTAssertEqual(StoryRules.formatSharedMonth("2026-12"), "December 2026")
        XCTAssertEqual(StoryRules.formatSharedMonth("2027-01"), "January 2027")
        XCTAssertEqual(StoryRules.formatSharedMonth("2026-13"), "2026-13")
        XCTAssertEqual(StoryRules.formatSharedMonth("soon"), "soon")
    }

    func testFirstNameMatchesServerRule() {
        XCTAssertEqual(StoryRules.firstName("Maria Lopez"), "Maria")
        XCTAssertEqual(StoryRules.firstName("  José-Luis O'Brien "), "José-Luis")
        XCTAssertNil(StoryRules.firstName("   "))
        XCTAssertNil(StoryRules.firstName(nil))
        XCTAssertNil(StoryRules.firstName("@@@ Smith"))
    }

    func testEveryStatusHasALabel() {
        for s in ["pending", "approved", "declined", "reported"] {
            XCTAssertFalse(StoryRules.statusLabel(s).isEmpty)
        }
    }

    func testGuidelinesAcceptance() {
        let defaults = UserDefaults(suiteName: "StoryRulesTests")!
        defaults.removePersistentDomain(forName: "StoryRulesTests")
        XCTAssertFalse(StoryRules.hasAcceptedGuidelines(defaults))
        StoryRules.acceptGuidelines(defaults)
        XCTAssertTrue(StoryRules.hasAcceptedGuidelines(defaults))
    }

    func testStoryDecodesFeedShape() throws {
        let json = #"{"stories":[{"id":"a","body":"b","authorLabel":"A walker","campusName":null,"sharedMonth":"2026-12"}],"page":1,"totalPages":1,"total":1}"#
        let page = try JSONDecoder().decode(StoryPage.self, from: Data(json.utf8))
        XCTAssertEqual(page.stories.first?.authorLabel, "A walker")
        XCTAssertNil(page.stories.first?.campusName)
    }

    func testReportReasonEncodesServerValues() throws {
        let data = try JSONEncoder().encode(StoryReportInput(reason: .privateInfo))
        XCTAssertEqual(String(data: data, encoding: .utf8), #"{"reason":"private_info"}"#)
    }
}

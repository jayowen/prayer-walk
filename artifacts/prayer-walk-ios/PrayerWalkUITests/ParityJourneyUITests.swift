import XCTest

/// Simulator journeys that walk through the app end to end (see
/// docs/parity/FEATURES.md for what each screen should do).
/// Run one step at a time from the PrayerWalkE2E scheme, for example:
///
///   TEST_RUNNER_PW_API=http://127.0.0.1:8765 xcodebuild test-without-building \
///     -scheme PrayerWalkE2E -only-testing:PrayerWalkUITests/ParityJourneyUITests/testD01_DeniedLocationAndOffline ...
///
/// `PW_API` (debug builds only) points the app at another server; without it
/// the app talks to the API in Config/Church.xcconfig. `PW_CAMPUS` names the
/// campus to pick in testE01 (default "Main Campus", from the example
/// church.json). Location privacy and the simulated route are set with `xcrun simctl privacy` / `xcrun simctl location` between steps.
/// Screenshots go to `PW_SHOTS` (default /private/tmp/pw-review-shots).
final class ParityJourneyUITests: XCTestCase {
    var app: XCUIApplication!
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() {
        continueAfterFailure = false
        app = XCUIApplication()
        if let api = ProcessInfo.processInfo.environment["PW_API"], !api.isEmpty {
            app.launchArguments += ["-PWAPIBaseURL", api]
        }
    }

    // MARK: Helpers

    func shot(_ name: String) {
        let dir = ProcessInfo.processInfo.environment["PW_SHOTS"] ?? "/private/tmp/pw-review-shots"
        let png = XCUIScreen.main.screenshot().pngRepresentation
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    @discardableResult
    func waitFor(_ e: XCUIElement, _ timeout: TimeInterval = 20, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        XCTAssertTrue(e.waitForExistence(timeout: timeout), "Missing \(e)", file: file, line: line)
        return e
    }

    func button(_ id: String) -> XCUIElement { app.buttons[id] }
    func text(_ s: String) -> XCUIElement { app.staticTexts[s] }

    /// A modal button whose label matches but which is not the screen's own button.
    func modalButton(_ label: String, excluding id: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label == %@ AND identifier != %@", label, id)).firstMatch
    }

    func allowLocationIfAsked() {
        let allow = springboard.buttons["Allow While Using App"]
        if allow.waitForExistence(timeout: 5) { allow.tap() }
    }

    /// The tab bar sits under a full-window modal.
    func assertTabBarCovered(file: StaticString = #filePath, line: UInt = #line) {
        let map = app.tabBars.buttons["Map"]
        XCTAssertFalse(map.exists && map.isHittable, "Tab bar is still tappable above the modal", file: file, line: line)
    }

    func startWalk() {
        waitFor(button("begin-walk-button")).tap()
        waitFor(button("party-size-confirm")).tap()
        allowLocationIfAsked()
        waitFor(button("end-walk-button"), 15)
    }

    func endWalkToSummary() {
        button("end-walk-button").tap()
        waitFor(text("End Walk?"), 5)
        modalButton("End Walk", excluding: "end-walk-button").tap()
        if !button("save-walk-button").waitForExistence(timeout: 10) {
            shot("summary-unexpected")
            XCTFail("Summary has no Save button (no GPS points recorded?)")
        }
    }

    // MARK: Live-server journey (E)

    func testE01_RegisterSkipAndCampus() {
        app.launch()
        waitFor(button("register-skip"), 30)
        shot("e01-register")
        button("register-skip").tap()
        waitFor(text("Which campus do you attend?"))
        let campus = ProcessInfo.processInfo.environment["PW_CAMPUS"] ?? "Main Campus"
        waitFor(button(campus), 30).tap()
        shot("e01-onboarding")
        button("Continue").tap()
        waitFor(button("begin-walk-button"), 30)
        sleep(4)
        shot("e01-map")
    }

    func testE02_ShortWalkAndSave() {
        app.launch()
        waitFor(button("begin-walk-button")).tap()
        waitFor(button("party-size-confirm"))
        shot("e02-party-sheet")
        button("party-size-confirm").tap()
        allowLocationIfAsked()
        waitFor(button("end-walk-button"), 15)
        sleep(45)
        shot("e02-walk")
        endWalkToSummary()
        sleep(2)
        shot("e02-summary")
        let reflection = app.textViews.firstMatch
        reflection.tap()
        reflection.typeText("Swift parity test, safe to delete")
        app.staticTexts["Walk Complete"].tap()
        button("save-walk-button").tap()
        let done = app.buttons.matching(NSPredicate(format: "identifier == 'save-walk-button' AND label == 'Done'")).firstMatch
        waitFor(done, 40)
        shot("e02-summary-saved")
        print("PARITY_SAVED_AT \(Date())")
        done.tap()
        waitFor(button("begin-walk-button"))
    }

    func testE03_MyWalksProfileEdit() {
        app.launch()
        waitFor(app.tabBars.buttons["Walks"]).tap()
        waitFor(button("My Walks")).tap()
        sleep(4)
        shot("e03-my-walks")
        app.tabBars.buttons["Profile"].tap()
        sleep(4)
        shot("e03-profile")
        waitFor(button("Edit profile")).tap()
        let name = waitFor(app.textFields["Name"])
        name.tap()
        name.typeText("Parity Test")
        shot("e03-edit-profile")
        app.buttons["Save"].tap()
        sleep(3)
        waitFor(text("Parity Test"))
        shot("e03-profile-edited")
    }

    func testE04_DeleteAccount() {
        app.launch()
        waitFor(app.tabBars.buttons["Profile"]).tap()
        waitFor(button("delete-account-button")).tap()
        waitFor(text("Delete Account?"), 5)
        sleep(1)
        assertTabBarCovered()
        shot("e04-delete-modal")
        button("delete-account-confirm").tap()
        waitFor(button("register-skip"), 40)
        shot("e04-register-after-delete")
    }

    // MARK: Failure paths (D), against an unreachable host or the local stub

    /// Location denied (simctl privacy revoke) and the API unreachable.
    func testD01_DeniedLocationAndOffline() {
        app.launch()
        waitFor(app.otherElements["home-connection-error"].firstMatch.exists
                ? app.otherElements["home-connection-error"] : app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Can't reach")).firstMatch, 40)
        shot("d01-connection-error")
        button("recenter-button").tap()
        waitFor(text("Location Is Off"), 5)
        sleep(1)
        assertTabBarCovered()
        shot("d01-location-off-modal")
        app.buttons["Not now"].tap()
        sleep(1)
        XCTAssertFalse(text("Location Is Off").exists)
        button("begin-walk-button").tap()
        waitFor(button("party-size-confirm")).tap()
        waitFor(text("Location Required"), 10)
        sleep(1)
        shot("d01-location-required")
        XCTAssertTrue(app.buttons["Open Settings"].exists)
        app.buttons["Not now"].tap()
        waitFor(button("begin-walk-button"))
    }

    /// Location granted, API unreachable: save queues on the device.
    func testD02_OfflineQueuedSave() {
        app.launch()
        startWalk()
        sleep(25)
        // Discard confirm from the X, then keep walking.
        app.buttons["Close walk"].tap()
        waitFor(text("Discard Walk?"), 5)
        sleep(1)
        shot("d02-discard-walk-modal")
        app.buttons["Keep Walking"].tap()
        sleep(1)
        endWalkToSummary()
        button("save-walk-button").tap()
        waitFor(text("Walk saved on this device. We'll upload it automatically when you're online."), 40)
        shot("d02-summary-queued")
        button("save-walk-button").tap() // Done
        waitFor(app.tabBars.buttons["Walks"]).tap()
        waitFor(app.otherElements["outbox-row"].exists ? app.otherElements["outbox-row"] : app.descendants(matching: .any)["outbox-row"], 10)
        shot("d02-outbox-waiting")
    }

    /// Back online (stub ok): the queued walk uploads on launch.
    func testD03_QueuedWalkUploadsWhenOnline() {
        app.launch()
        waitFor(app.tabBars.buttons["Walks"]).tap()
        let row = app.descendants(matching: .any)["outbox-row"]
        let gone = NSPredicate(format: "exists == false")
        expectation(for: gone, evaluatedWith: row)
        waitForExpectations(timeout: 30)
        shot("d03-outbox-uploaded")
    }

    /// App killed mid-walk: interrupted card, auto resume banner, then
    /// "End it and start new" (stub returns 400, so the old walk fails permanently).
    func testD04_InterruptedResumeAndEndStartNew() {
        app.launch()
        startWalk()
        sleep(20)
        app.terminate()
        app.launch()
        let card = waitFor(app.descendants(matching: .any)["walk-in-progress-card"], 20)
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Recording stopped when the app closed.'")).firstMatch.exists)
        shot("d04-interrupted-card")
        _ = card
        button("walk-in-progress-resume").tap()
        waitFor(text("Walk resumed. Time while the app was closed wasn't counted."), 10)
        shot("d04-resumed-banner")
        sleep(8)
        app.terminate()
        app.launch()
        waitFor(button("begin-walk-button")).tap()
        waitFor(text("Walk in Progress"), 5)
        sleep(1)
        assertTabBarCovered()
        shot("d04-walk-in-progress-modal")
        button("resume-prompt-end-start-new").tap()
        waitFor(button("party-size-confirm"), 10)
        shot("d04-new-walk-party-sheet")
        // Cancel the new walk (swipe the sheet down): back to the tabs.
        app.swipeDown(velocity: .fast)
        waitFor(button("begin-walk-button"), 10)
        app.tabBars.buttons["Walks"].tap()
        waitFor(app.descendants(matching: .any)["outbox-failed-row"], 30)
        shot("d04-outbox-failed-row")
        button("outbox-retry").tap()
        waitFor(text("That walk still couldn't upload. You can try again later or discard it."), 30)
        shot("d04-outbox-retry-failed")
        button("outbox-discard").tap()
        waitFor(button("outbox-discard-confirm"), 5)
        sleep(1)
        assertTabBarCovered()
        shot("d04-outbox-discard-modal")
        button("outbox-discard-confirm").tap()
        sleep(2)
        XCTAssertFalse(app.descendants(matching: .any)["outbox-failed-row"].exists)
        shot("d04-outbox-empty")
    }

    /// Stub returns 400 on save: permanent failure on the Summary.
    func testD05_PermanentFailureOnSummary() {
        app.launch()
        startWalk()
        sleep(25)
        shot("d05-walk")
        endWalkToSummary()
        button("save-walk-button").tap()
        waitFor(text("We couldn't save this walk. Tap Retry or contact the church."), 40)
        XCTAssertEqual(button("save-walk-button").label, "Retry Save")
        XCTAssertFalse(app.buttons["Keep on device and retry later"].exists)
        shot("d05-summary-failed")
        app.buttons["Discard"].firstMatch.tap()
        waitFor(text("Discard Walk?"), 5)
        shot("d05-summary-discard-modal")
        // The modal is drawn over the footer, so its "Discard" comes last.
        app.buttons.matching(NSPredicate(format: "label == 'Discard'")).allElementsBoundByIndex.last!.tap()
        waitFor(button("begin-walk-button"), 10)
        app.tabBars.buttons["Walks"].tap()
        sleep(2)
        XCTAssertFalse(app.descendants(matching: .any)["outbox-failed-row"].exists)
    }
}

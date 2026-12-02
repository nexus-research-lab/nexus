// INPUT: Check outcomes, prompt history, and stored update versions.
// OUTPUT: Regression coverage for automatic update cadence and prompt de-duplication.
// POS: Pure policy tests for DesktopUpdateSchedule; no network or UI.

import Foundation
import XCTest

@testable import NexusDesktop

final class DesktopUpdateScheduleTests: XCTestCase {
  private let now = Date(timeIntervalSince1970: 1_800_000_000)

  func testSuccessWaitsFullIntervalAndFailuresBackOff() {
    XCTAssertEqual(
      DesktopUpdateSchedule.nextCheck(after: now, consecutiveFailures: 0),
      now.addingTimeInterval(4 * 60 * 60)
    )
    XCTAssertEqual(
      DesktopUpdateSchedule.nextCheck(after: now, consecutiveFailures: 1),
      now.addingTimeInterval(2 * 60)
    )
    XCTAssertEqual(
      DesktopUpdateSchedule.nextCheck(after: now, consecutiveFailures: 3),
      now.addingTimeInterval(15 * 60)
    )
    XCTAssertEqual(
      DesktopUpdateSchedule.nextCheck(after: now, consecutiveFailures: 99),
      now.addingTimeInterval(60 * 60)
    )
  }

  func testAutomaticPromptShowsNewVersionsAndSnoozesSeenOnesForADay() {
    XCTAssertTrue(DesktopUpdateSchedule.shouldPromptAutomatically(
      version: "0.3.0", lastPromptedVersion: nil, lastPromptedAt: nil, now: now
    ))
    XCTAssertTrue(DesktopUpdateSchedule.shouldPromptAutomatically(
      version: "0.3.1", lastPromptedVersion: "0.3.0", lastPromptedAt: now, now: now
    ))
    XCTAssertFalse(DesktopUpdateSchedule.shouldPromptAutomatically(
      version: "0.3.0",
      lastPromptedVersion: "0.3.0",
      lastPromptedAt: now.addingTimeInterval(-60 * 60),
      now: now
    ))
    XCTAssertTrue(DesktopUpdateSchedule.shouldPromptAutomatically(
      version: "0.3.0",
      lastPromptedVersion: "0.3.0",
      lastPromptedAt: now.addingTimeInterval(-25 * 60 * 60),
      now: now
    ))
  }

  func testStoredAvailableVersionIsDroppedOnceInstalled() {
    let current = DesktopAppVersion(version: "0.3.0", buildNumber: "92")
    XCTAssertTrue(DesktopUpdateSchedule.isStillNewer("0.3.1", than: current))
    XCTAssertFalse(DesktopUpdateSchedule.isStillNewer("0.3.0", than: current))
    XCTAssertFalse(DesktopUpdateSchedule.isStillNewer("0.2.10", than: current))
    XCTAssertFalse(DesktopUpdateSchedule.isStillNewer(nil, than: current))
  }
}

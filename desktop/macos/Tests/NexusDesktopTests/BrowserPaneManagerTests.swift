import XCTest
@testable import NexusDesktop

final class BrowserPaneManagerTests: XCTestCase {
  func testValidatedBrowserURLAllowsOnlyHTTPAndHTTPS() {
    XCTAssertEqual(
      BrowserPaneManager.validatedBrowserURL("http://localhost:3000/app")?.absoluteString,
      "http://localhost:3000/app"
    )
    XCTAssertEqual(
      BrowserPaneManager.validatedBrowserURL("https://example.com")?.absoluteString,
      "https://example.com"
    )
    XCTAssertNil(BrowserPaneManager.validatedBrowserURL("javascript:alert(1)"))
    XCTAssertNil(BrowserPaneManager.validatedBrowserURL("file:///etc/passwd"))
    XCTAssertNil(BrowserPaneManager.validatedBrowserURL("data:text/html,hi"))
    XCTAssertNil(BrowserPaneManager.validatedBrowserURL(""))
  }

  func testAppKitFrameFlipsYCoordinateAndClampsToHostFrame() {
    let hostFrame = CGRect(x: 0, y: 0, width: 1200, height: 800)
    let cssBounds = CGRect(x: 700, y: 84, width: 500, height: 716)

    let converted = BrowserPaneManager.appKitFrame(forCSSBounds: cssBounds, hostFrame: hostFrame)
    XCTAssertEqual(converted.origin.x, 700)
    XCTAssertEqual(converted.origin.y, 0)
    XCTAssertEqual(converted.size.width, 500)
    XCTAssertEqual(converted.size.height, 716)

    let overflowing = BrowserPaneManager.appKitFrame(
      forCSSBounds: CGRect(x: 1000, y: 700, width: 400, height: 300),
      hostFrame: hostFrame
    )
    XCTAssertEqual(overflowing.origin.x, 1000)
    XCTAssertEqual(overflowing.size.width, 200)
    XCTAssertEqual(overflowing.size.height, 100)
    XCTAssertEqual(overflowing.origin.y, 0)
  }

  func testOffscreenLayoutKeepsLastVisibleSizeOrFallsBackToHost() {
    let hostFrame = CGRect(x: 0, y: 0, width: 1200, height: 800)
    XCTAssertEqual(
      BrowserPaneManager.offscreenLayoutFrame(layoutSize: CGSize(width: 500, height: 700), hostFrame: hostFrame).size,
      CGSize(width: 500, height: 700)
    )
    XCTAssertEqual(
      BrowserPaneManager.offscreenLayoutFrame(layoutSize: nil, hostFrame: hostFrame).size,
      CGSize(width: 1200, height: 800)
    )
  }

  func testKeyEventFieldsMapModifiersAndShift() {
    let commandA = BrowserPaneManager.keyEventFields([
      "mac_key_code": 0, "mac_chars": "A", "modifiers": ["mod"],
    ])
    XCTAssertEqual(commandA.keyCode, 0)
    XCTAssertEqual(commandA.flags, [.command])
    XCTAssertEqual(commandA.characters, "a")
    XCTAssertEqual(commandA.ignoringModifiers, "a")

    let commandShiftA = BrowserPaneManager.keyEventFields([
      "mac_key_code": 0, "mac_chars": "a", "modifiers": ["mod", "shift"],
    ])
    XCTAssertEqual(commandShiftA.characters, "A")
    XCTAssertEqual(commandShiftA.ignoringModifiers, "a")

    let plainUpperA = BrowserPaneManager.keyEventFields(["mac_key_code": 0, "mac_chars": "A"])
    XCTAssertEqual(plainUpperA.characters, "A")

    let shiftTab = BrowserPaneManager.keyEventFields([
      "mac_key_code": 48, "mac_chars": "\t", "modifiers": ["shift", "ctrl", "alt"],
    ])
    XCTAssertEqual(shiftTab.flags, [.shift, .control, .option])
    XCTAssertEqual(shiftTab.keyCode, 48)

    let shiftedLetter = BrowserPaneManager.keyEventFields(["mac_key_code": 0, "mac_chars": "a", "modifiers": ["shift"]])
    XCTAssertEqual(shiftedLetter.characters, "A")
    XCTAssertEqual(shiftedLetter.ignoringModifiers, "a")
    XCTAssertEqual(BrowserPaneManager.keyEventFields([:]).flags, [])
  }

  func testRejectMessagePreservesAgentBrowserPrimitiveErrors() {
    let cdpMessage = DesktopBridgeHandler.rejectMessage(for: "browser.cdp", error: BrowserPaneError.cdpUnsupported)
    XCTAssertTrue(cdpMessage.contains("cdp()"), "expected cdp unsupported copy, got: \(cdpMessage)")
    XCTAssertTrue(cdpMessage.contains("extension"), "expected extension hint, got: \(cdpMessage)")

    let clickMessage = DesktopBridgeHandler.rejectMessage(for: "browser.click", error: BrowserPaneError.paneNotFound)
    XCTAssertEqual(clickMessage, BrowserPaneError.paneNotFound.errorDescription)

    let genericMessage = DesktopBridgeHandler.rejectMessage(for: "app.open_route", error: NSError(domain: "test", code: 1))
    XCTAssertEqual(genericMessage, DesktopFailureCopy.bridgeMessage(for: "app.open_route"))
  }

  func testEncodeSnapshotUsesLogicalPixels() throws {
    let image = NSImage(size: NSSize(width: 40, height: 20))
    image.lockFocus()
    NSColor.red.setFill()
    NSRect(x: 0, y: 0, width: 40, height: 20).fill()
    image.unlockFocus()

    let png = try XCTUnwrap(BrowserPaneManager.encodeSnapshot(image, format: "png", quality: nil))
    XCTAssertEqual(png["mime_type"] as? String, "image/png")
    XCTAssertEqual(png["width"] as? Int, 40)
    XCTAssertEqual(png["height"] as? Int, 20)
    let jpeg = try XCTUnwrap(BrowserPaneManager.encodeSnapshot(image, format: "jpeg", quality: 50))
    XCTAssertEqual(jpeg["mime_type"] as? String, "image/jpeg")
    XCTAssertFalse((jpeg["data"] as? String ?? "").isEmpty)
  }
}

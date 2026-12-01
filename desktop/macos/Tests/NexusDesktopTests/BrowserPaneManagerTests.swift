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
}

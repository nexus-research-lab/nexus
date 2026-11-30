import XCTest

@testable import NexusDesktop

final class DesktopWindowResizeZoneTests: XCTestCase {
  private let size = CGSize(width: 800, height: 600)

  func testTopCornersBelongToResizeZone() {
    XCTAssertTrue(DesktopWindowResizeZone.contains(CGPoint(x: 10, y: 10), in: size))
    XCTAssertTrue(DesktopWindowResizeZone.contains(CGPoint(x: 790, y: 12), in: size))
  }

  func testEdgesBelongToResizeZone() {
    XCTAssertTrue(DesktopWindowResizeZone.contains(CGPoint(x: 400, y: 2), in: size))
    XCTAssertTrue(DesktopWindowResizeZone.contains(CGPoint(x: 797, y: 300), in: size))
  }

  func testHeaderInteriorStaysDraggable() {
    XCTAssertFalse(DesktopWindowResizeZone.contains(CGPoint(x: 400, y: 24), in: size))
    XCTAssertFalse(DesktopWindowResizeZone.contains(CGPoint(x: 24, y: 30), in: size))
    XCTAssertFalse(DesktopWindowResizeZone.contains(CGPoint(x: 10, y: 28), in: size))
  }
}

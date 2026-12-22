// swift-tools-version: 5.9

import PackageDescription

let package = Package(
  name: "NexusDesktop",
  platforms: [
    .macOS("14.2"),
  ],
  products: [
    .executable(name: "NexusAssist", targets: ["NexusAssist"]),
    .executable(name: "NexusDesktop", targets: ["NexusDesktop"]),
  ],
  targets: [
    .target(name: "AssistContract"),
    .executableTarget(name: "NexusAssist", dependencies: ["AssistContract"]),
    .executableTarget(
      name: "NexusDesktop",
      dependencies: ["AssistContract"],
      path: "Sources/NexusDesktop"
    ),
    .testTarget(
      name: "NexusDesktopTests",
      dependencies: ["NexusDesktop", "AssistContract"],
      path: "Tests/NexusDesktopTests"
    ),
  ]
)

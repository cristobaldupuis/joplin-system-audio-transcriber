// swift-tools-version:5.9
import PackageDescription

// Embedding an Info.plist gives the helper its own bundle identifier and
// NSMicrophoneUsageDescription, which TCC needs once the helper disclaims
// responsibility from its parent (see Disclaim.swift).
let infoPlist = Context.packageDirectory + "/Info.plist"

let package = Package(
    name: "SATHelper",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "sat-helper",
            path: "Sources/sat-helper",
            linkerSettings: [
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("AVFoundation"),
                .linkedFramework("CoreMedia"),
                .unsafeFlags([
                    "-Xlinker", "-sectcreate",
                    "-Xlinker", "__TEXT",
                    "-Xlinker", "__info_plist",
                    "-Xlinker", infoPlist,
                ]),
            ]
        ),
    ]
)

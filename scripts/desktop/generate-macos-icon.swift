import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let rootURL = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let resourcesURL = rootURL.appendingPathComponent("desktop/macos/Resources", isDirectory: true)
let buildURL = rootURL.appendingPathComponent("desktop/macos/.build/icon", isDirectory: true)
let iconsetURL = buildURL.appendingPathComponent("AppIcon.iconset", isDirectory: true)
let sourceURL = resourcesURL.appendingPathComponent("AppIconSource.png")
let outputURL = resourcesURL.appendingPathComponent("AppIcon.icns")

// Apple macOS HIG（Big Sur+）要求 1024×1024 画布内主体落在居中的 824×824 安全区（四周约 100px 留白），
// 并附带柔和向下投影。母版 AppIconSource.png 同时供 Windows .ico 与官网满幅使用，因此仅在 macOS 导出时内缩。
let macOSContentFraction: CGFloat = 824.0 / 1024.0
let macOSShadowOffsetYFraction: CGFloat = -10.0 / 1024.0
let macOSShadowBlurFraction: CGFloat = 14.0 / 1024.0
let macOSShadowAlpha: CGFloat = 0.28
let alphaThreshold: UInt8 = 10

try FileManager.default.createDirectory(at: resourcesURL, withIntermediateDirectories: true)
try? FileManager.default.removeItem(at: buildURL)
try FileManager.default.createDirectory(at: iconsetURL, withIntermediateDirectories: true)

struct IconSize {
  let fileName: String
  let pixels: Int
}

let iconSizes = [
  IconSize(fileName: "icon_16x16.png", pixels: 16),
  IconSize(fileName: "icon_16x16@2x.png", pixels: 32),
  IconSize(fileName: "icon_32x32.png", pixels: 32),
  IconSize(fileName: "icon_32x32@2x.png", pixels: 64),
  IconSize(fileName: "icon_128x128.png", pixels: 128),
  IconSize(fileName: "icon_128x128@2x.png", pixels: 256),
  IconSize(fileName: "icon_256x256.png", pixels: 256),
  IconSize(fileName: "icon_256x256@2x.png", pixels: 512),
  IconSize(fileName: "icon_512x512.png", pixels: 512),
  IconSize(fileName: "icon_512x512@2x.png", pixels: 1024),
]

guard let imageSource = CGImageSourceCreateWithURL(sourceURL as CFURL, nil),
      let sourceCGImage = CGImageSourceCreateImageAtIndex(imageSource, 0, nil) else {
  fatalError("missing app icon source: \(sourceURL.path)")
}

// 测量母版非透明外框并裁剪，使结果无论母版原有边距多少都能稳定落进 824×824/1024 安全区。
func cropOpaqueContent(_ image: CGImage) -> CGImage {
  let width = image.width
  let height = image.height
  let colorSpace = CGColorSpaceCreateDeviceRGB()
  var bytes = [UInt8](repeating: 0, count: width * height * 4)
  guard let context = CGContext(
    data: &bytes,
    width: width,
    height: height,
    bitsPerComponent: 8,
    bytesPerRow: width * 4,
    space: colorSpace,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else {
    return image
  }
  context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))

  var minX = width
  var maxX = -1
  var minY = height
  var maxY = -1
  for y in 0..<height {
    let rowOffset = y * width * 4
    for x in 0..<width {
      if bytes[rowOffset + x * 4 + 3] > alphaThreshold {
        if x < minX { minX = x }
        if x > maxX { maxX = x }
        if y < minY { minY = y }
        if y > maxY { maxY = y }
      }
    }
  }
  guard minX <= maxX, minY <= maxY else {
    return image
  }
  let cropRect = CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)
  return image.cropping(to: cropRect) ?? image
}

func renderIcon(_ content: CGImage, pixels: Int) throws -> CGImage {
  let colorSpace = CGColorSpaceCreateDeviceRGB()
  guard let context = CGContext(
    data: nil,
    width: pixels,
    height: pixels,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: colorSpace,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else {
    throw NSError(domain: "NexusIcon", code: 1, userInfo: [NSLocalizedDescriptionKey: "无法创建位图上下文"])
  }

  let canvas = CGFloat(pixels)
  let srcWidth = CGFloat(content.width)
  let srcHeight = CGFloat(content.height)
  let maxSide = max(srcWidth, srcHeight)
  let targetSide = canvas * macOSContentFraction
  let drawWidth = targetSide * (srcWidth / maxSide)
  let drawHeight = targetSide * (srcHeight / maxSide)
  let drawRect = CGRect(
    x: (canvas - drawWidth) / 2.0,
    y: (canvas - drawHeight) / 2.0,
    width: drawWidth,
    height: drawHeight
  )

  context.clear(CGRect(x: 0, y: 0, width: canvas, height: canvas))
  context.interpolationQuality = .high
  context.setShadow(
    offset: CGSize(width: 0, height: canvas * macOSShadowOffsetYFraction),
    blur: canvas * macOSShadowBlurFraction,
    color: CGColor(colorSpace: colorSpace, components: [0, 0, 0, macOSShadowAlpha])
  )
  context.draw(content, in: drawRect)

  guard let rendered = context.makeImage() else {
    throw NSError(domain: "NexusIcon", code: 2, userInfo: [NSLocalizedDescriptionKey: "无法导出渲染图像"])
  }
  return rendered
}

func writePNG(_ image: CGImage, to url: URL) throws {
  guard let destination = CGImageDestinationCreateWithURL(
    url as CFURL,
    UTType.png.identifier as CFString,
    1,
    nil
  ) else {
    throw NSError(domain: "NexusIcon", code: 3, userInfo: [NSLocalizedDescriptionKey: "无法创建 PNG 目标文件"])
  }
  CGImageDestinationAddImage(destination, image, nil)
  guard CGImageDestinationFinalize(destination) else {
    throw NSError(domain: "NexusIcon", code: 4, userInfo: [NSLocalizedDescriptionKey: "无法写入 PNG"])
  }
}

let contentImage = cropOpaqueContent(sourceCGImage)

for iconSize in iconSizes {
  let rendered = try renderIcon(contentImage, pixels: iconSize.pixels)
  try writePNG(rendered, to: iconsetURL.appendingPathComponent(iconSize.fileName))
}

let process = Process()
process.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
process.arguments = [
  "-c",
  "icns",
  iconsetURL.path,
  "-o",
  outputURL.path,
]
try process.run()
process.waitUntilExit()
guard process.terminationStatus == 0 else {
  throw NSError(domain: "NexusIcon", code: Int(process.terminationStatus), userInfo: [NSLocalizedDescriptionKey: "iconutil 生成失败"])
}

print("Generated \(outputURL.path)")

// Makes this folder's pictures (macOS 15 or later): swift make.swift
//
// A 900 × 600 picture with a different colour in each corner on dark grey, and
// in the middle a square eight times (gainmap.heic) or four times (pq.heic) as
// bright as SDR white. gainmap.heic is as an iPhone writes one: an SDR picture,
// Apple's gain map beside it, stored on its side (orientation 6). pq.heic has
// no SDR picture in it. Drawn here with CoreImage: nobody's photo.

import CoreImage
import Foundation
import ImageIO

let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let linear = CGColorSpace(name: CGColorSpace.extendedLinearDisplayP3)!, p3 = CGColorSpace(name: CGColorSpace.displayP3)!
let context = CIContext()

func block(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ rect: CGRect) -> CIImage {
    CIImage(color: CIColor(red: r, green: g, blue: b, colorSpace: linear)!).cropped(to: rect)
}
func picture(middle: CGFloat) -> CIImage {
    [block(0.3, 0.02, 0.02, CGRect(x: 0, y: 400, width: 300, height: 200)), block(0.02, 0.2, 0.03, CGRect(x: 600, y: 400, width: 300, height: 200)),
     block(0.02, 0.04, 0.35, CGRect(x: 0, y: 0, width: 300, height: 200)), block(0.25, 0.2, 0.02, CGRect(x: 600, y: 0, width: 300, height: 200)),
     block(middle, middle, middle, CGRect(x: 350, y: 200, width: 200, height: 200))]
        .reduce(block(0.1, 0.1, 0.1, CGRect(x: 0, y: 0, width: 900, height: 600))) { $1.composited(over: $0) }
}

let base = context.createCGImage(picture(middle: 1), from: CGRect(x: 0, y: 0, width: 900, height: 600), format: .RGBA8, colorSpace: p3)!
// Full where the square is, at half the size, nothing elsewhere.
let (w, h) = (450, 300)
var gain = Data(count: w * h)
for y in 100..<200 { for x in 175..<275 { gain[y * w + x] = 255 } }
let map: [CFString: Any] = [
    kCGImageAuxiliaryDataInfoData: gain,
    kCGImageAuxiliaryDataInfoDataDescription: [kCGImagePropertyWidth: w, kCGImagePropertyHeight: h, kCGImagePropertyBytesPerRow: w,
                                               kCGImagePropertyPixelFormat: kCVPixelFormatType_OneComponent8] as [CFString: Any],
]
let file = CGImageDestinationCreateWithURL(folder.appendingPathComponent("gainmap.heic") as CFURL, "public.heic" as CFString, 1, nil)!
CGImageDestinationAddImage(file, base, [
    kCGImagePropertyOrientation: 6,
    // How an iPhone says how much the map adds: these two come to three stops.
    kCGImagePropertyMakerAppleDictionary: ["33": 1.0, "48": 0.0],
] as [CFString: Any] as CFDictionary)
CGImageDestinationAddAuxiliaryDataInfo(file, kCGImageAuxiliaryDataTypeHDRGainMap, map as CFDictionary)
precondition(CGImageDestinationFinalize(file))

try context.writeHEIF10Representation(of: picture(middle: 4), to: folder.appendingPathComponent("pq.heic"),
                                      colorSpace: CGColorSpace(name: CGColorSpace.itur_2100_PQ)!, options: [:])

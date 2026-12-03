// Decodes a large JPEG straight into an IOSurface, which Metal, Core Animation
// and Chromium (electron/ipc/largeImage.js) can all draw without copying the
// pixels. Knows nothing about who draws it: the interface is the four C
// functions at the bottom; large-image.mm is the Node-API side of them.
//
// Which decoder depends on how the JPEG stores its colour:
//
//   4:2:0   VideoToolbox, the JPEG hardware, to 420v: 1.5 bytes a pixel.
//   others  ImageIO, the same hardware through a path that keeps all of a
//           4:4:4's colour (VideoToolbox always answers in 4:2:0), to RGBX. RGBX
//           and not BGRX because that is how ImageIO decodes: no reordering.
//
// Both leave the numbers as the file has them, in the file's own colour space
// and orientation: the caller is told both. What either can't do right
// (progressive, CMYK, RGB-coded, grey, 12 bit, a profile outside `Profile`) is
// refused, for the caller to show some other way.

import CoreGraphics
import CoreMedia
import Foundation
import ImageIO
import IOSurface
import VideoToolbox

// The colour spaces a drawer can be told by name.
enum Profile: Int32, CaseIterable {
    case sRGB = 0, displayP3 = 1, adobeRGB = 2
    var space: CGColorSpace {
        switch self {
        case .sRGB: return CGColorSpace(name: CGColorSpace.sRGB)!
        case .displayP3: return CGColorSpace(name: CGColorSpace.displayP3)!
        case .adobeRGB: return CGColorSpace(name: CGColorSpace.adobeRGB1998)!
        }
    }

    // By what it does to colours, not by its name: every maker writes its own.
    init?(matching space: CGColorSpace) {
        guard space.model == .rgb, let mine = Profile.fingerprint(space) else { return nil }
        for known in Profile.allCases {
            if let theirs = Profile.fingerprint(known.space), zip(mine, theirs).allSatisfy({ abs($0 - $1) < 0.004 }) {
                self = known
                return
            }
        }
        return nil
    }

    private static func fingerprint(_ space: CGColorSpace) -> [CGFloat]? {
        guard let xyz = CGColorSpace(name: CGColorSpace.genericXYZ) else { return nil }
        let samples: [[CGFloat]] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1], [0.2, 0.2, 0.2], [0.5, 0.5, 0.5], [0.8, 0.8, 0.8], [0.7, 0.4, 0.2]]
        var values: [CGFloat] = []
        for sample in samples {
            guard let colour = CGColor(colorSpace: space, components: sample + [1])?
                .converted(to: xyz, intent: .relativeColorimetric, options: nil)?.components else { return nil }
            values += colour.prefix(3)
        }
        return values
    }
}

// What the file says about itself, read from its markers.
struct JPEGHeader {
    var width = 0, height = 0
    var is420 = false
    var hasProfile = false

    // nil for anything but a baseline 8-bit YCbCr JPEG.
    init?(_ data: Data) {
        let found: JPEGHeader? = data.withUnsafeBytes { (b: UnsafeRawBufferPointer) in
            guard b.count > 4, b[0] == 0xFF, b[1] == 0xD8 else { return nil }
            var header = JPEGHeader(), i = 2
            while i + 4 <= b.count {
                guard b[i] == 0xFF else { return nil }
                let marker = b[i + 1]
                if marker == 0xFF { i += 1; continue }
                if marker == 0xD8 || (0xD0...0xD7).contains(marker) { i += 2; continue }
                let length = Int(b[i + 2]) << 8 | Int(b[i + 3]), end = i + 2 + length
                guard length >= 2, end <= b.count else { return nil }
                switch marker {
                case 0xC0, 0xC1:
                    guard length >= 17, b[i + 4] == 8, b[i + 9] == 3 else { return nil }
                    header.height = Int(b[i + 5]) << 8 | Int(b[i + 6])
                    header.width = Int(b[i + 7]) << 8 | Int(b[i + 8])
                    // Components named R, G, B are RGB.
                    if b[i + 10] == 0x52, b[i + 13] == 0x47, b[i + 16] == 0x42 { return nil }
                    header.is420 = b[i + 11] == 0x22 && b[i + 14] == 0x11 && b[i + 17] == 0x11
                case 0xC2, 0xC3, 0xC5...0xC7, 0xC9...0xCB, 0xCD...0xCF: return nil
                case 0xE2:
                    let name = Array("ICC_PROFILE\0".utf8)
                    if length > 2 + name.count, b[(i + 4)..<(i + 4 + name.count)].elementsEqual(name) { header.hasProfile = true }
                case 0xEE:   // Adobe: transform 0 is RGB, 2 YCCK
                    if length >= 14, b[(i + 4)..<(i + 9)].elementsEqual(Array("Adobe".utf8)), b[i + 15] != 1 { return nil }
                case 0xDA: return header.width > 0 && header.height > 0 ? header : nil
                default: break
                }
                i = end
            }
            return nil
        }
        guard let found else { return nil }
        self = found
    }

    private init() {}
}

struct LargeImage {
    enum Layout: Int32 { case nv12 = 0, rgba = 1 }
    let surface: IOSurface
    let width: Int, height: Int
    let orientation: Int   // EXIF, 1-8
    let layout: Layout
    let profile: Profile
}

func decodeLargeJPEG(_ path: String, minPixels: Int, maxEdge: Int) -> LargeImage? {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)), let header = JPEGHeader(data),
          header.width * header.height >= minPixels, max(header.width, header.height) <= maxEdge,
          let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
          let image = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCache: false] as CFDictionary),
          image.width == header.width, image.height == header.height, let space = image.colorSpace else { return nil }
    // Without a profile a JPEG is sRGB, whatever its EXIF says: what a browser shows.
    guard let profile = header.hasProfile ? Profile(matching: space) : .sRGB else { return nil }
    let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
    let exif = properties?[kCGImagePropertyOrientation] as? Int ?? 1
    let surface = header.is420 ? decode420(data, header) : draw(image, space)
    return surface.map {
        LargeImage(surface: $0, width: header.width, height: header.height, orientation: (1...8).contains(exif) ? exif : 1,
                   layout: header.is420 ? .nv12 : .rgba, profile: profile)
    }
}

// 420v: the only two-plane layout Chromium draws. It imports full range (420f)
// without complaint and shows black.
private func decode420(_ data: Data, _ header: JPEGHeader) -> IOSurface? {
    var format: CMVideoFormatDescription?
    CMVideoFormatDescriptionCreate(allocator: nil, codecType: kCMVideoCodecType_JPEG, width: Int32(header.width), height: Int32(header.height),
                                   extensions: nil, formatDescriptionOut: &format)
    guard let format else { return nil }
    let attributes: [CFString: Any] = [
        kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
        kCVPixelBufferMetalCompatibilityKey: true,
        kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary,
    ]
    var session: VTDecompressionSession?
    VTDecompressionSessionCreate(allocator: nil, formatDescription: format, decoderSpecification: nil,
                                 imageBufferAttributes: attributes as CFDictionary, outputCallback: nil, decompressionSessionOut: &session)
    guard let session else { return nil }
    defer { VTDecompressionSessionInvalidate(session) }
    return data.withUnsafeBytes { bytes -> IOSurface? in
        // Lent, not copied: the decode below is done before `data` goes.
        var block: CMBlockBuffer?
        CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: UnsafeMutableRawPointer(mutating: bytes.baseAddress!), blockLength: bytes.count,
                                           blockAllocator: kCFAllocatorNull, customBlockSource: nil, offsetToData: 0, dataLength: bytes.count,
                                           flags: 0, blockBufferOut: &block)
        guard let block else { return nil }
        var sample: CMSampleBuffer?, size = bytes.count
        CMSampleBufferCreateReady(allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: 1, sampleTimingEntryCount: 0,
                                  sampleTimingArray: nil, sampleSizeEntryCount: 1, sampleSizeArray: &size, sampleBufferOut: &sample)
        guard let sample else { return nil }
        var buffer: CVPixelBuffer?
        VTDecompressionSessionDecodeFrame(session, sampleBuffer: sample, flags: [], infoFlagsOut: nil) { status, _, output, _, _ in
            if status == noErr { buffer = output }
        }
        VTDecompressionSessionWaitForAsynchronousFrames(session)
        guard let buffer, CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
              CVPixelBufferGetWidth(buffer) >= header.width, CVPixelBufferGetHeight(buffer) >= header.height,
              let surface = CVPixelBufferGetIOSurface(buffer)?.takeUnretainedValue() else { return nil }
        return unsafeBitCast(surface, to: IOSurface.self)
    }
}

private func draw(_ image: CGImage, _ space: CGColorSpace) -> IOSurface? {
    let rowBytes = IOSurfaceAlignProperty(kIOSurfaceBytesPerRow, image.width * 4)
    guard let surface = IOSurface(properties: [.width: image.width, .height: image.height, .bytesPerElement: 4, .bytesPerRow: rowBytes,
                                               .pixelFormat: kCVPixelFormatType_32RGBA]) else { return nil }
    surface.lock(options: [], seed: nil)
    defer { surface.unlock(options: [], seed: nil) }
    // The file's own space on both sides, so nothing is converted.
    guard let context = CGContext(data: surface.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8,
                                  bytesPerRow: surface.bytesPerRow, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    context.setBlendMode(.copy)
    context.interpolationQuality = .none
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    return surface
}

// ── C interface ──────────────────────────────────────────────────────────────

// nil when this decoder won't do the file. out: stored width and height, EXIF
// orientation, Layout, Profile, the surface's width and height. The surface is
// the caller's to give back with af_large_image_release.
@_cdecl("af_large_image_decode")
public func af_large_image_decode(_ path: UnsafePointer<CChar>, _ minPixels: Int64, _ maxEdge: Int32, _ out: UnsafeMutablePointer<Int32>) -> UnsafeMutableRawPointer? {
    autoreleasepool {
        guard let image = decodeLargeJPEG(String(cString: path), minPixels: Int(minPixels), maxEdge: Int(maxEdge)) else { return nil }
        for (i, value) in [image.width, image.height, image.orientation, Int(image.layout.rawValue), Int(image.profile.rawValue), image.surface.width, image.surface.height].enumerated() {
            out[i] = Int32(value)
        }
        return Unmanaged.passRetained(image.surface).toOpaque()
    }
}

@_cdecl("af_large_image_release")
public func af_large_image_release(_ surface: UnsafeMutableRawPointer) { Unmanaged<IOSurface>.fromOpaque(surface).release() }

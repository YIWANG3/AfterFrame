// Decodes a photo straight into an IOSurface, which Metal, Core Animation and
// Chromium (electron/ipc/largeImage.js) can all draw without copying the
// pixels. Knows nothing about who draws it: the interface is the two C
// functions at the bottom; large-image.mm is the Node-API side of them.
//
// Which decoder depends on the file:
//
//   a baseline 4:2:0 JPEG   VideoToolbox, the JPEG hardware, to 420v: 1.5
//                           bytes a pixel.
//   anything else ImageIO   ImageIO, to RGBX: other JPEGs (4:4:4, which
//   reads                   VideoToolbox would answer in 4:2:0, progressive,
//                           grey), HEIF, PNG, TIFF, WebP, AVIF, BMP, PSD. The
//                           same hardware for JPEG and HEVC. RGBX and not BGRX
//                           because that is how ImageIO decodes: no reordering.
//   HDR, for a caller       ImageIO and Core Image, to half floats in linear
//   that can show it        Display P3, 8 bytes a pixel: 1 is the white of an
//                           SDR picture, what is brighter is more. A gain map
//                           (ISO 21496-1, Apple's own) applied in full, PQ, HLG.
//
// A picture in a colour space a drawer can be told by name (`Profile`) keeps
// the numbers the file has. One in any other, or grey, or a palette, is
// converted to Display P3, which holds sRGB and Display P3 exactly and as much
// of anything wider as most screens show. Orientation is the caller's: it is
// told the EXIF value. What can't be shown the way an <img> shows it is
// refused, for the caller to show some other way: frames of an animation,
// transparency, CMYK and other colour models, an edge over maxEdge, a file
// ImageIO can't read; for a caller that can't show HDR also PQ and HLG (of a
// gain map it gets the SDR picture), and for one that can a JPEG whose gain map
// is in Google's first form alone (`onlyGoogles`).

import CoreGraphics
import CoreImage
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

// What a JPEG says about itself, read from its markers.
struct JPEGHeader {
    var width = 0, height = 0
    // Baseline, 8 bits, YCbCr 4:2:0: what VideoToolbox decodes as the file has it.
    var is420 = false
    var hasProfile = false
    // Ultra HDR before ISO 21496-1: the gain map is described in the XMP.
    var hasGoogleGainMap = false

    // nil for what isn't a JPEG.
    init?(_ data: Data) {
        let found: JPEGHeader? = data.withUnsafeBytes { (b: UnsafeRawBufferPointer) in
            guard b.count > 4, b[0] == 0xFF, b[1] == 0xD8 else { return nil }
            var header = JPEGHeader(), i = 2, ycc = true
            while i + 4 <= b.count {
                guard b[i] == 0xFF else { return nil }
                let marker = b[i + 1]
                if marker == 0xFF { i += 1; continue }
                if marker == 0xD8 || (0xD0...0xD7).contains(marker) { i += 2; continue }
                let length = Int(b[i + 2]) << 8 | Int(b[i + 3]), end = i + 2 + length
                guard length >= 2, end <= b.count else { return nil }
                switch marker {
                case 0xC0...0xC3, 0xC5...0xC7, 0xC9...0xCB, 0xCD...0xCF:
                    guard length >= 8 else { return nil }
                    header.height = Int(b[i + 5]) << 8 | Int(b[i + 6])
                    header.width = Int(b[i + 7]) << 8 | Int(b[i + 8])
                    // Baseline or extended, 8 bits, three components not named R, G, B.
                    header.is420 = marker <= 0xC1 && length >= 17 && b[i + 4] == 8 && b[i + 9] == 3
                        && !(b[i + 10] == 0x52 && b[i + 13] == 0x47 && b[i + 16] == 0x42)
                        && b[i + 11] == 0x22 && b[i + 14] == 0x11 && b[i + 17] == 0x11
                case 0xE1:
                    if data.range(of: Data("hdrgm:Version".utf8), in: (data.startIndex + i + 4)..<(data.startIndex + end)) != nil { header.hasGoogleGainMap = true }
                case 0xE2:
                    let name = Array("ICC_PROFILE\0".utf8)
                    if length > 2 + name.count, b[(i + 4)..<(i + 4 + name.count)].elementsEqual(name) { header.hasProfile = true }
                case 0xEE:   // Adobe: transform 0 is RGB (or CMYK), 2 YCCK
                    if length >= 14, b[(i + 4)..<(i + 9)].elementsEqual(Array("Adobe".utf8)), b[i + 15] != 1 { ycc = false }
                case 0xDA:
                    header.is420 = header.is420 && ycc
                    return header.width > 0 && header.height > 0 ? header : nil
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
    // rgbaHalf is linear Display P3, whatever `profile` says.
    enum Layout: Int32 { case nv12 = 0, rgba = 1, rgbaHalf = 2 }
    let surface: IOSurface
    let width: Int, height: Int
    let orientation: Int   // EXIF, 1-8
    let layout: Layout
    let profile: Profile
    // The file has HDR in it, decoded as such (rgbaHalf) or not.
    var hdr = false
    // The brightest value in the picture, 1 being SDR white.
    var peak: Float = 1
}

// Formats that animate: an <img> shows all their frames.
private let animating: Set<String> = ["com.compuserve.gif", "public.png", "org.webmproject.webp", "public.avif", "public.avis"]

func decodePhoto(_ path: String, maxEdge: Int, hdr: Bool) -> LargeImage? {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
          let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
          let type = CGImageSourceGetType(source) as String? else { return nil }
    let count = CGImageSourceGetCount(source)
    guard count > 0, count == 1 || !animating.contains(type) else { return nil }
    // A HEIF or TIFF holding more than one picture: the one it shows.
    let index = CGImageSourceGetPrimaryImageIndex(source)
    guard let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int, let height = properties[kCGImagePropertyPixelHeight] as? Int,
          width > 0, height > 0, max(width, height) <= maxEdge,
          var image = CGImageSourceCreateImageAtIndex(source, index, [kCGImageSourceShouldCache: false] as CFDictionary),
          image.width == width, image.height == height, var space = image.colorSpace else { return nil }
    let jpeg = type == "public.jpeg" ? JPEGHeader(data) : nil
    // Without a profile a JPEG is sRGB, whatever its EXIF says: what a browser shows.
    if let jpeg, !jpeg.hasProfile, space.model == .rgb {
        guard let retagged = image.copy(colorSpace: Profile.sRGB.space) else { return nil }
        image = retagged
        space = Profile.sRGB.space
    }
    guard [.rgb, .monochrome, .indexed].contains(space.model) else { return nil }
    let exif = properties[kCGImagePropertyOrientation] as? Int ?? 1
    let orientation = (1...8).contains(exif) ? exif : 1
    let transferred = CGColorSpaceUsesITUR_2100TF(space), map = gainMap(source, index)
    // ImageIO doesn't read this one, Chromium does.
    let onlyGoogles = map == nil && jpeg?.hasGoogleGainMap == true
    if hdr {
        if transferred || map != nil {
            guard let bright = highlighted(source, index, map), bright.extent == CGRect(x: 0, y: 0, width: width, height: height),
                  let (surface, peak) = drawHDR(bright, alpha: hasAlpha(image)) else { return nil }
            // Nothing in it over white: the SDR picture is the picture.
            if transferred || peak > 1.02 {
                return LargeImage(surface: surface, width: width, height: height, orientation: orientation, layout: .rgbaHalf, profile: .displayP3, hdr: true, peak: peak)
            }
        } else if onlyGoogles { return nil }
    }
    guard !transferred else { return nil }
    let inFile = map != nil || onlyGoogles
    let profile = space.model == .rgb ? Profile(matching: space) : nil
    if let jpeg, jpeg.is420, let profile, jpeg.width == width, jpeg.height == height, let surface = decode420(data, jpeg) {
        return LargeImage(surface: surface, width: width, height: height, orientation: orientation, layout: .nv12, profile: profile, hdr: inFile)
    }
    let target = profile ?? .displayP3
    return draw(image, target.space).map {
        LargeImage(surface: $0, width: width, height: height, orientation: orientation, layout: .rgba, profile: target, hdr: inFile)
    }
}

// 420v: the only two-plane layout Chromium draws. It imports full range (420f)
// without complaint and shows black.
//
// The same colour tags going in and coming out, so VideoToolbox converts
// nothing: what the numbers mean, the drawer is told (`Profile`, and
// electron/ipc/largeImage.js). Untagged, macOS 14 took the JPEG for sRGB and
// turned it into the BT.709 curve its 420v is tagged with by default, so
// mid-grey 128 came out Y 116, not 126, and the lightbox showed every 4:2:0
// JPEG's mid-tones darker than an <img> does (e2e 127, on an M1 Mac mini,
// 2026-12-14). macOS 26 tags it the same and leaves the numbers alone.
private let unconverted: [CFString: Any] = [
    kCVImageBufferTransferFunctionKey: kCVImageBufferTransferFunction_sRGB,
    kCVImageBufferColorPrimariesKey: kCVImageBufferColorPrimaries_ITU_R_709_2,
    kCVImageBufferYCbCrMatrixKey: kCVImageBufferYCbCrMatrix_ITU_R_601_4,
]

private func decode420(_ data: Data, _ header: JPEGHeader) -> IOSurface? {
    var format: CMVideoFormatDescription?
    CMVideoFormatDescriptionCreate(allocator: nil, codecType: kCMVideoCodecType_JPEG, width: Int32(header.width), height: Int32(header.height),
                                   extensions: unconverted as CFDictionary, formatDescriptionOut: &format)
    guard let format else { return nil }
    let attributes: [CFString: Any] = [
        kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
        kCVPixelBufferMetalCompatibilityKey: true,
        kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary,
        kCVBufferPropagatedAttachmentsKey: unconverted as CFDictionary,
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

// In `space`: the file's own when it is one, so nothing is converted.
private func draw(_ image: CGImage, _ space: CGColorSpace) -> IOSurface? {
    let rowBytes = IOSurfaceAlignProperty(kIOSurfaceBytesPerRow, image.width * 4)
    guard let surface = IOSurface(properties: [.width: image.width, .height: image.height, .bytesPerElement: 4, .bytesPerRow: rowBytes,
                                               .pixelFormat: kCVPixelFormatType_32RGBA]) else { return nil }
    let alpha = hasAlpha(image)
    surface.lock(options: [], seed: nil)
    defer { surface.unlock(options: [], seed: nil) }
    guard let context = CGContext(data: surface.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8,
                                  bytesPerRow: surface.bytesPerRow, space: space,
                                  bitmapInfo: (alpha ? CGImageAlphaInfo.premultipliedLast : .noneSkipLast).rawValue) else { return nil }
    context.setBlendMode(.copy)
    context.interpolationQuality = .none
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    // Most pictures that can be transparent aren't, anywhere.
    return !alpha || opaque(surface, UInt8.self, 255) ? surface : nil
}

private func hasAlpha(_ image: CGImage) -> Bool { ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo) }

private func opaque<Channel: Equatable>(_ surface: IOSurface, _: Channel.Type, _ full: Channel) -> Bool {
    let width = surface.width
    for row in 0..<surface.height {
        let line = (surface.baseAddress + row * surface.bytesPerRow).assumingMemoryBound(to: Channel.self)
        for x in 0..<width where line[x * 4 + 3] != full { return false }
    }
    return true
}

// ── HDR ──

private enum GainMap { case apple, iso }

private func gainMap(_ source: CGImageSource, _ index: Int) -> GainMap? {
    if #available(macOS 15.0, *), CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, index, kCGImageAuxiliaryDataTypeISOGainMap) != nil { return .iso }
    return CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, index, kCGImageAuxiliaryDataTypeHDRGainMap) != nil ? .apple : nil
}

private let linearP3 = CGColorSpace(name: CGColorSpace.extendedLinearDisplayP3)!
// One photo at a time, each a different one: nothing to keep.
private let coreImage = CIContext(options: [.cacheIntermediates: false])

// The picture with its highlights, not drawn yet. Core Image applies an ISO gain
// map on the GPU, five times faster than ImageIO does a 48 MP JPEG's (0.2 s, not
// 1 s, on an M3 Pro) and to the same colours; Apple's own it leaves out, or
// answers with no numbers at all (macOS 26).
private func highlighted(_ source: CGImageSource, _ index: Int, _ map: GainMap?) -> CIImage? {
    if map == .iso { return CIImage(cgImageSource: source, index: index, options: [.expandToHDR: true]) }
    let options: [CFString: Any] = [kCGImageSourceDecodeRequest: kCGImageSourceDecodeToHDR, kCGImageSourceShouldCache: false]
    return CGImageSourceCreateImageAtIndex(source, index, options as CFDictionary).map { CIImage(cgImage: $0) }
}

// The surface, and the brightest value there is in it.
private func drawHDR(_ image: CIImage, alpha: Bool) -> (IOSurface, Float)? {
    let bounds = image.extent, width = Int(bounds.width), height = Int(bounds.height)
    guard let surface = IOSurface(properties: [.width: width, .height: height, .bytesPerElement: 8,
                                               .bytesPerRow: IOSurfaceAlignProperty(kIOSurfaceBytesPerRow, width * 8),
                                               .pixelFormat: kCVPixelFormatType_64RGBAHalf]) else { return nil }
    let target = unsafeBitCast(surface, to: IOSurfaceRef.self)
    coreImage.render(image, to: target, bounds: bounds, colorSpace: linearP3)
    if alpha {
        surface.lock(options: .readOnly, seed: nil)
        defer { surface.unlock(options: .readOnly, seed: nil) }
        guard opaque(surface, UInt16.self, 0x3C00) else { return nil }   // 1 as a half float
    }
    let drawn = CIImage(ioSurface: target, options: [.colorSpace: linearP3])
    var brightest: [Float] = [0, 0, 0, 0]
    coreImage.render(drawn.applyingFilter("CIAreaMaximum", parameters: [kCIInputExtentKey: CIVector(cgRect: bounds)]),
                     toBitmap: &brightest, rowBytes: 16, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBAf, colorSpace: linearP3)
    let peak = brightest.prefix(3).max() ?? 0
    return peak.isFinite ? (surface, max(1, peak)) : nil
}

// ── C interface ──────────────────────────────────────────────────────────────

// nil when this decoder won't do the file. hdr: the caller can show rgbaHalf.
// out: stored width and height, EXIF orientation, Layout, Profile, the
// surface's width and height, whether the file has HDR. peak: the brightest
// value, 1 being SDR white. The surface is the caller's to give back with
// af_large_image_release.
@_cdecl("af_large_image_decode")
public func af_large_image_decode(_ path: UnsafePointer<CChar>, _ maxEdge: Int32, _ hdr: Bool, _ out: UnsafeMutablePointer<Int32>,
                                  _ peak: UnsafeMutablePointer<Float>) -> UnsafeMutableRawPointer? {
    autoreleasepool {
        guard let image = decodePhoto(String(cString: path), maxEdge: Int(maxEdge), hdr: hdr) else { return nil }
        peak.pointee = image.peak
        for (i, value) in [image.width, image.height, image.orientation, Int(image.layout.rawValue), Int(image.profile.rawValue), image.surface.width, image.surface.height, image.hdr ? 1 : 0].enumerated() {
            out[i] = Int32(value)
        }
        return Unmanaged.passRetained(image.surface).toOpaque()
    }
}

@_cdecl("af_large_image_release")
public func af_large_image_release(_ surface: UnsafeMutableRawPointer) { Unmanaged<IOSurface>.fromOpaque(surface).release() }

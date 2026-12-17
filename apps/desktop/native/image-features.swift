// AfterFrame image features helper.
//
// Apple Vision's image feature print (VNGenerateImageFeaturePrintRequest) for
// a photo: a unit-length float vector whose Euclidean distance says how alike
// two pictures look. The sidecar launches it for a visual-index job and keeps
// the vectors; this helper owns no catalog state.
//
// It also renders previews (op "thumb"): Image I/O decodes a JPEG or HEIF
// straight to the preview's size, where Pillow decodes a HEIF whole (600 ms
// for a 12 MP iPhone photo against 70 ms here). The sidecar keeps one helper
// per render thread and falls back to Pillow for whatever this declines.
//
// Usage:
//   image-features --raw-region file W H x y w h   visible RAW pixels as JPEG on stdout
//   image-features --serve            one JSON request per stdin line
//   image-features --reference        feature print of a preview from stdin
//   image-features --ocr              recognize one upright image from stdin
//   image-features --model            the model name this Mac's prints carry
//   image-features --thumb-protocol   1: this build renders previews
//   image-features <image> [<image>…] one response line per argument
//
// Request:  {"id":"asset-42","path":"/path/to/preview.jpg"}
// Response: {"id":"asset-42","ok":true,"model":"vision-fp-r2","dim":768,"b64":"…"}
//           b64 is the vector as little-endian float32.
//           {"id":"asset-42","ok":false,"error":"…"} when the image can't be read.
//
// Request:  {"id":"asset-42","op":"thumb","path":"/photo.jpg","out":"/preview.jpg",
//            "size":512,"quality":0.8,"transform":false,"orientation":6,
//            "width":512,"height":341}
//           orientation: the EXIF tag to write (default: the source's own);
//           transform: turn the pixels upright instead, and write none;
//           width, height: the preview's exact size, when Image I/O's
//           rounding of the short edge would differ (default: Image I/O's).
// Response: {"id":"asset-42","ok":true,"width":512,"height":384}
//           {"id":"asset-42","ok":false,"declined":true,"error":"…"} for a picture
//           the sidecar renders itself (see thumbnail()), ok false alone when
//           the file can't be read.
// stdout carries nothing else: anything a framework prints goes to stderr.

import Foundation
import ImageIO
import CoreImage
import Vision

// Revision 2 (macOS 14) gives 768 values, revision 1 gives 2048, and the two
// are not comparable: the model name tells the sidecar which it has, so a
// catalog never mixes them without knowing.
private let request: VNGenerateImageFeaturePrintRequest = {
    let request = VNGenerateImageFeaturePrintRequest()
    if #available(macOS 14.0, *) {
        request.revision = VNGenerateImageFeaturePrintRequestRevision2
    } else {
        request.revision = VNGenerateImageFeaturePrintRequestRevision1
    }
    return request
}()

private var modelName: String {
    if #available(macOS 14.0, *) { return "vision-fp-r2" }
    return "vision-fp-r1"
}

private func featurePrint(_ handler: VNImageRequestHandler) throws -> VNFeaturePrintObservation {
    try handler.perform([request])
    guard let observation = request.results?.first else {
        throw NSError(domain: "image-features", code: 1, userInfo: [NSLocalizedDescriptionKey: "no feature print"])
    }
    return observation
}

private func respond(id: String, path: String) {
    respond(id: id, handler: VNImageRequestHandler(url: URL(fileURLWithPath: path), options: [:]))
}

private func respond(id: String, handler: VNImageRequestHandler) {
    var response: [String: Any] = ["id": id]
    do {
        let observation = try featurePrint(handler)
        guard observation.elementType == .float else {
            throw NSError(domain: "image-features", code: 2, userInfo: [NSLocalizedDescriptionKey: "unexpected element type"])
        }
        response["ok"] = true
        response["model"] = modelName
        response["dim"] = observation.elementCount
        response["b64"] = observation.data.base64EncodedString()
    } catch {
        response["ok"] = false
        response["error"] = error.localizedDescription
    }
    let data = try! JSONSerialization.data(withJSONObject: response)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

private struct ThumbnailError: Error {
    let message: String
    /// The picture is fine but not one this renders exactly as the sidecar's
    /// Pillow path does: the sidecar renders it itself.
    var declined = false
}

/// A JPEG preview of `path` at most `size` px on its long edge, written to
/// `out`, the same picture the sidecar's Pillow path makes:
/// - pixels as stored with the EXIF orientation carried over (`orientation`
///   when the sidecar names it: the tag Pillow reads), unless `transform`
///   (pillow-heif hands a HEIF over upright, without the tag);
/// - the source's RGB colour space kept (a Display P3 photo stays P3);
/// - `exact` size when given: Image I/O rounds the short edge down, Pillow to
///   the nearer aspect, and a 5997 × 6000 photo must stay a square preview;
/// - never enlarged.
/// Anything else that path treats specially is declined rather than
/// approximated: CMYK and grey (converted to sRGB there), transparency
/// (flattened onto white), more than 8 bits a channel (a camera's HDR HEIF).
private func thumbnail(path: String, out: String, size: Int, quality: Double, transform: Bool, orientation: Int?, exact: (Int, Int)?) throws -> (Int, Int) {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else {
        throw ThumbnailError(message: "can't open \(path)")
    }
    let index = CGImageSourceGetPrimaryImageIndex(source)
    guard let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any] else {
        throw ThumbnailError(message: "can't read \(path)")
    }
    let colorModel = properties[kCGImagePropertyColorModel] as? String
    guard colorModel == (kCGImagePropertyColorModelRGB as String) else {
        throw ThumbnailError(message: "colour model \(colorModel ?? "unknown")", declined: true)
    }
    if (properties[kCGImagePropertyHasAlpha] as? Bool) == true {
        throw ThumbnailError(message: "transparency", declined: true)
    }
    if let depth = properties[kCGImagePropertyDepth] as? Int, depth > 8 {
        throw ThumbnailError(message: "\(depth) bits a channel", declined: true)
    }
    let width = properties[kCGImagePropertyPixelWidth] as? Int ?? 0
    let height = properties[kCGImagePropertyPixelHeight] as? Int ?? 0
    guard width > 0, height > 0 else { throw ThumbnailError(message: "no size for \(path)") }
    let tag = orientation ?? properties[kCGImagePropertyOrientation] as? Int ?? 1
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,  // never the small embedded one
        kCGImageSourceThumbnailMaxPixelSize: min(size, max(width, height)),
        kCGImageSourceCreateThumbnailWithTransform: transform,
        kCGImageSourceShouldCacheImmediately: true,
    ]
    guard var image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary) else {
        throw ThumbnailError(message: "can't decode \(path)")
    }
    if let (exactWidth, exactHeight) = exact, exactWidth > 0, exactHeight > 0,
       (image.width, image.height) != (exactWidth, exactHeight) {
        image = try redrawn(image, width: exactWidth, height: exactHeight)
    }
    guard let destination = CGImageDestinationCreateWithURL(URL(fileURLWithPath: out) as CFURL, "public.jpeg" as CFString, 1, nil) else {
        throw ThumbnailError(message: "can't write \(out)")
    }
    var written: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
    if !transform && tag != 1 {
        written[kCGImagePropertyOrientation] = tag
    }
    CGImageDestinationAddImage(destination, image, written as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { throw ThumbnailError(message: "can't write \(out)") }
    return (image.width, image.height)
}

/// The image redrawn at a size a pixel or so off Image I/O's own: same
/// colour space, 8 bits a channel, no alpha.
private func redrawn(_ image: CGImage, width: Int, height: Int) throws -> CGImage {
    guard let space = image.colorSpace, space.model == .rgb,
          let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
        throw ThumbnailError(message: "can't resize to \(width) × \(height)", declined: true)
    }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    guard let resized = context.makeImage() else {
        throw ThumbnailError(message: "can't resize to \(width) × \(height)", declined: true)
    }
    return resized
}

private func respondThumbnail(id: String, request: [String: Any]) {
    var response: [String: Any] = ["id": id]
    do {
        guard let path = request["path"] as? String, let out = request["out"] as? String else {
            throw ThumbnailError(message: "thumb needs path and out")
        }
        let (width, height) = try thumbnail(
            path: path,
            out: out,
            size: request["size"] as? Int ?? 512,
            quality: request["quality"] as? Double ?? 0.8,
            transform: request["transform"] as? Bool ?? false,
            orientation: request["orientation"] as? Int,
            exact: (request["width"] as? Int).flatMap { width in (request["height"] as? Int).map { (width, $0) } }
        )
        response["ok"] = true
        response["width"] = width
        response["height"] = height
    } catch let error as ThumbnailError {
        response["ok"] = false
        response["error"] = error.message
        if error.declined { response["declined"] = true }
    } catch {
        response["ok"] = false
        response["error"] = error.localizedDescription
    }
    let data = try! JSONSerialization.data(withJSONObject: response)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

let arguments = Array(CommandLine.arguments.dropFirst())
if arguments.first == "--raw-region" {
    // A temporary view while the editor's full render is being prepared.
    // Core Image applies the sensor orientation. It counts from the bottom.
    let numbers = arguments.dropFirst(2).compactMap { Int($0) }
    guard numbers.count == 6, arguments.count == 8, numbers.allSatisfy({ (0...100000).contains($0) }),
          numbers[4] * numbers[5] <= 12_000_000,
          let filter = CIRAWFilter(imageURL: URL(fileURLWithPath: arguments[1])),
          let image = filter.outputImage, Int(image.extent.width) == numbers[0],
          Int(image.extent.height) == numbers[1] else { exit(1) }
    let region = CGRect(x: numbers[2], y: numbers[1] - numbers[3] - numbers[5], width: numbers[4], height: numbers[5])
    let context = CIContext(options: [.cacheIntermediates: false])
    guard !region.isEmpty, image.extent.contains(region),
          let space = CGColorSpace(name: CGColorSpace.sRGB),
          let bytes = context.jpegRepresentation(of: image.cropped(to: region), colorSpace: space,
              options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.96]) else { exit(1) }
    FileHandle.standardOutput.write(bytes)
} else if arguments.first == "--serve" {
    while let line = readLine(strippingNewline: true) {
        guard !line.isEmpty else { continue }
        guard let data = line.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let path = object["path"] as? String else {
            FileHandle.standardError.write(Data("image-features: bad request line\n".utf8))
            continue
        }
        // Each request is answered before the next is read. Vision loads its
        // model on the first print, so a helper that only renders previews
        // never does.
        if object["op"] as? String == "thumb" {
            autoreleasepool { respondThumbnail(id: (object["id"] as? String) ?? path, request: object) }
        } else {
            respond(id: (object["id"] as? String) ?? path, path: path)
        }
    }
} else if arguments.first == "--reference" {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    respond(id: "reference", handler: VNImageRequestHandler(data: data, options: [:]))
} else if arguments.first == "--ocr" {
    // The sidecar sends only upright image pixels. There is no model
    // download and the helper never needs to open the user's path.
    do {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        let image = FileHandle.standardInput.readDataToEndOfFile()
        try VNImageRequestHandler(data: image, options: [:]).perform([request])
        let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        let result: [String: Any] = ["lines": lines, "revision": request.revision]
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
    } catch {
        FileHandle.standardError.write(Data("Vision could not read this image.\n".utf8))
        exit(1)
    }
} else if arguments.first == "--model" {
    print(modelName)
} else if arguments.first == "--thumb-protocol" {
    print(1)
} else if arguments.isEmpty {
    FileHandle.standardError.write(Data("Usage: image-features --serve | image-features <image>...\n".utf8))
    exit(64)
} else {
    for path in arguments { respond(id: path, path: path) }
}

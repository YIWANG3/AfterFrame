import Accelerate
import Foundation
import Vision
import CoreML
import CoreImage
import AppKit
import ImageIO

// AfterFrame depth field generator.
// Runs Apple's CoreML Depth Anything V2 Small (F16) on an input image
// and writes the raw 518×392 single-channel depth as an 8-bit grayscale PNG.
// The renderer applies cut/feather/zPosition itself — this CLI is purely the
// scene-level depth inference step.
//
// The depth is that of the upright photo, as the editor shows it (S1,
// shared/editGeometry.mjs), whatever way up the file stores its pixels: turned
// by --orientation, or an AVIF or HEIC by its container (readPhoto).
//
// stdout: the output path, the depth's own size ("518x392"), and
//   AFDEPTH {"space":"S1","width":518,"height":392,"srcW":6000,"srcH":4000}
// srcW, srcH: the whole upright photo's size. The prefix is for finding that
// line: frameworks print to stdout too (electron/ipc/depth.js parseToolLine).

func usage() -> Never {
    FileHandle.standardError.write(Data(
        "Usage: compute-depth <input-image> <output-png> [model-path] [--orientation <1-8>] [--compiled-model <path.mlmodelc>]\n".utf8
    ))
    exit(64)
}

// --orientation: the EXIF orientation the editor turns the photo by, 1 (as it
// is stored) when not given.
//
// --compiled-model: where to keep the compiled model between runs. Core ML
// caches the Neural Engine build of a compiled model by its location, so
// compiling into a fresh temp directory every run (as this tool once did)
// paid that build — about 16 s on an M-series Mac — for every photo.
var positional: [String] = []
var orientationArg = CGImagePropertyOrientation.up
var compiledModelArg: String?
var argIndex = 1
while argIndex < CommandLine.arguments.count {
    let arg = CommandLine.arguments[argIndex]
    if arg == "--orientation" {
        guard argIndex + 1 < CommandLine.arguments.count,
              let value = UInt32(CommandLine.arguments[argIndex + 1]), (1...8).contains(value),
              let orientation = CGImagePropertyOrientation(rawValue: value) else { usage() }
        orientationArg = orientation
        argIndex += 2
        continue
    }
    if arg == "--compiled-model" {
        guard argIndex + 1 < CommandLine.arguments.count else { usage() }
        compiledModelArg = CommandLine.arguments[argIndex + 1]
        argIndex += 2
        continue
    }
    positional.append(arg)
    argIndex += 1
}

guard positional.count >= 2 else { usage() }
let inputPath = positional[0]
let outputPath = positional[1]
let modelArg: String? = positional.count >= 3 ? positional[2] : nil

guard FileManager.default.fileExists(atPath: inputPath) else {
    FileHandle.standardError.write(Data("Input not found: \(inputPath)\n".utf8))
    exit(66)
}

let inputURL = URL(fileURLWithPath: inputPath)
let outputURL = URL(fileURLWithPath: outputPath)

// MARK: - Locate model. Caller may pass an absolute path; otherwise fall back
// to the model bundled next to the script.

let modelURL: URL
if let arg = modelArg, !arg.isEmpty {
    modelURL = URL(fileURLWithPath: arg)
} else {
    let scriptDir = URL(fileURLWithPath: CommandLine.arguments[0])
        .deletingLastPathComponent()
        .standardizedFileURL
    modelURL = scriptDir.appendingPathComponent("DepthAnythingV2SmallF16.mlpackage")
}

guard FileManager.default.fileExists(atPath: modelURL.path) else {
    FileHandle.standardError.write(Data("Model missing at \(modelURL.path)\n".utf8))
    exit(67)
}

// MARK: - Load model

// The compiled model to load: the model itself when it already is one,
// otherwise the copy kept at --compiled-model (compiled there on first use),
// otherwise a throwaway compile.
func compiledModelURL() throws -> URL {
    if modelURL.pathExtension == "mlmodelc" { return modelURL }
    guard let cachePath = compiledModelArg else { return try MLModel.compileModel(at: modelURL) }
    let fm = FileManager.default
    let cacheURL = URL(fileURLWithPath: cachePath)
    if fm.fileExists(atPath: cacheURL.path) { return cacheURL }
    let compiled = try MLModel.compileModel(at: modelURL)
    try fm.createDirectory(at: cacheURL.deletingLastPathComponent(), withIntermediateDirectories: true)
    // Move next to the cache first (a cross-volume move is a copy that can be
    // cut short), then rename into place, so the cache path never holds a
    // partial model.
    let staging = cacheURL.deletingLastPathComponent()
        .appendingPathComponent(".\(cacheURL.lastPathComponent).\(ProcessInfo.processInfo.processIdentifier)")
    try? fm.removeItem(at: staging)
    try fm.moveItem(at: compiled, to: staging)
    do {
        try fm.moveItem(at: staging, to: cacheURL)
    } catch {
        // Another run put it there first; use theirs.
        try? fm.removeItem(at: staging)
        if !fm.fileExists(atPath: cacheURL.path) { throw error }
    }
    return cacheURL
}

let visionModel: VNCoreMLModel
let modelSide: Int  // the longer side of the picture the model takes
do {
    let compiledURL = try compiledModelURL()
    let cfg = MLModelConfiguration()
    cfg.computeUnits = .all
    let mlModel = try MLModel(contentsOf: compiledURL, configuration: cfg)
    visionModel = try VNCoreMLModel(for: mlModel)
    modelSide = mlModel.modelDescription.inputDescriptionsByName.values
        .compactMap { $0.imageConstraint }
        .map { max($0.pixelsWide, $0.pixelsHigh) }
        .max() ?? 0
} catch {
    FileHandle.standardError.write(Data("Model load failed: \(error.localizedDescription)\n".utf8))
    exit(68)
}

// MARK: - The upright photo

// The photo scaled down while decoding (the model sees a few hundred pixels of
// it), the turn it still needs to be the way up the editor shows it, and its
// full upright size.
struct Photo {
    let image: CGImage
    let turn: CGImagePropertyOrientation
    let width: Int
    let height: Int
}

// An AVIF or HEIC is turned by its container's own rotation box, by whatever
// decodes it, so Image I/O does that. Anything else is turned by the caller's
// word alone. Not by the orientation Image I/O finds, which it takes from more
// places than the editor does (electron/ipc/renditionInfo.js): the XMP of a
// JPEG, PNG or GIF that has no EXIF tag, a WebP's tag.
let turnedByContainer: Set<String> = ["public.avif", "public.avis", "public.heic", "public.heics", "public.heif"]

func readPhoto() throws -> Photo {
    func failure(_ message: String) -> Error {
        NSError(domain: "compute-depth", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
    guard let source = CGImageSourceCreateWithURL(inputURL as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else {
        throw failure("can't open the file")
    }
    let index = CGImageSourceGetPrimaryImageIndex(source)
    let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any] ?? [:]
    guard let storedW = properties[kCGImagePropertyPixelWidth] as? Int, storedW > 0,
          let storedH = properties[kCGImagePropertyPixelHeight] as? Int, storedH > 0 else {
        throw failure("not a picture")
    }
    func turned(_ size: (Int, Int), by orientation: UInt32) -> (Int, Int) {
        (5...8).contains(orientation) ? (size.1, size.0) : size
    }
    let byContainer = turnedByContainer.contains(CGImageSourceGetType(source) as String? ?? "")
    let containerTurn = byContainer ? (properties[kCGImagePropertyOrientation] as? UInt32 ?? 1) : 1
    let turn = byContainer ? .up : orientationArg
    // As decoded below, at full size; then the way up the editor shows it.
    let (fullW, fullH) = turned((storedW, storedH), by: containerTurn)
    let (width, height) = turned((fullW, fullH), by: turn.rawValue)

    // The short edge keeps twice what the bundled model's own short edge (392)
    // needs, and at least what a chosen model takes; so a 12:1 panorama is
    // decoded larger than 1536 px long.
    let longEdge = max(fullW, fullH)
    let wanted = Double(longEdge) / Double(min(fullW, fullH)) * Double(max(784, modelSide))
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,  // never the small embedded one
        kCGImageSourceCreateThumbnailWithTransform: byContainer,
        kCGImageSourceThumbnailMaxPixelSize: min(longEdge, Int(min(8192, max(1536, wanted.rounded(.up))))),
        kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary) else {
        throw failure("can't decode the picture")
    }
    // Decoded the way up the size above says, give or take rounding.
    let scale = Double(max(image.width, image.height)) / Double(longEdge)
    guard abs(Double(image.width) - Double(fullW) * scale) <= 2, abs(Double(image.height) - Double(fullH) * scale) <= 2 else {
        throw failure("decoded \(image.width)x\(image.height) of a \(fullW)x\(fullH) photo")
    }
    return Photo(image: image, turn: turn, width: width, height: height)
}

let photo: Photo
do {
    photo = try readPhoto()
} catch {
    FileHandle.standardError.write(Data("Could not read \(inputPath): \(error.localizedDescription)\n".utf8))
    exit(65)
}

// MARK: - Inference

var depthPB: CVPixelBuffer?
let request = VNCoreMLRequest(model: visionModel) { req, _ in
    if let obs = req.results?.first as? VNPixelBufferObservation {
        depthPB = obs.pixelBuffer
    }
}
request.imageCropAndScaleOption = .scaleFill

let handler = VNImageRequestHandler(cgImage: photo.image, orientation: photo.turn, options: [:])
do {
    try handler.perform([request])
} catch {
    FileHandle.standardError.write(Data("Inference failed: \(error.localizedDescription)\n".utf8))
    exit(69)
}
guard let pb = depthPB else {
    FileHandle.standardError.write(Data("Empty depth output\n".utf8))
    exit(70)
}

// MARK: - Read Float16 depth values + normalize to 0..255 grayscale

CVPixelBufferLockBaseAddress(pb, .readOnly)
let dW = CVPixelBufferGetWidth(pb)
let dH = CVPixelBufferGetHeight(pb)
let bytesPerRow = CVPixelBufferGetBytesPerRow(pb)
guard let base = CVPixelBufferGetBaseAddress(pb) else {
    CVPixelBufferUnlockBaseAddress(pb, .readOnly)
    FileHandle.standardError.write(Data("Could not lock depth buffer\n".utf8))
    exit(71)
}

// vImage widens the halves: Swift has no Float16 on Intel Macs.
var depth = [Float](repeating: 0, count: dW * dH)
depth.withUnsafeMutableBytes { out in
    var source = vImage_Buffer(data: base, height: vImagePixelCount(dH), width: vImagePixelCount(dW), rowBytes: bytesPerRow)
    var destination = vImage_Buffer(data: out.baseAddress, height: vImagePixelCount(dH), width: vImagePixelCount(dW), rowBytes: dW * 4)
    _ = vImageConvert_Planar16FtoPlanarF(&source, &destination, vImage_Flags(kvImageNoFlags))
}
CVPixelBufferUnlockBaseAddress(pb, .readOnly)

var minV = Float.greatestFiniteMagnitude
var maxV = -Float.greatestFiniteMagnitude
for v in depth {
    if v < minV { minV = v }
    if v > maxV { maxV = v }
}
let range = max(0.0001, maxV - minV)

// Pack into 8-bit grayscale (the renderer reads it back via canvas).
// Depth Anything V2 outputs disparity-like values: HIGHER = CLOSER.
// We keep that convention so 255 = nearest, 0 = farthest.
var pixels = [UInt8](repeating: 0, count: dW * dH * 4)
for i in 0..<depth.count {
    let n = (depth[i] - minV) / range
    let g = UInt8(min(255, max(0, (n * 255).rounded())))
    let p = i * 4
    pixels[p] = g
    pixels[p + 1] = g
    pixels[p + 2] = g
    pixels[p + 3] = 255
}

// MARK: - Write PNG

let bytesPerRowOut = dW * 4
let space = CGColorSpaceCreateDeviceRGB()
let bitmapInfo = CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
guard let ctx = pixels.withUnsafeMutableBytes({ buf -> CGContext? in
    guard let baseAddr = buf.baseAddress else { return nil }
    return CGContext(
        data: baseAddr,
        width: dW,
        height: dH,
        bitsPerComponent: 8,
        bytesPerRow: bytesPerRowOut,
        space: space,
        bitmapInfo: bitmapInfo
    )
}), let cgImage = ctx.makeImage() else {
    FileHandle.standardError.write(Data("Failed to compose output PNG\n".utf8))
    exit(72)
}

let rep = NSBitmapImageRep(cgImage: cgImage)
guard let png = rep.representation(using: .png, properties: [:]) else {
    FileHandle.standardError.write(Data("PNG encode failed\n".utf8))
    exit(73)
}

do {
    try png.write(to: outputURL)
} catch {
    FileHandle.standardError.write(Data("Write failed: \(error.localizedDescription)\n".utf8))
    exit(74)
}

print(outputURL.path)
print("\(dW)x\(dH)")
print("AFDEPTH {\"space\":\"S1\",\"width\":\(dW),\"height\":\(dH),\"srcW\":\(photo.width),\"srcH\":\(photo.height)}")

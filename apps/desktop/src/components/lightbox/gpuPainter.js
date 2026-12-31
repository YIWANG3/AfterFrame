// Draws one photo, a VideoFrame on the GPU or an <img> that has loaded, as a
// rectangle in a canvas; as it looks on paper, when it is given a look
// (shared/proof.mjs).
//
// The frame is drawn once into a texture of the photo's own size, upright, and
// closed: Chromium makes a copy of it to sample from anyway (importExternalTexture
// is copy-free only for frames its own decoders made), so keeping the frame
// would keep the photo twice. A texture this size can't spare the third more a
// full set of mipmaps takes, so a picture shown small is drawn from a reduced
// copy that has them, and in between each pixel averages as many samples as it
// covers.

import { LOOK_WGSL, lookUniform } from "../../../shared/proof.mjs";

// The colour space the photo is converted to and the canvas is in. Wide, so a
// Display P3 or Adobe RGB photo keeps its colours on a screen that has them;
// the compositor converts for one that hasn't.
const COLOR_SPACE = "display-p3";
// An HDR photo is brighter than white in places: up to `peak` times (SDR white
// is 1). Its texture holds it divided by the peak, in ten bits a channel, which
// takes the room of an SDR photo's and is no coarser at that peak; nothing is kept over MAX_PEAK, more than any Mac shows.
// The canvas is in half floats, where more than 1 is brighter than white.
const HDR_TEXTURE = "rgb10a2unorm", HDR_CANVAS = "rgba16float";
const MAX_PEAK = 16;
const encoded = (light) => 1.055 * light ** (1 / 2.4) - 0.055;   // sRGB's curve, carried on past 1
// The reduced copy's long edge is at least this.
const REDUCED_EDGE = 2048;
const MAX_LOSSES = 2;

// EXIF orientation: where in the stored picture a point of the shown one is.
// [a, b, c, d, x, y]: stored = (a·u + b·v + x, c·u + d·v + y).
export const ORIENTATIONS = {
  1: [1, 0, 0, 1, 0, 0], 2: [-1, 0, 0, 1, 1, 0], 3: [-1, 0, 0, -1, 1, 1], 4: [1, 0, 0, -1, 0, 1],
  5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, 0, 1], 7: [0, -1, -1, 0, 1, 1], 8: [0, -1, 1, 0, 1, 0],
};

// How much smaller the reduced copy is: the largest power of two that leaves it
// REDUCED_EDGE long, and at least 2.
export function reductionFor(longEdge) {
  let reduction = 2;
  while (longEdge / (reduction * 2) >= REDUCED_EDGE) reduction *= 2;
  return reduction;
}

const VERTEX = `
struct Uniforms { rect: vec4f, matrix: vec4f, origin: vec2f, view: vec2f, taps: f32, scale: f32, peak: f32, headroom: f32 };
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var s: sampler;
struct Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f };
@vertex fn vertex(@builtin(vertex_index) i: u32) -> Vertex {
  let corner = vec2f(f32(i & 1u), f32(i >> 1u));
  let p = (u.rect.xy + corner * u.rect.zw) / u.view * 2.0 - 1.0;
  var out: Vertex;
  out.position = vec4f(p.x, -p.y, 0.0, 1.0);
  out.uv = corner;
  return out;
}`;
// The frame as the file stores it → upright.
const FROM_FRAME = `${VERTEX}
@group(0) @binding(2) var frame: texture_external;
@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  let stored = vec2f(dot(u.matrix.xy, v.uv), dot(u.matrix.zw, v.uv)) + u.origin;
  return vec4f(textureSampleBaseClampToEdge(frame, s, stored).rgb, 1.0);
}`;
const AVERAGED = `${VERTEX}
@group(0) @binding(2) var photo: texture_2d<f32>;
@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  let dx = dpdx(v.uv) / u.taps;
  let dy = dpdy(v.uv) / u.taps;
  let n = i32(u.taps);
  var sum = vec3f(0.0);
  for (var y = 0; y < n; y++) {
    for (var x = 0; x < n; x++) {
      let uv = v.uv + dx * (f32(x) + 0.5 - u.taps / 2.0) + dy * (f32(y) + 0.5 - u.taps / 2.0);
      sum += textureSampleLevel(photo, s, uv, 0.0).rgb;
    }
  }
  return vec4f(sum / (u.taps * u.taps), 1.0);
}`;
const MIPMAPPED = `${VERTEX}
@group(0) @binding(2) var photo: texture_2d<f32>;
@fragment fn fragment(v: Vertex) -> @location(0) vec4f { return vec4f(textureSample(photo, s, v.uv).rgb, 1.0); }`;
// The same for an HDR photo: divided by its peak going in, and coming out no
// brighter than the display goes (headroom). What it can't show is not cut off
// but bent in, so the brightest there is meets the display's. That starts at the
// photo's white, or at half of what a display shows that goes less than twice
// as bright; below it nothing changes.
const HDR_FROM_FRAME = FROM_FRAME.replace("return vec4f(", "return vec4f(1.0 / u.scale * ");
const asStored = (code) => code.replace("@fragment fn fragment(v: Vertex) -> @location(0) vec4f {", "fn stored(v: Vertex) -> vec4f {");
const onPaper = (code) => `${asStored(code)}${LOOK_WGSL}`;
// White under what is transparent, which the paper then takes the place of.
const WHITE = `${VERTEX}
@fragment fn fragment(v: Vertex) -> @location(0) vec4f { return vec4f(1.0); }`;
const UNDER = { srcFactor: "one-minus-dst-alpha", dstFactor: "one" };
const onDisplay = (code) => `${asStored(code)}
fn decoded(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn encoded(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  let colour = stored(v).rgb * u.scale;
  let light = decoded(colour);
  let brightest = max(light.r, max(light.g, light.b));
  let knee = min(1.0, u.headroom / 2.0);
  if (u.peak <= u.headroom || brightest <= knee) { return vec4f(colour, 1.0); }
  let room = u.headroom - knee;
  let over = (brightest - knee) / room;
  let most = (u.peak - knee) / room;
  let bent = knee + room * over * (1.0 + over / (most * most)) / (1.0 + over);
  return vec4f(encoded(light * bent / brightest), 1.0);
}`;

// ── the device, one for the page ──

let gpuPromise = null;
let losses = 0;

async function createGpu() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) return null;
  const device = await adapter.requestDevice({
    // The default is 8192: a wider picture draws nothing at all.
    requiredLimits: { maxTextureDimension2D: adapter.limits.maxTextureDimension2D },
  });
  const format = navigator.gpu.getPreferredCanvasFormat();
  const pipeline = (code, target, blend) => {
    const module = device.createShaderModule({ code });
    return device.createRenderPipeline({
      layout: "auto",
      vertex: { module, entryPoint: "vertex" },
      fragment: { module, entryPoint: "fragment", targets: [{ format: target, blend }] },
      primitive: { topology: "triangle-strip" },
    });
  };
  let hdr = null, proof = null;
  const papers = new WeakMap();   // a paper's table -> its texture
  const gpu = {
    device, lost: false, maxEdge: adapter.limits.maxTextureDimension2D,
    sampler: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" }),
    sdr: {
      texture: "rgba8unorm", canvas: { format },
      frameToPhoto: pipeline(FROM_FRAME, "rgba8unorm"),
      averagedToTexture: pipeline(AVERAGED, "rgba8unorm"),
      averagedToCanvas: pipeline(AVERAGED, format),
      mipmappedToTexture: pipeline(MIPMAPPED, "rgba8unorm"),
      mipmappedToCanvas: pipeline(MIPMAPPED, format),
    },
    // Made for the first photo that needs it.
    get hdr() {
      hdr ||= {
        texture: HDR_TEXTURE, canvas: { format: HDR_CANVAS, toneMapping: { mode: "extended" } },
        frameToPhoto: pipeline(HDR_FROM_FRAME, HDR_TEXTURE),
        averagedToTexture: pipeline(AVERAGED, HDR_TEXTURE),
        averagedToCanvas: pipeline(onDisplay(AVERAGED), HDR_CANVAS),
        mipmappedToTexture: pipeline(MIPMAPPED, HDR_TEXTURE),
        mipmappedToCanvas: pipeline(onDisplay(MIPMAPPED), HDR_CANVAS),
      };
      return hdr;
    },
    // Made for the first soft proof.
    get proof() {
      proof ||= {
        whiteUnder: pipeline(WHITE, "rgba8unorm", { color: UNDER, alpha: UNDER }),
        averagedToCanvas: pipeline(onPaper(AVERAGED), format),
        mipmappedToCanvas: pipeline(onPaper(MIPMAPPED), format),
      };
      return proof;
    },
    paper({ size, table }) {
      if (!papers.has(table)) {
        const texture = device.createTexture({
          size: [size, size, size], dimension: "3d", format: "rgba8unorm",
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        device.queue.writeTexture({ texture }, table, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, size]);
        papers.set(table, texture);
      }
      return papers.get(table);
    },
    failed: new Set(),   // painters to tell when the device goes or a draw is refused
  };
  const fail = () => { for (const listener of [...gpu.failed]) listener(); };
  device.lost.then(() => { gpu.lost = true; losses += 1; gpuPromise = null; fail(); });
  device.onuncapturederror = (event) => { console.warn("[large-image] gpu:", event.error?.message); fail(); };
  return gpu;
}

// null where there is no WebGPU, or it keeps going away.
export function acquireGpu() {
  if (losses > MAX_LOSSES) return Promise.resolve(null);
  gpuPromise ||= createGpu().catch(() => null);
  return gpuPromise;
}

// ── one photo ──

// image: {frame, width, height, orientation, peak}, the frame now this painter's
// to close, or {picture, width, height}, an <img> as it is shown; peak over 1 is an
// HDR photo. onFail: nothing more will be drawn. Throws when it can't even start;
// prepare() before draw().
export function createPainter(gpu, canvas, image, onFail) {
  const { device } = gpu;
  if (Math.max(image.width, image.height) > gpu.maxEdge) throw new Error("larger than the GPU takes");
  const context = canvas.getContext("webgpu");
  if (!context) throw new Error("no WebGPU canvas");
  const peak = Math.min(MAX_PEAK, image.peak || 1);
  const how = peak > 1 ? gpu.hdr : gpu.sdr;
  const scale = peak > 1 ? encoded(peak) : 1;
  context.configure({ device, ...how.canvas, colorSpace: COLOR_SPACE, alphaMode: "premultiplied" });

  const turned = image.orientation >= 5;
  const shown = { width: turned ? image.height : image.width, height: turned ? image.width : image.height };
  const [a, b, c, d, x, y] = ORIENTATIONS[image.orientation] || ORIENTATIONS[1];
  const reduction = reductionFor(Math.max(shown.width, shown.height));
  const buffers = [];
  let photo = null, reduced = null, done = false, headroom = MAX_PEAK, look = null, lookBuffer = null;

  function buffer() {
    const made = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    buffers.push(made);
    return made;
  }
  const uniforms = buffer();
  function write(target, rect, view, taps) {
    device.queue.writeBuffer(target, 0, new Float32Array([...rect, a, b, c, d, x, y, ...view, taps, scale, peak, headroom]));
  }
  // clear: null to draw over what is there.
  function pass(encoder, view, pipeline, uniform, resource, clear, more = []) {
    const p = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: clear ? "clear" : "load", clearValue: clear ?? undefined, storeOp: "store" }] });
    p.setPipeline(pipeline);
    const sampled = resource ? [{ binding: 1, resource: gpu.sampler }, { binding: 2, resource }] : [];
    p.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniform } }, ...sampled, ...more],
    }));
    p.draw(4);
    p.end();
  }
  const CLEAR = { r: 0, g: 0, b: 0, a: 0 };

  // The photo, the reduced copy and its mipmaps. Resolves to whether anything
  // is in them: a surface Chromium accepts but can't read draws black rather
  // than failing.
  async function prepare() {
    photo = device.createTexture({
      size: [shown.width, shown.height], format: how.texture,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | (image.picture ? GPUTextureUsage.COPY_DST : 0),
    });
    const size = { width: Math.ceil(shown.width / reduction), height: Math.ceil(shown.height / reduction) };
    const levels = 1 + Math.floor(Math.log2(Math.max(size.width, size.height)));
    reduced = device.createTexture({
      size: [size.width, size.height], format: how.texture, mipLevelCount: levels,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    });
    const levelView = (level) => reduced.createView({ baseMipLevel: level, mipLevelCount: 1 });
    const edge = (length, level) => Math.max(1, length >> level);
    const encoder = device.createCommandEncoder();
    const upright = buffer();
    write(upright, [0, 0, shown.width, shown.height], [shown.width, shown.height], 1);
    if (image.picture) {
      device.queue.copyExternalImageToTexture({ source: image.picture }, { texture: photo, colorSpace: COLOR_SPACE, premultipliedAlpha: true }, [shown.width, shown.height]);
      pass(encoder, photo.createView(), gpu.proof.whiteUnder, upright, null, null);
    } else {
      pass(encoder, photo.createView(), how.frameToPhoto, upright, device.importExternalTexture({ source: image.frame, colorSpace: COLOR_SPACE }), CLEAR);
    }
    for (let level = 0; level < levels; level++) {
      const w = edge(size.width, level), h = edge(size.height, level), uniform = buffer();
      // Each sample is the mean of four pixels already.
      write(uniform, [0, 0, w, h], [w, h], reduction / 2);
      if (level === 0) pass(encoder, levelView(0), how.averagedToTexture, uniform, photo.createView(), CLEAR);
      else pass(encoder, levelView(level), how.mipmappedToTexture, uniform, levelView(level - 1), CLEAR);
    }
    if (image.picture) {
      device.queue.submit([encoder.finish()]);
      image.picture = null;   // the page's to let go of
      return !done;
    }
    const level = levels - 1 - Math.min(levels - 1, 5);   // at most 63 pixels across
    const w = edge(size.width, level), h = edge(size.height, level);
    const probe = device.createBuffer({ size: 256 * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    encoder.copyTextureToBuffer({ texture: reduced, mipLevel: level }, { buffer: probe, bytesPerRow: 256 }, [w, h]);
    device.queue.submit([encoder.finish()]);
    await probe.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(probe.getMappedRange());
    // Colour only: the last byte is the transparency's, or in ten bits part of it.
    const seen = bytes.some((value, i) => i % 4 !== 3 && i % 256 < w * 4 && value > 0);
    probe.destroy();
    image.frame.close();
    return seen && !done;
  }

  // rect: where the photo is, in the canvas's pixels.
  function draw({ left, top, width, height }) {
    if (done || gpu.lost || !photo || !canvas.width || !canvas.height) return;
    const ratio = shown.width / width;   // photo pixels per screen pixel
    // Pixel for pixel: on whole pixels, or every one is a mix of its neighbours.
    const whole = Math.abs(ratio - 1) < 0.001;
    write(uniforms, [whole ? Math.round(left) : left, whole ? Math.round(top) : top, width, height],
      [canvas.width, canvas.height], Math.min(reduction, Math.max(1, Math.ceil(ratio - 0.01))));
    const small = ratio >= reduction;
    const encoder = device.createCommandEncoder();
    const { mipmappedToCanvas, averagedToCanvas } = look ? gpu.proof : how;
    pass(encoder, context.getCurrentTexture().createView(), small ? mipmappedToCanvas : averagedToCanvas, uniforms,
      (small ? reduced : photo).createView(), CLEAR,
      look ? [{ binding: 3, resource: { buffer: lookBuffer } }, { binding: 4, resource: gpu.paper(look).createView() }] : []);
    device.queue.submit([encoder.finish()]);
  }

  function destroy() {
    if (done) return;
    done = true;
    gpu.failed.delete(fail);
    image.frame?.close();
    photo?.destroy();
    reduced?.destroy();
    for (const made of buffers) made.destroy();
    try { context.unconfigure(); } catch { /* the device is gone */ }
    // What is destroyed is freed when the queue next has work; give it some.
    if (!gpu.lost) { device.queue.submit([]); device.queue.onSubmittedWorkDone().catch(() => {}); }
  }
  function fail() {
    if (done) return;
    destroy();
    onFail();
  }
  gpu.failed.add(fail);
  return {
    prepare,
    hdr: peak > 1,
    // How bright the display goes, in whites. True when that changes the picture.
    setHeadroom(value) {
      const next = Math.min(MAX_PEAK, Math.max(1, value || 1));
      if (Math.abs(next / headroom - 1) < 0.02) return false;
      const bent = Math.min(next, headroom) < peak;
      headroom = next;
      return bent;
    },
    // Null: as the photo is. Not for an HDR photo: paper has no more than white,
    // so a proof is of one opened without its highlights.
    setLook(next) {
      if (done) return;
      look = next;
      if (!look) return;
      lookBuffer ||= buffer();
      device.queue.writeBuffer(lookBuffer, 0, lookUniform(look));
    },
    draw(rect) { try { draw(rect); } catch { fail(); } },
    destroy,
  };
}

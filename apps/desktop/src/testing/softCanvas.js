// A canvas for unit tests (node, no DOM) that really has pixels: enough of the
// 2D context for what the render code draws masks with. Images go through the
// whole matrix and are sampled with bilinear filtering, clamped at their edges;
// what a clip or an image's edge cuts through is blended by how much of the
// pixel it covers. Only what is listed here works: anything else is a missing
// method, not a wrong picture.
//
//   vi.stubGlobal("document", { createElement: () => new SoftCanvas() });

const EDGE_SAMPLES = 4; // per axis, in a pixel an edge goes through

const IDENTITY = [1, 0, 0, 1, 0, 0]; // [a, b, c, d, e, f], as setTransform takes them

function concat([a, b, c, d, e, f], [A, B, C, D, E, F]) {
  return [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f];
}

const map = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];

function inverse([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

const quad = (m, x, y, w, h) => [map(m, x, y), map(m, x + w, y), map(m, x + w, y + h), map(m, x, y + h)];

// The edges of a convex polygon, as [x, y, dx, dy] each in one array: these are
// asked about at every pixel, so nothing is allocated for an answer.
function edgesOf(polygon) {
  return Float64Array.from(polygon.flatMap(([ax, ay], i) => {
    const [bx, by] = polygon[(i + 1) % polygon.length];
    return [ax, ay, bx - ax, by - ay];
  }));
}

// Inside every convex polygon, whichever way round they go.
function inside(shapes, x, y) {
  for (const edges of shapes) {
    let positive = false;
    let negative = false;
    for (let i = 0; i < edges.length; i += 4) {
      const side = edges[i + 2] * (y - edges[i + 1]) - edges[i + 3] * (x - edges[i]);
      if (side > 0) positive = true;
      if (side < 0) negative = true;
    }
    if (positive && negative) return false;
  }
  return true;
}

// How much of the pixel at (x, y), cut through by an edge, is inside, 0..1.
function coverage(shapes, x, y) {
  let hits = 0;
  for (let i = 0; i < EDGE_SAMPLES; i += 1) {
    for (let j = 0; j < EDGE_SAMPLES; j += 1) {
      if (inside(shapes, x + (i + 0.5) / EDGE_SAMPLES, y + (j + 0.5) / EDGE_SAMPLES)) hits += 1;
    }
  }
  return hits / EDGE_SAMPLES ** 2;
}

function parseHex(color) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) throw new Error(`softCanvas: only #rrggbb, not ${color}`);
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(255);
}

class SoftContext {
  constructor(canvas) {
    this.canvas = canvas;
    this.stack = [];
    this.path = [];
    Object.assign(this, {
      matrix: IDENTITY, clips: [], fillStyle: "#000000", globalAlpha: 1, globalCompositeOperation: "source-over",
      imageSmoothingEnabled: true, imageSmoothingQuality: "low",
    });
  }

  save() {
    const { matrix, clips, fillStyle, globalAlpha, globalCompositeOperation, imageSmoothingEnabled, imageSmoothingQuality } = this;
    this.stack.push({ matrix, clips, fillStyle, globalAlpha, globalCompositeOperation, imageSmoothingEnabled, imageSmoothingQuality });
  }

  restore() {
    Object.assign(this, this.stack.pop());
  }

  setTransform(a, b, c, d, e, f) {
    this.matrix = [a, b, c, d, e, f];
  }

  translate(x, y) {
    this.matrix = concat(this.matrix, [1, 0, 0, 1, x, y]);
  }

  rotate(radians) {
    const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
    this.matrix = concat(this.matrix, [cos, sin, -sin, cos, 0, 0]);
  }

  beginPath() {
    this.path = [];
  }

  rect(x, y, w, h) {
    this.path.push(quad(this.matrix, x, y, w, h));
  }

  clip() {
    if (this.path.length !== 1) throw new Error("softCanvas: a clip of one rectangle only");
    this.clips = [...this.clips, this.path[0]];
  }

  fillRect(x, y, w, h) {
    const color = parseHex(this.fillStyle);
    this.paint(quad(this.matrix, x, y, w, h), () => color);
  }

  clearRect(x, y, width, height) {
    const { matrix, clips, canvas } = this;
    if (matrix.some((v, i) => v !== IDENTITY[i]) || clips.length || x || y || width !== canvas.width || height !== canvas.height) {
      throw new Error("softCanvas: a whole canvas cleared only");
    }
    canvas.pixels.fill(0);
  }

  // (image, dx, dy), (image, dx, dy, dw, dh), or with a part of the image first.
  drawImage(image, ...rest) {
    const part = rest.length === 8 ? rest.splice(0, 4) : [0, 0, image.width, image.height];
    const [sx, sy, sw, sh] = part;
    const [dx, dy, dw = sw, dh = sh] = rest;
    const kx = dw / sw;
    const ky = dh / sh;
    const m = concat(this.matrix, [kx, 0, 0, ky, dx - sx * kx, dy - sy * ky]);
    const back = inverse(m);
    this.paint(quad(m, ...part), (x, y) => image.sample(...map(back, x, y)));
  }

  // `colorAt` is asked about the middle of each pixel the polygon touches.
  paint(polygon, colorAt) {
    const { width, height, pixels } = this.canvas;
    const polygons = [polygon, ...this.clips];
    const from = (axis) => Math.max(0, ...polygons.map((p) => Math.floor(Math.min(...p.map((point) => point[axis])))));
    const to = (axis, limit) => Math.min(limit, ...polygons.map((p) => Math.ceil(Math.max(...p.map((point) => point[axis])))));
    const [x0, y0, x1, y1] = [from(0), from(1), to(0, width), to(1, height)];
    const shapes = polygons.map(edgesOf);
    // Which corners of the row's pixels are inside, along its top and its bottom.
    const cornersAt = (y, row) => {
      for (let x = x0; x <= x1; x += 1) row[x - x0] = inside(shapes, x, y) ? 1 : 0;
      return row;
    };
    let above = new Uint8Array(Math.max(x1 - x0 + 1, 0));
    let below = cornersAt(y0, new Uint8Array(above.length));
    for (let y = y0; y < y1; y += 1) {
      [above, below] = [below, above];
      cornersAt(y + 1, below);
      for (let x = x0; x < x1; x += 1) {
        const i0 = x - x0;
        const whole = above[i0] && above[i0 + 1] && below[i0] && below[i0 + 1];
        const share = whole ? 1 : coverage(shapes, x, y);
        if (!share) continue;
        const color = colorAt(x + 0.5, y + 0.5);
        const i = (y * width + x) * 4;
        const alpha = (color[3] / 255) * share * this.globalAlpha;
        const under = pixels[i + 3] / 255;
        if (this.globalCompositeOperation === "destination-out") {
          pixels[i + 3] = under * (1 - alpha) * 255;
        } else if (this.globalCompositeOperation === "source-over") {
          const out = alpha + under * (1 - alpha);
          for (let k = 0; out && k < 3; k += 1) pixels[i + k] = (color[k] * alpha + pixels[i + k] * under * (1 - alpha)) / out;
          pixels[i + 3] = out * 255;
        } else {
          throw new Error(`softCanvas: no ${this.globalCompositeOperation}`);
        }
      }
    }
  }

  createImageData(width, height) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }

  getImageData(x, y, width, height) {
    const out = this.createImageData(width, height);
    for (let row = 0; row < height; row += 1) {
      const at = ((y + row) * this.canvas.width + x) * 4;
      out.data.set(this.canvas.pixels.subarray(at, at + width * 4), row * width * 4);
    }
    return out;
  }

  putImageData(image, x, y) {
    if (x || y || image.width !== this.canvas.width) throw new Error("softCanvas: a whole canvas of pixels only");
    this.canvas.pixels.set(image.data);
  }
}

export class SoftCanvas {
  #size = { width: 0, height: 0 };
  #context = null;

  constructor(width = 0, height = 0) {
    this.resize({ width, height });
  }

  resize(size) {
    this.#size = { ...this.#size, ...size };
    this.pixels = new Uint8ClampedArray(this.#size.width * this.#size.height * 4);
    this.#context = null;
  }

  get width() { return this.#size.width; }
  set width(width) { this.resize({ width }); }

  get height() { return this.#size.height; }
  set height(height) { this.resize({ height }); }

  getContext(kind, options) {
    this.options ??= options;
    this.#context ??= new SoftContext(this);
    return this.#context;
  }

  at(x, y) {
    const i = (y * this.width + x) * 4;
    return [...this.pixels.subarray(i, i + 4)];
  }

  sample(u, v) {
    const { pixels } = this;
    const { width, height } = this.#size;
    const x = Math.min(Math.max(u - 0.5, 0), width - 1);
    const y = Math.min(Math.max(v - 0.5, 0), height - 1);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const right = (Math.min(x0 + 1, width - 1) - x0) * 4;
    const topLeft = (y0 * width + x0) * 4;
    const bottomLeft = topLeft + (Math.min(y0 + 1, height - 1) - y0) * width * 4;
    const fx = x - x0;
    const fy = y - y0;
    const out = [0, 0, 0, 0];
    for (let k = 0; k < 4; k += 1) {
      const top = pixels[topLeft + k] * (1 - fx) + pixels[topLeft + right + k] * fx;
      const bottom = pixels[bottomLeft + k] * (1 - fx) + pixels[bottomLeft + right + k] * fx;
      out[k] = top * (1 - fy) + bottom * fy;
    }
    return out;
  }
}

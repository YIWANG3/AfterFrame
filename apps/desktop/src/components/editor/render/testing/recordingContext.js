// Canvases that draw nothing and write down everything they are told, in
// order, one log for all of them: vitest has no canvas, so a drawing function
// is checked by the calls it makes. Only tests import this.

const METHODS = new Set([
  "save", "restore", "translate", "rotate", "scale", "setTransform", "beginPath", "rect", "roundRect",
  "moveTo", "lineTo", "arcTo", "ellipse", "closePath",
  "clip", "fill", "stroke", "fillRect", "clearRect", "drawImage", "putImageData", "fillText", "strokeText",
]);
// What a context has before anything is set on it, as Chromium's: code asks
// whether there is one ("letterSpacing" in ctx, "textRendering" in ctx) and reads
// a value before it sets its own (drawPressed's globalAlpha).
const DEFAULTS = { globalAlpha: 1, letterSpacing: "0px", font: "10px sans-serif", textRendering: "auto" };

/** A fresh log and what writes to it: a `document` to stub the global with,
 *  and named pictures to draw from. Canvases are named c0, c1, … as they are
 *  made, and a log entry names the pictures and gradients it uses:
 *  ["c1", "width", 300], ["c1.ctx", "fillStyle", "#000"],
 *  ["c1.ctx", "drawImage", "photo", 0, 0, …]. */
export function recorder() {
  const log = [];
  const names = new Map();
  const sizes = new Map();
  let canvases = 0, gradients = 0;
  const value = (v) => names.get(v) ?? (v && typeof v === "object" ? JSON.stringify(v) : v);
  const named = (name, object) => {
    names.set(object, name);
    return object;
  };

  function context(name, canvas, options) {
    const state = { ...DEFAULTS, canvas };
    const record = (method) => (...args) => {
      log.push([name, method, ...args.map(value)]);
    };
    const returning = {
      createLinearGradient(...args) {
        const id = `g${gradients++}`;
        log.push([name, "createLinearGradient", id, ...args]);
        return named(id, { addColorStop: (...stop) => { log.push([id, "addColorStop", ...stop]); } });
      },
      // The same numbers for the same rect: enough for what reads them to
      // come out the same.
      getImageData(x, y, w, h) {
        log.push([name, "getImageData", x, y, w, h]);
        return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i * 37 + (i >> 5) * 11 + w) % 256) };
      },
      createImageData(w, h) {
        log.push([name, "createImageData", w, h]);
        return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      },
      // Not worked out: what is drawn moved is drawn on a group's canvas alone.
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      getContextAttributes: () => ({ willReadFrequently: !!options?.willReadFrequently }),
      isContextLost: () => false,
      // A text is as wide as its characters: 0.55 em each, at the font's px. The
      // font's box, whatever the text: 0.92 em above the baseline, 0.24 below.
      measureText(text) {
        const px = Number(/([\d.e+-]+)px/.exec(state.font)?.[1] ?? 10);
        return { width: [...String(text)].length * px * 0.55, fontBoundingBoxAscent: px * 0.92, fontBoundingBoxDescent: px * 0.24 };
      },
    };
    return new Proxy({}, {
      get(_, key) {
        if (key in state) return state[key];
        if (key in returning) return returning[key];
        if (METHODS.has(key)) return record(key);
        throw new Error(`recordingContext has no ${String(key)}`);
      },
      has: (_, key) => key in state || key in returning || METHODS.has(key),
      set(_, key, v) {
        state[key] = v;
        log.push([name, key, value(v)]);
        return true;
      },
    });
  }

  function createElement(tag) {
    if (tag !== "canvas") throw new Error(`recordingContext makes canvases, not a ${tag}`);
    const name = `c${canvases++}`;
    const size = { width: 300, height: 150 };
    let ctx = null;
    const canvas = {
      getContext(type, options) {
        log.push([name, "getContext", type, value(options) ?? null]);
        ctx ||= named(`${name}.ctx`, context(`${name}.ctx`, canvas, options));
        return ctx;
      },
    };
    for (const side of ["width", "height"]) {
      Object.defineProperty(canvas, side, {
        get: () => size[side],
        set(v) {
          size[side] = v;
          log.push([name, side, v]);
        },
      });
    }
    sizes.set(name, size);
    return named(name, canvas);
  }

  return {
    log,
    document: { createElement },
    /** A loaded image (an <img>, as these files read one): complete, and
     *  decoded at once when asked. */
    picture(name, width, height) {
      sizes.set(name, { width, height });
      return named(name, { width, height, naturalWidth: width, naturalHeight: height, complete: true, decode: async () => {} });
    },
    nameOf: (object) => names.get(object),
    /** The log with every drawImage in its nine-argument form: drawing p at
     *  (x, y, w, h) is cutting (0, 0, p's width, p's height) out of it. */
    inFull: () => log.map((entry) => {
      const [on, method, source, ...at] = entry;
      if (method !== "drawImage" || at.length !== 4) return entry;
      const { width, height } = sizes.get(source);
      return [on, method, source, 0, 0, width, height, ...at];
    }),
  };
}

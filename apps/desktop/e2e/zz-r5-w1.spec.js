// R5's C0 probe W1, whole: the page's text against a canvas's drawn the way R5's B draws it
// (geometricPrecision), for the ink (light on dark and dark on light) and, line by line, the
// vertical place under three rules for the baseline:
//   device: the font measured at its device size (px × dpr), half the leading floored in
//     device px: y = round(top + k·L + floor((L − (A + D)) / 2) + A), A and D the canvas's
//     fontBoundingBoxAscent/Descent at that size, L the line height in device px; what DL
//     does in its own px, where its target's px are the device's
//   deviceLU: the same with L floored to 1/64 px first (a LayoutUnit)
//   css: C0's first probe's: measured at the css size, half the leading floored in css px,
//     all times dpr
// Seven fonts (the text panel's six and Outfit), sizes 11 to 117 css px, line heights 1.0,
// 1.2 and 1.45, three lines each. Not committed (plans.local/r5/probes/w1/ keeps a copy):
// for Windows (afterframe-win, or a draft PR's CI as R5's plan's 乙8 says) as it is.
// Copied into apps/desktop/e2e/ as zz-r5-w1.spec.js to run, then removed (README.md here).
// Numbers to stdout as `[w1] key: json`; a summary per rule at the end.
const { test } = require("@playwright/test");
const sharp = require("sharp");
const { launchApp, closeApp } = require("./helpers/app");

sharp.cache(false);
let ctx;
const out = (key, value) => console.log(`[w1] ${key}: ${JSON.stringify(value)}`);
const r = (v, d = 3) => (v == null ? v : Math.round(v * 10 ** d) / 10 ** d);

test.beforeAll(async () => {
  test.setTimeout(120_000);
  ctx = await launchApp({ testName: "r5-c0-w1" });
  out("page", await ctx.window.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })));
  out("gpu", (await ctx.app.evaluate(({ app }) => app.getGPUFeatureStatus())).gpu_compositing);
  out("platform", process.platform);
});
test.afterAll(async () => { await closeApp(ctx?.app, ctx?.userDataDir); });

async function capture(rect) {
  const bw = await ctx.app.browserWindow(ctx.window);
  const url = await bw.evaluate(async (w, rc) => (await w.webContents.capturePage(rc)).toDataURL(), rect);
  const { data, info } = await sharp(Buffer.from(url.split(",")[1], "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}
// Ink against `bg`: per row, and in all.
function rowsOf(raw, bg, fg) {
  const range = Math.abs(fg - bg);
  const rows = new Array(raw.height).fill(0);
  let sum = 0;
  for (let y = 0; y < raw.height; y++) for (let x = 0; x < raw.width; x++) {
    const i = (y * raw.width + x) * 4;
    const v = Math.max(Math.abs(raw.data[i] - bg), Math.abs(raw.data[i + 1] - bg), Math.abs(raw.data[i + 2] - bg));
    if (v <= 6) continue;
    rows[y] += v / range;
    sum += v / range;
  }
  return { rows, sum };
}
// The whole-row shift (−4..4) of `b` that lies best on `a` within rows [from, to).
function shiftIn(a, b, from, to) {
  let best = 0, bestErr = Infinity;
  for (let s = -4; s <= 4; s++) {
    let err = 0;
    for (let y = Math.max(0, from); y < Math.min(a.length, to); y++) err += Math.abs(a[y] - (b[y + s] ?? 0));
    if (err < bestErr - 1e-9) { bestErr = err; best = s; }
  }
  return best;
}

const FAMILIES = ["Plus Jakarta Sans", "Inter", "Noto Sans SC", "Playfair Display", "Space Mono", "Caveat", "Outfit"];
const SIZES = [11, 14, 17, 23, 37, 56, 74, 117];
const HEIGHTS = [1.0, 1.2, 1.45];
// Short lines: 117 px of them fits CI's 1024 css px window.
const LINES = { "Noto Sans SC": ["中文 Hamburg", "Agfx 中文", "排版 Lines"], default: ["Hamburg AV", "Agfx jumpy", "Lines 26"] };
const SCHEMES = { "light-on-dark": [32, 255], "dark-on-light": [240, 17] };
const RULES = ["device", "deviceLU", "css"];

// One thing at a time at the same place (top left 30.3, 20.6 css px, at whole device px): the
// page's lines ("page"), or a canvas drawing them by `rule`. Returns where, in css px.
function place({ what, family, px, lh, lines, bg, fg }) {
  const dpr = devicePixelRatio;
  const host = document.getElementById("w1-host");
  host.replaceChildren();
  host.style.background = `rgb(${bg},${bg},${bg})`;
  const whole = (v) => Math.round(v * dpr) / dpr;
  const x = whole(30.3), top = whole(20.6);
  const dom = document.createElement("div");
  dom.style.cssText = `position:absolute;left:${x}px;top:${top}px;font:400 ${px}px "${family}";line-height:${lh};white-space:pre;color:rgb(${fg},${fg},${fg});`;
  dom.textContent = lines.join("\n");
  host.append(dom);
  const box = dom.getBoundingClientRect();
  const out = { x, top, w: Math.min(Math.ceil(box.width + 22), Math.floor(innerWidth - x)), h: Math.min(Math.ceil(box.height), Math.floor(innerHeight - top)) };
  if (what === "page") return out;
  dom.remove();
  const cw = Math.ceil(box.width + 20), ch = Math.ceil(box.height);
  const c = document.createElement("canvas");
  c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr);
  c.style.cssText = `position:absolute;left:${x - 10}px;top:${top}px;width:${cw}px;height:${ch}px;`;
  const g = c.getContext("2d");
  g.fillStyle = `rgb(${fg},${fg},${fg})`;
  g.textBaseline = "alphabetic";
  let A, D, ys;
  if (what === "css") {
    g.font = `400 ${px}px "${family}"`;
    const m = g.measureText("Hg");
    A = m.fontBoundingBoxAscent; D = m.fontBoundingBoxDescent;
    const L = px * lh;
    const half = Math.floor((L - (A + D)) / 2);
    ys = lines.map((_, k) => (k * L + half + A) * dpr);
  } else {
    g.font = `400 ${px * dpr}px "${family}"`;
    const m = g.measureText("Hg");
    A = m.fontBoundingBoxAscent; D = m.fontBoundingBoxDescent;
    let L = px * lh * dpr;
    if (what === "deviceLU") L = Math.floor(L * 64) / 64;
    const half = Math.floor((L - (A + D)) / 2);
    ys = lines.map((_, k) => Math.round(k * L + half + A));
  }
  g.font = `400 ${px * dpr}px "${family}"`;
  g.textRendering = "geometricPrecision";
  lines.forEach((line, k) => g.fillText(line, 10 * dpr, ys[k]));
  host.append(c);
  return { ...out, A, D };
}

test("W1: ink and vertical place, page against canvas (B), line by line", async () => {
  test.setTimeout(1_800_000); // CI's Windows runner: about five times this Mac's 1.2 to 1.5 min
  const dpr = await ctx.window.evaluate(() => devicePixelRatio);
  await ctx.window.evaluate(async (fams) => {
    const host = document.createElement("div");
    host.id = "w1-host";
    host.style.cssText = "position:fixed;inset:0;z-index:2147483647;";
    document.body.append(host);
    for (const f of fams) await document.fonts.load(`400 37px "${f}"`, "Hamburg 中文");
    await document.fonts.ready;
  }, FAMILIES);
  const tally = Object.fromEntries(RULES.map((rule) => [rule, { lines: 0, off: 0, offBy: {} }]));
  const inks = [];
  for (const [scheme, [bg, fg]] of Object.entries(SCHEMES)) for (const family of FAMILIES) for (const size of SIZES) for (const lh of HEIGHTS) {
    const lines = LINES[family] ?? LINES.default;
    const frame = () => ctx.window.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    // Captured until two in a row are the same: a large size's first frame can come late,
    // and capturePage then gives the one before (seen at 117 px: the last block's ink).
    const shot = async (what) => {
      const at = await ctx.window.evaluate(place, { what, family, px: size, lh, lines, bg, fg });
      const rect = { x: Math.floor(at.x - 10), y: at.top, width: at.w, height: at.h };
      await frame();
      let rows = rowsOf(await capture(rect), bg, fg);
      for (let i = 0; i < 6; i++) {
        await frame();
        const again = rowsOf(await capture(rect), bg, fg);
        const same = again.rows.every((v, y) => Math.abs(v - rows.rows[y]) < 1e-6);
        rows = again;
        if (same) break;
        if (i === 5) out("unsteady", { what, family, size, lh });
      }
      return { at, rows };
    };
    const page = (await shot("page")).rows;
    const lineBoxes = lines.map((_, k) => [k * size * lh * dpr, (k + 1) * size * lh * dpr]);
    const per = {};
    const metrics = {};
    for (const rule of RULES) {
      const { at, rows: drawn } = await shot(rule);
      metrics[rule] = { A: at.A, D: at.D };
      const shifts = lineBoxes.map(([a, b]) => shiftIn(page.rows, drawn.rows, Math.round(a), Math.round(b)));
      per[rule] = { shifts, ink: r(drawn.sum / page.sum) };
      const t = tally[rule];
      for (const sft of shifts) {
        t.lines += 1;
        if (sft !== 0) { t.off += 1; t.offBy[sft] = (t.offBy[sft] ?? 0) + 1; }
      }
    }
    inks.push({ scheme, family, size, lh, ink: per.device.ink });
    out(`${scheme} ${family} ${size}px lh ${lh}`, { dpr, A: r(metrics.device.A), D: r(metrics.device.D), Acss: r(metrics.css.A), ...Object.fromEntries(RULES.map((rule) => [rule, per[rule]])) });
  }
  await ctx.window.evaluate(() => document.getElementById("w1-host").remove());
  const range = (scheme) => { const v = inks.filter((i) => i.scheme === scheme).map((i) => i.ink); return [Math.min(...v), Math.max(...v)]; };
  out("summary vertical (lines off by whole device px)", tally);
  out("summary ink (canvas over page, geometricPrecision, device rule)", { "light-on-dark": range("light-on-dark"), "dark-on-light": range("dark-on-light"), dpr });
});

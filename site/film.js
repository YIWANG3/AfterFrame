// The scroll film. state(U, L) says what is on the stage when the page has
// scrolled U screens into it: no DOM, no time, no randomness, so it runs
// backwards as well as forwards and a reload lands on the same picture. Only
// the stars, the lens list, the caption and the panel's page switch by
// themselves, with CSS transitions, when U crosses their moment.
//
// ?at=3.2 draws that one moment and stops.
//
// Both home pages run it: the words are the page's (<html lang>), and the few
// the film writes itself are in TEXT, as the app says them in each language.

const zh = typeof document === 'undefined' || document.documentElement.lang.startsWith('zh');
const TEXT = zh ? {
  items: (n) => `${n} 张`, photos: (n) => `${n} 张`, found: (n) => `找到 ${n} 张`, add: (n) => `加入 ${n} 张`, clear: (n) => `清除 ${n}`,
  cut: (n) => `导出 ${n} 张`,
  lens: '镜头', name: '林夏', untitled: '未命名', picks: '客户精选',
  listHint: '粘贴一组编号或文件名\n1723、1746 1754', list: '要这几张：0695、2675，4039 还有 7305',
  say: '日落时的海边', months: Array.from({ length: 12 }, (_, i) => `${i + 1}月`),
  ask: '把起雾的照片挑出来，放进一个新合集，然后在 AfterFrame 里给我看',
} : {
  items: (n) => `${n} ${n === 1 ? 'item' : 'items'}`, photos: (n) => `${n} ${n === 1 ? 'photo' : 'photos'}`,
  found: (n) => `${n} ${n === 1 ? 'photo' : 'photos'} found`, add: (n) => `Add ${n} ${n === 1 ? 'Photo' : 'Photos'}`, clear: (n) => `Clear ${n}`,
  cut: (n) => `Export ${n} panels`,
  lens: 'Lens', name: 'Lin Xia', untitled: 'Untitled', picks: 'Client picks',
  listHint: 'Paste a list of numbers or file names\n1723, 1746 1754', list: 'These please: 0695, 2675, 4039 and 7305',
  say: 'the sea at sunset', months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ask: 'Pick out the foggy photos, put them in a new collection, and show them in AfterFrame',
};
const SAY = [...TEXT.say], FIND_ASK = [...TEXT.ask], ASK = FIND_ASK.length;
// LENS_X: the lens chip's left edge, in the window's pixels, once the filter
// row has been scrolled. LOW: below this width the captions stand above the
// site's links (film.css has the same numbers); English takes more room.
const LENS_X = zh ? 468.5 : 416, LOW = zh ? 1240 : 1400;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (v, a, b) => clamp((v - a) / (b - a));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const smoother = (t) => t * t * t * (t * (6 * t - 15) + 10); // at rest at both ends
const out3 = (t) => 1 - (1 - t) ** 3;
// A box with continuous corners: each one the superellipse |x|⁴ + |y|⁴ = 1,
// as one cubic. `r` is the radius of the round corner it looks as big as.
const squircle = (x0, y0, x1, y1, r) => {
  const R = Math.min(r * 1.84, (x1 - x0) / 2, (y1 - y0) / 2), q = R * .09, f = (v) => Math.round(v * 100) / 100;
  if (R < .5) return `inset(${f(y0)}px 0 0 ${f(x0)}px)`;
  const p = (...v) => v.map(f).join(' ');
  return `path("M${p(x0 + R, y0)}L${p(x1 - R, y0)}C${p(x1 - q, y0, x1, y0 + q, x1, y0 + R)}L${p(x1, y1 - R)}C${p(x1, y1 - q, x1 - q, y1, x1 - R, y1)}L${p(x0 + R, y1)}C${p(x0 + q, y1, x0, y1 - q, x0, y1 - R)}L${p(x0, y0 + R)}C${p(x0, y0 + q, x0 + q, y0, x0 + R, y0)}Z")`;
};
const rectMix = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });

// The film's own time, U. The page scrolls PACE screens for one of it.
export const END = 28.02;
const PACE = .9;
const T = {
  headOut: [.05, .28],
  back: [.04, 1.16], fold: [.28, .92], spread: [.86, 1.2], gone: [.82, 1.02], pullBack: [.24, 1.34], settled: [1.28, 1.34],
  plate: [.9, 1.08], side: [1.06, 1.22], tool: [1.04, 1.2], insp: [1.06, 1.22], names: [1.12, 1.3],
  rest1: [1.36, 1.72],
  push: [1.72, 2.02], bar: [1.78, 2], stars: 2.24,
  leave1: [2.28, 2.54], close1: [2.4, 2.76], rows: [2.54, 2.9], barScroll: [2.56, 2.8],
  popOpen: 2.8, pick: 2.94, leave2: [2.98, 3.2], close2: [3.08, 3.4], dive: [3.12, 3.46], popShut: 3.1,
  rest2: [3.46, 3.6],
  grow: [3.58, 4.3], black: [4.08, 4.27], rail: [4.2, 4.38], rest3: [4.36, 4.58],
  solo: [4.56, 4.96], winOut: [4.52, 4.74], card: [4.74, 4.96],
  wordIn: [4.88, 5.1], tilt: [5.04, 5.38], sep: [5.08, 5.4],
  through: [5.36, 5.9], shut: [5.86, 6.2],
  frame: [6.28, 6.54], cardOut: [6.72, 6.82], centre: [6.72, 6.93], frameOff: [10.96, 10.97],
};
// After the first frame, five more go by: their shapes, and when each comes.
const FRAMES = [1.1287, 0.9244, 1.127, 0.8, 1.1442];
const FRAME_AT = (k) => 7.04 + 0.46 * k;
const P = {
  pan1: 9.38, hand: [9.78], type: [9.88, 10.02], gen: 10.04, result: 10.14, write: [10.14, 10.64], handOut: 10.76,
  rep: [11.14], repPick: 11.34, repGo: 11.39, wipe: [11.44, 11.88], repOut: 11.96,
lut: 11.98, luts: [12.46, 12.66, 12.86], lutOut: 13.06, cut: 13.12, three: [13.36, 13.58], part: [13.76, 14.12], swipe: [14.04, 14.36],
    gather: 14.42, lay: 14.94, layPick: 15.06, morph: 15.08, layOut: 15.56,
  stack: 15.62, side: 15.88, drag: 16.1, over: 16.38, drop: 16.5, counted: 16.6, sideOut: 16.78,
  tags: 16.7, chips: 17.16, groups: 17.2, sort: 17.38, tagsOut: 18.14,
  people: 18.28, ring: 18.76, lift: 18.94, merge: 19.42, name: 19.74, typeName: [19.82, 19.92], named: 19.98, peopleOut: 20.28,
  map: 20.38, near: [21.16, 21.7], wall: 22.06, far: [22.6, 23.26], back: [23.64, 24.12],
  say: 23.9, sayType: [24.14, 24.34], sayDim: 24.4, sayHit: 24.45, sayOut: 25.16,
  grid: 25.36, dlg: 25.5, paste: 25.7, found1: [25.74, 25.86], dim: 25.88, found: 26.02, dlgOut: 26.5,
  term: 26.64, ask: [26.76, 26.94], lines: [26.94, 27.22], asked: 27.02, termOut: 27.46,
  end: 27.44, words: [27.78, 27.96],
};
// Between two captions there is always one on the way.
const CAPS = [[.96, 1.74], [1.74, 3.74], [3.74, 4.6], [4.6, 6.26], [6.26, 7.04], [7.04, 9.46], [9.46, 10.92], [10.92, 12.08], [12.08, 13.12], [13.12, 14.48], [14.48, 15.66], [15.66, 16.86], [16.86, 18.32], [18.32, 20.34], [20.34, 22.12], [22.12, 23.82], [23.82, 25.32], [25.32, 26.56], [26.56, 27.48]];

// ── the library window, 1120 × 700 ──
const GAL = { x: 208, y: 8 }, COL = 163.25, ROW = 167.44, TW = 151.25, TH = 113.44;
const HERO_AR = 2000 / 1313;
const ORDER = ['14', '13', '12', '11', '10', '09', '08', '07', '06', '05', '04', '03', '02', '01'];
const KEEP1 = ['11', '10', '09', '08', '07', '06', '05', '02']; // four stars and up
const KEEP2 = ['11', '10', '05']; // … shot with the RF24-70mm
const RATE = [['14', '13', '12', '04', '03', '01'], ['09', '08', '07', '06', '02']];
const slot = (i, top, cols = 4) => ({ x: GAL.x + 8 + (i % cols) * COL, y: GAL.y + top + Math.floor(i / cols) * ROW, w: TW, h: TH });
const LIGHTBOX = { x: 0, y: 61.25, w: 880, h: 577.5 };

// The photo that fills the screen to start with, and the shapes of the ones
// round the window's own, in the order of their sheets, the nearest first.
const FIRST = '07', FIRST_AR = 2400 / 1641, NEAR = 12;
const SPARE = [1.27, 2.71, 1.49, 1.5, 1.49, 1.33, 1.33, 1.33, 1.52, 1.29, 1.51, 1.78, 1.5, 1.33, 1.5, 1.33, 1.3, 1.5, 1.5, 1.33, 1.5, 1.51, 1.73, 1.5, 1.33, 1.49, 1.5, 1.16, 1.29, 1.5, 2.71, .99, .74, 1.28, 1.33, 2.71, 1.5, 1.48, 1.57, 1.46, 2.71, 1.5, 1.81];

const PEOPLE = ['breeze', 'suit', 'fan', 'shade'];
const COVER_N = { breeze: 1, suit: 1, fan: 1, shade: 1 };
// Where the face is on each portrait: middle and width, in fractions.
const FACES = {
  "breeze-0": [0.4855, 0.4295, 0.8415],
  "breeze-1": [0.492, 0.4306, 0.9248],
  "breeze-2": [0.4915, 0.4303, 0.8251],
  "breeze-3": [0.4895, 0.4296, 0.8925],
  "suit-0": [0.4975, 0.2705, 0.3723],
  "suit-1": [0.5035, 0.2603, 0.4412],
  "suit-2": [0.4845, 0.2503, 0.3929],
  "suit-3": [0.4755, 0.2699, 0.4233],
  "fan-0": [0.528, 0.36, 0.3778],
  "fan-1": [0.521, 0.3598, 0.4148],
  "fan-2": [0.5315, 0.3594, 0.4063],
  "fan-3": [0.5275, 0.3594, 0.4335],
  "shade-0": [0.5385, 0.3395, 0.4063],
  "shade-1": [0.4755, 0.3406, 0.4505],
  "shade-2": [0.48, 0.3405, 0.442],
  "shade-3": [0.5435, 0.3403, 0.4684],
};
const PPL_SCATTER = {
  'breeze-1': [.135, .222, .1], 'suit-0': [.318, .25, .108], 'fan-2': [.502, .218, .1], 'shade-1': [.684, .247, .11], 'suit-3': [.868, .225, .1],
  'fan-0': [.062, .512, .102], 'shade-0': [.232, .515, .106], 'suit-1': [.41, .488, .1], 'breeze-0': [.592, .51, .098], 'fan-3': [.768, .5, .106], 'shade-3': [.94, .5, .1],
  'suit-2': [.142, .772, .1], 'breeze-2': [.322, .768, .098], 'shade-2': [.505, .758, .106], 'fan-1': [.685, .772, .104], 'breeze-3': [.862, .765, .1],
};
const PPL_SCATTER_PHONE = {
  'breeze-1': [.14, .18, .21], 'suit-0': [.385, .168, .215], 'fan-2': [.625, .185, .21], 'shade-1': [.865, .17, .215],
  'fan-0': [.13, .365, .215], 'shade-0': [.375, .35, .21], 'breeze-0': [.62, .37, .21], 'suit-1': [.865, .353, .21],
  'suit-2': [.14, .55, .21], 'breeze-2': [.385, .535, .21], 'shade-2': [.63, .555, .215], 'fan-1': [.868, .538, .21],
  'shade-3': [.13, .735, .21], 'fan-3': [.38, .72, .215], 'suit-3': [.625, .74, .21], 'breeze-3': [.868, .723, .21],
};
const END_PILE = {
  '05': [.5, .79, .2, 0], '10': [.205, .27, .155, 0], '07': [.775, .7, .145, 0], '11': [.8, .29, .14, 0], '09': [.235, .68, .13, 0],
  '13': [.0, .87, .31, 1], '12': [.625, .14, .1, .5], '02': [.905, .5, .105, .5],
  '08': [.985, .9, .27, 1], '06': [.345, .83, .07, 1], '01': [.66, .86, .07, 1],
  '14': [1.0, .13, .28, 1], '04': [.375, .155, .1, .5], '03': [.5, .09, .055, 1],
};
const END_PILE_PHONE = {
  '05': [.5, .745, .42, 0], '10': [.2, .2, .28, 0], '07': [.8, .86, .26, 0], '11': [.76, .215, .25, 0], '09': [.2, .86, .24, 0],
  '13': [.0, .985, .5, 1], '12': [.49, .3, .18, .5], '02': [.87, .345, .2, .5],
  '08': [1.02, .985, .46, 1], '06': [.12, .69, .13, 1], '01': [.9, .68, .13, 1],
  '14': [1.0, .04, .5, 1], '04': [.46, .115, .2, .5], '03': [.74, .1, .11, 1],
};

// ── the map, the year, the words ──
// Where each photo was taken, no closer than its town (the forest, 02, doesn't
// say), and where its card stands off that once the map has gone in, in cards.
const SPOTS = {
  '07': [-122.6, 37.95, -1.5, -.72], '04': [-122.4, 37.8, -.36, -1.22], '01': [-121.7, 37.75, .82, -.86], '12': [-122.5, 37.78, -2.08, .5],
  '03': [-122.4, 37.2, -1.1, 1.12], '10': [-121.8, 36.3, -.4, 1.5], '11': [-117.25, 32.87, -1.12, 0],
  '09': [-74, 40.7], '06': [-74, 40.7], '08': [-74, 40.7], '05': [7.7, 46], '14': [114.2, 22.3], '13': [139.7, 35.7],
};
// The places on the world: which photos, the first on top, and on a phone
// whether the card is over (-1) or under its place.
const PLACES = {
  ca: { at: [-121.2, 36.6], ids: ['07', '03', '10', '12', '11', '04', '01'], up: -1 }, ny: { at: [-74, 40.7], ids: ['08', '06', '09'], up: 1 },
  ch: { at: [7.7, 46], ids: ['05'], up: -1 }, hk: { at: [114.2, 22.3], ids: ['14'], up: 1 }, jp: { at: [139.7, 35.7], ids: ['13'], up: -1 },
};
const TOWNS = { sf: [-122.4, 37.8], bs: [-121.8, 36.3], sd: [-117.25, 32.87] };
const placeOf = (id) => Object.keys(PLACES).find((k) => PLACES[k].ids.includes(id));
// Web Mercator, in degrees of longitude at the equator.
const merc = ([lon, lat]) => [lon, -Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * 180 / Math.PI];
// The fourteen in the year's middle, and how full each month is.
const BLOCK = ['04', '07', '12', '10', '11', '03', '05', '06', '09', '08', '13', '14', '02', '01'];
const MONTHS = [.62, .5, .78, .92, 1, .88, .94, 1, .8, .96, .66, .48];
const SAID = ['11', '12', '03']; // the sea at sunset

function yearOf(L, area) {
  const { wide, W, pad, ru } = L, per = wide ? 1 : 2, rows = 12 * per, label = wide ? 56 : 32;
  const p = area.h / rows, cols = Math.max(8, Math.floor((W - 2 * pad - label) / p)), gap = Math.max(1, p * .045);
  const [bc, br] = wide ? [5, 3] : [3, 5], c0 = Math.min(Math.round((cols - bc) / 2) - (wide ? 1 : 0), cols - bc), r0 = wide ? 5 : 10;
  const x = (W - cols * p - label) / 2 + label, y = area.y;
  const bp = Math.min((W - 2 * pad) / bc, area.h / br), bx = (W - bc * bp) / 2, by = area.y + (area.h - br * bp) / 2;
  return { per, rows, cols, p, gap, label, x, y, bc, br, c0, r0, big: { p: bp, x: bx, y: by }, h: area.h, w: cols * p, ru };
}
// How far out the year is, t from the fourteen by themselves (0) to all of it.
const yearAt = (Y, t) => {
  const s0 = Y.big.p / Y.p, s = s0 ** (1 - t), u = Math.abs(s0 - 1) < 1e-6 ? t : (s - s0) / (1 - s0);
  return { s, x: lerp(Y.big.x, Y.x + Y.c0 * Y.p, u), y: lerp(Y.big.y, Y.y + Y.r0 * Y.p, u) };
};
const mapAt = (M, t) => camMix(M.world, M.near, t);
function mapOf({ W, H, wide, top, foot, pad }) {
  const ah = H - top - foot, cy = top + ah / 2, a = merc([-140, 68]), b = merc([158, -38]);
  const s = Math.min(W / (b[0] - a[0]), ah / (b[1] - a[1]) * 1.06), n = Math.min(ah * .092, W * .092), c = merc([-121.7, 35.75]);
  return {
    world: { s, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, ax: W / 2, ay: cy + (wide ? ah * .04 : 0) },
    near: { s: n, cx: c[0] + (wide ? .3 : .75), cy: c[1], ax: W / 2, ay: cy },
    card: wide ? clamp(Math.min(W * .058, H * .098), 46, 120) : clamp(W * .15, 48, 96), nearCard: wide ? clamp(ah * .16, 44, 180) : clamp(W * .17, 56, 130), sx: wide ? 1 : .78,
  };
}
const onMap = (cam, at) => { const [x, y] = merc(at); return { x: cam.ax + (x - cam.cx) * cam.s, y: cam.ay + (y - cam.cy) * cam.s }; };
// One photo from the map to the words: where it is, how much of it is there.
function outing(id, U, L) {
  const M = L.map, Y = L.year, go = smoother(seg(U, ...P.near)), cam = mapAt(M, go), key = placeOf(id), i = BLOCK.indexOf(id);
  const y = yearAt(Y, smoother(seg(U, ...P.far)) * (1 - smoother(seg(U, ...P.back)))), p = Y.p * y.s, g = Y.gap * y.s ** .6;
  let r = { x: y.x + i % Y.bc * p, y: y.y + Math.floor(i / Y.bc) * p, w: p - g, h: p - g, rad: clamp(p * .07, 2, 14), o: 1, b: 0 };
  const w0 = P.wall + ((i * 5) % 14) * .009, t = smoother(seg(U, w0, w0 + .4));
  if (!key) r.o = smooth(seg(U, w0 + .16, w0 + .4));
  else if (t < 1) {
    const pl = PLACES[key], k = pl.ids.indexOf(id), dot = onMap(cam, pl.at), size = lerp(M.card, M.nearCard, go), back = Math.min(k, 2) * size * .055;
    const up = L.wide ? -1 : pl.up, c = { x: dot.x + back, y: dot.y + up * (size / 2 + size * .2) - back }, spot = SPOTS[id];
    let o = k > 2 ? 0 : 1;
    if (key === 'ca') {
      const own = onMap(cam, spot), e = smoother(seg(U, P.near[0] + .08 + k * .02, P.near[1] - .08 + k * .02));
      c.x = lerp(c.x, own.x + spot[2] * size * M.sx, e); c.y = lerp(c.y, own.y + spot[3] * size, e);
      if (k > 2) o = smooth(clamp(e * 4));
    }
    // A phone is narrower than the world: the cards at its ends stand in, until the map goes past them.
    if (!L.wide) c.x = lerp(c.x, clamp(c.x, L.pad + size / 2, L.W - L.pad - size / 2), key === 'ca' ? 1 : 1 - smooth(seg(go, 0, .3)));
    const a = P.map + Object.keys(PLACES).indexOf(key) * .045 + (2 - Math.min(k, 2)) * .03, d = seg(U, a, a + .26), z = size * lerp(1.5, 1, out3(d));
    const pin = { x: c.x - z / 2, y: c.y - z / 2 - size * .5 * (1 - out3(d)), w: z, h: z, rad: z * .17, o: o * smooth(clamp(d * 1.6)), b: 0 };
    r = mix(pin, r, t);
  }
  // Said: the three it means come forward, the others go.
  const h = SAID.indexOf(id);
  if (h < 0) r.o *= 1 - .8 * smooth(seg(U, P.sayDim, P.sayDim + .12)) - .2 * smooth(seg(U, P.sayHit, P.sayHit + .2));
  else r = mix(r, { ...L.said[h], rad: 14 * L.ru, o: 1 }, smoother(seg(U, P.sayHit + h * .025, P.sayHit + .34 + h * .025)));
  const out = smooth(seg(U, P.sayOut + Math.max(0, h) * .02, P.sayOut + .16));
  return { ...r, y: r.y - L.H * .05 * out, o: r.o * (1 - out) };
}

// ── the second half: everything on the stage is a list of moves ──
// A move: from u0 to u1, go to these numbers. cast() is worked out once per
// stage size; at(entry, U) is pure.
const mix = (a, b, t) => { const o = {}; for (const k in a) o[k] = k in b ? lerp(a[k], b[k], t) : a[k]; return o; };
const at = (entry, U) => {
  let cur = entry.from;
  for (const [u0, u1, to, ease = smoother] of entry.moves) {
    if (U <= u0) break;
    cur = mix(cur, to, ease(seg(U, u0, u1)));
  }
  return cur;
};
const mid = (x, y, w, h) => ({ x: x - w / 2, y: y - h / 2, w, h });
// The whole picture behind a visible box, as "cover" has it, and what's cut.
const cover = (r, ar, fy = .5) => {
  const w = Math.max(r.w, r.h * ar), h = w / ar;
  return { x: r.x - (w - r.w) / 2, y: r.y - (h - r.h) * fy, w, h, cx: (w - r.w) / 2 / w, cy: (h - r.h) * fy / h, cb: (h - r.h) * (1 - fy) / h };
};

function cast(L) {
  const { W, H, wide, top, foot, pad, ru } = L, C = {};
  const cy = top + (H - top - foot) / 2, ah = H - top - foot;
  const add = (id, from, moves) => { C[id] = { from, moves }; };
  const off = (r, dx, dy = 0) => ({ ...r, x: r.x + dx, y: r.y + dy });
  const S2 = L.place(4 / 3, wide ? 606 : 390, 68), S3 = L.place(1511 / 1079, wide ? 640 : 300, 36, 1.15), S4 = L.place(1.5, 424, 40, 1.15), S5 = L.lutAt;
  const panel = (p) => ({ x: p.x, y: p.y, k: p.k, o: 0 });
  const show = (id, p, a, b) => add(id, { ...panel(p), y: p.y + 14 }, [[a, a + .18, { y: p.y, o: 1 }, out3], [b, b + .14, { o: 0 }, smooth]]);

  // handwriting, repaint: a strip that goes by
  show('p-hand', S2.card, P.hand[0], P.handOut);
  show('p-rep', S3.card, P.rep[0] + .12, P.repOut);
  show('p-lay', S4.card, P.lay, P.layOut);
  show('p-lut', S5.card, P.lut + .34, P.lutOut);
  show('p-cut', L.cutCard, P.cut, P.part[0] - .06);

  // the collage: two layouts of the app's, six pictures
  const c4 = S4.photo, cw4 = Math.min(c4.w, c4.h * 1.5), c = { x: wide ? c4.x : (W - cw4) / 2, y: c4.y + (c4.h - cw4 / 1.5) / 2, w: cw4, h: cw4 / 1.5 };
  const g = c.w * .01, rr = Math.max(5, c.w * .01);
  const A = [], w2 = (c.w - g) / 2, h3 = (c.h - 2 * g) / 3;
  for (let i = 0; i < 6; i += 1) A.push({ x: c.x + (i % 2) * (w2 + g), y: c.y + Math.floor(i / 2) * (h3 + g), w: w2, h: h3 });
  const B = [[0, 0, .6633, .6617], [.6733, 0, .3267, .3233], [.6733, .3383, .3267, .3233], [0, .6767, .3267, .3233], [.3367, .6767, .3267, .3233], [.6733, .6767, .3267, .3233]]
    .map(([x, y, w, h]) => ({ x: c.x + x * c.w, y: c.y + y * c.h, w: w * c.w, h: h * c.h }));

  // collections: the six, held by the pointer, put down on a row
  const sw = L.sideW, sk = wide ? clamp(ah / 356 * .9, .7, 2) : Math.min(2, (ah - 28 - Math.min(W * .4, 240) / 1.5) / 356, (W - 60) / sw);
  const side = wide ? { x: W / 2 - sw / 2 * sk, y: cy - 178 * sk, k: sk } : { x: W / 2 - sw / 2 * sk, y: top + Math.max(0, (ah - 356 * sk - 28 - Math.min(W * .4, 240) / 1.5) / 2), k: sk };
  add('side', { ...side, x: side.x + (wide ? W * .17 : 24), o: 0 }, [[P.side, P.side + .2, { o: 1 }, smooth], [P.drag, P.drag + .4, { x: side.x }], [P.sideOut, P.sideOut + .16, { o: 0 }, smooth]]);
  const dw = wide ? Math.min(W * .27, 420) : Math.min(W * .4, 240), dh = dw / 1.5;
  const D0 = wide ? mid(W * .27, cy, dw, dh) : mid(W * .5, side.y + 356 * sk + 28 + dh / 2, dw, dh);
  const rowR = L.tripRow, cov = L.tripCover; // measured on the sidebar, in its own pixels
  const hover = mid(side.x + (rowR.x + rowR.w * .62) * sk, side.y + (rowR.y + rowR.h * .7) * sk, dw * .5, dh * .5);
  const home = { x: side.x + cov.x * sk, y: side.y + cov.y * sk, w: cov.w * sk, h: cov.h * sk };
  const order = ['hero', 'hand', 'rep', '07', '12', '10'];
  const far = A.map((r, i) => ({ ...r, x: i % 2 ? W + 10 : -r.w - 10 }));
  const gather = (i) => [P.gather + i * .02, P.gather + .4 + i * .02, { ...A[i], rad: rr, o: 1 }];
  const rest = (i) => [
    [P.morph, P.morph + .34, { ...B[i] }],
    [P.stack + (5 - i) * .025, P.stack + .34 + (5 - i) * .025, { ...off(D0, i * 5, i * 5), rad: 11 * ru }],
    [P.drag, P.drag + .36, { ...off(hover, i * 3, i * 3), rad: 8 * ru }],
    [P.drop + i * .012, P.drop + .16 + i * .012, { ...home, rad: 8 * sk, o: i ? 0 : 1 }],
  ];
  const pastDrop = P.sideOut + .16;
  add('rep', { ...off(S3.photo, W), rad: 13 * ru, o: 1 }, [[P.rep[0] - .3, P.rep[0] + .12, { ...S3.photo }], [P.lut, P.lut + .4, { ...off(S3.photo, -W * 1.02) }], [P.gather - .0101, P.gather - .01, { ...far[2], rad: rr }], gather(2), ...rest(2)]);

  // the LUTs, then the same photo cut in three: side by side where there's
  // room, gone through one by one on a phone, as they are in a post
  const u5 = S5.photo;
  add('lut', { ...off(u5, W), rad: 13 * ru, o: 1 }, [[P.lut, P.lut + .4, { ...u5 }], [P.part[0] + .04, P.part[0] + .2, { o: 0 }, smooth]]);
  const g5 = wide ? Math.max(14, W * .016) : 12, w5 = wide ? Math.min((W - 2 * pad - 2 * g5) / 3, ah * .8 * .75) : Math.min(W * .7, ah * .75 * .75), h5 = w5 / .75;
  for (let i = 0; i < 3; i += 1) {
    const from = { x: u5.x + i * u5.w / 3, y: u5.y + (u5.h - u5.w / 2.25) / 2, w: u5.w / 3, h: u5.w / 2.25 }, x0 = W / 2 - w5 / 2 + (i - (wide ? 1 : 0)) * (w5 + g5);
    const to = { x: x0, y: cy - h5 / 2, w: w5, h: h5, rad: 14 * ru }, gone = wide ? x0 : x0 - 2 * (w5 + g5);
    add(`part${i}`, { ...from, rad: 0, o: 0 }, [[P.part[0], P.part[0] + .05, { o: 1 }, smooth], [P.part[0] + .04, P.part[1], { ...to }], ...(wide ? [] : [[...P.swipe, { x: gone }]]), [P.gather - .02 + i * .02, P.gather + .36 + i * .02, { x: gone - W * 1.05 }]]);
  }
  const fin = L.fin;
  // A strip to the right, one framed photo in the middle at a time, the next
  // at the edge. `stripX` is how far along it is at each stop.
  const fmax = Math.min(W - 2 * pad, 1300), gap = wide ? Math.max(48, W * .06) : 26;
  const frs = FRAMES.map((ar) => { const h = Math.min(ah * .96, fmax / ar); return { w: h * ar, h }; });
  const stripX = [0];
  frs.reduce((was, f) => { stripX.push(stripX[stripX.length - 1] + was / 2 + gap + f.w / 2); return f.w; }, fin.w);
  const pass = (x0) => stripX.slice(1).map((d, k) => [FRAME_AT(k), FRAME_AT(k) + .42, { x: x0 - d }]);
  frs.forEach((f, i) => {
    const r = mid(W / 2, cy, f.w, f.h), x0 = r.x + stripX[i + 1];
    add(`fr${i}`, { ...r, x: x0, o: 1 }, [...pass(x0), [P.pan1, P.pan1 + .42, { x: x0 - stripX[5] - W * 1.02 }]]);
  });
  // The next thing on it is the photo that gets written on.
  const next = stripX[5] + frs[4].w / 2 + gap + S2.photo.w / 2;
  add('hand', { ...off(S2.photo, next), rad: 13 * ru, o: 1 }, [...pass(S2.photo.x + next), [P.pan1, P.pan1 + .42, { ...S2.photo }], [P.rep[0] - .3, P.rep[0] + .12, { ...off(S2.photo, -W * 1.02) }], [P.gather - .0101, P.gather - .01, { ...far[1], rad: rr }], gather(1), ...rest(1)]);
  add('hero', { ...fin, rad: 0, o: 1 }, [...pass(fin.x), [P.pan1, P.pan1 + .42, { x: fin.x - stripX[5] - W }], [P.gather - .0101, P.gather - .01, { ...far[0] }], gather(0), ...rest(0), [pastDrop - .1, pastDrop, { o: 0 }, smooth]]);

  // tags: six photos with theirs, three groups
  const tagIds = ['07', '04', '03', '12', '06', '10'], T6 = {}, tg = wide ? 16 : 10;
  const line = Math.min(W - 2 * pad, L.short ? (ah - 57) / .397 * .95 : H * 1.3), tw = wide ? (line - 5 * tg) / 6 : (W - 2 * pad - 2 * tg) / 3;
  const gw = wide ? 260 : 196, gk = wide ? (line - 48) / 780 : Math.min(1.5, (W - 2 * pad - 12) / 2 / gw), ck = Math.min(1.2, tw / 150);
  const group = (i, x, y) => add(`g${i}`, { x, y: y + 16, k: gk, o: 0 }, [[P.groups + i * .03, P.groups + .2 + i * .03, { y, o: 1 }, out3], [P.tagsOut, P.tagsOut + .16, { o: 0 }, smooth]]);
  if (wide) {
    const x0 = W / 2 - line / 2, y0 = top + Math.max(0, (ah - (tw * .75 + 80 + 212 * gk)) / 2), gy = y0 + tw * .75 + 34 * ck + 40;
    tagIds.forEach((id, i) => { T6[id] = { x: x0 + i * (tw + tg), y: y0, w: tw, h: tw * .75 }; });
    for (let i = 0; i < 3; i += 1) group(i, x0 + i * (260 * gk + 24), gy);
  } else {
    const rg = 34 * ck + 22, bh = 238 * gk, th = Math.min(tw * .9, (ah - 2 * rg - 12 - bh) / 2), y0 = top + Math.max(0, (ah - 2 * (th + rg) - 12 - bh) / 2);
    tagIds.forEach((id, i) => { T6[id] = { x: pad + (i % 3) * (tw + tg), y: y0 + Math.floor(i / 3) * (th + rg), w: tw, h: th }; });
    const gy = y0 + 2 * (th + rg) + 12, x0 = W / 2 - gw * gk - 6;
    group(0, x0, gy); group(1, x0, gy + 106 * gk); group(2, W / 2 + 6, gy);
  }
  // The chips: under their photo, then to their row.
  const seen = {};
  L.chips.forEach((ch, i) => {
    const r = T6[ch.from], n = seen[ch.from] = (seen[ch.from] ?? -1) + 1;
    const before = L.chips.slice(0, i).filter((q) => q.from === ch.from).reduce((s, q) => s + q.w * ck + 8, 0);
    const G0 = C[`g${ch.group}`].moves[0][2], gx = C[`g${ch.group}`].from.x, k = C[`g${ch.group}`].from.k;
    const to = { x: gx + (18 + ch.rowX) * k - 14 * k, y: G0.y + ch.rowY * k, k: k };
    const a = P.chips + i * .012, b = P.sort + i * .03;
    add(`chip${i}`, { x: r.x + before, y: r.y + r.h + 4, k: ck, o: 0 }, [[a, a + .14, { y: r.y + r.h + 12, o: 1 }, out3], [b, b + .26, { ...to }], [b + .25, b + .31, { o: 0 }, smooth]]);
    ch.lands = b + .25;
    ch.n = n;
  });

  // people
  const pu = wide ? Math.min(W, H * 1.75) : Math.min(W, H * .56), scat = wide ? PPL_SCATTER : PPL_SCATTER_PHONE;
  const pk = wide ? 2 * Math.min(W / 1440, H / 900) : Math.min(1.5 * W / 390, ah / 2 / 222);
  const pstep = 222 * pk, pa = (cy - pstep / 2 - 30 * pk) / H, pb = pa + pstep / H;
  const ppl = wide ? { breeze: [.2, .435], suit: [.4, .435], fan: [.6, .435], shade: [.8, .435] } : { breeze: [.27, pa], suit: [.73, pa], fan: [.27, pb], shade: [.73, pb] };
  PEOPLE.forEach((s, pi) => {
    const [px, py] = ppl[s], PX = px * W, PY = py * H;
    for (let n = 0; n < 4; n += 1) {
      const id = `${s}-${n}`, [fx, fy, fw] = scat[id], w = fw * pu, r = mid(fx * W, wide ? fy * H * .95 : top + w * .625 + 8 + (fy - .16) / .58 * (ah - w * 1.25 - 16), w, w * 1.25), i = pi * 4 + n;
      const a = P.people + ((i * 5) % 16) * .012;
      add(`por-${id}`, { ...off(r, 0, H * .04), o: 0 }, [[a, a + .3, { ...r, o: 1 }, out3], [P.lift + .1, P.lift + .46, { o: 0 }, smooth], ]);
      const fc = FACES[id], fr = mid(r.x + fc[0] * w, r.y + fc[1] * w * 1.25, fc[2] * w, fc[2] * w);
      const o4 = [1, 0, 2, 3].indexOf(n), [ox, oy] = [[-.27, -.25], [.29, -.22], [-.24, .28], [.28, .27]][o4], t = 104 * pk, d = .62 * t;
      const b = P.lift + ((i * 7) % 16) * .012;
      add(`face-${id}`, { ...fr, o: 0, ring: 0 }, [[P.ring + i * .006, P.ring + .14 + i * .006, { o: 1, ring: 2.5 }, smooth], [b, b + .42, { ...mid(PX + ox * t, PY + oy * t, d, d), ring: 0 }], [P.merge, P.merge + .26, { ...(n === L.coverN[s] ? mid(PX, PY, t, t) : mid(PX, PY, t * .7, t * .7)) }], [P.merge + .18, P.merge + .28, { o: 0 }, smooth]]);
    }
    add(`person-${s}`, { x: PX - 72.5 * pk, y: PY - 52 * pk, k: pk, o: 0 }, [[P.merge + .14, P.merge + .26, { o: 1 }, smooth], [P.peopleOut, P.peopleOut + .16, { o: 0 }, smooth]]);
  });
  { const [px, py] = ppl.breeze, k = Math.min(pk * .84, (px * W - pad) * 2 / 248), y = py * H + 100 * pk; add('pop', { x: px * W - 124 * k, y: y + 10, k, o: 0 }, [[P.name, P.name + .12, { y, o: 1 }, out3], [P.named, P.named + .1, { o: 0 }, smooth]]); }

  // the list, then the agent: the panel on one side, the photos on the other
  const dk = wide ? clamp(Math.min((W * .44 - pad) / 440, ah / 420), .6, 1.5) : Math.min(1, (W - 2 * pad) / 440);
  const dlg = wide ? { x: W * .26 - 220 * dk + pad * .4, y: cy - 157 * dk, k: dk } : { x: W / 2 - 220 * dk, y: H - foot - 315 * dk, k: dk };
  add('p-dlg', { ...dlg, y: dlg.y + 20, o: 0 }, [[P.dlg, P.dlg + .2, { y: dlg.y, o: 1 }, out3], [P.dlgOut, P.dlgOut + .14, { o: 0 }, smooth]]);
  const tk = wide ? clamp(Math.min((W * .46 - pad) / 500, ah / 400), .6, 1.4) : Math.min(1, (W - 2 * pad) / 500);
  const term = wide ? { x: W * .26 - 250 * tk + pad * .4, y: cy - 150 * tk, k: tk } : { x: W / 2 - 250 * tk, y: H - foot - 300 * tk, k: tk };
  // The year's size, and the words to look for: one control under the photos.
  show('p-zoom', L.zoomCard, P.far[0] - .2, P.back[1] - .12);
  show('p-say', L.sayCard, P.say, P.sayOut);
  add('p-term', { ...term, y: term.y + 20, o: 0 }, [[P.term, P.term + .2, { y: term.y, o: 1 }, out3], [P.termOut, P.termOut + .14, { o: 0 }, smooth]]);
  const ax = wide ? W * .52 : pad, aw = wide ? W * .48 - pad : W - 2 * pad, ay = wide ? top : top, ahh = wide ? ah : Math.min(dlg.y, term.y) - top - 16;
  const cols = 5, gg = wide ? 14 : 8, cw = Math.min((aw - (cols - 1) * gg) / cols, (ahh - 2 * gg) / 3 / .75), gx0 = ax + (aw - (cols * cw + (cols - 1) * gg)) / 2, gy0 = ay + (ahh - (3 * cw * .75 + 2 * gg)) / 2;
  const cell = (i) => ({ x: gx0 + (i % cols) * (cw + gg), y: gy0 + Math.floor(i / cols) * (cw * .75 + gg), w: cw, h: cw * .75 });
  const bw = Math.min((aw - gg) / 2, (ahh - gg) / 2 / .75) * (wide ? .94 : 1), bx0 = ax + (aw - (2 * bw + gg)) / 2, by0 = ay + (ahh - (1.5 * bw + gg)) / 2;
  const big = (i) => ({ x: bx0 + (i % 2) * (bw + gg), y: by0 + Math.floor(i / 2) * (bw * .75 + gg), w: bw, h: bw * .75 });
  const hits = ['13', '12', '07', '02'], fog = ['07', '04', '02', '01'];
  const end = {}, ep = wide ? END_PILE : END_PILE_PHONE, eu = wide ? Math.min(W, H * 1.75) : Math.min(W, H * .56);
  for (const [id, [x, y, w, b]] of Object.entries(ep)) end[id] = { b, ...mid(x * W, (wide ? y * .95 : y * .98) * H, w * eu, w * eu / (id === '05' ? HERO_AR : 4 / 3)) };
  if (!wide) {
    // Clear of the words, whatever the stage's height.
    const a = H * .476 - L.endH / 2 - 18, z = H * .476 + L.endH / 2 + 18;
    for (const id in end) {
      const r = end[id];
      if (ep[id][2] > .44 && id !== '05') continue;
      if (r.y + r.h / 2 < H * .476) r.y = Math.min(r.y, a - r.h); else r.y = Math.min(Math.max(r.y, z), H - 58 - r.h);
    }
  }
  ORDER.forEach((id, i) => {
    const key = id === '05' ? 'hero' : id;
    const entry = C[key] || (C[key] = { from: { ...mid(W / 2, H * 1.3, 200, 150), o: 0, rad: 8 }, moves: [] });
    entry.from.b = 0;
    const M = entry.moves;
    const k = order.indexOf(id);
    if (id !== '05' && k > 0) { entry.from = { ...far[k], rad: 0, o: 1, b: 0 }; M.push(gather(k), ...rest(k)); }
    const ti = tagIds.indexOf(id);
    if (ti >= 0) {
      // Out of the row it went into, or down from above.
      const s0 = P.tags + ti * .03;
      M.push([s0 - .02, s0 - .01, { ...home, rad: 6, o: 0 }], [s0, s0 + .06, { o: 1 }, smooth], [s0, s0 + .4, { ...T6[id], rad: 10 * Math.max(ru, .7) }], [P.tagsOut + ti * .006, P.tagsOut + .16 + ti * .006, { y: T6[id].y - H * .06, o: 0 }, smooth]);
    }
    const g0 = P.grid + i * .012, c0 = cell(i);
    M.push([P.grid - .03, P.grid - .02, { ...off(c0, 0, H * .06), o: 0, rad: 8 }], [g0, g0 + .26, { ...c0, o: 1 }, out3]);
    const hi = hits.indexOf(id), fi = fog.indexOf(id);
    if (hi >= 0) M.push([P.found + hi * .03, P.found + .34 + hi * .03, { ...big(hi), rad: 14 * ru }]);
    else M.push([P.dim, P.dim + .16, { o: .16 }, smooth], [P.found, P.found + .2, { o: 0 }, smooth]);
    if (hi >= 0 && fi < 0) M.push([P.asked, P.asked + .2, { o: 0 }, smooth]);
    if (hi >= 0 && fi >= 0) M.push([P.asked, P.asked + .3, { ...big(fi) }]);
    if (hi < 0 && fi >= 0) M.push([P.asked - .02, P.asked - .01, { ...off(big(fi), W * .12, 0), rad: 14 * ru }], [P.asked + .18, P.asked + .42, { ...big(fi), o: 1 }, out3]);
    const e0 = P.end + (fi >= 0 ? fi * .01 : ((i * 5) % 14) * .012);
    if (fi < 0) { const ex = end[id], dx = ex.x + ex.w / 2 - W / 2, dy = ex.y + ex.h / 2 - H / 2; M.push([P.end - .02, P.end - .01, { ...off(ex, dx * .8, dy * .8), rad: ex.w * .058, o: 0, b: 1 }]); }
    M.push([e0, e0 + .46, { ...end[id], rad: end[id].w * .058, o: 1 }, fi < 0 ? out3 : smoother]);
  });
  return C;
}


const HEAD_MID = .46, HEAD_WIDE = .45;
export function layout(W, H, m = {}) {
  const headH = m.headH || 290;
  const wide = W / H > 1, phone = !wide && W <= 720, short = wide && H < 560;
  const top = phone ? (H < 700 ? 16 : 26) : short ? 14 : 36, foot = !wide ? (H < 700 ? 126 : 148) : short ? 56 : W <= LOW ? 138 : 100, pad = phone ? 14 : 32;
  const cy = top + (H - top - foot) / 2, ah = H - top - foot, up = !wide;
  // Upright, the gallery by itself: three photos across on a phone, four on a tablet.
  const cols = phone ? 3 : 4;
  const s = Math.max(.05, phone ? Math.min((W - 2 * pad) / 498, ah / 740) : up ? (W - 2 * pad) / 672 : Math.min((W - pad * 2) / 1120, ah / 700));
  const winH = wide ? 700 : Math.min(phone ? 930 : 800, Math.round(ah / s));
  const gx = phone ? 455 : 540;
  const whole = { s, cx: wide ? 560 : gx, cy: winH / 2, ax: W / 2, ay: cy };
  const push = up ? whole : { s: s * 1.1, cx: 540, cy: 318, ax: W / 2, ay: cy };
  const rows = up ? { ...whole, s: s * 1.02, cy: Math.min(winH / 2, 380) } : { s: s * 1.44, cx: 540, cy: 236, ax: W / 2, ay: cy };
  const row = up ? { ...whole, s: s * 1.02, cy: 230 } : { s: s * 1.95, cx: 540, cy: 158, ax: W / 2, ay: cy };
  const near = { s: s * (up ? 1.12 : 1.3), cx: wide ? 548 : gx, cy: wide ? 372 : winH / 2, ax: W / 2, ay: cy + (up ? 0 : H * .03) };
  const big_ = { s: s * .985, cx: 560, cy: 350, ax: W / 2, ay: cy };
  // A picture by itself, and under it, in the middle, the one control it takes.
  const aw = W - 2 * pad;
  const place = (ar, cw, ch, size = 1.2) => {
    const k = Math.min(aw / cw, wide ? clamp(H / 900, .6, 1.5) * size : phone ? size : size * 1.25), gap = (wide ? 24 : 18) * clamp(H / 900, .7, 1.4);
    const w = Math.min(aw, (ah - gap - ch * k) * ar), hh = w / ar, y = top + (ah - hh - gap - ch * k) / 2;
    return { photo: { x: (W - w) / 2, y, w, h: hh }, card: { x: (W - cw * k) / 2, y: y + hh + gap, k } };
  };
  const own = place(HERO_AR, 380, 28), card = own.card, solo = own.photo;
  const bandOf = (w) => w * 158.9 / 1320;
  // With its frame, and the templates under it.
  const tk = Math.min(aw / 436, wide ? clamp(H / 900, .6, 1.5) * 1.15 : 1), tgap = (wide ? 24 : 18) * clamp(H / 900, .7, 1.4);
  const fw = Math.min(aw, (ah - tgap - 72 * tk) / (1 / HERO_AR + 158.9 / 1320)), fh = fw / HERO_AR, fy = top + (ah - fh - bandOf(fw) - tgap - 72 * tk) / 2;
  const framed = { x: (W - fw) / 2, y: fy, w: fw, h: fh }, frameAt = { x: W / 2 - 218 * tk, y: fy + fh + bandOf(fw) + tgap, k: tk };
  const ik = Math.min(aw / 320, 1.3, (H - foot - solo.y - solo.h - 14) / 186), infoAt = { x: W / 2 - 160 * ik, y: solo.y + solo.h + 14, k: ik };
  const finW = Math.min(W - 2 * pad, ah * .84 * HERO_AR), fin = { x: (W - finW) / 2, y: cy - (finW / HERO_AR + bandOf(finW)) / 2, w: finW, h: finW / HERO_AR };
  // The words of the first screen are in the middle of it, a little high.
  const headY = up ? H * HEAD_MID - headH / 2 : short ? Math.max(14, (H - 40 - headH) / 2) : Math.max(28, H * HEAD_WIDE - headH / 2);
  // What hangs round the window's own photos to start with: by column and row,
  // the nearest to the first photo first; when they run out, the one whose
  // like is furthest away.
  const at = ORDER.indexOf(FIRST), home = { col: at % cols, row: Math.floor(at / cols) }, spare = [];
  for (let row = -5; row < 10; row++) for (let col = -8; col < 14; col++) if (col < 0 || col >= cols || row < 0 || row * cols + col >= ORDER.length) spare.push({ col, row });
  const far = ({ col, row }) => Math.hypot(col - home.col, (row - home.row) * .85);
  const hung = SPARE.map(() => []);
  for (const it of spare.sort((a, b) => far(a) - far(b))) {
    const room = hung.map((all) => Math.min(99, ...all.map((q) => Math.hypot(q.col - it.col, q.row - it.row))));
    it.id = room.indexOf(Math.max(...room)); hung[it.id].push(it);
  }
  const L = { ru: clamp(Math.min(W, H * 1.6) / 1300, .5, 1.5), W, H, wide, phone, short, cols, winH, endH: m.endH || 150, top, foot, pad, whole, push, rows, row, near, big: big_, solo, framed, fin, card, frameAt, infoAt, home, spare, lvh: Math.max(H, m.lvh || H), headY, place, chips: m.chips || [], barScroll: m.barScroll ?? 243, sideW: m.sideW || 192, tripRow: m.tripRow || { x: 12, y: 130, w: 168, h: 52 }, tripCover: m.tripCover || { x: 22, y: 136, w: 40, h: 40 }, coverN: COVER_N };
  L.zoomCard = place(1, 300, 28).card;
  L.zoomCard.y = H - foot - 28 * L.zoomCard.k;
  const area = { y: top, h: L.zoomCard.y - top - (wide ? 24 : 18) * clamp(H / 900, .7, 1.4) };
  L.sayCard = { ...place(1, wide ? 380 : 330, 44).card };
  L.sayCard.y = H - foot - 44 * L.sayCard.k + (wide ? 8 : 4);
  L.map = mapOf(L);
  L.year = yearOf(L, area);
  { const g = wide ? 18 * L.ru : 10, h0 = L.sayCard.y - top - (wide ? 24 : 16), w = wide ? Math.min((aw - 2 * g) / 3, h0 * 4 / 3) : Math.min(aw, (h0 - 2 * g) / 3 * 4 / 3), h = w * .75;
    L.said = [0, 1, 2].map((i) => (wide ? { x: (W - 3 * w - 2 * g) / 2 + i * (w + g), y: top + (h0 - h) / 2, w, h } : { x: (W - w) / 2, y: top + (h0 - 3 * h - 2 * g) / 2 + i * (h + g), w, h })); }
  L.lutAt = place(1.5, wide ? 580 : 340, 92, wide ? 1.1 : 1);
  // The split's own controls, where the LUTs were.
  { const c = L.lutAt.card, w = 300; L.cutCard = { x: W / 2 - w / 2 * c.k, y: c.y + 26 * c.k, k: c.k }; }
  L.cast = cast(L);
  return L;
}

// The camera: (cx, cy) of the window is at (ax, ay) of the stage, at scale s.
// Log scale, and the centre goes with 1/s: a zoom about one fixed point.
const camMix = (a, b, t) => {
  const s = a.s * (b.s / a.s) ** t;
  const u = Math.abs(b.s - a.s) < 1e-6 ? t : (1 / s - 1 / a.s) / (1 / b.s - 1 / a.s);
  return { s, cx: lerp(a.cx, b.cx, u), cy: lerp(a.cy, b.cy, u), ax: lerp(a.ax, b.ax, u), ay: lerp(a.ay, b.ay, u) };
};
// The opening: one photo fills the screen, and the camera goes back from it
// until it is one of all of them. The others hang nearer and further to start
// with, in their own shapes, and fall into line as they come into view.
function opening(U, L, cam) {
  const { W, H, home } = L, p = (k, e) => e(seg(U, T[k][0], T[k][1]));
  const back = p('back', smooth), fold = p('fold', smoother), spread = p('spread', smoother), gone = p('gone', smooth);
  const end = toStage(cam, slot(ORDER.indexOf(FIRST), 60, L.cols)), rad = 8 * cam.s;
  const w = W * (end.w / W) ** back, h = L.lvh * (end.h / L.lvh) ** back, sx = w / end.w, sy = h / end.h;
  const t = (end.w / w - end.w / W) / (1 - end.w / W), X = lerp(W / 2, end.x + end.w / 2, t), Y = lerp(L.lvh / 2, end.y + end.h / 2, t);
  const box = (x, y, bw, bh) => ({ x: x - bw / 2, y: y - bh / 2, w: bw, h: bh, rad: rad * Math.min(Math.sqrt(sx), 2.4) });
  const stepX = COL * cam.s * sx, stepY = lerp(end.h + COL * cam.s - end.w, ROW * cam.s, spread) * sy;
  const hung = (i, col, row, shape) => {
    const deep = (i * 37 % 23 / 11 - 1) * (1 - fold), size = 1 + deep * .2, own = w / h;
    const ar = L.wide ? lerp(clamp(shape, .74, 2.2), own, smoother(clamp(fold * 1.15))) : own, bw = Math.min(w, h * ar) * size;
    return { ...box(X + (col - home.col) * stepX * size, Y + (row - home.row) * stepY * size + deep * h * (row === home.row ? .1 : .05), bw, bw / ar), deep, b: L.ru * 17 * Math.abs(deep) * Math.min(sx / 3, 1.3), dim: .18 * Math.max(0, -deep), lit: 1 - fold };
  };
  const first = { ...box(X, Y, w, h), deep: 9, b: 0, dim: 0, lit: 0 }, photos = {}, spare = [];
  first.rad *= smooth(clamp(t * 40));
  ORDER.forEach((id, i) => { photos[id] = id === FIRST ? first : hung(i + 3, i % L.cols, Math.floor(i / L.cols), 1.5); });
  if (gone < 1) L.spare.forEach(({ id, col, row }, i) => {
    const q = hung(i, col, row, SPARE[id]);
    if (q.x < W + 40 && q.x + q.w > -40 && q.y < L.lvh + 40 && q.y + q.h > -40) spare.push({ ...q, id, o: 1 - gone });
  });
  return { first, photos, spare, o: 1 - p('settled', smooth), over: first.y + first.h > H - 24 };
}
const toStage = (c, r) => ({ x: c.ax + (r.x - c.cx) * c.s, y: c.ay + (r.y - c.cy) * c.s, w: r.w * c.s, h: r.h * c.s });

export function state(U, L) {
  const p = (k, e = smooth) => e(seg(U, T[k][0], T[k][1]));
  let cam = U < T.push[0] ? camMix(L.near, L.whole, p('pullBack', smoother))
    : U < T.rows[0] ? camMix(L.whole, L.push, p('push', smoother))
      : U < T.dive[0] ? camMix(L.push, L.rows, p('rows', smoother))
      : U < T.grow[0] ? camMix(L.rows, L.row, p('dive', smoother))
        : camMix(L.row, L.big, p('grow', smoother));
  let breath = 1;
  for (const k of ['rest1', 'rest2', 'rest3']) breath += .015 * Math.sin(Math.PI * seg(U, ...T[k])) ** 2;
  cam = { ...cam, s: cam.s * breath };
  const bar = p('bar'), top = 60 + 40 * bar, grow = p('grow', smoother);
  const S = { U, cam, bar, tiles: {}, slots: {}, hero: null, open: U < T.settled[1] ? opening(U, L, cam) : null };
  const stag = (i, n, [a, b], len, e = smoother) => { const s = a + (b - a - len) * (n > 1 ? i / (n - 1) : 0); return e(seg(U, s, s + len)); };
  ORDER.forEach((id, i) => {
    const k1 = KEEP1.indexOf(id), k2 = KEEP2.indexOf(id);
    let w = slot(i, top, L.cols), o = 1, sc = 1;
    if (k1 >= 0) {
      // Across first when it changes column, then up: nobody's path crosses another.
      const t = stag(k1, KEEP1.length, T.close1, .26, (v) => v), z = slot(k1, top, L.cols), same = i % L.cols === k1 % L.cols;
      w = { ...w, x: lerp(w.x, z.x, smoother(same ? t : clamp(t * 2))), y: lerp(w.y, z.y, smoother(same ? t : clamp(t * 2 - 1))) };
    }
    else { const g = stag(RATE[0].indexOf(id), RATE[0].length, T.leave1, .16, smooth); o *= 1 - g; sc = 1 - .12 * g; }
    if (k2 >= 0) w = rectMix(w, slot(k2, top, L.cols), stag(k2, KEEP2.length, T.close2, .24));
    else if (k1 >= 0) { const g = stag(RATE[1].indexOf(id), RATE[1].length, T.leave2, .14, smooth); o *= 1 - g; sc = 1 - .12 * g; }
    S.slots[id] = { x: w.x, y: w.y, o: o * (1 - p('black')) };
    const inWin = toStage(cam, w);
    if (id !== '05') {
      const own = { o: o * (1 - grow) * (1 - p('black')), b: 0 };
      S.tiles[id] = S.open ? { ...cover(S.open.photos[id], 4 / 3), rad: S.open.photos[id].rad, ...own, sc: 1 } : { ...inWin, r: 25.4, ...own, sc: sc * (1 - .04 * grow) };
      return;
    }
    // The hero: its tile, the lightbox, by itself, framed. One
    // element all the way. `crop` is what the tile cuts off each side.
    if (S.open) { const q = S.open.photos[id], f = cover(q, HERO_AR); S.hero = { ...f, crop: f.cx, cropY: f.cy, cropB: f.cb, rad: q.rad, slot: w }; return; }
    const CROP = (1 - 4 / 3 / HERO_AR) / 2, box = L.wide ? toStage(cam, LIGHTBOX) : L.solo;
    let crop = CROP, rad = 8 * cam.s;
    const full = (r, c) => { const d = r.w / (1 - 2 * c); return { x: r.x - d * c, y: r.y, w: d, h: r.h }; };
    let q = full(inWin, crop);
    if (grow > 0) { q = rectMix(q, box, grow); crop *= 1 - grow; rad *= 1 - grow * (L.wide ? 1 : 0); }
    const solo = p('solo', smoother), f = p('frame', smoother);
    if (solo > 0) q = rectMix(box, rectMix(rectMix(L.solo, L.framed, f), L.fin, p('centre', smoother)), solo);
    rad = lerp(rad, 13 * L.ru, L.wide ? solo : grow) * (1 - smooth(seg(U, 6.2, 6.3)));
    S.hero = { ...q, crop, rad, slot: w };
  });
  S.ring = p('names') * (1 - smooth(seg(U, 3.5, 3.62)));
  S.head = { o: 1 - p('headOut'), y: -24 * p('headOut') };
  S.chrome = { plate: p('plate'), side: p('side'), tool: p('tool'), insp: p('insp'), names: p('names'), lib: 1 - p('black') };
  S.stars = U >= T.stars ? 4 : 0;
  S.pop = U >= T.popOpen && U < T.popShut;
  S.picked = U >= T.pick;
  S.barScroll = L.barScroll * p('barScroll', smoother);
  S.black = L.wide ? p('black') : 0; S.rail = L.wide ? p('rail', out3) : 0; S.win = 1 - p(L.wide ? 'winOut' : 'black');
  S.card = p('card', out3) * (1 - smooth(seg(U, 6.16, 6.26)));
  S.frameO = smooth(seg(U, 6.48, 6.58)) * (1 - p('cardOut'));
  S.infoO = L.wide ? 0 : p('rail') * (1 - smooth(seg(U, 4.6, 4.72)));
  // Pulled apart: the sky back, the rock forward; the word starts in front of
  // the rock, goes through it, and stays between the two.
  const open = 1 - p('shut', smoother), sep = p('sep', smoother) * open, tilt = p('tilt', smoother) * open;
  const go = p('through', smoother);
  const wordIn = p('wordIn');
  S.spin = U * 1440 % 360;
  S.d3 = { on: U >= T.wordIn[0] && U < P.sideOut, rx: 6 * tilt, ry: -15 * tilt, bg: -125 * sep, bgS: 1 + .08 * sep, fg: 120 * sep, word: lerp(190, 0, go) * (sep + (1 - sep) * .002), turn: 8 * Math.sin(Math.PI * go) * sep, front: go < .5, wordO: wordIn, wordY: 30 * (1 - wordIn), sc: 1 - .1 * tilt };
  S.pos = Math.round(lerp(100, 1, go));
  S.frame = p('frame', smoother) * (1 - p('frameOff'));
  // the second half
  S.p2 = U > 6.94;
  S.cast = {};
  if (S.p2) {
    for (const id in L.cast) S.cast[id] = at(L.cast[id], U);
    if (U > P.map - .02 && U < P.grid - .04) for (const id of ORDER) S.cast[id === '05' ? 'hero' : id] = outing(id, U, L);
    const visible = (r, ar, fy) => { const f = cover(r, ar, fy); return { ...f, rad: r.rad || 0, o: r.o ?? 1 }; };
    for (const id of ORDER) {
      if (id === '05') continue;
      const r = S.cast[id], f = visible(r, 4 / 3);
      S.tiles[id] = { x: f.x, y: f.y, w: f.w, h: f.h, cx: f.cx, cy: f.cy, cb: f.cb, o: r.o, sc: 1, rad: r.rad, b: r.b || 0 };
    }
    const h = S.cast.hero, f = visible(h, HERO_AR, .2);
    S.hero = { ...f, crop: f.cx, cropY: f.cy, cropB: f.cb, slot: S.hero.slot };
    S.heroO = h.o * (U < P.pan1 + .5 ? 1 - .62 * smooth(clamp(Math.abs(h.x + h.w / 2 - L.W / 2) / (L.W * .5))) : 1);
  } else S.heroO = 1;
  S.map = null; S.wall = null; S.towns = {};
  if (U > P.map - .1 && U < P.wall + .4) {
    const M = L.map, go = smoother(seg(U, ...P.near)), cam = mapAt(M, go), o = smooth(seg(U, P.map - .1, P.map + .12)) * (1 - smooth(seg(U, P.wall + .04, P.wall + .3)));
    const stems = [], card = (id) => { const r = outing(id, U, L); return { x: r.x + r.w / 2, y: r.y + r.h / 2, o: r.o }; };
    const leave = 1 - smooth(seg(U, P.wall - .06, P.wall + .06));
    for (const key in PLACES) {
      const d = onMap(cam, PLACES[key].at), c = card(PLACES[key].ids[0]), one = key !== 'ca';
      const there = c.o * leave * (one ? 1 : 1 - smooth(seg(go, .02, .2)));
      stems.push([d.x, d.y, c.x, c.y, there]);
      const up = L.wide ? -1 : PLACES[key].up;
      const named = there * (one ? 1 - smooth(seg(go, .3, .6)) : 1);
      S.towns[key] = { x: d.x, y: d.y + (up < 0 ? 12 : -30), o: L.wide ? named : 0 }; // no room for the names on a phone
      const top_ = outing(PLACES[key].ids[Math.min(2, PLACES[key].ids.length - 1)], U, L);
      S.towns[`n-${key}`] = { x: top_.x + top_.w, y: top_.y, o: named * smooth(seg(U, P.map + .3, P.map + .4)) };
    }
    const inn = smooth(seg(go, .72, .98)) * leave;
    for (const id of PLACES.ca.ids) { const d = onMap(cam, SPOTS[id]), c = card(id); stems.push([d.x, d.y, c.x, c.y, inn]); }
    for (const key in TOWNS) { const d = onMap(cam, TOWNS[key]); S.towns[key] = { x: L.wide ? d.x + 12 : Math.min(d.x + 12, L.W - L.pad - 62), y: d.y + (key === 'sf' || (key === 'sd' && !L.wide) ? 8 : -10), o: inn }; }
    S.map = { cam, o, stems };
  }
  if (U > P.far[0] && U < P.back[1]) {
    const y = yearAt(L.year, smoother(seg(U, ...P.far)) * (1 - smoother(seg(U, ...P.back))));
    S.wall = { s: y.s, x: y.x - L.year.c0 * L.year.p * y.s, y: y.y - L.year.r0 * L.year.p * y.s, o: smooth(seg(U, P.far[0], P.far[0] + .16)) * (1 - smooth(seg(U, P.back[1] - .16, P.back[1]))) };
  }
  S.zoom = 1 - .96 * smoother(seg(U, ...P.far)) * (1 - smoother(seg(U, ...P.back)));
  S.said = Math.round(SAY.length * seg(U, ...P.sayType)); S.saying = U >= P.say && U < P.sayHit;
  S.num = smooth(seg(U, P.found, P.found + .2)) * (1 - smooth(seg(U, P.dlgOut, P.dlgOut + .16)));
  S.typed = Math.round(11 * seg(U, ...P.type));
  S.hand = U < P.type[1] ? 'type' : U < P.gen ? 'A' : U < P.result ? 'busy' : 'B';
  S.write = seg(U, ...P.write);
  S.rep = U < P.repPick ? 'idle' : U < P.repGo ? 'picked' : U < P.wipe[0] ? 'busy' : 'picked';
  S.wipe = smoother(seg(U, ...P.wipe));
  S.lay = U >= P.layPick ? 1 : 0;
  S.lut = P.luts.filter((u) => U >= u).length - 1;
  S.graded = P.luts.map((u) => smooth(seg(U, u, u + .08)));
  S.cut = { o: smooth(seg(U, P.cut, P.cut + .12)) * (1 - smooth(seg(U, P.part[0] + .02, P.part[0] + .14))), three: smoother(seg(U, ...P.three)) };
  S.panels = U >= P.three[0] ? 3 : 2;
  S.over = U >= P.over && U < P.drop + .06;
  S.dropped = U >= P.counted;
  S.badge = smooth(seg(U, P.stack + .36, P.stack + .46)) * (1 - smooth(seg(U, P.drop, P.drop + .06)));
  S.person = U >= P.named;
  S.nameTyped = Math.round(TEXT.name.length * seg(U, ...P.typeName));
  S.named = [U >= P.named, U >= P.named + .08, U >= P.named + .14, U >= P.named + .2];
  S.note = smooth(seg(U, P.people + .1, P.people + .3)) * (1 - smooth(seg(U, P.peopleOut, P.peopleOut + .1)));
  S.paste = U >= P.paste; S.keys = Math.round(4 * seg(U, ...P.found1)); S.dlgName = U >= P.found + .2;
  S.ask = Math.round(ASK * seg(U, ...P.ask)); S.lines = Math.floor(7.001 * seg(U, ...P.lines)); S.caret = U >= P.term + .1 && U < P.lines[0];
  S.end = smooth(seg(U, ...P.words));
  // The lights float where they are, a little, as the film goes by.
  S.lights = [[.62, .9], [.5, 2.1], [.7, 3.6], [.56, 4.9], [.66, 6.1]].map(([f, a]) => ({
    x: (Math.sin(U * f + a) - Math.sin(a)) * L.W * .035,
    y: (Math.cos(U * f * .85 + a) - Math.cos(a)) * L.H * .05,
    o: 1 - .16 * (1 - Math.cos(U * f * 1.1)) / 2,
  }));
  S.glow = Math.max(.6 * (1 - S.black), .6 * smooth(seg(U, 4.5, 4.9)), smooth(seg(U, P.end, P.end + .5)));
  let drag = null;
  if (U > P.stack && U < P.drop + .3) {
    // The pointer stays where it let go.
    const hr = S.cast.hero, held = at(L.cast.hero, Math.min(U, P.drop));
    drag = { x: held.x + held.w * .55, y: held.y + held.h * .6, o: smooth(seg(U, P.stack + .36, P.stack + .46)) * (1 - smooth(seg(U, P.drop + .06, P.drop + .16))), down: U < P.drop };
    S.badgeAt = { x: hr.x + hr.w - 14, y: hr.y - 14 };
  }
  S.cap = CAPS.findIndex(([a, b]) => U >= a && U < b);
  S.scrim = Math.max(smooth(seg(U, .2, .4)) * (1 - smooth(seg(U, 4.06, 4.18))), smooth(seg(U, P.end, P.end + .3)));
  // The pointer, in the window's own pixels, then on the panel's slider.
  const C = (pts) => { for (let i = 1; i < pts.length; i++) if (U <= pts[i][0]) { const t = smooth(seg(U, pts[i - 1][0], pts[i][0])); return { x: lerp(pts[i - 1][1], pts[i][1], t), y: lerp(pts[i - 1][2], pts[i][2], t) }; } const l = pts.at(-1); return { x: l[1], y: l[2] }; };
  const tip = toStage(cam, { ...C([[1.9, 430, 330], [2.2, 303, 83], [2.4, 303, 83], [2.76, LENS_X + 26, 83], [2.82, LENS_X + 26, 83], [2.92, LENS_X + 133.5, 172], [2.96, LENS_X + 133.5, 172], [3, LENS_X + 133.5, 202], [3.06, LENS_X + 133.5, 202], [3.3, 700, 260]]), w: 0, h: 0 });
  S.cursor = drag || { x: 0, y: 0, o: 0 };
  if (U <= 5) S.cursor = { x: tip.x, y: tip.y, o: smooth(seg(U, 1.92, 2)) * (1 - smooth(seg(U, 3.06, 3.16))), down: [T.stars, T.popOpen, T.pick].some((t) => U >= t - .02 && U < t + .03), slider: false };
  else if (U < 6.2) S.cursor = { slider: true, o: smooth(seg(U, 5.24, 5.34)) * (1 - smooth(seg(U, 5.94, 6.04))), down: U >= T.through[0] - .02 && U < T.through[1], pos: lerp(1, .01, go) };
  else if (U > P.far[0] - .2 && U < P.back[1]) S.cursor = { zoom: true, slider: true, pos: S.zoom, o: smooth(seg(U, P.far[0] - .16, P.far[0] - .06)) * (1 - smooth(seg(U, P.far[1] + .02, P.far[1] + .12))), down: U >= P.far[0] - .02 && U < P.far[1] };
  return S;
}

// Steps U to where the page is; asleep when it's there.
function makeClock({ read, write, tau }) {
  let U = read(), id = 0, last = 0, dirty = true;
  const step = (now) => {
    id = 0;
    const goal = read(), dt = last ? Math.min(50, now - last) : 1000 / 60;
    last = now;
    const jump = Math.abs(goal - U) > 1.5, was = U;
    if (jump) U = goal;
    else {
      U = clamp(U + (goal - U) * (1 - Math.exp(-dt / tau())), goal - .35, goal + .35);
      if (Math.abs(goal - U) < .0001) U = goal;
    }
    if (dirty || U !== was || jump) write(U, jump);
    dirty = false;
    if (U !== goal) id = requestAnimationFrame(step);
    else last = 0;
  };
  const kick = () => { if (!id) id = requestAnimationFrame(step); };
  return { kick, put: () => { U = read(); dirty = true; kick(); }, get U() { return U; } };
}

// ── pieces that set their own state ──
const FIND_HITS = { '0695': '13', 2675: '12', 4039: '07', 7305: '02' };
function findDialog(el, { text = '', found = 0, name = '' }) {
  const $ = (q) => el.querySelector(q);
  const field = (box, value, empty, on) => {
    box.classList.toggle('is-empty', !value);
    box.classList.toggle('is-focus', on);
    box.querySelector('span').textContent = value || empty;
  };
  field($('.find-dlg__text'), text, TEXT.listHint, !name);
  field($('.find-name'), name, TEXT.untitled, !!name);
  const keys = text.match(/\d{4}/g) || [];
  for (const chip of el.querySelectorAll('.find-chip')) {
    const i = keys.indexOf(chip.dataset.key);
    chip.hidden = i < 0;
    chip.dataset.status = i >= 0 && i < found ? (FIND_HITS[chip.dataset.key] ? 'one' : 'none') : 'pending';
  }
  el.dataset.results = !keys.length ? 'none' : found < keys.length ? 'looking' : 'found';
  $('.find-dlg__sum b').textContent = TEXT.found(found);
  $('.find-btn--add').textContent = TEXT.add(found);
  const ready = keys.length > 0 && found >= keys.length;
  for (const q of ['.find-btn--add', '.find-btn--main']) $(q).classList.toggle('is-off', !ready);
}
function findTerm(el, typed, lines, caret) {
  const [you, ...rest] = el.querySelectorAll('.find-l');
  you.classList.toggle('is-on', typed > 0 || caret);
  you.firstElementChild.textContent = FIND_ASK.slice(0, typed).join('');
  you.lastElementChild.classList.toggle('is-on', caret);
  rest.forEach((line, i) => line.classList.toggle('is-on', i < lines));
}
// The handwriting, as if written: the map holds its ink (R) and when each
// pixel of it is laid down (G·256 + B). Only what changed is touched.
async function writeOn(canvas) {
  const soft = .003, img = new Image();
  img.src = canvas.dataset.src;
  await img.decode();
  const w = canvas.width = img.naturalWidth, h = canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const src = ctx.getImageData(0, 0, w, h).data, out = ctx.createImageData(w, h), px = out.data, ink = [];
  for (let i = 0; i < w * h; i += 1) if (src[i * 4]) ink.push(i);
  const time = (i) => (src[i * 4 + 1] * 256 + src[i * 4 + 2]) / 65535;
  ink.sort((a, b) => time(a) - time(b));
  const idx = Uint32Array.from(ink), when = Float32Array.from(ink, time);
  for (const i of idx) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 255;
  const find = (v) => { let a = 0, b = when.length; while (a < b) { const m = (a + b) >> 1; if (when[m] < v) a = m + 1; else b = m; } return a; };
  let last = 0;
  ctx.clearRect(0, 0, w, h);
  return (p) => {
    const head = p * (1 + soft), lo = Math.min(head, last) - soft, hi = Math.max(head, last);
    if (head === last) return;
    for (let k = find(lo), end = find(hi + 1e-6); k < end; k += 1) px[idx[k] * 4 + 3] = src[idx[k] * 4] * clamp((head - when[k]) / soft);
    last = head;
    ctx.putImageData(out, 0, 0);
  };
}

// The canvases: the land under the photos, and the year's other photos.
const sized = (canvas, w, h, k = Math.min(devicePixelRatio || 1, 2)) => {
  if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(h * k); canvas.style.width = `${w}px`; canvas.style.height = `${h}px`; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  return [ctx, k];
};
function mapPainter(canvas, { size, box, world, near, lines }) {
  const path = (list, close) => { const p = new Path2D(); for (const r of list) { p.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) p.lineTo(r[i], r[i + 1]); if (close) p.closePath(); } return p; };
  const land = path(world, true), fine = path(near, true), states = path(lines), around = new Path2D();
  around.rect(-size, -size, size * 3, size * 3); around.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
  const deg = size / 360;
  return ({ cam, stems }, { W, H }, light) => {
    const [ctx, k] = sized(canvas, W, H), s = cam.s / deg, ink = light ? '0 0 0' : '255 255 255';
    // The file's middle is 0°, 0°.
    ctx.setTransform(k * s, 0, 0, k * s, k * (cam.ax - (cam.cx * deg + size / 2) * s), k * (cam.ay - (cam.cy * deg + size / 2) * s));
    ctx.fillStyle = `rgb(${ink} / ${light ? .075 : .1})`;
    ctx.save(); ctx.clip(around, 'evenodd'); ctx.fill(land); ctx.restore();
    ctx.fill(fine);
    const inside = clamp((cam.s - 12) / 24);
    if (inside) { ctx.strokeStyle = `rgb(${ink} / ${.12 * inside})`; ctx.lineWidth = 1 / s; ctx.stroke(states); }
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.lineWidth = 1;
    for (const [x, y, x1, y1, o] of stems) {
      if (o < .01) continue;
      ctx.strokeStyle = `rgb(${ink} / ${.4 * o})`; ctx.fillStyle = `rgb(${ink} / ${.9 * o})`;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill();
    }
  };
}
// Which photo is where: shot in runs, as photos are. The same every time.
export function yearTiles(Y, count) {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const tiles = [];
  let photo = 0, left = 0;
  MONTHS.forEach((full, m) => {
    const n = Math.round(full * Y.cols * Y.per);
    for (let i = 0; i < n; i += 1) {
      if (!left) { photo = (photo + 23) % count; left = 1 + Math.floor(rnd() * 4); }
      left -= 1;
      const col = i % Y.cols, row = m * Y.per + Math.floor(i / Y.cols), k = (row - Y.r0) * Y.bc + col - Y.c0;
      const z = 1 - rnd() * .24, a = rnd(), b = rnd();
      if (row >= Y.r0 && row < Y.r0 + Y.br && col >= Y.c0 && col < Y.c0 + Y.bc && k < BLOCK.length) continue;
      tiles.push({ col, row, photo, z, a, b });
    }
  });
  return tiles;
}
// The first photo and those that hang round it: each cut to its own shape, out
// of focus by how far it is from where the first one hangs, with its shadow.
const HUNG_VERT = `#version 300 es
in vec2 a; uniform vec2 uSize, uAt, uBox; uniform float uPad; out vec2 vP;
void main() { vP = a * (uBox / 2. + uPad); vec2 s = (uAt + vP) / uSize * 2. - 1.; gl_Position = vec4(s.x, -s.y, 0, 1); }`;
const HUNG_FRAG = `#version 300 es
precision highp float;
in vec2 vP; out vec4 color; uniform sampler2D uPic; uniform vec2 uBox, uCut; uniform vec3 uBack; uniform float uTex, uR, uB, uO, uDim, uLit, uShade;
float edge(vec2 p, vec2 h, float r) { vec2 q = max(abs(p) - h + r, 0.) / r; return (pow(pow(q.x, 2.6) + pow(q.y, 2.6), 1. / 2.6) - 1.) * r; }
void main() {
  if (uShade > 0.) { color = vec4(0, 0, 0, (1. - smoothstep(-uShade, uShade, edge(vP, uBox / 2., uR + uShade))) * uO); return; }
  float d = edge(vP, uBox / 2., uR), soft = max(uB, fwidth(d) * .75), a = 1. - smoothstep(-soft, soft, d);
  if (a <= 0.) discard;
  vec2 per = (1. - 2. * uCut) / uBox, uv = vP * per + .5; vec3 c = vec3(0);
  if (uB < .6) c = texture(uPic, clamp(uv, .002, .998)).rgb;
  else { // a round, even blur, brighter where it is bright, as a lens has it
    float lod = log2(max(uB * per.x * uTex * .32, 1.)), sum = 0.;
    for (int i = 0; i < 28; i++) {
      float t = float(i) * 2.39996, r = sqrt((float(i) + .5) / 28.);
      vec3 s = textureLod(uPic, clamp(uv + vec2(cos(t), sin(t)) * r * uB * per, .002, .998), lod).rgb;
      float w = 1. + 5. * pow(max(s.r, max(s.g, s.b)), 5.); c += s * w; sum += w;
    }
    c /= sum;
  }
  color = vec4(mix(c * mix(1., mix(1.03, .95, vP.y / uBox.y + .5), uLit), uBack, uDim) * a, a) * uO;
}`;
function hungPainter(canvas, photos, near, far) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const pr = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, HUNG_VERT], [gl.FRAGMENT_SHADER, HUNG_FRAG]]) { const it = gl.createShader(type); gl.shaderSource(it, text); gl.compileShader(it); gl.attachShader(pr, it); }
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
  gl.useProgram(pr); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const u = Object.fromEntries(['uSize', 'uAt', 'uBox', 'uPad', 'uCut', 'uBack', 'uTex', 'uR', 'uB', 'uO', 'uDim', 'uLit', 'uShade'].map((k) => [k, gl.getUniformLocation(pr, k)]));
  const texture = (pic, ar, side) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, pic); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    return { t, ar, side };
  };
  const own = {}, cell = document.createElement('canvas'), ctx = cell.getContext('2d');
  for (const id in photos) own[id] = texture(photos[id], photos[id].naturalWidth / photos[id].naturalHeight, photos[id].naturalWidth);
  const spare = SPARE.map((ar, i) => {
    const [sheet, k, across] = i < NEAR ? [near, i, 4] : [far, i - NEAR, 8], side = sheet.naturalWidth / across;
    cell.width = cell.height = side; ctx.drawImage(sheet, k % across * side, Math.floor(k / across) * side, side, side, 0, 0, side, side);
    return texture(cell, ar, side);
  });
  return (O, W, H, light) => {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(W * dpr), h = Math.round(H * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(u.uSize, W, H); gl.uniform3f(u.uBack, ...(light ? [1, 1, 1] : [.03, .03, .035]));
    const all = [...O.spare.map((q) => [q, spare[q.id]]), ...Object.entries(O.photos).map(([id, q]) => [q, own[id]])];
    for (const [q, pic] of all.sort(([p], [q]) => p.deep - q.deep)) {
      const x = q.x + q.w / 2, y = q.y + q.h / 2, o = q.o ?? 1, ar = q.w / q.h;
      gl.uniform2f(u.uBox, q.w, q.h); gl.uniform1f(u.uR, Math.max(q.rad * 1.25, .01));
      if (q.lit > 0) {
        const s = q.w * .11;
        gl.uniform2f(u.uAt, x, y + q.h * .07 * q.lit); gl.uniform1f(u.uShade, s); gl.uniform1f(u.uPad, s * 1.2); gl.uniform1f(u.uO, o * q.lit * (light ? .2 : .5));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      gl.bindTexture(gl.TEXTURE_2D, pic.t); gl.uniform1f(u.uTex, pic.side);
      gl.uniform2f(u.uAt, x, y); gl.uniform1f(u.uShade, 0); gl.uniform1f(u.uPad, q.b + 2); gl.uniform1f(u.uB, q.b); gl.uniform1f(u.uO, o); gl.uniform1f(u.uDim, q.dim); gl.uniform1f(u.uLit, q.lit);
      gl.uniform2f(u.uCut, ar < pic.ar ? (1 - ar / pic.ar) / 2 : 0, ar < pic.ar ? 0 : (1 - pic.ar / ar) / 2);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  };
}

function wallPainter(canvas, sheet) {
  const side = sheet.naturalWidth / 8, count = 57;
  return ({ year: Y }, color) => {
    const [ctx, k] = sized(canvas, Y.w + Y.label, Y.h, Math.max(Math.min(devicePixelRatio || 1, 2), Math.min(4, 128 / Y.p))); // sharp while it is still near
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.imageSmoothingQuality = 'high';
    const w = Y.p - Y.gap, r = clamp(Y.p * .07, 2, 14);
    for (const { col, row, photo, z, a, b } of yearTiles(Y, count)) {
      const x = Y.label + col * Y.p, y = row * Y.p, s = side * z;
      ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, w, w, r); ctx.clip();
      ctx.drawImage(sheet, photo % 8 * side + (side - s) * a, Math.floor(photo / 8) * side + (side - s) * b, s, s, x, y, w, w);
      ctx.restore();
    }
    ctx.fillStyle = color; ctx.globalAlpha = .55; ctx.textBaseline = 'middle';
    ctx.font = `${Y.label > 40 ? 13 : 10}px -apple-system, "PingFang SC", "Segoe UI", "Microsoft YaHei UI", sans-serif`;
    TEXT.months.forEach((name, m) => ctx.fillText(name, 0, m * Y.per * Y.p + w / 2));
  };
}

function start() {
  const root = document.documentElement;
  const film = document.querySelector('.film');
  if (!film || !root.classList.contains('film-on')) return;
  const $ = (s) => film.querySelector(s), $$ = (s) => [...film.querySelectorAll(s)];
  const byId = (s, key = 'id') => Object.fromEntries($$(s).map((el) => [el.dataset[key], el]));
  const pin = $('.film-pin');
  const E = {
    hung: $('.film-hung'), cover: $('.film-cover'), shade: $('.film-shade'), world: $('.film-world'), over: $('.film-over'), lib: $('.film-lib .lib'), overLib: $('.film-over .lib'), hero: $('.film-hero'),
    plate: $('.film-plate'), dark: $('.film-dark'), rail: $('.film-rail'), side: $('.lib-side'), gallery: $('.lib-gallery'), insp: $('.lib-insp'),
    bar: $('.lib-bar'), row: $('.lib-bar__row'), ring: $('.film-ring'), lights: $('.lib-lights'), libBox: $('.film-lib'),
    tools: $$('.lib-tool, .lib-title'), d3: $('.film-3d'), bg: $('.film-bg'), fg: $('.film-fg'), word: $('.film-word'), flat: $$('.film-flat'), cut: $$('.film-flat, .film-bg, .film-fg'),
    band: $('.film-band'), head: $('.film-head'), card: $('.film-card'), capsP: $$('.film-caps p'), glow: $('.film-glow'), lights5: $$('.film-glow > b'), scrim: $('.film-scrim'),
    cursor: $('.film-cursor'), phs: $$('.film-photos'), cardInfo: $('.film-card__info'), spin: $$('.mk-spin'),
    knob: $('.film-range'), num: $('.film-num'), frameCard: $('.film-p-frame'), info: $('.film-p-info'),
    stars: $$('.lib-rate__stars .lib-star'), lens: $('[data-chip="lens"]'), badge: $('.lib-badge'), clear: $('.lib-clear'),
    pop: $('.lib-pop--lens'), popRow: $$('.lib-pop--lens .lib-pop__row')[2],
    frames: $$('.film-fr'), hand: $('.film-hand'), rep: $('.film-rep'), after: $('.film-rep__after'), afterImg: $('.film-rep__after img'), seam: $('.film-rep > i'),
    lut: $('.film-lut'), graded: $$('.film-lut > img:not(:first-child)'), slice: $('.film-cut'), cutLines: $$('.film-cut i'), cutNums: $$('.film-cut b'), parts: $$('.film-part'), lutTiles: $$('.mk-lut span'), panels: $('.mk-cut b'), exportN: $('.mk-cut .mk-go'), mkHand: $('.mk-hand'), mkRep: $('.mk-rep'), handText: $('.mk-input__text'), handInput: $('.mk-input'), tpl: $$('.mk-tpl'),
    orgSide: $('.film-side .org-side'), trip: $('[data-id="trip"]'), drag: $('.film-badge'),
    groups: $$('.film-group'), grow: byId('.film-grow', 'tag'), chips: $$('.film-chip'),
    por: byId('.film-por'), face: byId('.film-face'), person: byId('.film-person'), nameField: $('.film-pop .ppl-pop'), nameText: $('.film-pop b'), namePop: $('.film-pop'),
    dlg: $('.find-dlg'), term: $('.find-term'), note: $('.film-note'), map: $('.film-map'), wall: $('.film-wall'), far: $('.film-far'), towns: byId('.film-town'), zoom: $('.film-p-zoom .film-range'), zoomCard: $('.film-p-zoom'), say: $('.film-say'), sayText: $('.film-say b'), svh: $('.film-svh'), end: $('.film-end'),
  };
  const soft = Object.fromEntries($$('.film-ph').map((el) => [el.dataset.id, [...el.querySelectorAll('img')]]));
  const photos = byId('.film-ph'), tiles = byId('.lib-tile');
  const pieces = { 'p-hand': $('.film-p-hand'), 'p-rep': $('.film-p-rep'), 'p-lay': $('.film-p-lay'), 'p-lut': $('.film-p-lut'), 'p-cut': $('.film-p-cut'), 'p-dlg': $('.film-p-dlg'), 'p-term': $('.film-p-term'), 'p-zoom': $('.film-p-zoom'), 'p-say': $('.film-p-say'), side: $('.film-side'), pop: E.namePop };
  $$('.lib-insp__stars .lib-star').forEach((el) => el.classList.add('is-on'));

  // The big pictures after the first screen's, in the film's order; until a
  // layer can be drawn the film does without it.
  // The captions, a character at a time (a word, in English): what one turns
  // on is bright, the rest quiet. Read aloud, each is its own plain line.
  for (const line of E.capsP) {
    const said = document.createElement('span');
    said.className = 'film-said';
    said.textContent = line.textContent;
    let i = 0;
    const cut = (node) => {
      const out = [];
      for (const part of node.textContent.match(/[A-Za-z]+[,.?]?|\s+|./gu) || []) {
        if (!part.trim()) { out.push(document.createTextNode(' ')); continue; }
        const el = document.createElement('span');
        el.textContent = part;
        el.style.setProperty('--i', i);
        i += zh ? 1 : Math.ceil(part.length / 2);
        out.push(el);
      }
      return out;
    };
    const shown = document.createElement('span');
    shown.className = 'film-line';
    shown.ariaHidden = 'true';
    const parts = [...line.childNodes].map((node) => {
      const box = document.createElement(node.nodeName === 'B' ? 'b' : 'i');
      box.append(...cut(node));
      return box;
    });
    shown.replaceChildren(...parts.flatMap((part, k) => (k ? [document.createElement('wbr'), part] : [part])));
    line.replaceChildren(said, shown);
  }
  // The details, on the panel under the photo where there's no room beside it.
  for (const sec of [...$$('.film-rail .ed-sec')].slice(0, 3)) E.cardInfo.append(sec.cloneNode(true));
  let layers = false, draw = null, drawMap = null, drawWall = null, drawHung = null;
  const ready = (el) => { el.src = el.dataset.src; return el.decode().catch(() => {}); };
  const later = async () => {
    // The opening first: without its sheets, or without WebGL, the window's own photos come by themselves.
    const load = async (src) => { const img = new Image(); img.src = src; await img.decode(); return img; };
    const own = Object.fromEntries([...ORDER.filter((id) => id !== FIRST && id !== '05').map((id) => [id, soft[id][0]]), ['05', $('.film-hero img.film-flat')], [FIRST, E.cover.firstElementChild]]);
    await Promise.all(Object.values(own).map((img) => img.decode().catch(() => {})));
    await Promise.all([load(E.hung.dataset.src), load(E.hung.dataset.farSrc)]).then(([near, far]) => {
      drawHung = hungPainter(E.hung, own, near, far);
      E.hung.addEventListener('webglcontextlost', () => { drawHung = null; clock.put(); });
      clock.put();
    }).catch(() => {});
    await Promise.all([ready(E.bg), ready(E.fg)]);
    layers = E.bg.naturalWidth > 0 && E.fg.naturalWidth > 0;
    clock.put();
    // Everything else in the order the film comes to it.
    const full = $('.film-flat--full');
    const first = [full, ...$$('.film-fr, .film-hand img, .mk-hand img, .film-rep img, .film-lut img, .mk-lut img, .film-part img, .film-side img, .film-pors img, .film-ph .film-soft')].filter((el) => !el.src);
    full.decode && ready(full).then(() => full.classList.add('is-ready'));
    for (const el of first.slice(1)) { if (el.closest('.film-pors, .film-ph')) el.fetchPriority = 'low'; el.src = el.dataset.src; }
    draw = await writeOn($('.film-hand canvas'));
    clock.put();
    const [land, sheet] = await Promise.all([fetch(E.map.dataset.src).then((r) => r.json()), (async () => { const img = new Image(); img.src = E.wall.dataset.src; await img.decode(); return img; })()]);
    drawMap = mapPainter(E.map, land); drawWall = wallPainter(E.wall, sheet);
    prev.map = prev.wall = null;
    clock.put();
  };

  // Every style is written only when it changed.
  const last = new Map();
  const css = (el, prop, value) => {
    let m = last.get(el);
    if (!m) last.set(el, m = {});
    if (m[prop] === value) return;
    m[prop] = value;
    if (prop.startsWith('--')) el.style.setProperty(prop, value); else el.style[prop] = value;
  };
  const n = (v) => Math.round(v * 1000) / 1000, n5 = (v) => Math.round(v * 1e5) / 1e5;
  const see = (el, o, shown = 'visible') => { css(el, 'visibility', o < .004 ? 'hidden' : shown); if (o >= .004) css(el, 'opacity', n(o)); return o >= .004; };
  const once = (key, value, f) => { if (prev[key] !== value) { prev[key] = value; f(value); } };
  // A picture laid out `base` wide, shown in a box: scaled, cut, rounded.
  const put = (el, f, base, clip = el) => {
    const k = f.w / base, h = base * f.h / f.w, cx = f.cx || 0, cy = f.cy || 0, cb = f.cb ?? cy;
    css(el, 'transform', `translate(${n(f.x)}px, ${n(f.y)}px) scale(${n5(k)})`);
    css(clip, 'clipPath', squircle(base * cx, h * cy, base * (1 - cx), h * (1 - cb), f.rad / k));
  };
  let slider = { x: 0, y: 0, w: 0 }, zoomer = slider, L, top = 0, prev = {}, capAt = 0, capTimer = 0;

  const caption = (i, jump) => {
    const shown = prev.capShown ?? -1;
    clearTimeout(capTimer);
    if (i === shown) return;
    const set = () => {
      E.capsP.forEach((el, k) => el.classList.toggle('is-on', k === i));
      prev.capShown = i;
      capAt = performance.now();
    };
    const wait = jump || shown < 0 ? 0 : 450 - (performance.now() - capAt);
    if (wait > 0) capTimer = setTimeout(set, wait); else set();
  };

  const write = (U, jump) => {
    const S = state(U, L), c = S.cam;
    pin.classList.toggle('is-jump', jump);
    // ── the window ──
    const wt = `translate(${n(c.ax - c.cx * c.s)}px, ${n(c.ay - c.cy * c.s)}px) scale(${n5(c.s)})`;
    if (see(E.world, Math.min(S.win, S.chrome.plate > .004 ? 1 : 0))) {
      css(E.world, 'transform', wt);
      css(E.over, 'transform', wt);
      css(E.plate, 'opacity', n(S.chrome.plate));
      if (see(E.libBox, S.chrome.lib, 'inherit')) {
        css(E.gallery, 'background', S.chrome.plate < 1 ? `color-mix(in srgb, var(--lib-panel) ${Math.round(S.chrome.plate * 100)}%, transparent)` : '');
        css(E.side, 'opacity', n(S.chrome.side)); css(E.side, 'transform', `translateX(${n(-28 * (1 - S.chrome.side))}px)`);
        css(E.insp, 'opacity', n(S.chrome.insp)); css(E.insp, 'transform', `translateX(${n(28 * (1 - S.chrome.insp))}px)`);
        for (const el of E.tools) { css(el, 'opacity', n(S.chrome.tool)); css(el, 'transform', `translateY(${n(-14 * (1 - S.chrome.tool))}px)`); }
        css(E.bar, 'opacity', n(S.bar)); css(E.bar, 'transform', `translateY(${n(-8 * (1 - S.bar))}px)`);
        css(E.row, 'transform', `translateX(${n(-S.barScroll)}px)`);
        for (const id of ORDER) {
          const t = S.slots[id], el = tiles[id];
          css(el, 'transform', `translate(${n(t.x - 216)}px, ${n(t.y - 8)}px)`);
          css(el, 'opacity', n(t.o * S.chrome.names));
        }
      }
      css(E.lights, 'opacity', n(S.chrome.plate));
      css(E.ring, 'opacity', n(S.ring)); css(E.ring, 'transform', `translate(${n(S.hero.slot.x)}px, ${n(S.hero.slot.y)}px)`);
      css(E.dark, 'opacity', n(S.black));
      see(E.rail, S.rail, 'inherit'); css(E.rail.firstElementChild, 'transform', `translateX(${n(28 * (1 - S.rail))}px)`);
    }
    css(E.over, 'visibility', U > T.popOpen - .1 && U < T.popShut + .3 ? 'visible' : 'hidden');
    // the grid's photos end with the panel
    for (const box of E.phs) css(box, 'clipPath', U > T.settled[0] && U < T.grow[0] ? `inset(-200px -200px ${n(L.H - (c.ay + (L.winH - 8 - c.cy) * c.s))}px -200px)` : 'none');
    if (see(E.glow, S.glow * (L.wide ? 1 : .68))) E.lights5.forEach((el, i) => { css(el, 'transform', `translate(${n(S.lights[i].x)}px, ${n(S.lights[i].y)}px)`); css(el, 'opacity', n(S.lights[i].o)); });
    // ── the opening ──
    const O = S.open, hung = O && drawHung;
    if (see(E.cover, O && !hung ? O.o : 0)) put(E.cover, { ...cover(O.first, FIRST_AR), rad: O.first.rad }, 1200);
    see(E.shade, S.head.o);
    if (see(E.hung, hung ? O.o : 0)) once('hung', `${n5(U)},${L.W},${L.lvh},${root.dataset.theme}`, () => drawHung(O, L.W, L.lvh, root.dataset.theme === 'light')); else prev.hung = null;
    once('onPhoto', !!O?.over, (v) => root.classList.toggle('film-over-photo', v));
    // ── the photos ──
    const away = hung && U < T.settled[0]; // drawn above, for now
    for (const id in photos) {
      const q = S.tiles[id], el = photos[id];
      if (!see(el, away ? 0 : q.o)) continue;
      // Out of focus: the first blur comes over the sharp one, which goes; then the second.
      const b = q.b || 0, [sharp, a1, b1] = soft[id];
      css(a1, 'opacity', n(clamp(b * 4) * (1 - clamp(b * 4 - 3)))); css(b1, 'opacity', n(clamp(b * 4 - 2)));
      css(sharp, 'opacity', n(1 - clamp(b * 4 - 1)));
      if (S.p2 || S.open) put(el, q, 480, sharp);
      else {
        const k = q.w * q.sc / 480;
        css(el, 'transform', `translate(${n(q.x + q.w * (1 - q.sc) / 2)}px, ${n(q.y + q.h * (1 - q.sc) / 2)}px) scale(${n5(k)})`);
        css(sharp, 'clipPath', squircle(0, 0, 480, 360, q.r));
      }
    }
    for (const box of E.phs) css(box, '--num', n(S.num));
    const h = S.hero, k = h.w / 1320, d = S.d3, d3 = d.on && layers;
    if (see(E.hero, away ? 0 : S.heroO)) {
      css(E.hero, 'transform', `translate(${n(h.x)}px, ${n(h.y)}px) scale(${n5(k)})`);
      const flatNow = !d.on || (d.rx === 0 && d.fg === 0);
      // Cut and rounded on each layer: the box itself has to keep its depth.
      const HH = 866.58, cut = squircle(1320 * h.crop, HH * (h.cropY || 0), 1320 * (1 - h.crop), HH * (1 - (h.cropB ?? h.cropY ?? 0)), h.rad / k);
      for (const el of E.cut) css(el, 'clipPath', cut);
      css(E.word, 'clipPath', flatNow && (h.crop > 0 || h.cropY > 0) ? cut : 'none');
      css(E.d3, 'visibility', d.on ? 'inherit' : 'hidden');
      css(E.bg, 'visibility', d3 ? 'inherit' : 'hidden'); css(E.fg, 'visibility', d3 ? 'inherit' : 'hidden');
      for (const el of E.flat) css(el, 'visibility', d3 ? 'hidden' : 'inherit');
      if (d.on) {
        const deep = !flatNow;
        css(E.d3, 'transformStyle', deep ? 'preserve-3d' : 'flat');
        css(E.d3, 'transform', deep ? `perspective(2600px) scale(${n(d.sc)}) rotateX(${n(d.rx)}deg) rotateY(${n(d.ry)}deg)` : 'none');
        css(E.bg, 'transform', deep ? `translateZ(${n(d.bg)}px) scale(${n(d.bgS)})` : 'none');
        css(E.fg, 'transform', deep ? `translateZ(${n(d.fg)}px)` : 'none');
        css(E.word, 'transform', deep ? `translateY(${n(d.wordY)}px) translateZ(${n(d.word)}px) rotateY(${n(d.turn)}deg)` : `translateY(${n(d.wordY)}px)`);
        css(E.word, 'zIndex', !deep && d.front ? 2 : 0);
        css(E.word, 'opacity', n(d.wordO));
      }
      css(E.band, 'visibility', S.frame > 0 ? 'inherit' : 'hidden');
      css(E.band, 'clipPath', `inset(-90px -90px ${n((1 - S.frame) * 158.9 - 90 * seg(S.frame, .9, 1))}px -90px)`);
    } else for (const el of [E.d3, E.bg, E.fg, E.band, ...E.flat]) css(el, 'visibility', 'hidden');
    // ── its panel ──
    const CK = L.card.k;
    see(E.card, S.card);
    css(E.card, 'transform', `translate(${n(L.card.x)}px, ${n(L.card.y + 14 * (1 - S.card))}px) scale(${n5(CK)})`);
    if (see(E.frameCard, S.frameO)) css(E.frameCard, 'transform', `translate(${n(L.frameAt.x)}px, ${n(L.frameAt.y)}px) scale(${n5(L.frameAt.k)})`);
    if (see(E.info, S.infoO)) css(E.info, 'transform', `translate(${n(L.infoAt.x)}px, ${n(L.infoAt.y)}px) scale(${n5(L.infoAt.k)})`);
    once('pos', S.pos, (v) => { E.knob.style.setProperty('--v', v / 100); E.num.textContent = v; });
    // ── the second half ──
    const C = S.cast;
    for (const id in pieces) {
      const q = C[id], el = pieces[id];
      if (see(el, q ? q.o : 0)) css(el, 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.k)})`);
    }
    for (const [el, id, ar, base, fy] of [[E.hand, 'hand', 4 / 3, 1320, .2], [E.rep, 'rep', 1511 / 1079, 1320, .4], [E.lut, 'lut', 1.5, 1320, .5]]) {
      const q = C[id], on = q && q.x < L.W && q.x + q.w > 0 && q.y < L.H;
      const wait = id === 'hand' && q && U < P.pan1 + .42 ? 1 - .62 * smooth(clamp(Math.abs(q.x + q.w / 2 - L.W / 2) / (L.W * .5))) : 1;
      if (see(el, on ? q.o * wait : 0)) put(el, { ...cover(q, ar, fy), rad: q.rad }, base);
    }
    E.frames.forEach((el, i) => {
      const q = C[`fr${i}`], on = q && q.x < L.W && q.x + q.w > 0;
      // The one in the middle is lit; the ones beside it wait.
      const far = q ? clamp(Math.abs(q.x + q.w / 2 - L.W / 2) / (L.W * .5)) : 1;
      if (see(el, on ? (1 - .62 * smooth(far)) * smooth(seg(U, 6.94, 7.06)) : 0)) css(el, 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.w / 1200)})`);
    });
    E.graded.forEach((el, i) => css(el, 'opacity', n(S.graded[i])));
    E.parts.forEach((el, i) => {
      const q = C[`part${i}`];
      if (!see(el, q && q.x < L.W && q.x + q.w > 0 ? q.o : 0)) return;
      const k = q.w / 440, x = i * 440, y = 440 / 3; // its third of the photo, 1320 across
      css(el, 'transform', `translate(${n(q.x - x * k)}px, ${n(q.y - y * k)}px) scale(${n5(k)})`);
      css(el, 'clipPath', squircle(x, y, x + 440, y + 440 / .75, q.rad / k));
    });
    if (see(E.slice, S.cut.o)) {
      // Two panels are the whole of a 3:2 photo, three a band across it.
      const r = L.lutAt.photo, t = S.cut.three, box = E.slice.firstElementChild, inset = (r.h - r.w / 2.25) / 2 * t;
      css(E.slice, 'transform', `translate(${n(r.x)}px, ${n(r.y)}px)`); css(E.slice, 'width', `${n(r.w)}px`); css(E.slice, 'height', `${n(r.h)}px`); css(E.slice, 'borderRadius', `${n(13 * L.ru)}px`);
      css(box, 'top', `${n(inset)}px`); css(box, 'bottom', `${n(inset)}px`);
      const at = [0, lerp(1 / 2, 1 / 3, t), lerp(1, 2 / 3, t)];
      E.cutLines.forEach((el, i) => { css(el, 'left', `${n(at[i + 1] * 100)}%`); css(el, 'opacity', i ? n(clamp(t * 8)) : 1); });
      E.cutNums.forEach((el, i) => { css(el, 'left', `calc(${n(at[i] * 100)}% + 8px)`); css(el, 'opacity', i < 2 ? 1 : n(smooth(seg(t, .5, .9)))); });
    }
    once('lut', S.lut, (v) => E.lutTiles.forEach((el, i) => el.classList.toggle('is-on', i === v)));
    once('panels', S.panels, (v) => { E.panels.textContent = v; E.exportN.textContent = TEXT.cut(v); });
    if (draw) once('write', S.write, (v) => draw(v));
    css(E.after, 'clipPath', `inset(0 ${n((1 - S.wipe) * 100)}% 0 0)`);
    css(E.seam, 'transform', `translateX(${n(1320 * S.wipe)}px)`); css(E.seam, 'opacity', S.wipe > 0 && S.wipe < 1 && E.afterImg.naturalWidth ? 1 : 0);
    if (S.hand === 'busy' || S.rep === 'busy') for (const el of E.spin) css(el, 'rotate', `${n(S.spin)}deg`);
    once('hand', S.hand, (v) => { E.mkHand.dataset.state = v; });
    once('typed', S.typed, (v) => { E.handText.textContent = 'Golden Hour'.slice(0, v); E.handInput.classList.toggle('is-empty', !v); });
    once('rep', S.rep, (v) => { E.mkRep.dataset.state = v; });
    once('lay', S.lay, (v) => E.tpl.forEach((el, i) => el.classList.toggle('is-on', i === (v ? E.tplB : E.tplA))));
    once('over', S.over, (v) => E.trip.classList.toggle('is-drop', v));
    once('dropped', S.dropped, (v) => {
      E.trip.classList.toggle('is-empty', !v);
      E.trip.querySelector('.org-row__meta').textContent = TEXT.items(v ? 6 : 0);
    });
    if (see(E.drag, S.badge) && S.badgeAt) css(E.drag, 'transform', `translate(${n(S.badgeAt.x)}px, ${n(S.badgeAt.y)}px)`);
    E.groups.forEach((el, i) => { const q = C[`g${i}`]; if (see(el, q ? q.o : 0)) css(el, 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.k)})`); });
    const tagged = U > P.chips - .1 && U < P.tagsOut + .3;
    E.chips.forEach((el, i) => { const q = C[`chip${i}`]; if (see(el, tagged && q ? q.o : 0)) css(el, 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.k)})`); });
    if (tagged) {
      const count = {};
      L.chips.forEach((ch) => { const t = smooth(seg(U, ch.lands - .02, ch.lands + .05)), e = count[ch.to] || (count[ch.to] = { o: 0, a: 0, n: 0 }); e.o = Math.max(e.o, t); if (ch.alias) e.a = t; if (t > .5) e.n += 1; });
      for (const tag in count) { const el = E.grow[tag]; css(el, '--o', n(count[tag].o)); css(el, '--a', n(count[tag].a)); once(`n${tag}`, count[tag].n, (v) => { el.lastElementChild.textContent = TEXT.photos(Math.max(1, v)); }); }
    }
    const peopled = U > P.people - .05 && U < P.peopleOut + .4;
    for (const id in E.por) {
      const q = C[`por-${id}`], f = C[`face-${id}`];
      if (see(E.por[id], peopled ? q.o : 0)) css(E.por[id], 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.w / 280)})`);
      if (see(E.face[id], peopled ? f.o : 0)) { css(E.face[id], 'transform', `translate(${n(f.x)}px, ${n(f.y)}px) scale(${n5(f.w / 200)})`); css(E.face[id], '--ring', `${n(f.ring * 200 / f.w)}px`); }
    }
    for (const s of PEOPLE) { const q = C[`person-${s}`]; if (see(E.person[s], peopled ? q.o : 0)) css(E.person[s], 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.k)})`); }
    S.named.forEach((v, i) => once(`named${i}`, v, () => { E.person[PEOPLE[i]].firstElementChild.dataset.state = v ? 'named' : 'unnamed'; }));
    once('nameTyped', S.nameTyped, (v) => { E.nameText.textContent = TEXT.name.slice(0, v); E.nameField.dataset.state = v ? 'typed' : 'empty'; });
    see(E.note, S.note);
    // ── the map, the year, the words ──
    if (see(E.map, S.map && drawMap ? S.map.o : 0)) { const light = root.dataset.theme === 'light'; once('map', JSON.stringify([S.map, L.W, L.H, light]), () => drawMap(S.map, L, light)); }
    for (const id in E.towns) { const q = S.towns[id]; if (see(E.towns[id], q ? q.o : 0)) css(E.towns[id], 'transform', `translate(${n(q.x)}px, ${n(q.y)}px)`); }
    if (see(E.far, S.wall && drawWall ? S.wall.o : 0)) {
      once('cut', n(L.year.y + L.year.h), (v) => E.far.style.setProperty('--cut', `${v}px`));
      once('wall', `${L.W},${L.H},${root.dataset.theme}`, () => drawWall(L, getComputedStyle(E.zoomCard).color));
      css(E.wall, 'transform', `translate(${n(S.wall.x - L.year.label * S.wall.s)}px, ${n(S.wall.y)}px) scale(${n5(S.wall.s)})`);
    }
    once('zoom', n(S.zoom), (v) => E.zoom.style.setProperty('--v', v));
    once('said', `${S.said},${S.saying}`, () => { E.sayText.textContent = SAY.slice(0, S.said).join(''); E.say.classList.toggle('is-empty', !S.said); E.say.classList.toggle('is-focus', S.saying); });
    once('dlg', `${S.paste}${S.keys}${S.dlgName}`, () => findDialog(E.dlg, { text: S.paste ? TEXT.list : '', found: S.keys, name: S.dlgName ? TEXT.picks : '' }));
    once('term', `${S.ask},${S.lines},${S.caret}`, () => findTerm(E.term, S.ask, S.lines, S.caret));
    // Always there for a keyboard or a screen reader; focus brings it on.
    css(E.end, 'opacity', n(S.end));
    css(E.end, 'pointer-events', S.end < .5 ? 'none' : 'auto');
    // ── the words, the pointer ──
    see(E.head, S.head.o); css(E.head, 'transform', `translateY(${n(S.head.y)}px)`);
    css(E.scrim, 'opacity', n(S.scrim));
    caption(S.cap, jump);
    const p = S.cursor;
    if (p.zoom) { p.x = L.zoomCard.x + (zoomer.x + zoomer.w * p.pos) * L.zoomCard.k; p.y = L.zoomCard.y + zoomer.y * L.zoomCard.k; }
    else if (p.slider) { p.x = L.card.x + (slider.x + slider.w * p.pos) * CK; p.y = L.card.y + slider.y * CK; }
    if (see(E.cursor, p.o)) css(E.cursor, 'transform', `translate(${n(p.x)}px, ${n(p.y)}px)`);
    once('down', !!p.down, (v) => E.cursor.classList.toggle('is-down', v));
    // ── what switches ──
    once('stars', S.stars, (v) => E.stars.forEach((el, i) => el.classList.toggle('is-on', i < v)));
    const filters = (S.stars > 0 ? 1 : 0) + (S.picked ? 1 : 0);
    once('filters', filters, (v) => { E.lib.dataset.filters = v; E.badge.textContent = v; E.clear.textContent = TEXT.clear(v); });
    once('barOn', U >= T.bar[0], (v) => { E.lib.dataset.bar = v ? 'on' : ''; });
    once('pop', S.pop, (v) => { E.overLib.dataset.pop = v ? 'lens' : ''; });
    once('picked', S.picked, (v) => {
      E.lens.classList.toggle('is-active', v);
      E.lens.firstElementChild.textContent = v ? 'RF24-70mm F2.8 L IS USM' : TEXT.lens;
      E.pop.classList.toggle('has-pick', v);
      E.popRow.classList.toggle('is-on', v);
    });
    once('set', true, () => pin.classList.add('is-set'));
    pin.dataset.u = n(U);
  };

  // What the layout has to know of the pieces: measured in their own pixels.
  const inside = (el, box, base) => { const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(), k = b.width / base; return { x: (r.left - b.left) / k, y: (r.top - b.top) / k, w: r.width / k, h: r.height / k }; };
  const coverWas = () => { const was = E.trip.classList.contains('is-empty'); E.trip.classList.remove('is-empty'); const r = inside(E.trip.querySelector('.org-row__cover'), E.orgSide, E.orgSide.offsetWidth); E.trip.classList.toggle('is-empty', was); return r; };
  const fit = () => {
    const k = inside(E.knob, E.card, 380);
    slider = { x: k.x + 9, y: k.y + k.h / 2, w: k.w - 18 };
    const z = inside(E.zoom, E.zoomCard, E.zoomCard.offsetWidth);
    zoomer = { x: z.x + 9, y: z.y + z.h / 2, w: z.w - 18 };
    const chips = E.chips.map((el) => {
      const to = E.grow[el.dataset.to], box = to.closest('.film-group'), r = inside(to, box, box.offsetWidth);
      return { from: el.dataset.from, to: el.dataset.to, w: el.offsetWidth, group: E.groups.indexOf(box), rowX: 0, rowY: r.y + 2, alias: el.textContent !== el.dataset.to };
    });
    E.head.style.top = '';
    L = layout(pin.clientWidth, E.svh.offsetHeight, { endH: E.end.offsetHeight, lvh: E.glow.offsetHeight, sideW: E.orgSide.offsetWidth, barScroll: inside(E.lens, E.row, E.row.offsetWidth).x + 220 - LENS_X, headY: E.head.offsetTop, headH: E.head.offsetHeight, chips, tripRow: inside(E.trip, E.orgSide, E.orgSide.offsetWidth), tripCover: coverWas() });
    top = film.getBoundingClientRect().top + scrollY;
    E.head.style.top = L.wide ? `${n(L.headY)}px` : `${HEAD_MID * 100}svh`;
    E.head.style.translate = L.wide ? '-50%' : '-50% -50%';
    // Upright, the window is as tall as the stage has room for.
    film.style.setProperty('--win-h', `${L.winH}px`);
    film.style.setProperty('--gal-w', `${L.phone ? 494 : 664}px`);
  };
  // The two layouts the collage goes through, among the panel's nine.
  E.tplB = Math.max(0, E.tpl.findIndex((el) => el.dataset.id === '6-big-5' || el.dataset.tpl === '6-big-5'));
  E.tplA = Math.max(0, E.tpl.findIndex((el) => el.dataset.id === '6-2x3' || el.dataset.tpl === '6-2x3'));

  film.style.setProperty('--lens-x', `${LENS_X}px`);
  film.style.setProperty('--film-screens', END * PACE + 1);
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const frozen = new URLSearchParams(location.search).get('at');
  const RESTS = [0, 1.6, 2.92, 3.55, 4.5, 5.3, 6.95, 7.48, 7.94, 8.4, 8.86, 9.32, 10.75, 11.94, 13, 13.7, 14.38, 15.55, 16.69, 18.12, 20.26, 21.08, 21.92, 23.46, 25, 26.48, 27.44, END];
  const read = () => {
    if (frozen !== null) return clamp(+frozen, 0, END);
    const U = clamp((scrollY - top) / (L.H * PACE), 0, END);
    // Asked for less motion: the same pictures, one after another, unmoving.
    return still.matches ? RESTS.filter((r, i) => U >= (i ? (RESTS[i - 1] + r) / 2 : 0)).at(-1) : U;
  };
  let touch = false, idle = 0;
  E.end.addEventListener('focusin', () => { if (frozen === null) scrollTo({ top: top + END * PACE * L.H, behavior: 'instant' }); });
  addEventListener('touchstart', () => { touch = true; }, { passive: true, once: true });
  fit();
  const clock = makeClock({ read, write, tau: () => (still.matches ? 1 : touch ? 45 : 85) });
  write(read(), true);
  (window.requestIdleCallback || ((f) => setTimeout(f, 200)))(() => later().catch(() => {}));
  const theme = () => { E.lib.dataset.theme = E.overLib.dataset.theme = root.dataset.theme === 'light' ? 'light' : 'dark'; };
  theme();
  new MutationObserver(() => { theme(); clock.put(); }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  // Promoted while they move; let go at rest, so they're drawn sharp.
  let raw = 0, vw = innerWidth;
  const keep = () => { if (innerWidth === vw && E.svh.offsetHeight === L.H) raw = (scrollY - top) / L.H; };
  addEventListener('scroll', () => {
    keep();
    pin.classList.add('is-moving');
    clearTimeout(idle);
    idle = setTimeout(() => pin.classList.remove('is-moving'), 600);
    clock.kick();
  }, { passive: true });
  // A resize, a turn of the phone, keeps the moment.
  const resized = () => {
    if (pin.clientWidth === L.W && E.svh.offsetHeight === L.H) return;
    fit();
    vw = innerWidth;
    if (frozen === null && raw > 0) scrollTo({ top: top + raw * L.H, behavior: 'instant' });
    clock.put();
  };
  const watch = new ResizeObserver(resized);
  watch.observe(pin);
  watch.observe(E.svh);
  keep();
  document.fonts?.ready.then(() => { fit(); clock.put(); });
}
if (typeof document !== 'undefined') {
  try { start(); } catch (error) {
    // The plain page, without the places the film had put things.
    document.documentElement.classList.remove('film-on');
    for (const el of document.querySelectorAll('.film-pin > [style]')) el.removeAttribute('style');
    throw error;
  }
}

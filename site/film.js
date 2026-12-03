// The scroll film. state(U, L) says what is on the stage when the page has
// scrolled U screens into it: no DOM, no time, no randomness, so it runs
// backwards as well as forwards and a reload lands on the same picture. Only
// the stars, the lens list, the caption and the panel's page switch by
// themselves, with CSS transitions, when U crosses their moment.
//
// ?at=3.2 draws that one moment and stops.

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (v, a, b) => clamp((v - a) / (b - a));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const smoother = (t) => t * t * t * (t * (6 * t - 15) + 10); // at rest at both ends
const out3 = (t) => 1 - (1 - t) ** 3;
const rectMix = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });

// The film's own time, U. The page scrolls PACE screens for one of it.
export const END = 18.3;
const PACE = .9;
const T = {
  headOut: [.12, .4],
  land: [.02, 1.28], flight: .66, pullBack: [.24, 1.34],
  plate: [.5, .92], side: [.82, 1.12], tool: [.9, 1.18], insp: [.94, 1.24], names: [1.1, 1.32],
  rest1: [1.36, 1.72],
  push: [1.72, 2.02], bar: [1.78, 2], stars: 2.24,
  leave1: [2.28, 2.54], close1: [2.4, 2.76], rows: [2.54, 2.9], barScroll: [2.56, 2.8],
  popOpen: 2.8, pick: 2.94, leave2: [2.98, 3.2], close2: [3.08, 3.4], dive: [3.12, 3.46], popShut: 3.1,
  rest2: [3.46, 3.6],
  grow: [3.58, 4.3], black: [3.9, 4.24], rail: [4.12, 4.36], rest3: [4.36, 4.58],
  solo: [4.56, 4.96], winOut: [4.52, 4.74], card: [4.68, 4.94],
  wordIn: [4.88, 5.1], tilt: [5.04, 5.38], sep: [5.08, 5.4],
  through: [5.36, 5.9], shut: [5.86, 6.2],
  frame: [6.34, 6.62], cardFrame: 6.36, cardOut: [6.58, 6.74], centre: [6.58, 6.9], frameOff: [8.6, 8.61],
};
const P = {
  pan1: 7.02, hand: [7.3], type: [7.42, 7.6], gen: 7.64, result: 7.78, write: [7.78, 8.28], handOut: 8.4,
  rep: [8.78], repPick: 8.94, repGo: 9.0, wipe: [9.08, 9.52], repOut: 9.6,
  gather: 9.66, lay: 10.08, layPick: 10.24, morph: 10.26, layOut: 10.8,
  stack: 10.86, side: 10.94, drag: 11.34, over: 11.62, drop: 11.74, counted: 11.84, sideOut: 12.02,
  tags: 11.94, chips: 12.4, groups: 12.44, sort: 12.62, tagsOut: 13.46,
  people: 13.5, ring: 14.0, lift: 14.18, merge: 14.66, name: 14.98, typeName: [15.06, 15.16], named: 15.22, peopleOut: 15.56,
  grid: 15.6, dlg: 15.78, paste: 15.98, found1: [16.02, 16.14], dim: 16.16, found: 16.3, dlgOut: 16.82,
  term: 16.86, ask: [16.98, 17.2], lines: [17.22, 17.5], asked: 17.3, termOut: 17.74,
  end: 17.72, words: [18.02, 18.2],
};
// Between two captions there is always one on the way.
const CAPS = [[.96, 1.74], [1.74, 3.74], [3.74, 4.6], [4.6, 6.32], [6.32, 7.1], [7.1, 8.56], [8.56, 9.72], [9.72, 10.9], [10.9, 12.1], [12.1, 13.56], [13.56, 15.58], [15.58, 16.84], [16.84, 17.76]];

// ── the library window, 1120 × 700 ──
const GAL = { x: 208, y: 8 }, COL = 163.25, ROW = 167.44, TW = 151.25, TH = 113.44;
const HERO_AR = 2000 / 1313;
const ORDER = ['15', '14', '13', '12', '11', '10', '09', '08', '07', '06', '05', '04', '03', '02', '01'];
const KEEP1 = ['11', '10', '09', '08', '07', '06', '05', '02']; // four stars and up
const KEEP2 = ['11', '10', '05']; // … shot with the RF24-70mm
const RATE = [['15', '14', '13', '12', '04', '03', '01'], ['09', '08', '07', '06', '02']];
const slot = (i, top) => ({ x: GAL.x + 8 + (i % 4) * COL, y: GAL.y + top + Math.floor(i / 4) * ROW, w: TW, h: TH });
const LIGHTBOX = { x: 0, y: 61.25, w: 880, h: 577.5 };

// Where the photos are to start with: round the words, the hero under them.
// [x, y] of the middle in fractions of the stage, width as one of its width.
const PILE = {
  '15': [.255, .16, .1], '14': [.075, .2, .19], '13': [.965, .5, .17], '12': [.785, .285, .13],
  '11': [.12, .52, .185], '10': [.925, .2, .2], '09': [.28, .44, .1], '08': [.7, .115, .075],
  '07': [.8, .58, .17], '06': [.36, .105, .07], '04': [.065, .81, .2], '03': [.945, .8, .19],
  '02': [.245, .8, .15], '01': [.745, .82, .15],
};
const PILE_PHONE = {
  '15': [.16, .55, .2], '14': [.08, .67, .25], '13': [.94, .68, .26], '12': [.83, .565, .22],
  '11': [.24, .86, .24], '10': [.94, .8, .26], '09': [.06, .8, .22], '08': [.5, .52, .19],
  '07': [.75, .875, .25], '06': [.34, .545, .17], '04': [.1, .94, .28], '03': [.9, .95, .28],
  '02': [.36, .97, .22], '01': [.62, .97, .22],
};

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
  '05': [.5, .843, .146], '06': [.66, .823, .112], '03': [.789, .758, .107], '07': [.871, .614, .097], '13': [.88, .426, .098],
  '04': [.805, .27, .107], '08': [.685, .198, .097], '12': [.558, .188, .104], '10': [.437, .181, .097], '15': [.319, .209, .102],
  '14': [.192, .266, .097], '11': [.124, .425, .108], '02': [.123, .635, .108], '09': [.236, .757, .099], '01': [.347, .823, .105],
};
const END_PILE_PHONE = {
  '15': [.23, .142, .21], '10': [.5, .139, .23], '12': [.77, .144, .22],
  '14': [.15, .23, .23], '04': [.47, .229, .24], '13': [.81, .231, .23],
  '11': [.25, .319, .23], '07': [.72, .317, .24],
  '02': [.17, .676, .235], '06': [.832, .674, .235],
  '09': [.155, .769, .23], '05': [.5, .775, .4], '03': [.845, .768, .23],
  '01': [.29, .886, .235], '08': [.7, .887, .245],
};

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
const cover = (r, ar) => {
  const w = Math.max(r.w, r.h * ar), h = w / ar;
  return { x: r.x - (w - r.w) / 2, y: r.y - (h - r.h) / 2, w, h, cx: (w - r.w) / 2 / w, cy: (h - r.h) / 2 / h };
};

function cast(L) {
  const { W, H, wide, top, foot, pad } = L, C = {};
  const cy = top + (H - top - foot) / 2, ah = H - top - foot;
  const add = (id, from, moves) => { C[id] = { from, moves }; };
  const off = (r, dx, dy = 0) => ({ ...r, x: r.x + dx, y: r.y + dy });
  const S2 = L.place(4 / 3, 278, 372), S3 = L.place(1511 / 1079, 318, 310), S4 = L.place(1.5, 299, 139.5);
  const panel = (p) => ({ x: p.x, y: p.y, k: p.k, o: 0 });
  const inn = (p, u0, u1) => [u0, u1, { x: p.x, o: 1 }, out3];
  const show = (id, p, a, b) => add(id, { ...panel(p), x: p.x + 24 }, [inn(p, a, a + .18), [b, b + .14, { o: 0 }, smooth]]);

  // handwriting, repaint: a strip that goes by
  show('p-hand', S2.card, P.hand[0], P.handOut);
  show('p-rep', S3.card, P.rep[0], P.repOut);
  show('p-lay', S4.card, P.lay, P.layOut);

  // the collage: two layouts of the app's, six pictures
  const c = S4.photo, g = c.w * .01, rr = c.w * .012;
  const A = [], w3 = (c.w - 2 * g) / 3, h2 = (c.h - g) / 2;
  for (let i = 0; i < 6; i += 1) A.push({ x: c.x + (i % 3) * (w3 + g), y: c.y + Math.floor(i / 3) * (h2 + g), w: w3, h: h2 });
  const B = [[0, 0, .6633, .6617], [.6733, 0, .3267, .3233], [.6733, .3383, .3267, .3233], [0, .6767, .3267, .3233], [.3367, .6767, .3267, .3233], [.6733, .6767, .3267, .3233]]
    .map(([x, y, w, h]) => ({ x: c.x + x * c.w, y: c.y + y * c.h, w: w * c.w, h: h * c.h }));

  // collections: the six, held by the pointer, put down on a row
  const sk = wide ? clamp(ah / 356 * .9, .7, 2) : Math.min(1.3, (ah - 150) / 427, (W - 40) / 192);
  const side = wide ? { x: W / 2 - 96 * sk, y: cy - 178 * sk, k: sk } : { x: W / 2 - 96 * sk, y: top, k: sk };
  add('side', { ...side, x: side.x + (wide ? W * .17 : 24), o: 0 }, [[P.side, P.side + .2, { o: 1 }, smooth], [P.drag, P.drag + .4, { x: side.x }], [P.sideOut, P.sideOut + .16, { o: 0 }, smooth]]);
  const dw = wide ? Math.min(W * .27, 420) : Math.min(W * .36, 150), dh = dw / 1.5;
  const D0 = wide ? mid(W * .27, cy, dw, dh) : mid(W * .5, H - foot - dh * .55, dw, dh);
  const rowR = L.tripRow, cov = L.tripCover; // measured on the sidebar, in its own pixels
  const hover = mid(side.x + (rowR.x + rowR.w * .62) * sk, side.y + (rowR.y + rowR.h * .7) * sk, dw * .5, dh * .5);
  const home = { x: side.x + cov.x * sk, y: side.y + cov.y * sk, w: cov.w * sk, h: cov.h * sk };
  const order = ['hero', 'hand', 'rep', '07', '09', '13'];
  const far = [{ ...A[0], x: -A[0].w - 10 }, { ...A[1], y: -A[1].h - 10 }, null, { ...A[3], x: A[3].x - A[3].w, y: H + 10 }, { ...A[4], y: H + 10 }, { ...A[5], x: W + 10 }];
  const gather = (i) => [P.gather + i * .03, P.gather + .42 + i * .03, { ...A[i], rad: rr, o: 1 }];
  const rest = (i) => [
    [P.morph, P.morph + .38, { ...B[i] }],
    [P.stack + (5 - i) * .025, P.stack + .34 + (5 - i) * .025, { ...off(D0, i * 5, i * 5), rad: 10 }],
    [P.drag, P.drag + .36, { ...off(hover, i * 3, i * 3), rad: 7 }],
    [P.drop + i * .012, P.drop + .16 + i * .012, { ...home, rad: 8 * sk, o: i ? 0 : 1 }],
  ];
  const pastDrop = P.sideOut + .16;
  add('rep', { ...off(S3.photo, W), rad: 0, o: 1 }, [[P.rep[0] - .3, P.rep[0] + .12, { ...S3.photo }], gather(2), ...rest(2)]);
  add('hand', { ...off(S2.photo, W), rad: 0, o: 1 }, [[P.pan1, P.pan1 + .42, { ...S2.photo }], [P.rep[0] - .3, P.rep[0] + .12, { ...off(S2.photo, -W * 1.02) }], [P.gather - .01, P.gather, { ...far[1] }], gather(1), ...rest(1)]);
  const fin = L.fin;
  add('hero', { ...fin, rad: 0, o: 1 }, [[P.pan1, P.pan1 + .42, { ...off(fin, -W * 1.02) }], [P.gather - .02, P.gather - .01, { ...far[0] }], gather(0), ...rest(0), [pastDrop - .1, pastDrop, { o: 0 }, smooth]]);

  // tags: six photos with theirs, three groups
  const tagIds = ['03', '12', '07', '04', '06', '10'], T6 = {};
  const gk = wide ? Math.min(1.3, (W - 2 * pad - 48) / 3 / 260, ah / 600) : Math.min(.92, (W - 2 * pad - 12) / 2 / 260);
  if (wide) {
    const tg = 16, tw = Math.min((Math.min(W - 2 * pad, 1320) - 5 * tg) / 6, ah * .36), x0 = W / 2 - (6 * tw + 5 * tg) / 2, y0 = top + Math.max(0, (ah - (tw * .75 + 80 + 212 * gk)) / 2);
    tagIds.forEach((id, i) => { T6[id] = { x: x0 + i * (tw + tg), y: y0, w: tw, h: tw * .75 }; });
    const gy = y0 + tw * .75 + 80;
    [0, 1, 2].forEach((i) => add(`g${i}`, { x: W / 2 + (i - 1) * (260 * gk + 24) - 130 * gk, y: gy + 16, k: gk, o: 0 }, [[P.groups + i * .03, P.groups + .2 + i * .03, { y: gy, o: 1 }, out3], [P.tagsOut, P.tagsOut + .16, { o: 0 }, smooth]]));
  } else {
    const tg = 10, tw = (W - 2 * pad - 2 * tg) / 3, th = Math.min(tw * .75, ah * .14);
    tagIds.forEach((id, i) => { T6[id] = { x: pad + (i % 3) * (tw + tg), y: top + Math.floor(i / 3) * (th + 46), w: tw, h: th }; });
    const gy = top + 2 * (th + 46) + 14, gx = [W / 2 - 260 * gk - 6, W / 2 - 260 * gk - 6, W / 2 + 6], gyy = [gy, gy + 224 * gk, gy];
    [0, 1, 2].forEach((i) => add(`g${i}`, { x: gx[i], y: gyy[i] + 16, k: gk, o: 0 }, [[P.groups + i * .03, P.groups + .2 + i * .03, { y: gyy[i], o: 1 }, out3], [P.tagsOut, P.tagsOut + .16, { o: 0 }, smooth]]));
  }
  // The chips: under their photo, then to their row.
  const seen = {}, ck = wide ? Math.min(1.2, T6['03'].w / 150) : .62;
  L.chips.forEach((ch, i) => {
    const r = T6[ch.from], n = seen[ch.from] = (seen[ch.from] ?? -1) + 1;
    const before = L.chips.slice(0, i).filter((q) => q.from === ch.from).reduce((s, q) => s + q.w * ck + 8, 0);
    const G0 = C[`g${ch.group}`].moves[0][2], gx = C[`g${ch.group}`].from.x, k = C[`g${ch.group}`].from.k;
    const to = { x: gx + (18 + ch.rowX) * k - 14 * k, y: G0.y + ch.rowY * k, k: k };
    const a = P.chips + i * .012, b = P.sort + i * .035;
    add(`chip${i}`, { x: r.x + before, y: r.y + r.h + 4, k: ck, o: 0 }, [[a, a + .14, { y: r.y + r.h + 12, o: 1 }, out3], [b, b + .26, { ...to }], [b + .25, b + .31, { o: 0 }, smooth]]);
    ch.lands = b + .25;
    ch.n = n;
  });

  // people
  const pu = wide ? Math.min(W, H * 1.75) : Math.min(W, H * .56), scat = wide ? PPL_SCATTER : PPL_SCATTER_PHONE;
  const pk = wide ? 2 * Math.min(W / 1440, H / 900) : 1.25 * Math.min(W / 390, (ah + 120) / 760);
  const ppl = wide ? { breeze: [.2, .435], suit: [.4, .435], fan: [.6, .435], shade: [.8, .435] } : { breeze: [.28, .25], suit: [.72, .25], fan: [.28, .55], shade: [.72, .55] };
  PEOPLE.forEach((s, pi) => {
    const [px, py] = ppl[s], PX = px * W, PY = py * H;
    for (let n = 0; n < 4; n += 1) {
      const id = `${s}-${n}`, [fx, fy, fw] = scat[id], w = fw * pu, r = mid(fx * W, fy * H * (wide ? .96 : 1), w, w * 1.25), i = pi * 4 + n;
      const a = P.people + ((i * 5) % 16) * .018;
      add(`por-${id}`, { ...off(r, 0, H * .12), o: 0 }, [[a, a + .34, { ...r, o: 1 }, out3], [P.lift + .1, P.lift + .46, { o: 0 }, smooth], ]);
      const fc = FACES[id], fr = mid(r.x + fc[0] * w, r.y + fc[1] * w * 1.25, fc[2] * w, fc[2] * w);
      const o4 = [1, 0, 2, 3].indexOf(n), [ox, oy] = [[-.27, -.25], [.29, -.22], [-.24, .28], [.28, .27]][o4], t = 104 * pk, d = .62 * t;
      const b = P.lift + ((i * 7) % 16) * .012;
      add(`face-${id}`, { ...fr, o: 0, ring: 0 }, [[P.ring + i * .006, P.ring + .14 + i * .006, { o: 1, ring: 2.5 }, smooth], [b, b + .42, { ...mid(PX + ox * t, PY + oy * t, d, d), ring: 0 }], [P.merge, P.merge + .26, { ...(n === L.coverN[s] ? mid(PX, PY, t, t) : mid(PX, PY, t * .7, t * .7)) }], [P.merge + .18, P.merge + .28, { o: 0 }, smooth]]);
    }
    add(`person-${s}`, { x: PX - 72.5 * pk, y: PY - 52 * pk, k: pk, o: 0 }, [[P.merge + .14, P.merge + .26, { o: 1 }, smooth], [P.peopleOut + pi * .02, P.peopleOut + .18 + pi * .02, { o: 0 }, smooth]]);
  });
  { const [px, py] = ppl.breeze, k = pk * .84; add('pop', { x: Math.max(pad, px * W - 124 * k), y: py * H + 66 * pk + 10, k, o: 0 }, [[P.name, P.name + .12, { y: py * H + 66 * pk, o: 1 }, out3], [P.named, P.named + .1, { o: 0 }, smooth]]); }

  // the list, then the agent: the panel on one side, the photos on the other
  const dk = wide ? clamp(Math.min((W * .44 - pad) / 440, ah / 420), .6, 1.5) : Math.min(1, (W - 2 * pad) / 440);
  const dlg = wide ? { x: W * .26 - 220 * dk + pad * .4, y: cy - 157 * dk, k: dk } : { x: W / 2 - 220 * dk, y: H - foot - 315 * dk, k: dk };
  add('p-dlg', { ...dlg, y: dlg.y + 20, o: 0 }, [[P.dlg, P.dlg + .2, { y: dlg.y, o: 1 }, out3], [P.dlgOut, P.dlgOut + .14, { o: 0 }, smooth]]);
  const tk = wide ? clamp(Math.min((W * .46 - pad) / 500, ah / 400), .6, 1.4) : Math.min(1, (W - 2 * pad) / 500);
  const term = wide ? { x: W * .26 - 250 * tk + pad * .4, y: cy - 150 * tk, k: tk } : { x: W / 2 - 250 * tk, y: H - foot - 300 * tk, k: tk };
  add('p-term', { ...term, y: term.y + 20, o: 0 }, [[P.term, P.term + .2, { y: term.y, o: 1 }, out3], [P.termOut, P.termOut + .14, { o: 0 }, smooth]]);
  const ax = wide ? W * .52 : pad, aw = wide ? W * .48 - pad : W - 2 * pad, ay = wide ? top : top, ahh = wide ? ah : Math.min(dlg.y, term.y) - top - 16;
  const cols = 5, gg = wide ? 14 : 8, cw = Math.min((aw - (cols - 1) * gg) / cols, (ahh - 2 * gg) / 3 / .75), gx0 = ax + (aw - (cols * cw + (cols - 1) * gg)) / 2, gy0 = ay + (ahh - (3 * cw * .75 + 2 * gg)) / 2;
  const cell = (i) => ({ x: gx0 + (i % cols) * (cw + gg), y: gy0 + Math.floor(i / cols) * (cw * .75 + gg), w: cw, h: cw * .75 });
  const bw = Math.min((aw - gg) / 2, (ahh - gg) / 2 / .75) * (wide ? .94 : 1), bx0 = ax + (aw - (2 * bw + gg)) / 2, by0 = ay + (ahh - (1.5 * bw + gg)) / 2;
  const big = (i) => ({ x: bx0 + (i % 2) * (bw + gg), y: by0 + Math.floor(i / 2) * (bw * .75 + gg), w: bw, h: bw * .75 });
  const hits = ['02', '07', '12', '13'], fog = ['07', '04', '02', '01'];
  const end = {}, ep = wide ? END_PILE : END_PILE_PHONE, eu = wide ? Math.min(W, H * 1.75) : Math.min(W, H * .56);
  for (const [id, [x, y, w]] of Object.entries(ep)) end[id] = mid(x * W, (wide ? y * .93 : y * .98) * H, w * eu * (wide ? 1.1 : 1), w * eu * (wide ? 1.1 : 1) / (id === '05' ? HERO_AR : 4 / 3));
  ORDER.forEach((id, i) => {
    const key = id === '05' ? 'hero' : id;
    const entry = C[key] || (C[key] = { from: { ...mid(W / 2, H * 1.3, 200, 150), o: 0, rad: 8 }, moves: [] });
    const M = entry.moves;
    const k = order.indexOf(id);
    if (id !== '05' && k > 0) { entry.from = { ...far[k], rad: 0, o: 1 }; M.push(gather(k), ...rest(k)); }
    const ti = tagIds.indexOf(id);
    if (ti >= 0) {
      // Out of the row it went into, or down from above.
      const s0 = P.tags + ti * .03;
      M.push([s0 - .02, s0 - .01, { ...home, rad: 6, o: 0 }], [s0, s0 + .06, { o: 1 }, smooth], [s0, s0 + .4, { ...T6[id], rad: 8 }], [P.tagsOut + ti * .015, P.tagsOut + .2 + ti * .015, { y: T6[id].y - H * .06, o: 0 }, smooth]);
    }
    const g0 = P.grid + i * .012, c0 = cell(i);
    M.push([P.grid - .03, P.grid - .02, { ...off(c0, 0, H * .1), o: 0, rad: 6 }], [g0, g0 + .3, { ...c0, o: 1 }, out3]);
    const hi = hits.indexOf(id), fi = fog.indexOf(id);
    if (hi >= 0) M.push([P.found + hi * .03, P.found + .34 + hi * .03, { ...big(hi), rad: 10 }]);
    else M.push([P.dim, P.dim + .16, { o: .16 }, smooth], [P.found, P.found + .2, { o: 0 }, smooth]);
    if (hi >= 0 && fi < 0) M.push([P.asked, P.asked + .2, { o: 0 }, smooth]);
    if (hi >= 0 && fi >= 0) M.push([P.asked, P.asked + .36, { ...big(fi) }]);
    if (hi < 0 && fi >= 0) M.push([P.asked - .02, P.asked - .01, { ...off(big(fi), W * .12, 0), rad: 10 }], [P.asked + .06, P.asked + .36, { ...big(fi), o: 1 }, out3]);
    const e0 = P.end + ((i * 7) % 15) * .012;
    if (fi < 0) { const ex = end[id], dx = ex.x + ex.w / 2 - W / 2, dy = ex.y + ex.h / 2 - H / 2; M.push([P.end - .02, P.end - .01, { ...off(ex, dx * .8, dy * .8), rad: 10, o: 0 }]); }
    M.push([e0, e0 + .46, { ...end[id], rad: 10, o: 1 }, fi < 0 ? out3 : smoother]);
  });
  return C;
}


export function layout(W, H, m = {}) {
  const headH = m.headH || 290;
  const wide = W / H > 1, phone = !wide && W <= 720, short = wide && H < 560;
  const top = phone ? 26 : short ? 14 : 36, foot = !wide ? 148 : short ? 52 : W < 1240 ? 132 : 92, pad = phone ? 12 : 32;
  const s = Math.max(.05, Math.min((W - pad * 2) / (phone ? 664 : 1120), (H - top - foot) / 700));
  const cy = top + (H - top - foot) / 2, ah = H - top - foot;
  const whole = { s, cx: phone ? 540 : 560, cy: 350, ax: W / 2, ay: cy };
  const push = phone ? { ...whole, s: s * 1.04 } : { s: s * 1.1, cx: 540, cy: 318, ax: W / 2, ay: cy };
  const rows = phone ? { ...whole, s: s * 1.06, cy: 300 } : { s: s * 1.44, cx: 540, cy: 236, ax: W / 2, ay: cy };
  const row = phone ? { ...whole, s: s * 1.35, cx: 455, cy: 250 } : { s: s * 1.95, cx: 540, cy: 158, ax: W / 2, ay: cy };
  const near = { s: s * (phone ? 1.15 : 1.3), cx: 548, cy: 372, ax: W / 2, ay: cy + (phone ? 0 : H * .03) };
  const big_ = phone ? { s: W / 700, cx: 772, cy: 350, ax: W / 2, ay: cy } : { s: s * .985, cx: 560, cy: 350, ax: W / 2, ay: cy };
  // A picture by itself with its panel: beside it, or under it on an upright stage.
  const place = (ar, cw, ch, maxK = 1.45) => {
    const aw = W - 2 * pad;
    if (wide) {
      const k = clamp(H / 900, .62, maxK) * (short ? .9 : 1), gap = 28 * k, w = Math.min(aw - cw * k - gap, ah * .94 * ar, 1180 * Math.max(1, k));
      const x = (W - w - gap - cw * k) / 2;
      return { photo: { x, y: cy - w / ar / 2, w, h: w / ar }, card: { x: x + w + gap, y: cy - ch * k / 2, k } };
    }
    const gap = phone ? 18 : 28;
    let k = clamp((W - 2 * pad) / cw, .6, phone ? 1 : 1.3), w = aw;
    if (w / ar + gap + ch * k > ah) k = Math.max(.6, (ah - gap - w / ar) / ch);
    if (w / ar + gap + ch * k > ah) w = Math.max(aw * .6, (ah - gap - ch * k) * ar);
    const y = top + (ah - w / ar - gap - ch * k) / 2;
    return { photo: { x: (W - w) / 2, y, w, h: w / ar }, card: { x: (W - cw * k) / 2, y: y + w / ar + gap, k } };
  };
  const { photo: solo, card } = place(HERO_AR, 320, 284);
  const bandOf = (w) => w * 158.9 / 1320;
  const fw = wide ? Math.min(solo.w * .955, ah * .82 * HERO_AR) : solo.w, fh = fw / HERO_AR;
  const framed = wide ? { x: solo.x + (solo.w - fw) / 2, y: cy - (fh + bandOf(fw)) / 2, w: fw, h: fh } : { ...solo, y: solo.y - Math.min(bandOf(fw) * .9, solo.y - 8) };
  const finW = Math.min(W - 2 * pad, ah * .84 * HERO_AR), fin = { x: (W - finW) / 2, y: cy - (finW / HERO_AR + bandOf(finW)) / 2, w: finW, h: finW / HERO_AR };
  const headY = Math.round(phone ? H * .085 : short ? 18 : Math.max(48, H * .13));
  const room = H - (headY + headH + 36) - 24;
  const hw = phone ? Math.min(W * .62, H * .5 * HERO_AR) : Math.min(W * .37, H * .46 * HERO_AR, Math.max(220, room * HERO_AR));
  const hero = { x: W / 2 - hw / 2, y: Math.max(H * (phone ? .7 : .72) - hw / HERO_AR / 2, headY + headH + (phone ? 110 : 36)), w: hw, h: hw / HERO_AR };
  if (!phone) hero.y = Math.min(hero.y, Math.max(headY + headH + 30, H - 40 - hero.h));
  const pile = {};
  for (const [id, [x, y, w]] of Object.entries(phone ? PILE_PHONE : PILE)) {
    const pw = phone ? w * W : w * Math.min(W, H * 1.75);
    const r = { x: x * W - pw / 2, y: y * H - pw * .375, w: pw, h: pw * .75 };
    if (phone) r.y = Math.max(r.y, headY + headH + 14 + (y - .52) * H * .4);
    else if (r.y < headY + headH + 10) {
      // Nothing behind the words: pushed out to its side.
      const half = (m.headW || 560) / 2 + 22;
      if (x < .5) r.x = Math.min(r.x, W / 2 - half - pw); else r.x = Math.max(r.x, W / 2 + half);
    } else {
      const half = hw / 2 - pw * .12;
      if (x < .5) r.x = Math.min(r.x, W / 2 - half - pw); else r.x = Math.max(r.x, W / 2 + half);
    }
    r.y = Math.min(r.y, H - 58 - r.h);
    pile[id] = r;
  }
  const L = { W, H, wide, phone, short, top, foot, pad, whole, push, rows, row, near, big: big_, solo, framed, fin, card, hero, pile, headY, place, chips: m.chips || [], tripRow: m.tripRow || { x: 12, y: 130, w: 168, h: 52 }, tripCover: m.tripCover || { x: 22, y: 136, w: 40, h: 40 }, coverN: COVER_N };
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
  const S = { U, cam, bar, tiles: {}, slots: {}, hero: null };
  const stag = (i, n, [a, b], len, e = smoother) => { const s = a + (b - a - len) * (n > 1 ? i / (n - 1) : 0); return e(seg(U, s, s + len)); };
  ORDER.forEach((id, i) => {
    const k1 = KEEP1.indexOf(id), k2 = KEEP2.indexOf(id);
    let w = slot(i, top), o = 1, sc = 1;
    if (k1 >= 0) w = rectMix(w, slot(k1, top), stag(k1, KEEP1.length, T.close1, .26));
    else { const g = stag(RATE[0].indexOf(id), RATE[0].length, T.leave1, .16, smooth); o *= 1 - g; sc = 1 - .12 * g; }
    if (k2 >= 0) w = rectMix(w, slot(k2, top), stag(k2, KEEP2.length, T.close2, .24));
    else if (k1 >= 0) { const g = stag(RATE[1].indexOf(id), RATE[1].length, T.leave2, .14, smooth); o *= 1 - g; sc = 1 - .12 * g; }
    S.slots[id] = { x: w.x, y: w.y, o: o * (1 - p('black')) };
    const inWin = toStage(cam, w);
    if (id !== '05') {
      const order = (i * 4 + 3) % 15, e = stag(order, 15, T.land, T.flight), a = L.pile[id];
      const q = rectMix(a, inWin, e), lift = Math.sin(Math.PI * e) * L.H * .03;
      S.tiles[id] = { ...q, y: q.y - lift, o: o * (1 - grow) * (1 - p('black')), sc: sc * (1 - .04 * grow) };
      return;
    }
    // The hero: the pile, its tile, the lightbox, by itself, framed. One
    // element all the way. `crop` is what the tile cuts off each side.
    const e = stag(14, 15, T.land, T.flight);
    const CROP = (1 - 4 / 3 / HERO_AR) / 2;
    let crop = CROP * e, rad = lerp(14, 8 * cam.s, e);
    const full = (r, c) => { const d = r.w / (1 - 2 * c); return { x: r.x - d * c, y: r.y, w: d, h: r.h }; };
    let q = full(rectMix(L.hero, inWin, e), crop);
    if (grow > 0) { q = rectMix(full(inWin, CROP), toStage(cam, LIGHTBOX), grow); crop *= 1 - grow; rad *= 1 - grow; }
    const solo = p('solo', smoother), f = p('frame', smoother);
    if (solo > 0) q = rectMix(toStage(cam, LIGHTBOX), rectMix(rectMix(L.solo, L.framed, f), L.fin, p('centre', smoother)), solo);
    S.hero = { ...q, crop, rad, slot: w };
  });
  S.ring = p('names') * (1 - smooth(seg(U, 3.5, 3.62)));
  S.head = { o: 1 - p('headOut'), y: -24 * p('headOut') };
  S.chrome = { plate: p('plate'), side: p('side', out3), tool: p('tool', out3), insp: p('insp', out3), names: p('names'), lib: 1 - p('black') };
  S.stars = U >= T.stars ? 4 : 0;
  S.pop = U >= T.popOpen && U < T.popShut;
  S.picked = U >= T.pick;
  S.barScroll = 243 * p('barScroll', smoother);
  S.black = p('black'); S.rail = p('rail', out3); S.win = 1 - p('winOut');
  S.card = p('card', out3) * (1 - p('cardOut')); S.cardFrame = U >= T.cardFrame;
  // Pulled apart: the sky back, the rock forward; the word starts in front of
  // the rock, goes through it, and stays between the two.
  const open = 1 - p('shut', smoother), sep = p('sep', smoother) * open, tilt = p('tilt', smoother) * open;
  const go = p('through', smoother);
  const wordIn = p('wordIn');
  S.d3 = { on: U >= T.wordIn[0] && U < P.sideOut, rx: 6 * tilt, ry: -15 * tilt, bg: -125 * sep, bgS: 1 + .08 * sep, fg: 120 * sep, word: lerp(190, 0, go) * (sep + (1 - sep) * .002), turn: 8 * Math.sin(Math.PI * go) * sep, front: go < .5, wordO: wordIn, wordY: 30 * (1 - wordIn), sc: 1 - .1 * tilt };
  S.pos = Math.round(lerp(100, 1, go));
  S.frame = p('frame', smoother) * (1 - p('frameOff'));
  // the second half
  S.p2 = U > 6.94;
  S.cast = {};
  if (S.p2) {
    for (const id in L.cast) S.cast[id] = at(L.cast[id], U);
    const visible = (r, ar) => { const f = cover(r, ar); return { ...f, rad: r.rad || 0, o: r.o ?? 1 }; };
    for (const id of ORDER) {
      if (id === '05') continue;
      const r = S.cast[id], f = visible(r, 4 / 3);
      S.tiles[id] = { x: f.x, y: f.y, w: f.w, h: f.h, cx: f.cx, cy: f.cy, o: r.o, sc: 1, rad: r.rad };
    }
    const h = S.cast.hero, f = visible(h, HERO_AR);
    S.hero = { ...f, crop: f.cx, cropY: f.cy, slot: S.hero.slot };
    S.heroO = h.o;
  } else S.heroO = 1;
  S.num = smooth(seg(U, P.found, P.found + .2)) * (1 - smooth(seg(U, P.dlgOut, P.dlgOut + .16)));
  S.typed = Math.round(4 * seg(U, ...P.type));
  S.hand = U < P.type[1] ? 'type' : U < P.gen ? 'A' : U < P.result ? 'busy' : 'B';
  S.write = seg(U, ...P.write);
  S.rep = U < P.repPick ? 'idle' : U < P.repGo ? 'picked' : U < P.wipe[0] ? 'busy' : 'picked';
  S.wipe = smoother(seg(U, ...P.wipe));
  S.lay = U >= P.layPick ? 1 : 0;
  S.over = U >= P.over && U < P.drop + .06;
  S.dropped = U >= P.counted;
  S.badge = smooth(seg(U, P.stack + .36, P.stack + .46)) * (1 - smooth(seg(U, P.drop, P.drop + .06)));
  S.person = U >= P.named;
  S.nameTyped = Math.round(2 * seg(U, ...P.typeName));
  S.named = [U >= P.named, U >= P.named + .08, U >= P.named + .14, U >= P.named + .2];
  S.note = smooth(seg(U, P.people + .1, P.people + .3)) * (1 - smooth(seg(U, P.peopleOut, P.peopleOut + .1)));
  S.paste = U >= P.paste; S.keys = Math.round(4 * seg(U, ...P.found1)); S.dlgName = U >= P.found + .2;
  S.ask = Math.round(37 * seg(U, ...P.ask)); S.lines = Math.floor(7.001 * seg(U, ...P.lines)); S.caret = U >= P.term + .1 && U < P.lines[0];
  S.end = smooth(seg(U, ...P.words));
  S.glow = Math.max(.8 * (1 - S.chrome.plate), .3 * (1 - S.black), .34 * smooth(seg(U, 4.5, 4.9)), .8 * smooth(seg(U, P.end, P.end + .5)));
  if (U > P.stack && U < P.drop + .3) {
    const hr = S.cast.hero;
    S.cursor = { x: hr.x + hr.w * .55, y: hr.y + hr.h * .6, o: smooth(seg(U, P.stack + .3, P.stack + .42)) * (1 - smooth(seg(U, P.drop + .06, P.drop + .16))), down: U < P.drop };
    S.badgeAt = { x: hr.x + hr.w - 14, y: hr.y - 14 };
  } else if (U > P.rep[0] && U < P.wipe[0]) S.cursor = { x: 0, y: 0, o: 0 };
  S.cap = CAPS.findIndex(([a, b]) => U >= a && U < b);
  S.scrim = smooth(seg(U, .92, 1.14)) * (1 - smooth(seg(U, 4.08, 4.3)));
  // The pointer, in the window's own pixels, then on the panel's slider.
  const C = (pts) => { for (let i = 1; i < pts.length; i++) if (U <= pts[i][0]) { const t = smooth(seg(U, pts[i - 1][0], pts[i][0])); return { x: lerp(pts[i - 1][1], pts[i][1], t), y: lerp(pts[i - 1][2], pts[i][2], t) }; } const l = pts.at(-1); return { x: l[1], y: l[2] }; };
  const tip = toStage(cam, { ...C([[1.9, 430, 330], [2.2, 303, 83], [2.4, 303, 83], [2.76, 500, 83], [2.82, 500, 83], [2.92, 620, 146], [2.96, 620, 146], [3, 620, 176], [3.06, 620, 176], [3.3, 700, 260]]), w: 0, h: 0 });
  S.cursor = { x: tip.x, y: tip.y, o: smooth(seg(U, 1.92, 2)) * (1 - smooth(seg(U, 3.06, 3.16))), down: [T.stars, T.popOpen, T.pick].some((t) => U >= t - .02 && U < t + .03), slider: false };
  if (U > 5) S.cursor = { slider: true, o: smooth(seg(U, 5.24, 5.34)) * (1 - smooth(seg(U, 5.94, 6.04))), down: U >= T.through[0] - .02 && U < T.through[1], pos: lerp(1, .01, go) };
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
const FIND_TEXT = '要这几张：1702、1707，1712 还有 1713';
const FIND_HITS = { 1702: '02', 1707: '07', 1712: '12', 1713: '13', 1721: null };
function findDialog(el, { text = '', found = 0, name = '' }) {
  const $ = (q) => el.querySelector(q);
  const field = (box, value, empty, on) => {
    box.classList.toggle('is-empty', !value);
    box.classList.toggle('is-focus', on);
    box.querySelector('span').textContent = value || empty;
  };
  field($('.find-dlg__text'), text, '粘贴一组编号或文件名\n1723、1746 1754', !name);
  field($('.find-name'), name, '未命名', !!name);
  const keys = text.match(/\d{4}/g) || [];
  for (const chip of el.querySelectorAll('.find-chip')) {
    const i = keys.indexOf(chip.dataset.key);
    chip.hidden = i < 0;
    chip.dataset.status = i >= 0 && i < found ? (FIND_HITS[chip.dataset.key] ? 'one' : 'none') : 'pending';
  }
  el.dataset.results = !keys.length ? 'none' : found < keys.length ? 'looking' : 'found';
  $('.find-dlg__sum b').textContent = `找到 ${found} 张`;
  $('.find-btn--add').textContent = `加入 ${found} 张`;
  const ready = keys.length > 0 && found >= keys.length;
  for (const q of ['.find-btn--add', '.find-btn--main']) $(q).classList.toggle('is-off', !ready);
}
const FIND_ASK = [...'把起雾的照片挑出来，放进一个新合集，然后在 AfterFrame 里给我看'];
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

function start() {
  const root = document.documentElement;
  const film = document.querySelector('.film');
  if (!film || !root.classList.contains('film-on')) return;
  const $ = (s) => film.querySelector(s), $$ = (s) => [...film.querySelectorAll(s)];
  const byId = (s, key = 'id') => Object.fromEntries($$(s).map((el) => [el.dataset[key], el]));
  const pin = $('.film-pin');
  const E = {
    world: $('.film-world'), over: $('.film-over'), lib: $('.film-lib .lib'), overLib: $('.film-over .lib'), hero: $('.film-hero'),
    plate: $('.film-plate'), dark: $('.film-dark'), rail: $('.film-rail'), side: $('.lib-side'), gallery: $('.lib-gallery'), insp: $('.lib-insp'),
    bar: $('.lib-bar'), row: $('.lib-bar__row'), ring: $('.film-ring'), lights: $('.lib-lights'), libBox: $('.film-lib'),
    tools: $$('.lib-tool, .lib-title'), d3: $('.film-3d'), bg: $('.film-bg'), fg: $('.film-fg'), word: $('.film-word'), flat: $$('.film-flat'),
    band: $('.film-band'), head: $('.film-head'), card: $('.film-card'), capsP: $$('.film-caps p'), glow: $('.film-glow'), scrim: $('.film-scrim'),
    cursor: $('.film-cursor'), phs: $('.film-photos'), cardText: $('.film-card__text'), cardFrame: $('.film-card__frame'),
    knob: $$('.film-card .ed-range')[1], num: $$('.film-card .ed-num')[1],
    stars: $$('.lib-rate__stars .lib-star'), lens: $('[data-chip="lens"]'), badge: $('.lib-badge'), clear: $('.lib-clear'),
    pop: $('.lib-pop--lens'), popRow: $$('.lib-pop--lens .lib-pop__row')[1],
    hand: $('.film-hand'), rep: $('.film-rep'), after: $('.film-rep__after'), afterImg: $('.film-rep__after img'), seam: $('.film-rep > i'),
    mkHand: $('.mk-hand'), mkRep: $('.mk-rep'), handText: $('.mk-input__text'), handInput: $('.mk-input'), tpl: $$('.mk-tpl'),
    orgSide: $('.film-side .org-side'), trip: $('[data-id="trip"]'), drag: $('.film-badge'),
    groups: $$('.film-group'), grow: byId('.film-grow', 'tag'), chips: $$('.film-chip'),
    por: byId('.film-por'), face: byId('.film-face'), person: byId('.film-person'), nameField: $('.film-pop .ppl-pop'), nameText: $('.film-pop b'), namePop: $('.film-pop'),
    dlg: $('.find-dlg'), term: $('.find-term'), note: $('.film-note'), end: $('.film-end'),
  };
  const photos = byId('.film-ph'), tiles = byId('.lib-tile');
  const pieces = { 'p-hand': $('.film-p-hand'), 'p-rep': $('.film-p-rep'), 'p-lay': $('.film-p-lay'), 'p-dlg': $('.film-p-dlg'), 'p-term': $('.film-p-term'), side: $('.film-side'), pop: E.namePop };
  $$('.lib-insp__stars .lib-star').forEach((el) => el.classList.add('is-on'));

  // The big pictures after the first screen's, in the film's order; until a
  // layer can be drawn the film does without it.
  let layers = false, draw = null;
  const ready = (el) => { el.src = el.dataset.src; return el.decode().catch(() => {}); };
  const later = async () => {
    await Promise.all([...$$('.film-ph img')].map((img) => img.decode().catch(() => {})));
    await Promise.all([ready(E.bg), ready(E.fg)]);
    layers = E.bg.naturalWidth > 0 && E.fg.naturalWidth > 0;
    clock.put();
    const full = $('.film-flat--full');
    await ready(full);
    full.classList.add('is-ready');
    for (const el of $$('img[data-src]')) if (!el.src) { if (el.closest('.film-pors')) ready(el); else await ready(el); }
    draw = await writeOn($('.film-hand canvas'));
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
  const put = (el, f, base) => {
    const k = f.w / base;
    css(el, 'transform', `translate(${n(f.x)}px, ${n(f.y)}px) scale(${n5(k)})`);
    css(el, 'clipPath', `inset(${n(f.cy * 100)}% ${n(f.cx * 100)}% round ${n(f.rad / k)}px)`);
  };
  let slider = { x: 0, y: 0, w: 0 }, L, top = 0, prev = {}, capAt = 0, capTimer = 0;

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
      see(E.rail, S.rail, 'inherit'); css(E.rail, 'transform', `translateX(${n(28 * (1 - S.rail))}px)`);
    }
    css(E.over, 'visibility', U > T.popOpen - .1 && U < T.popShut + .3 ? 'visible' : 'hidden');
    // the grid's photos end with the panel
    css(E.phs, 'clipPath', U > T.push[0] && U < T.grow[0] ? `inset(0 0 ${n(Math.max(0, L.H - (c.ay + (692 - c.cy) * c.s)))}px 0)` : 'none');
    see(E.glow, S.glow);
    // ── the photos ──
    for (const id in photos) {
      const q = S.tiles[id], el = photos[id];
      if (!see(el, q.o)) continue;
      if (S.p2) put(el, q, 480);
      else {
        const k = q.w * q.sc / 480;
        css(el, 'transform', `translate(${n(q.x + q.w * (1 - q.sc) / 2)}px, ${n(q.y + q.h * (1 - q.sc) / 2)}px) scale(${n5(k)})`);
        css(el, 'clipPath', 'inset(0% 0% round 25.4px)');
      }
    }
    css(E.phs, '--num', n(S.num));
    const h = S.hero, k = h.w / 1320, d = S.d3, d3 = d.on && layers;
    if (see(E.hero, S.heroO)) {
      css(E.hero, 'transform', `translate(${n(h.x)}px, ${n(h.y)}px) scale(${n5(k)})`);
      const flatNow = !d.on || (d.rx === 0 && d.fg === 0);
      css(E.hero, 'clipPath', flatNow && S.frame === 0 && (h.crop > 0 || h.rad > 0 || h.cropY > 0) ? `inset(${n((h.cropY || 0) * 100)}% ${n(h.crop * 100)}% round ${n(h.rad / k)}px)` : 'none');
      css(E.d3, 'visibility', d.on ? 'inherit' : 'hidden');
      css(E.bg, 'visibility', d3 ? 'inherit' : 'hidden'); css(E.fg, 'visibility', d3 ? 'inherit' : 'hidden');
      for (const el of E.flat) css(el, 'visibility', d3 ? 'hidden' : 'inherit');
      css(E.d3, 'zIndex', 1);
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
      css(E.band, 'clipPath', `inset(-90px -90px ${n((1 - S.frame) * 158.9 - 90 * S.frame)}px -90px)`);
    } else for (const el of [E.d3, E.bg, E.fg, E.band, ...E.flat]) css(el, 'visibility', 'hidden');
    // ── its panel ──
    const CK = L.card.k;
    see(E.card, S.card);
    css(E.card, 'transform', `translate(${n(L.card.x + 24 * (1 - S.card))}px, ${n(L.card.y)}px) scale(${n5(CK)})`);
    once('pos', S.pos, (v) => { E.knob.style.setProperty('--v', v / 100); E.num.textContent = v; });
    css(E.cardText, 'opacity', S.cardFrame ? 0 : 1); css(E.cardFrame, 'opacity', S.cardFrame ? 1 : 0);
    // ── the second half ──
    const C = S.cast;
    for (const id in pieces) {
      const q = C[id], el = pieces[id];
      if (see(el, q ? q.o : 0)) css(el, 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.k)})`);
    }
    for (const [el, id, ar, base] of [[E.hand, 'hand', 4 / 3, 1320], [E.rep, 'rep', 1511 / 1079, 1320]]) {
      const q = C[id], on = q && q.x < L.W && q.x + q.w > 0 && q.y < L.H;
      if (see(el, on ? q.o : 0)) put(el, { ...cover(q, ar), rad: q.rad }, base);
    }
    if (draw) once('write', S.write, (v) => draw(v));
    css(E.after, 'clipPath', `inset(0 ${n((1 - S.wipe) * 100)}% 0 0)`);
    css(E.seam, 'transform', `translateX(${n(1320 * S.wipe)}px)`); css(E.seam, 'opacity', S.wipe > 0 && S.wipe < 1 ? 1 : 0);
    once('hand', S.hand, (v) => { E.mkHand.dataset.state = v; });
    once('typed', S.typed, (v) => { E.handText.textContent = '山野晚风'.slice(0, v); E.handInput.classList.toggle('is-empty', !v); });
    once('rep', S.rep, (v) => { E.mkRep.dataset.state = v; });
    once('lay', S.lay, (v) => E.tpl.forEach((el, i) => el.classList.toggle('is-on', i === (v ? E.tplB : E.tplA))));
    once('over', S.over, (v) => E.trip.classList.toggle('is-drop', v));
    once('dropped', S.dropped, (v) => {
      E.trip.classList.toggle('is-empty', !v);
      E.trip.querySelector('.org-row__meta').textContent = v ? '6 张' : '0 张';
    });
    if (see(E.drag, S.badge) && S.badgeAt) css(E.drag, 'transform', `translate(${n(S.badgeAt.x)}px, ${n(S.badgeAt.y)}px)`);
    E.groups.forEach((el, i) => { const q = C[`g${i}`]; if (see(el, q ? q.o : 0)) css(el, 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.k)})`); });
    const tagged = U > P.chips - .1 && U < P.tagsOut + .3;
    E.chips.forEach((el, i) => { const q = C[`chip${i}`]; if (see(el, tagged && q ? q.o : 0)) css(el, 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.k)})`); });
    if (tagged) {
      const count = {};
      L.chips.forEach((ch) => { const t = smooth(seg(U, ch.lands - .02, ch.lands + .05)), e = count[ch.to] || (count[ch.to] = { o: 0, a: 0, n: 0 }); e.o = Math.max(e.o, t); if (ch.alias) e.a = t; if (t > .5) e.n += 1; });
      for (const tag in count) { const el = E.grow[tag]; css(el, '--o', n(count[tag].o)); css(el, '--a', n(count[tag].a)); once(`n${tag}`, count[tag].n, (v) => { el.lastElementChild.textContent = `${v} 张`; }); }
    }
    const peopled = U > P.people - .05 && U < P.peopleOut + .4;
    for (const id in E.por) {
      const q = C[`por-${id}`], f = C[`face-${id}`];
      if (see(E.por[id], peopled ? q.o : 0)) css(E.por[id], 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.w / 280)})`);
      if (see(E.face[id], peopled ? f.o : 0)) { css(E.face[id], 'transform', `translate(${n(f.x)}px, ${n(f.y)}px) scale(${n5(f.w / 200)})`); css(E.face[id], '--ring', `${n(f.ring * 200 / f.w)}px`); }
    }
    for (const s of PEOPLE) { const q = C[`person-${s}`]; if (see(E.person[s], peopled ? q.o : 0)) css(E.person[s], 'transform', `translate(${n(q.x)}px, ${n(q.y)}px) scale(${n5(q.k)})`); }
    S.named.forEach((v, i) => once(`named${i}`, v, () => { E.person[PEOPLE[i]].firstElementChild.dataset.state = v ? 'named' : 'unnamed'; }));
    once('nameTyped', S.nameTyped, (v) => { E.nameText.textContent = '林夏'.slice(0, v); E.nameField.dataset.state = v ? 'typed' : 'empty'; });
    see(E.note, S.note);
    once('dlg', `${S.paste}${S.keys}${S.dlgName}`, () => findDialog(E.dlg, { text: S.paste ? FIND_TEXT : '', found: S.keys, name: S.dlgName ? '客户精选' : '' }));
    once('term', `${S.ask},${S.lines},${S.caret}`, () => findTerm(E.term, S.ask, S.lines, S.caret));
    see(E.end, S.end);
    // ── the words, the pointer ──
    see(E.head, S.head.o); css(E.head, 'transform', `translateY(${n(S.head.y)}px)`);
    css(E.scrim, 'opacity', n(S.scrim));
    caption(S.cap, jump);
    const p = S.cursor;
    if (p.slider) { p.x = L.card.x + (slider.x + slider.w * p.pos) * CK; p.y = L.card.y + slider.y * CK; }
    if (see(E.cursor, p.o)) css(E.cursor, 'transform', `translate(${n(p.x)}px, ${n(p.y)}px)`);
    once('down', !!p.down, (v) => E.cursor.classList.toggle('is-down', v));
    // ── what switches ──
    once('stars', S.stars, (v) => E.stars.forEach((el, i) => el.classList.toggle('is-on', i < v)));
    const filters = (S.stars > 0 ? 1 : 0) + (S.picked ? 1 : 0);
    once('filters', filters, (v) => { E.lib.dataset.filters = v; E.badge.textContent = v; E.clear.textContent = `清除 ${v}`; });
    once('barOn', U >= T.bar[0], (v) => { E.lib.dataset.bar = v ? 'on' : ''; });
    once('pop', S.pop, (v) => { E.overLib.dataset.pop = v ? 'lens' : ''; });
    once('picked', S.picked, (v) => {
      E.lens.classList.toggle('is-active', v);
      E.lens.firstElementChild.textContent = v ? 'RF24-70mm F2.8 L IS USM' : '镜头';
      E.pop.classList.toggle('has-pick', v);
      E.popRow.classList.toggle('is-on', v);
    });
    pin.dataset.u = n(U);
  };

  // What the layout has to know of the pieces: measured in their own pixels.
  const inside = (el, box, base) => { const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(), k = b.width / base; return { x: (r.left - b.left) / k, y: (r.top - b.top) / k, w: r.width / k, h: r.height / k }; };
  const coverWas = () => { const was = E.trip.classList.contains('is-empty'); E.trip.classList.remove('is-empty'); const r = inside(E.trip.querySelector('.org-row__cover'), E.orgSide, 192); E.trip.classList.toggle('is-empty', was); return r; };
  const fit = () => {
    const k = inside(E.knob, E.card, 320);
    slider = { x: k.x + 6, y: k.y + 1, w: k.w - 12 };
    const chips = E.chips.map((el) => {
      const to = E.grow[el.dataset.to], box = to.closest('.film-group'), r = inside(to, box, 260);
      return { from: el.dataset.from, to: el.dataset.to, w: el.offsetWidth, group: E.groups.indexOf(box), rowX: 0, rowY: r.y + 2, alias: el.textContent !== el.dataset.to };
    });
    L = layout(pin.clientWidth, pin.offsetHeight, { headH: E.head.offsetHeight, headW: E.head.offsetWidth > 560 ? 560 : E.head.offsetWidth, chips, tripRow: inside(E.trip, E.orgSide, 192), tripCover: coverWas() });
    top = film.getBoundingClientRect().top + scrollY;
    css(E.head, 'top', `${L.headY}px`);
  };
  // The two layouts the collage goes through, among the panel's nine.
  E.tplB = Math.max(0, E.tpl.findIndex((el) => el.dataset.id === '6-big-5' || el.dataset.tpl === '6-big-5'));
  E.tplA = Math.max(0, E.tpl.findIndex((el) => el.dataset.id === '6-2x3' || el.dataset.tpl === '6-2x3'));

  film.style.setProperty('--film-screens', END * PACE + 1);
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const frozen = new URLSearchParams(location.search).get('at');
  const RESTS = [0, 1.6, 2.5, 3.55, 4.5, 6.3, 6.95, 8.4, 9.6, 10.75, 12.0, 13.45, 15.45, 16.75, 17.7, END];
  const read = () => {
    if (frozen !== null) return clamp(+frozen, 0, END);
    const U = clamp((scrollY - top) / (L.H * PACE), 0, END);
    // Asked for less motion: the same pictures, one after another, unmoving.
    return still.matches ? RESTS.filter((r, i) => U >= (i ? (RESTS[i - 1] + r) / 2 : 0)).at(-1) : U;
  };
  let touch = false, idle = 0;
  addEventListener('touchstart', () => { touch = true; }, { passive: true, once: true });
  fit();
  const clock = makeClock({ read, write, tau: () => (still.matches ? 1 : touch ? 45 : 85) });
  write(read(), true);
  (window.requestIdleCallback || ((f) => setTimeout(f, 200)))(() => later().catch(() => {}));
  const theme = () => { E.lib.dataset.theme = E.overLib.dataset.theme = root.dataset.theme === 'light' ? 'light' : 'dark'; };
  theme();
  new MutationObserver(theme).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  // Promoted while they move; let go at rest, so they're drawn sharp.
  addEventListener('scroll', () => {
    pin.classList.add('is-moving');
    clearTimeout(idle);
    idle = setTimeout(() => pin.classList.remove('is-moving'), 600);
    clock.kick();
  }, { passive: true });
  // A resize keeps the moment.
  new ResizeObserver(() => {
    const W = pin.clientWidth, H = pin.offsetHeight;
    if (W === L.W && H === L.H) return;
    const raw = (scrollY - top) / L.H;
    fit();
    if (frozen === null && raw > 0) scrollTo({ top: top + raw * L.H, behavior: 'instant' });
    clock.put();
  }).observe(pin);
  document.fonts?.ready.then(() => { fit(); clock.put(); });
}
if (typeof document !== 'undefined') start();

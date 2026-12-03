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

// In screens of scroll. The section is END + 1 screens tall (film.css).
export const END = 7;
const T = {
  headOut: [.12, .4],
  land: [.02, 1.28], flight: .66, pullBack: [.24, 1.34],
  plate: [.36, .8], side: [.5, .92], tool: [.6, 1.02], insp: [.7, 1.12], names: [1.06, 1.28],
  rest1: [1.34, 1.72],
  push: [1.72, 2.02], bar: [1.78, 2], stars: [2.06, 2.14, 2.22, 2.3],
  leave1: [2.34, 2.6], close1: [2.46, 2.82], rows: [2.6, 2.96], dive: [3.16, 3.5], barScroll: [2.62, 2.86],
  popOpen: 2.84, pick: 2.98, leave2: [3.02, 3.24], close2: [3.12, 3.44], popShut: 3.28,
  rest2: [3.5, 3.6],
  grow: [3.58, 4.34], black: [3.7, 4.08], rail: [4.02, 4.34], rest3: [4.34, 4.64],
  solo: [4.62, 5.06], winOut: [4.58, 4.82], card: [4.94, 5.16],
  wordIn: [4.94, 5.2], tilt: [5.12, 5.5], sep: [5.16, 5.54],
  through: [5.46, 5.96], shut: [5.94, 6.3],
  frame: [6.32, 6.66], cardFrame: 6.34, rest4: [6.66, 7],
};
// Between two captions there is always one on the way.
const CAPS = [[.52, 1.7], [1.74, 3.5], [3.54, 4.6], [4.64, 6.28], [6.32, 99]];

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
  '15': [.265, .185, .085], '14': [.055, .3, .125], '13': [.955, .56, .12], '12': [.82, .375, .115],
  '11': [.17, .52, .12], '10': [.93, .25, .13], '09': [.075, .6, .105], '08': [.745, .175, .08],
  '07': [.845, .64, .13], '06': [.205, .34, .09], '04': [.06, .87, .14], '03': [.945, .9, .135],
  '02': [.195, .8, .11], '01': [.805, .87, .11],
};
const PILE_PHONE = {
  '15': [.16, .55, .2], '14': [.08, .67, .25], '13': [.94, .68, .26], '12': [.83, .565, .22],
  '11': [.24, .86, .24], '10': [.94, .8, .26], '09': [.06, .8, .22], '08': [.5, .52, .19],
  '07': [.75, .875, .25], '06': [.34, .545, .17], '04': [.1, .94, .28], '03': [.9, .95, .28],
  '02': [.36, .97, .22], '01': [.62, .97, .22],
};

export function layout(W, H, headH = 290) {
  const phone = W <= 720;
  const top = phone ? 76 : 96, foot = phone ? 130 : 112, pad = phone ? 12 : 32;
  const s = Math.min((W - pad * 2) / (phone ? 664 : 1120), (H - top - foot) / 700);
  const cy = top + (H - top - foot) / 2;
  const whole = { s, cx: phone ? 540 : 560, cy: 350, ax: W / 2, ay: cy };
  const push = phone ? { ...whole, s: s * 1.04 } : { s: s * 1.18, cx: 540, cy: 300, ax: W / 2, ay: cy };
  const rows = phone ? { ...whole, s: s * 1.06, cy: 300 } : { s: s * 1.5, cx: 540, cy: 222, ax: W / 2, ay: cy };
  const row = phone ? { ...whole, s: s * 1.35, cx: 455, cy: 250 } : { s: s * 1.9, cx: 480, cy: 160, ax: W / 2, ay: top + (H - top - foot) * .46 };
  const near = { s: s * (phone ? 1.2 : 1.42), cx: 540, cy: 400, ax: W / 2, ay: H * .6 };
  const big = phone ? { s: W / 700, cx: 772, cy: 350, ax: W / 2, ay: cy } : { s: s * 1.04, cx: 560, cy: 350, ax: W / 2, ay: cy };
  // the photo by itself, the panel beside it
  const cardW = 320, gap = 28, aw = W - pad * 2 - (phone ? 0 : cardW + gap), ah = H - top - foot;
  const sw = Math.min(aw, ah * .94 * HERO_AR, 1180);
  const sx = (W - sw - (phone ? 0 : cardW + gap)) / 2;
  const solo = { x: sx, y: cy - sw / HERO_AR / 2, w: sw, h: sw / HERO_AR };
  const fw = Math.min(sw * .955, ah * .82 * HERO_AR), fh = fw / HERO_AR, band = fw * 158.9 / 1320;
  const framed = { x: sx + (sw - fw) / 2, y: cy - (fh + band) / 2, w: fw, h: fh };
  const card = { x: sx + sw + gap, y: cy - 142 };
  const headY = Math.round(phone ? H * .145 : Math.max(108, H * .185 - 8));
  const hw = Math.min(W * (phone ? .6 : .35), H * (phone ? .5 : .46) * HERO_AR);
  const hero = { x: W / 2 - hw / 2, y: Math.max(H * (phone ? .74 : .775) - hw / HERO_AR / 2, headY + headH + (phone ? 120 : 40)), w: hw, h: hw / HERO_AR };
  const pile = {};
  for (const [id, [x, y, w]] of Object.entries(phone ? PILE_PHONE : PILE)) {
    const pw = phone ? w * W : w * Math.min(W, H * 1.75);
    pile[id] = { x: x * W - pw / 2, y: y * H - pw * .375, w: pw, h: pw * .75 };
  }
  return { W, H, phone, whole, push, rows, row, near, big, solo, framed, card, hero, pile, headY };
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
  for (const k of ['rest1', 'rest2', 'rest3', 'rest4']) breath += .015 * Math.sin(Math.PI * seg(U, ...T[k])) ** 2;
  if (U < T.rest4[0]) cam = { ...cam, s: cam.s * breath };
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
    if (solo > 0) q = rectMix(toStage(cam, LIGHTBOX), rectMix(L.solo, L.framed, f), solo);
    if (U >= T.rest4[0]) { const b = breath; q = { x: q.x - q.w * (b - 1) / 2, y: q.y - q.h * (b - 1) / 2, w: q.w * b, h: q.h * b }; }
    rad = Math.max(rad, 10 * solo * (1 - f));
    S.hero = { ...q, crop, rad, slot: w };
  });
  S.ring = p('names') * (1 - p('black'));
  S.head = { o: 1 - p('headOut'), y: -24 * p('headOut') };
  S.chrome = { plate: p('plate'), side: p('side', out3), tool: p('tool', out3), insp: p('insp', out3), names: p('names'), lib: 1 - p('black') };
  S.stars = T.stars.filter((t) => U >= t).length;
  S.pop = U >= T.popOpen && U < T.popShut;
  S.picked = U >= T.pick;
  S.barScroll = 215 * p('barScroll', smoother);
  S.black = p('black'); S.rail = p('rail', out3); S.win = 1 - p('winOut');
  S.card = p('card', out3); S.cardFrame = U >= T.cardFrame;
  // Pulled apart: the sky back, the rock forward; the word starts in front of
  // the rock, goes through it, and stays between the two.
  const open = 1 - p('shut', smoother), sep = p('sep', smoother) * open, tilt = p('tilt', smoother) * open;
  const go = p('through', smoother);
  const wordIn = p('wordIn');
  S.d3 = { on: U >= T.wordIn[0], rx: 7 * tilt, ry: -18 * tilt, bg: -150 * sep, bgS: 1 + .1 * sep, fg: 165 * sep, word: lerp(212, 0, go) * (sep + (1 - sep) * .002), turn: 11 * Math.sin(Math.PI * go) * sep, front: go < .5, wordO: wordIn, wordY: 30 * (1 - wordIn), sc: 1 - .1 * tilt };
  S.pos = Math.round(lerp(100, 1, go));
  S.frame = p('frame', smoother);
  S.cap = CAPS.findIndex(([a, b]) => U >= a && U < b);
  S.scrim = smooth(seg(U, .4, .6)) * S.win;
  // The pointer, in the window's own pixels, then on the panel's slider.
  const C = (pts) => { for (let i = 1; i < pts.length; i++) if (U <= pts[i][0]) { const t = smooth(seg(U, pts[i - 1][0], pts[i][0])); return { x: lerp(pts[i - 1][1], pts[i][1], t), y: lerp(pts[i - 1][2], pts[i][2], t) }; } const l = pts.at(-1); return { x: l[1], y: l[2] }; };
  const at = toStage(cam, { ...C([[1.9, 430, 330], [2.06, 249, 79], [2.3, 303, 79], [2.44, 303, 79], [2.8, 528, 79], [2.86, 528, 79], [2.96, 540, 141], [3.04, 540, 141], [3.3, 640, 250]]), w: 0, h: 0 });
  S.cursor = { x: at.x, y: at.y, o: smooth(seg(U, 1.92, 2)) * (1 - smooth(seg(U, 3.16, 3.28))), down: [2.06, 2.14, 2.22, 2.3, 2.84, 2.98].some((t) => U >= t - .02 && U < t + .03), slider: false };
  if (U > 5 && !L.phone) S.cursor = { slider: true, o: smooth(seg(U, 5.34, 5.44)) * (1 - smooth(seg(U, 6, 6.1))), down: U >= T.through[0] - .02 && U < T.through[1], pos: lerp(1, .01, go) };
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

function start() {
  const root = document.documentElement;
  const film = document.querySelector('.film');
  if (!film || !root.classList.contains('film-on')) return;
  const $ = (s) => film.querySelector(s), $$ = (s) => [...film.querySelectorAll(s)];
  const pin = $('.film-pin'), world = $('.film-world'), over = $('.film-over'), lib = $('.film-lib .lib'), overLib = $('.film-over .lib'), heroEl = $('.film-hero');
  const photos = {};
  for (const id of ORDER) {
    if (id === '05') continue;
    const el = document.createElement('div');
    el.className = 'film-ph';
    const img = new Image();
    img.alt = ''; img.decoding = 'async'; img.src = `assets/film/${id}.webp`;
    el.append(img);
    $('.film-photos').append(el);
    photos[id] = el;
  }
  const tiles = Object.fromEntries($$('.lib-tile').map((el) => [el.dataset.id, el]));
  // The big ones when the page has settled; until a layer can be drawn the
  // film does without it.
  let layers = false;
  const full = $('.film-flat--full');
  const later = async () => {
    full.src = full.dataset.src;
    full.decode().then(() => full.classList.add('is-ready')).catch(() => {});
    const both = ['.film-bg', '.film-fg'].map((s) => { const el = $(s); el.src = el.dataset.src; return el.decode(); });
    await Promise.all(both);
    layers = true;
    clock?.put();
  };
  (window.requestIdleCallback || ((f) => setTimeout(f, 200)))(() => later().catch(() => {}));

  // Every style is written only when it changed.
  const last = new Map();
  const css = (el, prop, value) => {
    let m = last.get(el);
    if (!m) last.set(el, m = {});
    if (m[prop] === value) return;
    m[prop] = value;
    el.style[prop] = value;
  };
  const n = (v) => Math.round(v * 1000) / 1000;
  const parts = {
    plate: $('.film-plate'), dark: $('.film-dark'), rail: $('.film-rail'), side: $('.lib-side'), gallery: $('.lib-gallery'), insp: $('.lib-insp'),
    bar: $('.lib-bar'), row: $('.lib-bar__row'), ring: $('.film-ring'), lights: $('.lib-lights'), libBox: $('.film-lib'),
    tools: $$('.lib-tool, .lib-title'), d3: $('.film-3d'), bg: $('.film-bg'), fg: $('.film-fg'), word: $('.film-word'), flat: $$('.film-flat'),
    band: $('.film-band'), head: $('.film-head'), card: $('.film-card'), caps: $('.film-caps'), capsP: $$('.film-caps p'),
    cardText: $('.film-card__text'), cardFrame: $('.film-card__frame'),
    knob: $$('.film-card .ed-range')[1], num: $$('.film-card .ed-num')[1],
    stars: $$('.lib-rate__stars .lib-star'), lens: $('[data-chip="lens"]'), badge: $('.lib-badge'), clear: $('.lib-clear'),
    glow: $('.film-glow'), scrim: $('.film-scrim'), cursor: $('.film-cursor'), phs: $('.film-photos'),
    pop: $('.lib-pop--lens'), popRow: $$('.lib-pop--lens .lib-pop__row')[1],
    inspStars: $$('.lib-insp__stars .lib-star'),
  };
  parts.inspStars.forEach((el) => el.classList.add('is-on'));
  let slider = { x: 0, y: 0, w: 0 };
  let L, top = 0, prev = {}, capAt = 0, capTimer = 0;

  const caption = (i, jump) => {
    const shown = prev.capShown ?? -1;
    if (i === shown) { clearTimeout(capTimer); capTimer = 0; return; }
    const set = () => {
      capTimer = 0;
      parts.capsP.forEach((el, k) => el.classList.toggle('is-on', k === i));
      prev.capShown = i;
      capAt = performance.now();
    };
    clearTimeout(capTimer);
    const wait = jump || shown < 0 ? 0 : 500 - (performance.now() - capAt);
    if (wait > 0) capTimer = setTimeout(set, wait); else set();
  };

  const write = (U, jump) => {
    const S = state(U, L), c = S.cam;
    pin.classList.toggle('is-jump', jump);
    // the window
    css(world, 'transform', `translate(${n(c.ax - c.cx * c.s)}px, ${n(c.ay - c.cy * c.s)}px) scale(${Math.round(c.s * 1e5) / 1e5})`);
    const wt = world.style.transform;
    css(over, 'transform', wt); css(over, 'visibility', U > T.popOpen - .1 && U < T.popShut + .3 ? 'visible' : 'hidden');
    // the grid's photos end with the panel
    css(parts.phs, 'clipPath', U > T.push[0] && U < T.grow[0] ? `inset(0 0 ${n(Math.max(0, L.H - (c.ay + (692 - c.cy) * c.s)))}px 0)` : 'none');
    css(parts.glow, 'opacity', n(.8 * (1 - S.chrome.plate))); css(parts.glow, 'visibility', S.chrome.plate < 1 ? 'visible' : 'hidden');
    css(world, 'opacity', n(S.win));
    css(world, 'visibility', S.win < .004 || S.chrome.plate < .004 ? 'hidden' : 'visible');
    css(parts.plate, 'opacity', n(S.chrome.plate));
    const libO = S.chrome.lib;
    css(parts.libBox, 'visibility', libO < .004 ? 'hidden' : 'visible');
    css(parts.gallery, 'background', S.chrome.plate < 1 ? `color-mix(in srgb, var(--lib-panel) ${Math.round(S.chrome.plate * 100)}%, transparent)` : '');
    css(parts.libBox, 'opacity', n(libO));
    css(parts.side, 'opacity', n(S.chrome.side)); css(parts.side, 'transform', `translateX(${n(-28 * (1 - S.chrome.side))}px)`);
    css(parts.insp, 'opacity', n(S.chrome.insp)); css(parts.insp, 'transform', `translateX(${n(28 * (1 - S.chrome.insp))}px)`);
    css(parts.lights, 'opacity', n(S.chrome.plate));
    for (const el of parts.tools) { css(el, 'opacity', n(S.chrome.tool)); css(el, 'transform', `translateY(${n(-14 * (1 - S.chrome.tool))}px)`); }
    css(parts.bar, 'opacity', n(S.bar)); css(parts.bar, 'transform', `translateY(${n(-8 * (1 - S.bar))}px)`);
    css(parts.row, 'transform', `translateX(${n(-S.barScroll)}px)`);
    css(parts.ring, 'opacity', n(S.ring)); css(parts.ring, 'transform', `translate(${n(S.hero.slot.x)}px, ${n(S.hero.slot.y)}px)`);
    for (const id of ORDER) {
      const t = S.slots[id], el = tiles[id];
      css(el, 'transform', `translate(${n(t.x - 216)}px, ${n(t.y - 8)}px)`);
      css(el, 'opacity', n(t.o * S.chrome.names));
    }
    css(parts.dark, 'opacity', n(S.black));
    css(parts.rail, 'opacity', n(S.rail)); css(parts.rail, 'transform', `translateX(${n(28 * (1 - S.rail))}px)`);
    // the photos
    for (const id in photos) {
      const q = S.tiles[id], el = photos[id];
      css(el, 'visibility', q.o < .004 ? 'hidden' : 'visible');
      if (q.o < .004) continue;
      css(el, 'transform', `translate(${n(q.x + q.w * (1 - q.sc) / 2)}px, ${n(q.y + q.h * (1 - q.sc) / 2)}px) scale(${Math.round(q.w * q.sc / 480 * 1e5) / 1e5})`);
      css(el, 'opacity', n(q.o));
    }
    const h = S.hero, k = h.w / 1320, d = S.d3, d3 = d.on && layers;
    css(heroEl, 'transform', `translate(${n(h.x)}px, ${n(h.y)}px) scale(${Math.round(k * 1e5) / 1e5})`);
    const flatNow = !d.on || (d.rx === 0 && d.fg === 0);
    css(heroEl, 'clipPath', flatNow && S.frame === 0 ? `inset(0 ${n(h.crop * 100)}% round ${n(h.rad / k)}px)` : 'none');
    css(parts.d3, 'visibility', d3 ? 'visible' : 'hidden');
    for (const el of parts.flat) css(el, 'visibility', d3 ? 'hidden' : 'visible');
    if (d3) {
      const deep = !flatNow;
      css(parts.d3, 'transformStyle', deep ? 'preserve-3d' : 'flat');
      css(parts.d3, 'transform', deep ? `perspective(2600px) scale(${n(d.sc)}) rotateX(${n(d.rx)}deg) rotateY(${n(d.ry)}deg)` : 'none');
      css(parts.bg, 'transform', deep ? `translateZ(${n(d.bg)}px) scale(${n(d.bgS)})` : 'none');
      css(parts.fg, 'transform', deep ? `translateZ(${n(d.fg)}px)` : 'none');
      css(parts.word, 'transform', deep ? `translateY(${n(d.wordY)}px) translateZ(${n(d.word)}px) rotateY(${n(d.turn)}deg)` : `translateY(${n(d.wordY)}px)`);
      css(parts.word, 'zIndex', !deep && d.front ? 2 : 0);
      css(parts.word, 'opacity', n(d.wordO));
    }
    css(parts.band, 'visibility', S.frame > 0 ? 'visible' : 'hidden');
    css(parts.band, 'clipPath', `inset(0 0 ${n((1 - S.frame) * 158.9)}px 0)`);
    // the panel
    css(parts.card, 'opacity', n(S.card));
    css(parts.card, 'visibility', S.card < .004 ? 'hidden' : 'visible');
    css(parts.card, 'transform', `translate(${n(L.card.x + 24 * (1 - S.card))}px, ${n(L.card.y)}px)`);
    if (prev.pos !== S.pos) { parts.knob.style.setProperty('--v', S.pos / 100); parts.num.textContent = S.pos; }
    css(parts.cardText, 'opacity', S.cardFrame ? 0 : 1); css(parts.cardFrame, 'opacity', S.cardFrame ? 1 : 0);
    // the words
    css(parts.head, 'opacity', n(S.head.o)); css(parts.head, 'transform', `translateY(${n(S.head.y)}px)`);
    css(parts.head, 'visibility', S.head.o < .004 ? 'hidden' : 'visible');
    css(parts.scrim, 'opacity', n(S.scrim));
    const p = S.cursor;
    if (p.slider) { p.x = L.card.x + slider.x + slider.w * p.pos; p.y = L.card.y + slider.y; }
    css(parts.cursor, 'visibility', p.o < .004 ? 'hidden' : 'visible');
    if (p.o >= .004) { css(parts.cursor, 'transform', `translate(${n(p.x)}px, ${n(p.y)}px)`); css(parts.cursor, 'opacity', n(p.o)); }
    if (prev.down !== p.down) parts.cursor.classList.toggle('is-down', p.down);
    caption(S.cap, jump);
    // what switches
    if (prev.stars !== S.stars) parts.stars.forEach((el, i) => el.classList.toggle('is-on', i < S.stars));
    const filters = (S.stars > 0 ? 1 : 0) + (S.picked ? 1 : 0);
    if (prev.filters !== filters) { lib.dataset.filters = filters; parts.badge.textContent = filters; parts.clear.textContent = `清除 ${filters}`; }
    if (prev.pop !== S.pop) overLib.dataset.pop = S.pop ? 'lens' : '';
    if (prev.picked !== S.picked) {
      parts.lens.classList.toggle('is-active', S.picked);
      parts.lens.firstElementChild.textContent = S.picked ? 'RF24-70mm F2.8 L IS USM' : '镜头';
      parts.pop.classList.toggle('has-pick', S.picked);
      parts.popRow.classList.toggle('is-on', S.picked);
    }
    prev = { ...prev, down: p.down, stars: S.stars, filters, pop: S.pop, picked: S.picked, pos: S.pos };
    pin.dataset.u = n(U);
  };

  const fit = () => {
    L = layout(pin.clientWidth, pin.offsetHeight, parts.head.offsetHeight);
    top = film.getBoundingClientRect().top + scrollY;
    // where the panel's second slider is on the panel (laid out at its own size)
    const r = parts.knob.getBoundingClientRect(), cr = parts.card.getBoundingClientRect();
    slider = { x: r.left - cr.left + 6, y: r.top - cr.top + 1, w: r.width - 12 };
    parts.head.style.top = `${L.headY}px`;
  };
  const at = new URLSearchParams(location.search).get('at');
  const read = () => (at === null ? clamp((scrollY - top) / L.H, 0, END) : clamp(+at, 0, END));
  let touch = false, idle = 0;
  addEventListener('touchstart', () => { touch = true; }, { passive: true, once: true });
  fit();
  const clock = makeClock({ read, write, tau: () => (touch ? 45 : 85) });
  write(read(), true);
  clock.put();
  const theme = () => { lib.dataset.theme = overLib.dataset.theme = root.dataset.theme === 'light' ? 'light' : 'dark'; };
  theme();
  new MutationObserver(theme).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  // Promoted while it moves; let go at rest, so it's drawn sharp at its size.
  addEventListener('scroll', () => {
    if (scrollY > top + (END + 1) * L.H + 200 && clock.U === END) return;
    pin.classList.add('is-moving');
    clearTimeout(idle);
    idle = setTimeout(() => pin.classList.remove('is-moving'), 700);
    clock.kick();
  }, { passive: true });
  // A resize keeps the moment.
  new ResizeObserver(() => {
    const W = pin.clientWidth, H = pin.offsetHeight;
    if (W === L.W && H === L.H) return;
    const U = clock.U, inside = U > 0 && U < END;
    fit();
    if (inside && at === null) scrollTo({ top: top + U * L.H, behavior: 'instant' });
    clock.put();
  }).observe(pin);
}
if (typeof document !== 'undefined') start();

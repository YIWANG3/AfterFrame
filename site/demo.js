// The home page's demos: each [data-demo] figure is the app itself
// (try/demo.html, the web build) playing a short tour of that section's
// feature, until the visitor tries it.
//
// Each one is a whole app, so only the figure in view and a few around it are
// loaded, one after another, the others out of sight: scrolled to, a demo is
// already there, and starts. Scrolled away, it goes back to its
// beginning; one the visitor took over or paused stays as they left it.
//
// Wide screens only, and not with "reduce motion": elsewhere the figures are
// the pictures under the demos, which are the demos' own first frames.
//
// A transparent cover keeps the page's scrolling and clicks out of a demo
// while it plays. The round button shows how far the tour is, and holds it or
// lets it go on. Clicking the cover, or "try it yourself", stops the tour and
// hands the app to the visitor; the round button then replays it.

// The app is laid out no narrower than this, in CSS pixels (its layout needs
// it), and shown at no more than four fifths of its size.
const SCALE = 0.8;
const MIN_APP_WIDTH = 1120;
const GIVE_UP_MS = 25000;
const zh = document.documentElement.lang.startsWith('zh');
const pageTheme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
const figures = [...document.querySelectorAll('[data-demo]')];
const live = new Map(); // figure → entry
const shown = new Map(); // figure → how much of it is on screen, 0 to 1
const failed = new Set();

// From Lucide, the app's own icon set.
const ICONS = {
  try: '<path d="M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z"/>',
  replay: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  pause: '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
  resume: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
};
const icon = (name) => `<svg class="icon ${name}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
const RING = '<svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16"/><circle class="done" cx="18" cy="18" r="16" pathLength="1"/></svg>';

function newApp(figure) {
  const iframe = document.createElement('iframe');
  iframe.src = `${figure.dataset.demo}&theme=${pageTheme()}`;
  iframe.title = zh ? 'AfterFrame 演示' : 'AfterFrame demo';
  iframe.tabIndex = -1;
  return iframe;
}

const tell = (iframe, what) => iframe.contentWindow?.postMessage(`afterframe-demo:${what}`, '*');

function load(figure) {
  const frame = document.createElement('div');
  frame.className = 'demo-frame';
  const cover = document.createElement('div');
  cover.className = 'demo-cover';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'demo-button';
  const ring = document.createElement('button');
  ring.type = 'button';
  ring.className = 'demo-ring';
  ring.innerHTML = `${RING}<span></span>`;
  const controls = document.createElement('div');
  controls.className = 'demo-controls';
  controls.append(ring, button);
  // `next`: the same demo again, kept at its beginning behind the one played
  // or in use, so that a replay is there at once.
  const entry = { frame, iframe: newApp(figure), next: null, nextReady: false, ready: false, played: false, paused: false, done: false, mine: false };
  frame.append(entry.iframe, cover, controls);
  figure.append(frame);
  live.set(figure, entry);

  button.innerHTML = `${icon('try')}${zh ? '自己试试' : 'Try it yourself'}`;
  entry.setProgress = (value) => ring.style.setProperty('--progress', value);
  // Playing, held, played to its end, or the visitor's.
  entry.setState = ({ paused = false, done = false, mine = false } = {}) => {
    Object.assign(entry, { paused, done, mine });
    const does = mine || done ? 'replay' : paused ? 'resume' : 'pause';
    const label = {
      replay: zh ? '重新播放' : 'Replay', resume: zh ? '继续播放' : 'Resume', pause: zh ? '暂停' : 'Pause',
    }[does];
    ring.lastChild.innerHTML = icon(does);
    ring.setAttribute('aria-label', label);
    ring.title = label;
    cover.hidden = mine;
    button.hidden = mine;
    controls.classList.toggle('is-mine', mine);
    entry.iframe.tabIndex = mine ? 0 : -1;
    if (done) entry.setProgress(1);
    if (mine || done) setTimeout(entry.prepare, 1000);
  };
  entry.begin = () => { entry.setProgress(0); entry.setState(); };
  entry.prepare = () => {
    if (entry.next || !(entry.mine || entry.rewinding || entry.done)) return;
    entry.next = newApp(figure);
    entry.nextReady = false;
    frame.prepend(entry.next);
    fit();
  };
  // Back to the beginning: the one kept there takes this one's place, as soon
  // as it's ready; until then this one stays in view.
  entry.replay = () => {
    entry.prepare();
    if (!entry.nextReady) {
      entry.replaying = true;
      controls.classList.add('is-waiting');
      return;
    }
    entry.swap();
    entry.played = true;
    tell(entry.iframe, 'play');
  };
  entry.swap = () => {
    entry.replaying = entry.rewinding = false;
    controls.classList.remove('is-waiting');
    entry.iframe.remove();
    entry.iframe = entry.next;
    entry.next = null;
    entry.nextReady = false;
    entry.iframe.classList.add('is-shown');
    entry.begin();
  };
  // Out of sight: back to where its tour starts. Over the old one until it's
  // there, in case it's scrolled back to at once.
  entry.restart = () => {
    entry.played = entry.replaying = false;
    controls.classList.remove('is-waiting');
    if (entry.nextReady) { entry.swap(); return; }
    entry.rewinding = true;
    entry.prepare();
  };
  const takeOver = () => {
    entry.setState({ mine: true });
    tell(entry.iframe, 'takeover');
    entry.iframe.focus({ preventScroll: true });
  };
  cover.addEventListener('click', takeOver);
  button.addEventListener('click', takeOver);
  ring.addEventListener('click', () => {
    if (entry.mine || entry.done) { entry.replay(); return; }
    entry.setState({ paused: !entry.paused });
    tell(entry.iframe, entry.paused ? 'pause' : 'resume');
  });

  const fit = () => {
    const width = Math.max(MIN_APP_WIDTH, Math.round(figure.clientWidth / SCALE));
    const scale = figure.clientWidth / width;
    // Over the picture only: a caption under it stays readable.
    const caption = figure.querySelector('figcaption')?.offsetHeight || 0;
    frame.style.bottom = `${caption}px`;
    for (const iframe of frame.querySelectorAll('iframe')) {
      iframe.style.width = `${width}px`;
      iframe.style.height = `${(figure.clientHeight - caption) / scale}px`;
      iframe.style.transform = `scale(${scale})`;
    }
  };
  entry.begin();
  fit();
  entry.resize = new ResizeObserver(fit);
  entry.resize.observe(figure);
  // When the app never comes up, the picture stays.
  entry.giveUp = setTimeout(() => {
    if (entry.ready) return;
    failed.add(figure);
    unload(figure);
    update();
  }, GIVE_UP_MS);
}

function unload(figure) {
  const entry = live.get(figure);
  if (!entry || entry.mine || entry.paused) return;
  clearTimeout(entry.giveUp);
  entry.resize.disconnect();
  entry.frame.remove();
  live.delete(figure);
}

// The figure most on screen, or the nearest one when none is.
function current() {
  let best = figures[0];
  let most = 0;
  for (const [figure, ratio] of shown) if (ratio > most) { best = figure; most = ratio; }
  if (most) return best;
  const distance = (figure) => {
    const r = figure.getBoundingClientRect();
    return Math.abs((r.top + r.bottom) / 2 - innerHeight / 2);
  };
  return figures.reduce((a, b) => (distance(b) < distance(a) ? b : a));
}

function update() {
  const here = current();
  const i = figures.indexOf(here);
  const wanted = [0, 1, -1, 2, 3].map((n) => figures[i + n]).filter((figure) => figure && !failed.has(figure));
  for (const figure of [...live.keys()]) if (!wanted.includes(figure)) unload(figure);
  // One at a time: the one in view first.
  if (![...live.values()].some((entry) => !entry.ready)) {
    const next = wanted.find((figure) => !live.has(figure));
    if (next) load(next);
  } else if (wanted[0] === here && !live.has(here)) load(here);
  for (const [figure, entry] of live) {
    const ratio = shown.get(figure) || 0;
    if (figure === here && ratio > 0.2 && entry.ready && !entry.rewinding && !entry.played && !entry.mine) {
      entry.played = true;
      tell(entry.iframe, 'play');
    }
    if (ratio === 0 && entry.played && !entry.mine && !entry.paused) entry.restart();
  }
}

if (
  figures.length
  && matchMedia('(min-width: 900px)').matches
  && !matchMedia('(prefers-reduced-motion: reduce)').matches
) {
  window.addEventListener('message', (event) => {
    for (const entry of live.values()) {
      if (event.source === entry.iframe.contentWindow) {
        if (event.data === 'afterframe-demo:ready') {
          entry.ready = true;
          entry.frame.classList.add('is-ready');
          entry.iframe.classList.add('is-shown');
          update();
        }
        if (event.data === 'afterframe-demo:done' && !entry.mine) entry.setState({ done: true });
        if (String(event.data).startsWith('afterframe-demo:progress:') && !entry.done) entry.setProgress(event.data.split(':')[2]);
        // The visitor clicked inside on their own (the cover was already gone).
        if (event.data === 'afterframe-demo:stopped' && !entry.mine) entry.setState({ mine: true });
      } else if (event.source === entry.next?.contentWindow && event.data === 'afterframe-demo:ready') {
        entry.nextReady = true;
        if (entry.replaying) entry.replay();
        else if (entry.rewinding) { entry.swap(); update(); }
      }
    }
  });

  // The page's theme switch reaches the demos already there.
  new MutationObserver(() => {
    for (const { iframe, next } of live.values()) for (const app of [iframe, next]) if (app) tell(app, `theme:${pageTheme()}`);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  const watch = new IntersectionObserver((entries) => {
    for (const entry of entries) shown.set(entry.target, entry.intersectionRatio);
    update();
  }, { threshold: [0, 0.2, 0.35, 0.5, 0.65, 0.8, 1] });
  figures.forEach((figure) => watch.observe(figure));
}

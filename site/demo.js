// The home page's demos: each [data-demo] figure is the app itself
// (try/demo.html, the web build) playing a short tour of that section's
// feature, until the visitor tries it.
//
// Each one is a whole app, so only the figure in view and a few around it are
// loaded, one after another, the others out of sight: scrolled to, a demo is
// already there, and starts. Scrolled away, it goes back to its
// beginning; one the visitor took over stays as they left it.
//
// Wide screens only, and not with "reduce motion": elsewhere the figures are
// the pictures under the demos, which are the demos' own first frames.
//
// A transparent cover keeps the page's scrolling and clicks out of a demo
// while it plays. Clicking it, or the button, stops the tour and hands the app
// to the visitor; the button then replays it.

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

const ICONS = {
  try: '<path d="M5 3.5v15.2l4-3.7 2.6 5.7 2.6-1.2-2.6-5.6h5.4z"/>',
  replay: '<path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5"/><path d="M4.5 4v4h4"/>',
};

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
  // `next`: the same demo again, kept at its beginning behind the one the
  // visitor is using, so that a replay is there at once.
  const entry = { frame, iframe: newApp(figure), next: null, nextReady: false, ready: false, played: false, mine: false };
  frame.append(entry.iframe, cover, button);
  figure.append(frame);
  live.set(figure, entry);

  // Playing, or the visitor's.
  entry.setMine = (mine) => {
    entry.mine = mine;
    cover.hidden = mine;
    entry.iframe.tabIndex = mine ? 0 : -1;
    const icon = mine ? 'replay' : 'try';
    const label = mine ? (zh ? '重新播放' : 'Replay') : (zh ? '自己试试' : 'Try it yourself');
    button.innerHTML = `<svg class="${icon}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>${label}`;
    if (mine) setTimeout(entry.prepare, 1000);
  };
  entry.prepare = () => {
    if (entry.next || !(entry.mine || entry.rewinding)) return;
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
      button.classList.add('is-waiting');
      return;
    }
    entry.swap();
    entry.played = true;
    tell(entry.iframe, 'play');
  };
  entry.swap = () => {
    entry.replaying = entry.rewinding = false;
    button.classList.remove('is-waiting');
    entry.iframe.remove();
    entry.iframe = entry.next;
    entry.next = null;
    entry.iframe.classList.add('is-shown');
    entry.setMine(false);
  };
  // Out of sight: back to where its tour starts. Over the old one until it's
  // there, in case it's scrolled back to at once.
  entry.restart = () => {
    entry.played = false;
    entry.rewinding = true;
    entry.prepare();
  };
  const takeOver = () => {
    entry.setMine(true);
    tell(entry.iframe, 'takeover');
    entry.iframe.focus({ preventScroll: true });
  };
  cover.addEventListener('click', takeOver);
  button.addEventListener('click', () => (entry.mine ? entry.replay() : takeOver()));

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
  entry.setMine(false);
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
  if (!entry || entry.mine) return;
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
    if (ratio === 0 && entry.played && !entry.mine) entry.restart();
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
        // The visitor clicked inside on their own (the cover was already gone).
        if (event.data === 'afterframe-demo:stopped' && !entry.mine) entry.setMine(true);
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

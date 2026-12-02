// Pictures on the home page that come alive: each [data-demo] figure's
// screenshot gives way to the app itself (try/demo.html, the web build)
// playing a short tour of that section's feature, until the visitor clicks to
// try it.
//
// Each one is a whole app, so only the figure most on screen plays; leaving,
// its demo is unloaded and the screenshot is back (it starts over next time).
// A demo the visitor took over stays. Wide screens only, and not with
// "reduce motion": elsewhere the screenshots stay.
//
// A transparent cover keeps the page's scrolling and clicks out of a demo
// while it plays; clicking it hands the app to the visitor.

// The width the app is laid out at, in CSS pixels: wider than the frame, so
// the app shows at its own scale and the gallery fits more than a few photos.
const APP_WIDTH = 1800;
const zh = document.documentElement.lang.startsWith('zh');
const pageTheme = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
const live = new Map(); // figure → { frame, iframe, mine }

function load(figure) {
  const frame = document.createElement('div');
  frame.className = 'demo-frame';
  const iframe = document.createElement('iframe');
  iframe.src = `${figure.dataset.demo}&theme=${pageTheme()}`;
  iframe.title = zh ? 'AfterFrame 演示' : 'AfterFrame demo';
  iframe.tabIndex = -1;
  const cover = document.createElement('button');
  cover.type = 'button';
  cover.className = 'demo-cover';
  cover.setAttribute('aria-label', zh ? '点击即可自己试' : 'Click to try it');
  frame.append(iframe, cover);
  figure.append(frame);
  const entry = { frame, iframe, mine: false };
  live.set(figure, entry);

  const fit = () => {
    const scale = figure.clientWidth / APP_WIDTH;
    // Over the picture only: a caption under it stays readable.
    const caption = figure.querySelector('figcaption')?.offsetHeight || 0;
    frame.style.bottom = `${caption}px`;
    iframe.style.width = `${APP_WIDTH}px`;
    iframe.style.height = `${(figure.clientHeight - caption) / scale}px`;
    iframe.style.transform = `scale(${scale})`;
  };
  fit();
  entry.resize = new ResizeObserver(fit);
  entry.resize.observe(figure);

  cover.addEventListener('click', () => {
    cover.remove();
    entry.mine = true;
    iframe.tabIndex = 0;
    iframe.contentWindow?.postMessage('afterframe-demo:takeover', '*');
    iframe.focus();
  });
}

function unload(figure) {
  const entry = live.get(figure);
  if (!entry || entry.mine) return;
  entry.resize.disconnect();
  entry.frame.remove();
  live.delete(figure);
}

window.addEventListener('message', (event) => {
  for (const entry of live.values()) {
    if (event.source !== entry.iframe.contentWindow) continue;
    if (event.data === 'afterframe-demo:ready') entry.frame.classList.add('is-ready');
    // The visitor clicked inside on their own (the cover was already gone).
    if (event.data === 'afterframe-demo:stopped') entry.mine = true;
  }
});

// The page's theme switch reaches the demos already playing.
new MutationObserver(() => {
  for (const { iframe } of live.values()) iframe.contentWindow?.postMessage(`afterframe-demo:theme:${pageTheme()}`, '*');
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

const figures = [...document.querySelectorAll('[data-demo]')];
if (
  figures.length
  && matchMedia('(min-width: 900px)').matches
  && !matchMedia('(prefers-reduced-motion: reduce)').matches
  && 'IntersectionObserver' in window
) {
  const shown = new Map(); // figure → how much of it is on screen, 0 to 1
  const pick = () => {
    let best = null;
    let most = 0.2; // at least this much of it in view
    for (const [figure, ratio] of shown) if (ratio > most) { best = figure; most = ratio; }
    for (const figure of live.keys()) if (figure !== best) unload(figure);
    if (best && !live.has(best)) load(best);
  };
  const watch = new IntersectionObserver((entries) => {
    for (const entry of entries) shown.set(entry.target, entry.intersectionRatio);
    pick();
  }, { threshold: [0, 0.2, 0.35, 0.5, 0.65, 0.8, 1] });
  figures.forEach((figure) => watch.observe(figure));
}

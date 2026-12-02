// The hero screenshot becomes a live demo: the app itself (try/demo.html, the
// web build) playing a short tour. It loads only on a wide screen, without
// "reduce motion", once the hero is near; until it is ready, and wherever it
// doesn't load, the screenshot stays. A transparent cover keeps the page's
// scrolling and clicks out of the app while the tour plays; clicking it hands
// the app to the visitor.

const figure = document.querySelector('[data-demo]');
// The size the app is laid out at: the screenshot's window, in CSS pixels.
const APP_WIDTH = 1512;

function load() {
  const zh = document.documentElement.lang.startsWith('zh');
  const frame = document.createElement('div');
  frame.className = 'demo-frame';
  const iframe = document.createElement('iframe');
  iframe.src = figure.dataset.demo;
  iframe.title = zh ? 'AfterFrame 演示' : 'AfterFrame demo';
  iframe.tabIndex = -1;
  const cover = document.createElement('button');
  cover.type = 'button';
  cover.className = 'demo-cover';
  cover.setAttribute('aria-label', zh ? '点击即可自己试' : 'Click to try it');
  frame.append(iframe, cover);
  figure.append(frame);

  const fit = () => {
    const scale = figure.clientWidth / APP_WIDTH;
    iframe.style.width = `${APP_WIDTH}px`;
    iframe.style.height = `${figure.clientHeight / scale}px`;
    iframe.style.transform = `scale(${scale})`;
  };
  fit();
  new ResizeObserver(fit).observe(figure);

  window.addEventListener('message', (event) => {
    if (event.source !== iframe.contentWindow) return;
    if (event.data === 'afterframe-demo:ready') frame.classList.add('is-ready');
    // The visitor clicked inside on their own (the cover was gone).
    if (event.data === 'afterframe-demo:stopped') cover.remove();
  });
  cover.addEventListener('click', () => {
    cover.remove();
    iframe.tabIndex = 0;
    iframe.contentWindow?.postMessage('afterframe-demo:takeover', '*');
    iframe.focus();
  });
}

if (
  figure
  && matchMedia('(min-width: 900px)').matches
  && !matchMedia('(prefers-reduced-motion: reduce)').matches
  && 'IntersectionObserver' in window
) {
  const near = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    near.disconnect();
    load();
  }, { rootMargin: '200px' });
  near.observe(figure);
}

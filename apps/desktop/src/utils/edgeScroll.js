// A scrolled list follows a drag held near its top or bottom edge, faster the
// nearer the edge. `list()` is the element, `px` how far in from an edge it
// starts.
const SPEED = 1100; // px a second at the very edge

export function edgeScroll(list, px) {
  let speed = 0;
  let raf = 0;
  let at = null; // where it is going: scrollTop drops fractions of a pixel

  function roll(now, before) {
    raf = 0;
    const node = list();
    if (!speed || !node) return;
    // Where it is, if something else scrolled it meanwhile.
    if (at === null || Math.abs(at - node.scrollTop) > 2) at = node.scrollTop;
    at = Math.max(0, Math.min(at + speed * Math.min(0.064, (now - before) / 1000), node.scrollHeight - node.clientHeight));
    node.scrollTop = at;
    raf = requestAnimationFrame((next) => roll(next, now));
  }

  return {
    // How near an edge `y` is: 0 away from both, -1 at the top one, 1 at the
    // bottom one, further past them.
    depth(y) {
      const box = list()?.getBoundingClientRect();
      if (!box) return 0;
      if (y > box.bottom - px) return (y - box.bottom + px) / px;
      return y < box.top + px ? (y - box.top - px) / px : 0;
    },
    follow(depth) {
      speed = Math.sign(depth) * Math.min(1, Math.abs(depth)) ** 1.6 * SPEED;
      if (!speed || raf) return;
      const now = performance.now();
      raf = requestAnimationFrame((next) => roll(next, now));
    },
    stop() {
      speed = 0;
      cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

// The sliders in the filters' panels (src/components/filters/useFilterDraft.js):
// what they pass is written when they are let go of, when the panel closes, or
// when they have stopped for a moment.

// From here on they never have stopped (PAUSE_MS, UNANSWERED_PAUSE_MS): what
// reaches the gallery, letting go or closing the panel has written. Until `endPauses`.
const pauseForEver = (window) => window.evaluate(() => {
  const { setTimeout: start, clearTimeout: stop } = globalThis;
  const waiting = new Set();
  globalThis.setTimeout = (callback, delay, ...args) => {
    const isPause = delay === 180 || delay === 1000;
    const id = start(callback, isPause ? 3_600_000 : delay, ...args);
    if (delay === 180) waiting.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    waiting.delete(id);
    stop(id);
  };
  globalThis.__pauses = { waiting, end() { Object.assign(globalThis, { setTimeout: start, clearTimeout: stop, __pauses: undefined }); } };
});
const endPauses = (window) => window.evaluate(() => globalThis.__pauses?.end());
// How many hold a value that is not written yet.
const waitingSliders = (window) => window.evaluate(() => globalThis.__pauses.waiting.size);

const GOES = 3;

// Presses the thumb and takes it to `to` of the track (0 to 1) without a stop.
// The button stays down.
//
// Where another window takes the focus meanwhile (a spec beside this one starting
// its app), Windows ends the drag, and the thumb stays where it had come to: 30
// of 89 with a window opened in the middle (GitHub's Windows, 2027-01-01). That
// says nothing of the slider: the button is let go of and the drag goes on from
// there, GOES times at the most. A drag that stops for any other reason is not
// tried again.
async function dragSlider(window, slider, to, moves = 24) {
  const lost = await slider.evaluateHandle((el) => {
    const seen = { blurs: 0 };
    const onBlur = () => { seen.blurs += 1; };
    el.ownerDocument.defaultView.addEventListener("blur", onBlur);
    seen.stop = () => el.ownerDocument.defaultView.removeEventListener("blur", onBlur);
    return seen;
  });
  try {
    for (let go = 1; ; go += 1) {
      const { x, y, width, height } = await slider.boundingBox();
      const from = await slider.evaluate((el) => (el.value - el.min) / (el.max - el.min));
      const at = (part) => x + 8 + (width - 16) * part;
      await window.mouse.move(at(from), y + height / 2);
      await lost.evaluate((seen) => { seen.blurs = 0; });
      await window.mouse.down();
      await window.mouse.move(at(to), y + height / 2, { steps: moves });
      if (go === GOES || !(await lost.evaluate((seen) => seen.blurs))) return;
      await window.mouse.up();
    }
  } finally {
    await lost.evaluate((seen) => seen.stop());
    await lost.dispose();
  }
}

module.exports = { pauseForEver, endPauses, waitingSliders, dragSlider };

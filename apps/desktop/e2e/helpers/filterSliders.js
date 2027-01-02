// The sliders in the filters' panels (src/components/filters/useFilterDraft.js):
// what they pass is written when they are let go of, when the panel closes, or
// when they have stopped for a moment.

// From here on they never have stopped (PAUSE_MS, UNANSWERED_PAUSE_MS): what
// reaches the gallery, letting go or closing the panel has written. Until `endPauses`.
// With [1000] only the longer wait never ends: a stop is written where the options are in.
const pauseForEver = (window, waits = [180, 1000]) => window.evaluate((endless) => {
  const { setTimeout: start, clearTimeout: stop } = globalThis;
  const waiting = new Set();
  globalThis.setTimeout = (callback, delay, ...args) => {
    const id = start(callback, endless.includes(delay) ? 3_600_000 : delay, ...args);
    if (delay === 180) waiting.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    waiting.delete(id);
    stop(id);
  };
  globalThis.__pauses = { waiting, end() { Object.assign(globalThis, { setTimeout: start, clearTimeout: stop, __pauses: undefined }); } };
}, waits);
const endPauses = (window) => window.evaluate(() => globalThis.__pauses?.end());
// How many hold a value that is not written yet.
const waitingSliders = (window) => window.evaluate(() => globalThis.__pauses.waiting.size);

// Presses the thumb and takes it to `to` of the track (0 to 1) without a stop.
// The button stays down. After `ignoreRealMouse` (./mouse.js).
async function dragSlider(window, slider, to, moves = 24) {
  const { x, y, width, height } = await slider.boundingBox();
  const from = await slider.evaluate((el) => (el.value - el.min) / (el.max - el.min));
  const at = (part) => x + 8 + (width - 16) * part;
  await window.mouse.move(at(from), y + height / 2);
  await window.mouse.down();
  await window.mouse.move(at(to), y + height / 2, { steps: moves });
}

module.exports = { pauseForEver, endPauses, waitingSliders, dragSlider };

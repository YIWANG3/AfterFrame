// Where the window was left: its size, its place and, on Windows and Linux,
// whether it was maximized, so the next start opens it there. Kept in a small
// file of its own in app data, for this computer only (not in a settings
// export).
//
// Nothing is kept until the window is resized or moved: who never does gets
// the built-in size of every version (windowChrome.js). Full screen is not
// kept either: a window left in it opens as it was before.

const { MIN_SIZE } = require("./windowChrome");

const SAVE_AFTER_MS = 400;
// A Windows window has invisible borders around it, which a snapped one
// leaves outside the screen: that is no window gone off it.
const WIN_BORDER = 8;

const SIDES = ["x", "y", "width", "height"];
const sameBounds = (one, other) => SIDES.every((side) => one?.[side] === other?.[side]);
const samePlacement = (one, other) => sameBounds(one, other) && !!one?.maximized === !!other?.maximized;

// What the file says, or null where it is nothing a window can open at.
function checkedPlacement(value) {
  if (!value || !SIDES.every((side) => Number.isFinite(value[side]))) return null;
  if (value.width <= 0 || value.height <= 0) return null;
  const bounds = Object.fromEntries(SIDES.map((side) => [side, Math.round(value[side])]));
  return { ...bounds, maximized: value.maximized === true };
}

function overlap(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

// The bounds to open at on the displays there are now: where the window was,
// wholly on the display most of it was on. Larger than that display, it fills
// it. On none of them (a display unplugged since), it is centred on the main one.
// `wanted` is then the size it had, for the day there is room for it again.
// Null: nothing kept, the window opens as it always did.
function placeWindow(saved, { displays = [], primary = displays[0], platform = process.platform } = {}) {
  const was = checkedPlacement(saved);
  if (!was || !primary) return null;
  const held = displays.reduce((best, display) => (
    overlap(was, display.bounds) > (best ? overlap(was, best.bounds) : 0) ? display : best), null);
  const { workArea } = held || primary;
  const border = platform === "win32" ? WIN_BORDER : 0;
  if (was.width > workArea.width + 2 * border || was.height > workArea.height + border) {
    return { bounds: { ...workArea }, workArea, maximized: was.maximized, wanted: { width: was.width, height: was.height } };
  }
  const width = Math.max(was.width, Math.min(MIN_SIZE.width, workArea.width));
  const height = Math.max(was.height, Math.min(MIN_SIZE.height, workArea.height));
  const within = (at, size, from, room, slack) => Math.min(Math.max(at, from - slack), from + room - size + slack);
  const bounds = held
    ? {
      x: within(was.x, width, workArea.x, workArea.width, border),
      // No border at the top: the title strip must stay in reach.
      y: Math.max(workArea.y, within(was.y, height, workArea.y, workArea.height, border)),
    }
    : {
      x: workArea.x + Math.round((workArea.width - width) / 2),
      y: workArea.y + Math.round((workArea.height - height) / 2),
    };
  return { bounds: { ...bounds, width, height }, workArea, maximized: was.maximized };
}

// Keeps where the user leaves `window`. `save` gets it a moment after the
// last change, and at once when the window closes. `wanted` (placeWindow): the
// size kept for a window that fills a screen too small for it, until the user
// makes it another size; moving it is no such thing.
function trackWindow(window, save, { platform = process.platform, wanted = null } = {}) {
  // Null while there is nothing to keep: in full screen or the Dock the
  // window is as it was before. A maximized one is kept with the size it goes
  // back to; on the Mac a zoomed window is just a large one.
  const read = () => {
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen() || window.isSimpleFullScreen?.()) return null;
    const maximized = platform !== "darwin" && window.isMaximized();
    return { ...(maximized ? window.getNormalBounds() : window.getBounds()), maximized };
  };
  const opened = read();
  let known = opened;
  let size = wanted;
  let changed = false;
  let timer = null;
  const keep = () => {
    clearTimeout(timer);
    if (changed) save({ ...known, ...size });
    changed = false;
  };
  const onChange = () => {
    const now = read();
    if (!now || samePlacement(now, known)) return;
    known = now;
    // A move between screens of another scale can round a side.
    if (size && opened && ["width", "height"].some((side) => Math.abs(now[side] - opened[side]) > 1)) size = null;
    changed = true;
    clearTimeout(timer);
    timer = setTimeout(keep, SAVE_AFTER_MS);
  };
  for (const event of ["resize", "move", "maximize", "unmaximize"]) window.on(event, onChange);
  window.on("close", keep);
}

module.exports = { placeWindow, trackWindow, sameBounds };

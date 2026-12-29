// A window that stands still because the graphics process has stopped.
//
// The page draws through the graphics process. With that process stopped, in a display driver
// that has faulted say, no frame comes any more, a file that is drawn is never done, and on
// Windows the first canvas drawn on holds the page itself, which waits for it on its main
// thread without a time limit: the window is frozen for good, and what was being edited with
// it. Chromium ends a graphics process whose device was reset, and has a watchdog for one that
// hangs; windows have stood still for good all the same, twice on 2026-12-29 on one Windows
// computer (Intel UHD 630), as a Save As began and as a tool was changed, each time with a
// fault of its display driver (LiveKernelEvent 141, igdkmd64.sys) within half a minute.
//
// So the page is asked for a frame every PING_MS. Where none has come for a while, although
// neither the page nor the graphics process is at work (next to no CPU: both wait), and there
// is no picture of the window to be had either (a page held by a dialog of its own gives one),
// the graphics process is ended. Chromium starts another, the page goes on where it was, and
// draws its canvases again (src/graphicsLoss.js).

const PING_MS = 2000;
// Asked in vain so many times in a row. Counted, not timed: while the computer sleeps, or this
// process is held itself, nobody has asked.
const UNANSWERED = 4;
// Of one core. A page in a long computation takes about all of it, and so does a graphics
// process that draws a large picture without a GPU.
const WAITING_BELOW = 0.2;
// A window that can be drawn gives its picture in a few frames.
const DRAWN_WITHIN_MS = 3000;

// Answered at the next frame, or at once by a window nothing is drawn of (minimized, covered).
const FRAME = `document.hidden || new Promise((answer) => {
  requestAnimationFrame(() => answer(true));
  document.addEventListener("visibilitychange", () => answer(true), { once: true });
})`;

/**
 * @param {BrowserWindow} window
 * @param {object} deps  app: electron's; isSomebodyHere(): a computer nobody has touched for a
 *   while may have its display asleep, and one that is locked draws nothing, which is no
 *   window that stands still; kill, log, and `every`, `after` (setInterval, setTimeout): for
 *   the tests
 */
function watchStuckGraphics(window, { app, isSomebodyHere, kill = process.kill, log = console, every = setInterval, after = setTimeout }) {
  const contents = window.webContents;
  let asked = null; // the question there is no answer to yet
  let missed = 0;
  let cpu = null; // the CPU time of the two as of the last tick, s
  let isEnded = false; // once for each time it stops answering

  const metrics = (match) => app.getAppMetrics().find(match) ?? null;
  const cpuNow = () => {
    const pid = contents.getOSProcessId();
    const both = [metrics((m) => m.pid === pid), metrics((m) => m.type === "GPU")];
    return both.map((process) => process?.cpu.cumulativeCPUUsage ?? null);
  };
  // Used next to none since `before`; not known: it is not said to wait.
  const waits = (before, now) => before !== null && now !== null && (now - before) / (PING_MS / 1000) < WAITING_BELOW;
  const answered = (question) => {
    if (asked !== question) return;
    if (isEnded) log.log("[graphics] the window is drawn again");
    asked = null;
    missed = 0;
    isEnded = false;
  };
  // Not asked while there is nobody to answer (a page that loads, or is gone), while its
  // script is stopped in the developer tools, nor of a window that is not drawn or that nobody
  // is at.
  const isAsked = () => !contents.isCrashed() && !contents.isLoadingMainFrame() && !contents.isDevToolsOpened()
    && window.isVisible() && !window.isMinimized() && isSomebodyHere();

  const isDrawn = () => new Promise((resolve) => {
    after(() => resolve(false), DRAWN_WITHIN_MS);
    contents.capturePage({ x: 0, y: 0, width: 1, height: 1 }).then(() => resolve(true), () => resolve(true));
  });

  async function look() {
    const question = asked;
    const before = cpu;
    cpu = cpuNow();
    if (!before || !cpu.every((now, i) => waits(before[i], now))) return;
    isEnded = true; // nobody looks again while this does
    if (await isDrawn() || asked !== question || window.isDestroyed()) {
      isEnded = false;
      return;
    }
    const graphics = metrics((m) => m.type === "GPU");
    if (!graphics) return;
    log.error(`[graphics] no frame of the window has come for ${(missed * PING_MS) / 1000} s and its page waits: ending the graphics process ${graphics.pid}`);
    try {
      kill(graphics.pid, "SIGKILL");
    } catch (error) {
      log.error("[graphics] it could not be ended:", error?.message || error);
    }
  }

  function tick() {
    if (window.isDestroyed()) {
      clearInterval(timer);
      return;
    }
    if (!isAsked()) {
      asked = null;
      missed = 0;
      cpu = null;
      isEnded = false;
      return;
    }
    if (asked) {
      missed += 1;
      if (missed === UNANSWERED) cpu = cpuNow();
      if (missed > UNANSWERED && !isEnded) void look();
      return;
    }
    const question = {};
    asked = question;
    contents.executeJavaScript(FRAME).then(() => answered(question), () => answered(question));
  }
  const timer = every(tick, PING_MS);
  timer.unref?.();
}

module.exports = { watchStuckGraphics, PING_MS, UNANSWERED };

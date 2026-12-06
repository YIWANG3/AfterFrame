// A refresh asked for over and over, such as the folder tree on every change
// of the library's counts: one at a time, the asks that come while one runs
// folded into a single one after it, and while `busy` (an import running,
// whose counts change every few seconds) at most one per `intervalMs`, the
// last ask always answered. When busy ends, an ask that was held back runs
// at once. docs/review/2026-12-05-前后台资源争用梳理.md, B4.

export function createRefreshGate({ run, intervalMs, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  let running = false;
  let again = false; // asked while a run was in flight
  let busy = false;
  let lastStartedAt = Number.NEGATIVE_INFINITY;
  let timer = null;
  let stopped = false;

  function cancelTimer() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  async function start() {
    cancelTimer();
    again = false;
    running = true;
    lastStartedAt = now();
    try {
      await run();
    } catch {
      // The caller says what failed; the next ask tries again.
    } finally {
      running = false;
      if (again && !stopped) request();
    }
  }

  function request() {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    const wait = busy ? lastStartedAt + intervalMs - now() : 0;
    if (wait <= 0) {
      void start();
      return;
    }
    if (timer === null) {
      timer = setTimer(() => {
        timer = null;
        request();
      }, wait);
    }
  }

  function setBusy(next) {
    const was = busy;
    busy = Boolean(next);
    // An import ended: what it held back is asked now.
    if (was && !busy && timer !== null) {
      cancelTimer();
      request();
    }
  }

  function stop() {
    stopped = true;
    cancelTimer();
  }

  return { request, setBusy, stop };
}

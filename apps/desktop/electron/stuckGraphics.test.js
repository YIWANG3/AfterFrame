const test = require("node:test");
const assert = require("node:assert/strict");
const { watchStuckGraphics, PING_MS, UNANSWERED } = require("./stuckGraphics");

const PAGE = 20;
const GRAPHICS = 30;
const settle = () => new Promise((resolve) => setImmediate(resolve));

// A window: whether its page answers and what share of a core it uses, whether it can be
// drawn, and what is so of it, each as the test sets it.
function setup({ kill } = {}) {
  const now = { answers: true, share: 0, drawing: 0, drawn: false, crashed: false, loading: false, devTools: false, visible: true, minimized: false, destroyed: false, graphics: GRAPHICS, user: "active" };
  const waiting = [];
  const [ended, logged] = [[], []];
  let cpu = 5;
  let graphicsCpu = 2;
  let tick;
  const window = {
    isDestroyed: () => now.destroyed, isVisible: () => now.visible, isMinimized: () => now.minimized,
    webContents: {
      getOSProcessId: () => PAGE, isCrashed: () => now.crashed, isLoadingMainFrame: () => now.loading, isDevToolsOpened: () => now.devTools,
      executeJavaScript: () => (now.answers ? Promise.resolve(1) : new Promise((resolve) => waiting.push(resolve))),
      capturePage: () => (now.drawn ? Promise.resolve({}) : new Promise(() => {})),
    },
  };
  watchStuckGraphics(window, {
    app: {
      getAppMetrics: () => [
        { pid: PAGE, type: "Tab", cpu: { cumulativeCPUUsage: cpu } },
        ...(now.graphics ? [{ pid: now.graphics, type: "GPU", cpu: { cumulativeCPUUsage: graphicsCpu } }] : []),
      ],
    },
    powerMonitor: { getSystemIdleState: () => now.user },
    kill: kill ?? ((pid, signal) => ended.push([pid, signal])),
    every: (fn, ms) => { tick = fn; assert.equal(ms, PING_MS); return {}; },
    after: (fn) => setImmediate(fn),
    log: { log: (...said) => logged.push(said.join(" ")), error: (...said) => logged.push(said.join(" ")) },
  });
  const pass = async (ticks) => {
    for (let i = 0; i < ticks; i += 1) {
      cpu += now.share * (PING_MS / 1000);
      graphicsCpu += now.drawing * (PING_MS / 1000);
      tick();
      await settle();
      await settle();
    }
  };
  const answer = async () => {
    now.answers = true;
    for (const resolve of waiting.splice(0)) resolve(1);
    await settle();
  };
  return { now, ended, logged, pass, answer };
}
// Asked, not answered so often, and looked at once more.
const LONG = UNANSWERED + 2;

test("a window that waits and can't be drawn has its graphics process ended, once", async () => {
  const { now, ended, pass, logged } = setup();
  await pass(3);
  now.answers = false;
  await pass(LONG - 1);
  assert.deepEqual(ended, [], "not before");
  await pass(1);
  assert.deepEqual(ended, [[GRAPHICS, "SIGKILL"]]);
  await pass(20);
  assert.equal(ended.length, 1);
  assert.match(logged[0], /no frame of the window has come for 10 s/);
});

test("again where it stops answering again after it had come back", async () => {
  const { now, ended, pass, answer } = setup();
  now.answers = false;
  await pass(LONG);
  await answer();
  await pass(2);
  now.answers = false;
  await pass(LONG);
  assert.equal(ended.length, 2);
});

test("a page at work is left to finish, and looked at until it waits", async () => {
  const { now, ended, pass } = setup();
  Object.assign(now, { answers: false, share: 0.9 });
  await pass(30);
  assert.deepEqual(ended, []);
  now.share = 0.01;
  await pass(1);
  assert.equal(ended.length, 1);
});

test("so is a graphics process at work, on a large picture without a GPU say", async () => {
  const { now, ended, pass } = setup();
  Object.assign(now, { answers: false, drawing: 0.9 });
  await pass(30);
  assert.deepEqual(ended, []);
});

test("one held by a dialog can still be drawn, and is left alone", async () => {
  const { now, ended, pass } = setup();
  Object.assign(now, { answers: false, drawn: true });
  await pass(30);
  assert.deepEqual(ended, []);
});

test("an answer that is slow to come is one all the same", async () => {
  const { now, ended, pass, answer } = setup();
  for (let i = 0; i < 5; i += 1) {
    now.answers = false;
    await pass(UNANSWERED);
    await answer();
    await pass(1);
  }
  assert.deepEqual(ended, []);
});

test("nothing is asked of a window that is hidden, loads, crashed, is debugged or closed, nor with nobody at the computer", async () => {
  for (const state of [{ visible: false }, { minimized: true }, { loading: true }, { crashed: true }, { devTools: true }, { user: "idle" }, { user: "locked" }]) {
    const { now, ended, pass } = setup();
    Object.assign(now, { answers: false }, state);
    await pass(30);
    assert.deepEqual(ended, [], JSON.stringify(state));
  }
  const { now, ended, pass } = setup();
  now.answers = false;
  await pass(LONG - 1);
  now.destroyed = true;
  await pass(3);
  assert.deepEqual(ended, []);
});

test("without a graphics process there is nothing to end, and one gone by then is no error", async () => {
  const none = setup();
  Object.assign(none.now, { answers: false, graphics: null });
  await none.pass(LONG);
  assert.deepEqual(none.ended, []);
  const gone = setup({ kill: () => { throw new Error("ESRCH"); } });
  gone.now.answers = false;
  await gone.pass(LONG);
  assert.match(gone.logged.at(-1), /could not be ended: ESRCH/);
});

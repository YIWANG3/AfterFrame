// Runs one hook in a unit test (node, no DOM) with its state and effects, which
// hookHost leaves out: a state change renders again at once, an effect runs
// after a render in which its deps changed, and what it returned before that.
//
//   vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/effectHost")).hooks }));
//   const host = effectHost(useLutSource, { open: true, item });
//   host.result; host.render({ open: false }); host.unmount();

let current = null;

const changed = (before, after) => !before || !after || after.some((value, i) => !Object.is(value, before[i]));

function cell(make) {
  const i = current.at;
  current.at += 1;
  return (current.cells[i] ??= make());
}

function runAfter(run, deps) {
  const effect = cell(() => ({ effect: true, deps: null, stop: null }));
  if (changed(effect.deps, deps)) current.due.push({ effect, run });
  effect.deps = deps;
}

function keep(make, deps) {
  const memo = cell(() => ({ deps: null }));
  if (changed(memo.deps, deps)) Object.assign(memo, { deps, value: make() });
  return memo.value;
}

export const hooks = {
  useRef: (initial) => cell(() => ({ current: initial })),
  useState(initial) {
    const host = current;
    const state = cell(() => ({ value: typeof initial === "function" ? initial() : initial }));
    return [state.value, (next) => {
      const value = typeof next === "function" ? next(state.value) : next;
      if (Object.is(value, state.value)) return;
      state.value = value;
      host.update();
    }];
  },
  useMemo: keep,
  useCallback: (fn, deps) => keep(() => fn, deps),
  useSyncExternalStore(subscribe, read) {
    const { update } = current;
    runAfter(() => subscribe(update), [subscribe]);
    return read();
  },
  useEffect: runAfter,
  useLayoutEffect: runAfter,
};

/** strict: as in React's StrictMode, an effect's first run is stopped at once
 *  and run again. */
export function effectHost(hook, props, { strict = false } = {}) {
  const host = { cells: [], props, at: 0, due: [], result: undefined, renders: 0 };
  let busy = false;
  let dirty = false;
  let mounted = true;

  function start({ effect, run }) {
    const first = !effect.started;
    effect.stop?.();
    effect.stop = run() || null;
    effect.started = true;
    if (first && strict) {
      effect.stop?.();
      effect.stop = run() || null;
    }
  }

  host.update = () => {
    if (!mounted) return;
    dirty = true;
    if (busy) return;
    busy = true;
    for (let i = 0; dirty; i += 1) {
      if (i > 20) throw new Error("the effects never settle");
      dirty = false;
      host.at = 0;
      host.due = [];
      current = host;
      host.result = hook(host.props);
      current = null;
      host.renders += 1;
      host.due.forEach(start);
    }
    busy = false;
  };
  // Renders again, with `patch` over the props it had.
  host.render = (patch = {}) => {
    host.props = { ...host.props, ...patch };
    host.update();
    return host.result;
  };
  host.unmount = () => {
    mounted = false;
    for (const { effect, stop } of host.cells) if (effect) stop?.();
  };
  host.update();
  return host;
}

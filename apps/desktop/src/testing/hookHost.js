// Runs one component's own code in a unit test (node, no DOM): it is called as
// a function over these hooks, and the test reads the elements it returns and
// calls their handlers as React would. Its children are not rendered, effects
// do not run, and state shows up on the next render().
//
//   vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../testing/hookHost")).hooks }));
//   const host = hookHost(NumberInput, { value: 1, onChange });

let current = null;

function cell(init) {
  const i = current.at;
  current.at += 1;
  if (!(i in current.cells)) current.cells[i] = init();
  return current.cells[i];
}

export const hooks = {
  useRef: (initial) => cell(() => ({ current: initial })),
  useState: (initial) => {
    const state = cell(() => ({ value: typeof initial === "function" ? initial() : initial }));
    return [state.value, (next) => { state.value = typeof next === "function" ? next(state.value) : next; }];
  },
  useCallback: (fn) => fn,
  useMemo: (make) => make(),
  useEffect: () => {},
  useLayoutEffect: () => {},
  useSyncExternalStore: (_subscribe, read) => read(),
};

export function hookHost(Component, props) {
  const self = { cells: [], at: 0, props, tree: null };
  // Renders again, with `patch` over the props it had.
  self.render = (patch = {}) => {
    self.props = { ...self.props, ...patch };
    self.at = 0;
    current = self;
    self.tree = Component(self.props);
    current = null;
    return self.tree;
  };
  self.render();
  return self;
}

/** Every element of a returned tree, in order. */
export function elementsOf(node) {
  if (Array.isArray(node)) return node.flatMap(elementsOf);
  if (!node?.props) return [];
  return [node, ...elementsOf(node.props.children)];
}

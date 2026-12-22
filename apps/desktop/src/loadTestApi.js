// The app rendered; with the flag of the e2e launchers and of scripts/bench-editor, once the
// test api's chunk is there, so that testHooks() is what it is from the first render on.
// Without it (the product) the chunk is never asked for, and the app is rendered at once.
//
// Not awaited at an entry's top level: the chunk imports modules of the entry's own, which
// would wait for the entry to be done.
export function renderWithTestApi(flag, render) {
  if (!flag) {
    render();
    return;
  }
  import("./testing/testApi")
    .then(({ installTestApi }) => installTestApi())
    .catch((error) => console.error("[testApi] not loaded:", error))
    .then(render);
}

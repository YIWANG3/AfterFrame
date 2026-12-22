// What only tests turn on or count, in one object: null in the product, where every reader
// of it (testHooks()?.…) then does what it does without it.
//
// The launchers of the e2e specs and of scripts/bench-editor start the app with a flag
// (AFTERFRAME_TEST_API=1; in the web build a localStorage key, api/browser/bridge.js). Only
// then main.jsx loads src/testing/testApi.js, a chunk of its own, before the first render:
// it makes the object (src/testing/createTestHooks.js) and puts it here. So testHooks() is
// the same for as long as the page lives. A unit test puts one here itself, and takes it
// away after.

let hooks = null;

/** The object of createTestHooks.js, or null: the product. */
export const testHooks = () => hooks;

export function installTestHooks(next) {
  hooks = next;
}

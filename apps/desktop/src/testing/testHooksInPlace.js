// The object of createTestHooks.js where the product's code asks for it (testHooks.js), a new
// one for each unit test, for the file or the describe this is called in.
//
//   const hooks = testHooksInPlace();
//   it("…", () => { hooks().setCanvasAreaLimit(1_000_000); … });

import { afterEach, beforeEach } from "vitest";
import { installTestHooks } from "../testHooks";
import { createTestHooks } from "./createTestHooks";

export function testHooksInPlace() {
  let hooks = null;
  beforeEach(() => {
    hooks = createTestHooks();
    installTestHooks(hooks);
  });
  afterEach(() => installTestHooks(null));
  return () => hooks;
}

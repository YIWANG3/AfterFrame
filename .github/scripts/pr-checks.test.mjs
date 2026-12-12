import assert from "node:assert/strict";
import test from "node:test";
import { validTitle } from "./pr-checks.mjs";

test("PR titles have a type, an optional scope and a description", () => {
  for (const title of ["fix(import): resume import", "docs: 更新说明", "feat(raw-files)!: change the format"]) {
    assert.equal(validTitle(title), true, title);
  }
  for (const title of ["", "Fix import", "fix(): broken", "fix( ): broken", "fix:   ", "feat(scope):missing space"]) {
    assert.equal(validTitle(title), false, title);
  }
});

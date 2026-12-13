import assert from "node:assert/strict";
import test from "node:test";
import { fixtureProblem, validTitle } from "./pr-checks.mjs";

test("PR titles have a type, an optional scope and a description", () => {
  for (const title of ["fix(import): resume import", "docs: 更新说明", "feat(raw-files)!: change the format"]) {
    assert.equal(validTitle(title), true, title);
  }
  for (const title of ["", "Fix import", "fix(): broken", "fix( ): broken", "fix:   ", "feat(scope):missing space"]) {
    assert.equal(validTitle(title), false, title);
  }
});

test("review more than five changed E2E fixture paths, including deletions", () => {
  const files = Array.from({ length: 6 }, (_, i) => `apps/desktop/e2e/fixtures/demo.afcatalog/photo ${i}.jpg`);
  const unrelated = ["apps/desktop/e2e/fixtures-old/a.jpg", "tests/fixtures/a.jpg"];
  assert.equal(fixtureProblem([...files.slice(1), ...unrelated], []), null);
  assert.match(fixtureProblem([...files, ...unrelated], [{ name: "bug" }]), /6 E2E fixture paths.*fixture-update/);
  assert.equal(fixtureProblem(files, [{ name: "fixture-update" }]), null);
});

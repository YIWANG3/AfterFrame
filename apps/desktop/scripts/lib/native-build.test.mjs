import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inputHash, nativeBuildProblem, recordBuild } from "./native-build.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "af-build-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "native/bin"), { recursive: true });
  mkdirSync(join(root, "scripts"));
  const write = (file, content = "initial") => writeFileSync(join(root, file), content);
  const check = () => nativeBuildProblem(root, "darwin");
  for (const file of ["scripts/build-native.sh", "mac-builds.cjs", "native/tool.swift", "native/player.mm",
    "native/bin/tool", "native/bin/player.node"]) write(file);
  return { root, write, check };
}

test("only a matching development build satisfies the macOS check", (t) => {
  const { root, check, write } = fixture(t);
  assert.match(check(), /build:native/);
  recordBuild(root, inputHash(root));
  assert.equal(check(), null);
  for (const file of ["native/tool.swift", "native/player.mm", "mac-builds.cjs", "scripts/build-native.sh",
    "native/bin/tool", "native/bin/player.node"]) {
    write(file, "changed");
    assert.ok(check().includes(file));
    write(file);
    assert.equal(check(), null);
  }
  rmSync(join(root, "native/bin/tool"));
  assert.match(check(), /bin\/tool/);
  write("native/bin/tool", "rebuilt");
  recordBuild(root, inputHash(root));
  assert.equal(check(), null);
  write("native/.cache/dev-build.json", "bad JSON");
  assert.match(check(), /build:native/);
});

test("changes during compilation cannot certify a stale build", (t) => {
  const { root, check, write } = fixture(t);
  const before = inputHash(root);
  recordBuild(root, before);
  write("native/added.swift");
  assert.throws(() => recordBuild(root, before), /during compilation/);
  assert.match(check(), /added.swift/);
});

test("other Mac targets leave the dev build alone and non-Mac platforms need no helpers", (t) => {
  const { root, check, write } = fixture(t);
  for (const platform of ["linux", "win32"]) assert.equal(nativeBuildProblem(root, platform), null);
  recordBuild(root, inputHash(root));
  mkdirSync(join(root, "native/bin-intel"));
  write("native/bin-intel/tool", "intel");
  assert.equal(check(), null);
});

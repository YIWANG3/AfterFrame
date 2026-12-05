const test = require("node:test");
const assert = require("node:assert/strict");

const { createSidecarCommands } = require("./commands");

test("an overwritten photo is taken in by the resident sidecar, and when that is busy by a process that waits", async () => {
  const asked = [];
  const commands = createSidecarCommands(
    async (argv) => { asked.push(["resident", argv]); },
    async (argv, timeoutMs) => { asked.push(["one-shot", argv, timeoutMs > 60_000]); },
  );
  await commands.refreshOverwritten("/a.jpg");
  await commands.refreshOverwritten("/a.jpg", { asWas: "/copy/a.jpg" });
  await commands.refreshOverwritten("/a.jpg", { asWas: "/copy/a.jpg", patient: true });
  const argv = ["refresh-overwritten", "--path", "/a.jpg"];
  assert.deepEqual(asked, [
    ["resident", argv],
    ["resident", [...argv, "--as-was", "/copy/a.jpg"]],
    ["one-shot", [...argv, "--as-was", "/copy/a.jpg", "--patient"], true],
  ]);
});

test("the files of a selection are asked for once per photo, and not at all for none", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return []; });
  await commands.assetFiles(["a", "b", "a", null]);
  assert.deepEqual(await commands.assetFiles([]), []);
  assert.deepEqual(asked, [["asset-files", "--asset-id", "a", "--asset-id", "b"]]);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const library = require("./tools/library");

// maintain_library with a sidecar that answers `answers`, and the folders it lets media:// read.
function withAnswers(answers) {
  const allowed = [];
  const commands = Object.fromEntries(Object.entries(answers).map(([verb, answer]) => [verb, async () => answer]));
  const tools = library({ commands, requireCatalog: () => "/library", deps: { addAllowedMediaDir: (dir) => allowed.push(dir) } });
  const { handler } = tools.find((tool) => tool.name === "maintain_library");
  return { handler, allowed };
}

const here = __dirname; // the tool wants a path that is there
const at = (...parts) => path.join(path.sep, ...parts);

test("media:// may read the originals an agent linked again, each folder once", async () => {
  const items = [
    { asset_id: "a", status: "relinked", new_path: at("moved", "a.jpg") },
    { asset_id: "b", status: "relinked", new_path: at("moved", "b.jpg") },
    { asset_id: "c", status: "relinked", new_path: at("moved", "trip", "c.jpg") },
    { asset_id: "d", status: "not_found" },
  ];
  const one = withAnswers({ relinkAsset: { status: "relinked", old_path: at("old", "a.jpg"), new_path: at("moved", "a.jpg") } });
  await one.handler({ action: "relink", asset_id: "a", new_path: here });
  assert.deepEqual(one.allowed, [at("moved")]);

  const many = withAnswers({ relinkFromFolder: { items }, locateFolder: { items } });
  await many.handler({ action: "relink_from_folder", dir: here });
  assert.deepEqual(many.allowed.splice(0), [at("moved"), at("moved", "trip")]);
  await many.handler({ action: "locate_folder", old_dir: at("old"), dir: here });
  assert.deepEqual(many.allowed, [at("moved"), at("moved", "trip")]);
});

test("a file that was not linked opens no folder", async () => {
  const { handler, allowed } = withAnswers({
    relinkAsset: { status: "fingerprint_mismatch", candidate_path: at("private", "a.jpg") },
    relinkFromFolder: { items: [{ asset_id: "a", status: "mismatch" }] },
  });
  await handler({ action: "relink", asset_id: "a", new_path: here });
  await handler({ action: "relink_from_folder", dir: here });
  assert.deepEqual(allowed, []);
});

test("a photo linked to the file it already had opens no folder", async () => {
  const same = at("lightroom", "a.jpg");
  const { handler, allowed } = withAnswers({ relinkAsset: { status: "relinked", old_path: same, new_path: same } });
  await handler({ action: "relink", asset_id: "a", new_path: here });
  assert.deepEqual(allowed, []);
});

const test = require("node:test");
const assert = require("node:assert/strict");

const { createSidecarCommands } = require("./commands");
const EXAMPLES = require("../../shared/fixtures/edit-document.json");
const { findNode } = require("../../shared/editDocument.mjs");
const { createRecipe } = require("../../shared/editRecipe.mjs");

test("a filename fragment beginning with a dash stays a search value in every view", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return []; });
  const search = "--status";
  await commands.browseImages({ search });
  await commands.browseCollection("c", { search });
  await commands.locateImageAsset({ assetId: "a", search });
  await commands.browseMapPoints({ search });
  await commands.facetValues({ search });
  await commands.searchFacet({ field: "camera", search });
  assert.equal(asked.length, 6);
  for (const argv of asked) assert.ok(argv.includes("--search=--status"), argv[0]);
  await commands.searchFacet({ field: "tag", q: "-night" });
  await commands.listTags({ query: "--status" });
  assert.ok(asked[6].includes("--q=-night"));
  assert.ok(asked[7].includes("--query=--status"));
});

test("what a search came to goes to every view in one argument, and its question in others", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return []; });
  const search = { words: "sea", ids: ["b", "a"], filters: [{ rating_min: 4 }], alike: ["a"], none: true, weaker: ["c"] };
  await commands.browseImages({ search, sort: "relevance" });
  await commands.browseCollection("c", { search });
  await commands.locateImageAsset({ assetId: "a", search });
  await commands.browseMapPoints({ search });
  await commands.facetValues({ search });
  await commands.searchFacet({ field: "camera", search });
  for (const argv of asked) assert.ok(argv.includes(`--found=${JSON.stringify({ words: "sea", ids: ["b", "a"], filters: [{ rating_min: 4 }], alike: ["a"], none: true })}`), argv[0]);
  asked.length = 0;
  await commands.browseImages({ base: { search: "sea" } });
  await commands.browseImages({ base: { search: "sea" }, complete: true });
  assert.deepEqual(asked.map((argv) => argv.includes("--complete")), [false, true]);
  asked.length = 0;
  await commands.find({ text: "--sea", place: { status: "rated" }, ignore: ["date"] });
  await commands.find({ text: "sea", place: {}, ignore: [], asList: false, asWritten: false });
  await commands.find({ text: "1723", asList: true, asWritten: true });
  await commands.warmFind();
  assert.deepEqual(asked, [["find", "--text=--sea", "--place", '{"status":"rated"}', "--ignore", '["date"]'], ["find", "--text=sea"], ["find", "--text=1723", "--as-list", "--as-written"], ["find", "--warm"]]);
});

test("MCP carries displayed dimension, ratio and byte filters into saved groups", () => {
  const { smartRulesFrom } = require("../mcp/tools/shared");
  const filters = {
    any_of: [{ width_min: 1, width_max: 1600, height_min: 800, height_max: 1200 }, { aspect_ratio: ["16:9", "2:3"] }],
    file_size_min: 0, file_size_max: 4096, exclude: ["file_size", "aspect_ratio", "dimensions"],
  };
  assert.deepEqual(smartRulesFrom(filters).filters, filters);
});

test("MCP smart collections keep the text of their search as it was given", () => {
  const { smartRulesFrom } = require("../mcp/tools/shared");
  assert.deepEqual(smartRulesFrom({ query: ' "Blue Moon" DSC_1 ', rating_min: 4 }), { status: "all", search: '"Blue Moon" DSC_1', filters: { rating_min: 4 } });
});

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

test("a photo's depth is worked out in a process of its own, which has the time a slow computer takes", async () => {
  const asked = [];
  const commands = createSidecarCommands(() => assert.fail("the resident sidecar"), async (argv, timeoutMs) => { asked.push([argv, timeoutMs > 60_000]); });
  await commands.computeDepth({ source: "/a b.jpg", target: "/cache/.key.1.tmp", model: "/native/Depth.onnx", orientation: 6 });
  assert.deepEqual(asked, [[
    ["compute-depth", "--source", "/a b.jpg", "--target", "/cache/.key.1.tmp", "--model", "/native/Depth.onnx", "--orientation", "6"], true,
  ]]);
});

// A recipe that may be stored, as createRecipe makes one of a saved file.
function aRecipe() {
  const doc = structuredClone(EXAMPLES.framed);
  doc.sources.s1.fingerprint = null;
  findNode(doc, "photo").node.children.splice(1);
  return createRecipe({ doc, file: { format: "jpeg", quality: 92, width: 60, height: 40, fingerprint: { size: 3, mtimeMs: 1, quick: "0".repeat(40) } } });
}

// The commands, over a sidecar that says what it was asked and what was in the file then.
function withRecipeFiles(files = {}) {
  const there = new Map();
  const recipeFiles = {
    write: async (recipe) => { there.set("/recipes/1.json", JSON.stringify(recipe)); return "/recipes/1.json"; },
    remove: async (file) => { there.delete(file); },
    ...files,
  };
  const asked = [];
  const answer = (how) => async (argv) => {
    asked.push([how, argv, ...(argv.includes("--edit-recipe-file") ? [there.get(argv.at(argv.indexOf("--edit-recipe-file") + 1))] : [])]);
    if (argv.includes("--fail")) throw new Error("database is locked");
    return { asset_id: "a1", ...(argv.includes("--edit-recipe-file") ? { edit_recipe: { stored: true } } : null), ...(argv.includes("--drop-edit-recipe") ? { edit_recipe: { dropped: true } } : null) };
  };
  const commands = createSidecarCommands(answer("resident"), answer("one-shot"), undefined, undefined, recipeFiles);
  return { commands, asked, there };
}

test("a saved file's recipe goes to the sidecar in a file, whose text is the recipe's and which is gone after", async () => {
  const { commands, asked, there } = withRecipeFiles();
  const recipe = aRecipe();
  const text = JSON.stringify(recipe);
  const taken = await commands.quickRegister({ imagePath: "/b.jpg", originPath: "/a.jpg", editRecipe: recipe });
  assert.deepEqual(taken, { asset_id: "a1", edit_recipe: { stored: true } });
  await commands.refreshOverwritten("/b.jpg", { asWas: "/copy/b.jpg", patient: true, editRecipe: recipe });
  assert.deepEqual(asked, [
    ["resident", ["quick-register", "--image-path", "/b.jpg", "--origin-path", "/a.jpg", "--edit-recipe-file", "/recipes/1.json"], text],
    ["one-shot", ["refresh-overwritten", "--path", "/b.jpg", "--as-was", "/copy/b.jpg", "--patient", "--edit-recipe-file", "/recipes/1.json"], text],
  ]);
  assert.equal(there.size, 0);
  await assert.rejects(commands.refreshOverwritten("/b.jpg", { asWas: "--fail", editRecipe: recipe }), /locked/);
  assert.equal(there.size, 0, "after a failure too");
});

test("a new picture of no recipe takes the old one away, and one that says nothing leaves it", async () => {
  const { commands, asked } = withRecipeFiles();
  assert.deepEqual((await commands.quickRegister({ imagePath: "/b.jpg", collageSourceIds: ["x"], editRecipe: null })).edit_recipe, { dropped: true });
  assert.equal((await commands.quickRegister({ imagePath: "/b.jpg" })).edit_recipe, undefined);
  assert.equal((await commands.refreshOverwritten("/b.jpg", { editRecipe: null })).edit_recipe, undefined);
  assert.deepEqual(asked.map(([, argv]) => argv), [
    ["quick-register", "--image-path", "/b.jpg", "--collage-source-ids", "x", "--drop-edit-recipe"], ["quick-register", "--image-path", "/b.jpg"],
    ["refresh-overwritten", "--path", "/b.jpg"],
  ]);
});

test("a recipe that cannot be stored fails no save: a new file loses the old one, an overwritten one keeps it, and the answer says why", async (t) => {
  t.mock.method(console, "warn", () => {});
  const long = aRecipe();
  findNode(long.doc, "t1").node.text = "字".repeat(100_000);
  const full = { write: async () => { throw Object.assign(new Error("no space left"), { code: "ENOSPC" }); } };
  for (const [files, recipe, reason] of [[{}, long, "too_large"], [{}, { ...aRecipe(), v: 2 }, "invalid"], [full, aRecipe(), "invalid"]]) {
    const { commands, asked } = withRecipeFiles(files);
    assert.deepEqual(await commands.quickRegister({ imagePath: "/b.jpg", editRecipe: recipe }), { asset_id: "a1", edit_recipe: { stored: false, reason } });
    assert.deepEqual(await commands.refreshOverwritten("/b.jpg", { editRecipe: recipe }), { asset_id: "a1", edit_recipe: { stored: false, reason } });
    assert.deepEqual(asked.map(([, argv]) => argv), [["quick-register", "--image-path", "/b.jpg", "--drop-edit-recipe"], ["refresh-overwritten", "--path", "/b.jpg"]]);
  }
});

test("a recipe, the files made of a photo and the cleaning up are asked for by their commands", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return null; });
  assert.equal(await commands.getEditRecipe("out1"), null);
  assert.deepEqual(await commands.listEditOutputs(["a1", "a2"]), []);
  assert.deepEqual(await commands.listEditOutputs([]), []);
  await commands.gcEditAssets();
  assert.deepEqual(asked, [["get-edit-recipe", "--asset-id", "out1"], ["list-edit-outputs", "--asset-id", "a1", "--asset-id", "a2"], ["gc-edit-assets"]]);
});

test("the files of a selection are asked for once per photo, and not at all for none", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return []; });
  await commands.assetFiles(["a", "b", "a", null]);
  assert.deepEqual(await commands.assetFiles([]), []);
  assert.deepEqual(asked, [["asset-files", "--asset-id", "a", "--asset-id", "b"]]);
});

test("a delete says which photos, with which files, and that they are to be rejected still", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return {}; });
  await commands.photoFiles(["a", "a", null, "b"]);
  assert.deepEqual(await commands.photoFiles([]), {});
  await commands.deleteImageAssets(["a", "b"]);
  await commands.deleteImageAssets(["a"], { onlyRejected: true, files: { a: ["/a.jpg", "/a.dng"] } });
  await commands.removeMissing(["a", "b"]);
  assert.deepEqual(asked, [
    ["photo-files", "--asset-id", "a", "--asset-id", "b"],
    ["delete-image-assets", "--asset-id", "a", "--asset-id", "b"],
    ["delete-image-assets", "--asset-id", "a", "--only-rejected", "--files", '{"a":["/a.jpg","/a.dng"]}'],
    ["remove-missing-assets", "--asset-id", "a", "--asset-id", "b"],
  ]);
});

test("the originals of the cards in view are asked about once each, at most 500, and not at all for none", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return { a: { state: "present" } }; });
  assert.deepEqual(await commands.checkSources({ assetIds: [] }), {});
  assert.deepEqual(await commands.checkSources(), {});
  assert.deepEqual(await commands.checkSources({ assetIds: ["a", "b", "a", null, ""] }), { a: { state: "present" } });
  await commands.checkSources({ assetIds: Array.from({ length: 600 }, (_, index) => `id${index}`) });
  assert.deepEqual(asked[0], ["check-sources", "--asset-ids", JSON.stringify(["a", "b"])]);
  assert.equal(JSON.parse(asked[1][2]).length, 500);
  assert.equal(asked.length, 2);
});

test("the grid's refresh during an import asks for whole rows around the view only, then for the photos it has not seen", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return []; });
  await commands.browseImages({ status: "all", limit: 900, fullWindow: { start: 600, count: 240 } });
  await commands.browseImages({ status: "all", limit: 2, ids: ["a", "b"] });
  await commands.browseCollection("c1", { limit: 900, fullWindow: { start: 0, count: 180 } });
  await commands.browseCollection("c1", { limit: 1, ids: ["a"] });
  // Neither when not asked: every other browse is as it was.
  await commands.browseImages({ status: "all", limit: 180 });
  assert.deepEqual(asked, [
    ["browse-images", "--status", "all", "--limit", "900", "--offset", "0", "--full-window", "600", "240"],
    ["browse-images", "--status", "all", "--limit", "2", "--offset", "0", "--ids", JSON.stringify(["a", "b"])],
    ["browse-collection", "--collection-id", "c1", "--limit", "900", "--offset", "0", "--full-window", "0", "180"],
    ["browse-collection", "--collection-id", "c1", "--limit", "1", "--offset", "0", "--ids", JSON.stringify(["a"])],
    ["browse-images", "--status", "all", "--limit", "180", "--offset", "0"],
  ]);
});

test("Verify asks about the photos given, patiently when told to, or about the whole library", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return {}; });
  await commands.verifyAssets();
  await commands.verifyAssets({ assetIds: ["a", "b"], patient: true });
  assert.deepEqual(asked, [
    ["verify-assets", "--scope", "all"],
    ["verify-assets", "--scope", "all", "--asset-id", "a", "--asset-id", "b", "--patient"],
  ]);
});

test("Match RAW Again goes to the sidecar so many photos at a time, and adds up what each found", async () => {
  const asked = [];
  const commands = createSidecarCommands(async (argv) => {
    asked.push(JSON.parse(argv[argv.indexOf("--request") + 1]).asset_ids.length);
    return { photos: 1, linked: 1, pending: 0 };
  });
  const ids = Array.from({ length: 450 }, (_, index) => `photo-${index}`);
  assert.deepEqual(await commands.rematchRaws(ids), { photos: 3, linked: 3, pending: 0 });
  assert.deepEqual(asked, [200, 200, 50]);
});

test("Unlink takes photos or a collection, and removing a source runs in a process of its own", async () => {
  const asked = [];
  const alone = [];
  const commands = createSidecarCommands(async (argv) => { asked.push(argv); return {}; }, async (argv) => { alone.push(argv); return {}; });
  await commands.unlinkRaws({ assetIds: ["a", "b"] });
  await commands.unlinkRaws({ collectionId: "trip", dryRun: true });
  await commands.removeRawSource("/nas/RAW");
  assert.deepEqual(asked, [
    ["unlink-raws", "--request", '{"asset_ids":["a","b"]}'],
    ["unlink-raws", "--request", '{"collection_id":"trip","dry_run":true}'],
  ]);
  assert.deepEqual(alone, [["remove-raw-source", "--path", "/nas/RAW"]]);
});

test("only whole gallery indexes opt into unparsed text across the desktop bridge", async () => {
  const normal = async () => [];
  const commands = createSidecarCommands(normal, normal, async (argv) => {
    assert.ok(argv.includes("--gallery-index") && argv.includes("--packed-index"));
    return "packed";
  });
  const options = { galleryIndex: true, packedIndex: true, limit: -1 };
  const empty = createSidecarCommands(normal, normal, async () => "");
  assert.deepEqual(await empty.browseImages(options), []);
  assert.equal(await commands.browseImages(options), "packed");
  assert.equal(await commands.browseCollection("trip", options), "packed");
  assert.deepEqual(await commands.browseImages({ galleryIndex: true }), []);
  assert.deepEqual(await commands.browseImages({ ...options, fullWindow: { start: 2, count: 3 } }), []);
  assert.deepEqual(await commands.browseImages({ ...options, ids: ["one"] }), []);
});

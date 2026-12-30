// search_assets `semantic`: the app's own search, for an agent.
const test = require("node:test");
const assert = require("node:assert/strict");
const browse = require("./tools/browse");

function tools(answer, { catalog = () => "A", browseImages } = {}) {
  const requests = [];
  const questions = [];
  const commands = {
    find: async (question) => { questions.push(question); return { words: "", conditions: [], filters: [], ids: [], weaker: [], pictures: "used", ...answer }; },
    browseImages: async (args) => { requests.push(args); return browseImages ? browseImages() : []; },
    verifyAssets: async () => {},
  };
  const list = browse({ commands, requireCatalog: catalog, rememberPreview: () => assert.fail("preview leak") });
  const tool = (name) => list.find((entry) => entry.name === name).handler;
  return { requests, questions, search: tool("search_assets"), stats: tool("get_library_stats") };
}

test("a description is asked within the status and filters, and its photos come in their order, narrowed by the query", async () => {
  const { requests, questions, search } = tools({ words: "tower", ids: ["b", "a"], conditions: [{ kind: "rating", label: "4 stars" }], filters: [{ rating_min: 4 }] });
  const found = await search({ semantic: "tower, 4 stars", query: "night", status: "rated", has_raw: true });
  // The photos with the query are what is looked through: the best of all might have none of them.
  assert.deepEqual(questions, [{ text: "tower, 4 stars", place: { base: { status: "rated", filters: { has_raw: true }, search: "night" } } }]);
  assert.deepEqual(requests[0].base, { visual_ids: ["b", "a"] });
  assert.equal(requests[0].status, "rated");
  assert.equal(requests[0].search, "night");
  assert.deepEqual(found, {
    approximate: true, pictures: "used", understood: { words: "tower", conditions: [{ kind: "rating", label: "4 stars" }] }, count: 0, assets: [],
  });
});

test("nothing but conditions is every photo that meets them", async () => {
  const { requests, search } = tools({ conditions: [{ kind: "date", label: "2025" }], filters: [{ date_from: "2025-01-01" }] });
  await search({ semantic: "2025" });
  await search({ semantic: "2025", query: "night" });
  assert.deepEqual(requests.map((request) => request.base), [undefined, undefined]);
  assert.deepEqual(requests.map((request) => request.search), [
    { words: "", ids: [], filters: [{ date_from: "2025-01-01" }] }, { words: "night", ids: [], filters: [{ date_from: "2025-01-01" }] },
  ]);
});

test("without the picture model the words are searched, and the answer says so", async () => {
  for (const [pictures, note] of [["missing", /not installed/], ["empty", /indexed/]]) {
    const { search } = tools({ words: "tower", pictures });
    const found = await search({ semantic: "tower" });
    assert.equal(found.pictures, pictures);
    assert.match(found.note, note);
  }
});

test("a description can't be empty, narrow statistics, go with similar_to or outlive its catalog", async () => {
  const { search, stats } = tools({ words: "tower", ids: ["a"] });
  await assert.rejects(search({ semantic: " " }), /Invalid description/);
  await assert.rejects(search({ semantic: "tower", similar_to: "a" }), /Choose/);
  await assert.rejects(stats({ filters: { semantic: "tower" } }), /cannot narrow/);
  let catalog = "A";
  const switched = tools({ words: "tower", ids: ["a"] }, { catalog: () => catalog, browseImages: () => { catalog = "B"; return [{ asset_id: "a" }]; } });
  await assert.rejects(switched.search({ semantic: "tower" }), /Catalog changed/);
});

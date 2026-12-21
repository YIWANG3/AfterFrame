const assert = require("node:assert/strict");
const vm = require("node:vm");
const test = require("node:test");
const { createInstrumenter } = require("istanbul-lib-instrument");
const { coverageTables } = require("./coverage-tables.cjs");

// A default value, a function never called and an `if` without an else, whose
// missing branch istanbul writes down with undefined line numbers.
const SOURCE = [
  "function shade(value, by = 2) {",
  "  if (value > 10) { value -= by; }",
  "  return value ? `${value} \"dark\"` : 'none';",
  "}",
  "function unused() { return \"it's\"; }",
  "globalThis.result = [shade(12), shade(0)];",
].join("\n");

// The options vite-plugin-istanbul gives its instrumenter.
const instrument = (source) => createInstrumenter({
  coverageGlobalScopeFunc: false,
  coverageGlobalScope: "globalThis",
  preserveComments: true,
  produceSourceMap: true,
  autoWrap: true,
  esModules: true,
  compact: false,
}).instrumentSync(source, "/app/src/shade.js", {
  version: 3, sources: ["/app/src/shade.jsx"], names: ["shade"], mappings: "AAAA;AACA",
});

function transform(code) {
  const context = { error(message) { throw new Error(message); } };
  return coverageTables().transform.call(context, code, "/app/src/shade.js");
}

function run(code) {
  const page = vm.createContext({});
  vm.runInContext(code, page);
  return JSON.stringify([page.result, page.__coverage__]);
}

test("a module counts the same with its coverage table as text", () => {
  const before = instrument(SOURCE);
  const { code } = transform(before);
  assert.match(code, /var coverageData = JSON\.parse\("/);
  assert.doesNotMatch(code, /statementMap: \{/);
  assert.equal(run(code), run(before));
  const file = JSON.parse(run(code))[1]["/app/src/shade.js"];
  assert.deepEqual(file.f, { 0: 2, 1: 0 });
  assert.deepEqual(file.inputSourceMap.sources, ["/app/src/shade.jsx"]);
});

test("a module istanbul left alone is left alone here", () => {
  assert.equal(transform("const coverageData = {};\nexport default coverageData;"), null);
});

test("a table that isn't where it was stops the build", () => {
  const changed = instrument(SOURCE).replace("var coverageData = ", "var table = ");
  assert.throws(() => transform(changed), /coverage table was not found in \/app\/src\/shade\.js/);
});

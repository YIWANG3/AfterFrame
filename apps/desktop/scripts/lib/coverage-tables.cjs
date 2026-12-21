// Vite plugin for the coverage build (vite.config.js, AFTERFRAME_COVERAGE=1).
//
// istanbul puts a table at the top of every module it instruments: the line
// and column of each statement, function and branch, as one object literal.
// To Rollup that is code. It builds syntax-tree nodes for every number and
// holds them until the bundle is written, and for the renderer they were 69 %
// of all the nodes in the instrumented build, which grew past a 4 GB heap
// with the app (nightlies 2026-12-15 to 2026-12-20). As text in a JSON.parse
// call, the way Vite itself bundles large JSON files, a table is one node.
// Nothing is counted differently: the page ends up with the same object.

const vm = require("node:vm");

// The lines around the table in istanbul-lib-instrument's template
// (visitor.js, coverageTemplate).
const BEFORE = "var coverageData = ";
const AFTER = ";\n  var coverage = global[gcv]";

function tableAsText(code) {
  const at = code.indexOf(BEFORE);
  if (at < 0) return null;
  const start = at + BEFORE.length;
  const end = code.indexOf(AFTER, start);
  if (end < 0) return null;
  const table = vm.runInNewContext(`(${code.slice(start, end)})`);
  return `${code.slice(0, start)}JSON.parse(${JSON.stringify(JSON.stringify(table))})${code.slice(end)}`;
}

// Goes after vite-plugin-istanbul in the plugin list.
function coverageTables() {
  return {
    name: "afterframe-coverage-tables",
    enforce: "post",
    apply: "build",
    transform(code, id) {
      if (!/^function cov_\w+\(\) \{/m.test(code)) return null;
      const out = tableAsText(code);
      // Say so here rather than run out of memory again in some later month.
      if (out === null) this.error(`istanbul's coverage table was not found in ${id}: its template changed, see scripts/lib/coverage-tables.cjs`);
      // No map: the coverage build writes none, and the one the report reads is in the table.
      return { code: out, map: { mappings: "" } };
    },
  };
}

module.exports = { coverageTables, tableAsText };

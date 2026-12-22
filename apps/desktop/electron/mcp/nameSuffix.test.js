// The end of the name of what an agent's tool makes (nameSuffix).

const assert = require("node:assert/strict");
const test = require("node:test");
const { nameSuffix } = require("./tools/shared");

test("names sort in the order they were made, never the same one, whatever the clock does", (t) => {
  // It stands still for three, goes on, and is set back.
  const clock = [1_766_361_600_000, 1_766_361_600_000, 1_766_361_600_000, 1_766_361_600_001, 1_766_361_700_000, 1_766_361_600_500];
  const start = Date.now() + 1000; // later than any made before this test
  let tick = 0;
  t.mock.method(Date, "now", () => start + clock[tick++] - clock[0]);
  const names = clock.map(() => nameSuffix());
  assert.deepEqual([...names].sort(), names);
  assert.equal(new Set(names).size, names.length);
});

test("digits in threes: a RAW is found by the name before them, and a client's number is not in them", () => {
  for (let i = 0; i < 200; i += 1) assert.match(nameSuffix(), /^\d{3}(_\d{3}){5}$/);
});

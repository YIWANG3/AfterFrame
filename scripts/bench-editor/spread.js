// Logs of the bench side by side: each step's numbers in each launch, and how far apart they
// are. For several launches of one build (what differs is the noise), and of two (before,
// after, after, before).
//   node scripts/bench-editor/spread.js <log>... [--only=<part of a step's name>] [--keys=perEventMs,doneMs]
// A step is a line of a log up to its JSON; where a launch did it several times, its median
// line, or the median of its lines. Numbers: each launch's, their median and (most - least) /
// median. What was counted by name (the requests by channel, the chunks): "the same", or
// each launch's.
const fs = require("node:fs");
const path = require("node:path");

const files = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const [only, keys] = [option("only"), option("keys")?.split(",") ?? null];

const middle = (values) => {
  const sorted = values.slice().sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2;
};
const numbers = (values) => values.every((v) => typeof v === "number");
const same = (values) => new Set(values.map((v) => JSON.stringify(v))).size === 1;

// { open: { edit: 24 } }, open-save.js's, as { "open.edit": 24 }.
const flat = (run) => Object.fromEntries(Object.entries(run).flatMap(([key, value]) => (
  value && typeof value === "object" && !Array.isArray(value) && key !== "asked" ? Object.entries(value).map(([k, v]) => [`${key}.${k}`, v]) : [[key, value]])));

function stepsOf(file) {
  const runs = new Map();
  const medians = new Map();
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const [, name, json] = /^(\S.*?) (\{.*\})/.exec(line) ?? [];
    if (!name) continue;
    let run;
    try { run = flat(JSON.parse(json)); } catch { continue; }
    if (/\smedian$/.test(name)) medians.set(name.replace(/\s+(again )?median$/, ""), run);
    else {
      const step = name.replace(/\s+rep \d+\/\d+$/, "");
      runs.set(step, [...(runs.get(step) ?? []), run]);
    }
  }
  return new Map([...runs].map(([step, list]) => [step, medians.get(step) ?? Object.fromEntries(Object.keys(list[0]).map((key) => {
    const values = list.map((run) => run[key]);
    return [key, numbers(values) ? middle(values) : same(values) ? values[0] : values];
  }))]));
}

const logs = files.map(stepsOf);
const names = [...new Set(logs.flatMap((steps) => [...steps.keys()]))].filter((name) => !only || name.includes(only));
console.log(files.map((file, i) => `${i + 1}: ${file.split(path.sep).slice(-2).join("/")}`).join("  "));
for (const name of names) {
  const runs = logs.map((steps) => steps.get(name));
  console.log(`\n${name}`);
  for (const key of new Set(runs.flatMap((run) => Object.keys(run ?? {})))) {
    if (keys && !keys.includes(key)) continue;
    const values = runs.map((run) => run?.[key] ?? null);
    if (numbers(values)) {
      const [mid, apart] = [middle(values), Math.max(...values) - Math.min(...values)];
      console.log(`  ${key.padEnd(18)} ${values.map((v) => String(+v.toFixed(2)).padStart(9)).join("")}   median ${+mid.toFixed(2)}  ${apart === 0 ? "the same" : `apart ${+apart.toFixed(2)}${mid ? ` (${Math.round((apart / Math.abs(mid)) * 100)} %)` : ""}`}`);
    } else if (same(values)) console.log(`  ${key.padEnd(18)} the same: ${JSON.stringify(values[0])}`);
    else values.forEach((v, i) => console.log(`  ${key.padEnd(18)} ${i + 1}: ${JSON.stringify(v)}`));
  }
}

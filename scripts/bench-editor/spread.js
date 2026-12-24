// Logs of the bench side by side: each step's numbers in each launch, and how far apart they
// are. For several launches of one build (what differs is the noise), and of two (before,
// after, after, before).
//   node scripts/bench-editor/spread.js <log>... [--only=<part of a step's name>] [--keys=perEventMs,doneMs]
// A step is a line of a log up to its JSON; where a launch did it several times, its median
// line. Numbers: each launch's, their median and (most - least) / median. Everything else
// that was counted (the requests by channel, the chunks): "same", or each launch's.
const fs = require("node:fs");
const path = require("node:path");

const files = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const [only, keys] = [option("only"), option("keys")?.split(",") ?? null];

function stepsOf(file) {
  const steps = new Map();
  const once = new Map(); // a step's runs, where there is no median of them
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const [, name, json] = /^(\S.*?) (\{.*\})/.exec(line) ?? [];
    if (!name) continue;
    let numbers;
    try { numbers = JSON.parse(json); } catch { continue; }
    const [, step, rep] = /^(.*?)\s+(rep \d+\/\d+)$/.exec(name) ?? [null, name, null];
    if (rep) once.set(step, [...(once.get(step) ?? []), numbers]);
    else steps.set(name.replace(/ (again )?median$/, " median"), numbers);
  }
  for (const [step, runs] of once) if (runs.length === 1 && !steps.has(`${step} median`)) steps.set(step, runs[0]);
  return steps;
}

const logs = files.map(stepsOf);
const names = [...new Set(logs.flatMap((steps) => [...steps.keys()]))].filter((name) => !only || name.includes(only));
console.log(files.map((file, i) => `${i + 1}: ${path.basename(file)}`).join("  "));
for (const name of names) {
  const runs = logs.map((steps) => steps.get(name));
  console.log(`\n${name}`);
  for (const key of new Set(runs.flatMap((run) => Object.keys(run ?? {})))) {
    if (keys && !keys.includes(key)) continue;
    const values = runs.map((run) => run?.[key] ?? null);
    if (values.every((v) => typeof v === "number")) {
      const sorted = values.slice().sort((a, b) => a - b);
      const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
      const apart = sorted.at(-1) - sorted[0];
      console.log(`  ${key.padEnd(16)} ${values.map((v) => String(+v.toFixed(2)).padStart(9)).join("")}   median ${+mid.toFixed(2)}  ${apart === 0 ? "the same" : `apart ${+apart.toFixed(2)}${mid ? ` (${Math.round((apart / mid) * 100)} %)` : ""}`}`);
    } else {
      const said = values.map((v) => JSON.stringify(v));
      if (new Set(said).size === 1) console.log(`  ${key.padEnd(16)} the same: ${said[0]}`);
      else said.forEach((v, i) => console.log(`  ${key.padEnd(16)} ${i + 1}: ${v}`));
    }
  }
}

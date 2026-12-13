// Development builds only. The other Mac targets have their own output
// directories and intentionally leave some helpers out.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const desktop = fileURLToPath(new URL("../../", import.meta.url));
const manifest = "native/.cache/dev-build.json";
const rebuild = "Run npm run build:native in apps/desktop.";

function hashes(root, paths) {
  return Object.fromEntries(paths.sort().map((path) => [
    path, createHash("sha256").update(readFileSync(join(root, path))).digest("hex"),
  ]));
}

function inputs(root) {
  const sources = readdirSync(join(root, "native")).filter((file) => /\.(swift|mm|h)$/.test(file));
  return hashes(root, ["scripts/build-native.sh", "mac-builds.cjs", ...sources.map((file) => "native/" + file)]);
}

function digest(sources) {
  return createHash("sha256").update(JSON.stringify(sources)).digest("hex");
}

export function inputHash(root) {
  return digest(inputs(root));
}

function outputs(root) {
  const files = readdirSync(join(root, "native/bin"), { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith("."));
  if (!files.length) throw new Error("No native helpers were built.");
  return hashes(root, files.map((entry) => "native/bin/" + entry.name));
}

export function recordBuild(root, before) {
  const binaries = outputs(root);
  const sources = inputs(root);
  if (digest(sources) !== before) throw new Error("Native sources changed during compilation. " + rebuild);
  const file = join(root, manifest);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...sources, ...binaries }, null, 2) + "\n");
}

export function nativeBuildProblem(root = desktop, platform = process.platform) {
  if (platform !== "darwin") return null;
  try {
    const previous = JSON.parse(readFileSync(join(root, manifest), "utf8"));
    const current = { ...inputs(root), ...outputs(root) };
    const paths = new Set([...Object.keys(previous), ...Object.keys(current)]);
    const changed = [...paths].filter((file) => current[file] !== previous[file]);
    if (changed.length) return "Stale native helpers. Changed or missing: " + changed.join(", ") + ". " + rebuild;
    return null;
  } catch (error) {
    return "Cannot verify native helpers. " + rebuild + " (" + error.message + ")";
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , action, before] = process.argv;
  if (action === "--inputs") console.log(inputHash(desktop));
  else if (action === "--record") recordBuild(desktop, before);
  else {
    const problem = nativeBuildProblem();
    if (problem) {
      console.error(problem);
      process.exitCode = 1;
    }
  }
}

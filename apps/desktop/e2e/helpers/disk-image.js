// A disk image mounted under /Volumes stands in for an external drive or a
// network share, and ejecting it for the drive going away (macOS only:
// hdiutil). Every spec that mounts one uses it.
//
// `hdiutil detach -force` now and then failed on CI's macOS runner, and with
// its output thrown away nobody could say why. detachDiskImage() tries again
// a few times. If it took more than one try, it prints what hdiutil said and
// what had files open on the drive; if the drive is still there after the
// last try, it throws with the same.

const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");

const DETACH_TRIES = 6;
const DETACH_PAUSE_MS = 400;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function run(command, args, timeout = 20_000) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout });
  const said = [result.stderr, result.stdout].map((text) => (text || "").trim()).filter(Boolean).join("\n");
  return { ok: result.status === 0, status: result.status ?? result.signal ?? result.error?.code, said };
}

// What has files open on the volume, as lsof lists it.
function holders(volume) {
  if (!fs.existsSync(volume)) return "";
  const lines = run("lsof", ["-n", "-P", "-w", "+f", "--", volume]).said.split("\n").filter(Boolean);
  if (!lines.length) return "nothing";
  return lines.length > 30 ? [...lines.slice(0, 30), `… ${lines.length - 30} more`].join("\n") : lines.join("\n");
}

// The image's whole-disk device (/dev/diskN) while it is attached, else
// null. Looked up by the image's path each time, not kept from the attach:
// once this image is gone, another one may get its number.
function attachedDevice(image) {
  let real = image;
  try { real = fs.realpathSync(image); } catch { /* deleted: compare as given */ }
  for (const section of run("hdiutil", ["info"]).said.split(/^=+$/m)) {
    const imagePath = section.match(/^image-path\s*:\s*(.+)$/m)?.[1]?.trim();
    if (imagePath === image || imagePath === real) return section.match(/^(\/dev\/disk\d+)\s/m)?.[1] || null;
  }
  return null;
}

const gone = (image, volume) => !fs.existsSync(volume) && !attachedDevice(image);

// A new, empty image of `sizeMb` at `image`, its volume named `volumeName`:
// HFS+ unless `fs` names another (APFS keeps mtimes to the nanosecond).
function createDiskImage(image, { sizeMb, volumeName, fs: format = "HFS+" }) {
  execFileSync("hdiutil", ["create", "-size", `${sizeMb}m`, "-fs", format, "-volname", volumeName, image], { stdio: "pipe" });
}

// Mounts the image, without showing it in Finder, and returns where
// (/Volumes/<name>).
function attachDiskImage(image) {
  const out = execFileSync("hdiutil", ["attach", image, "-nobrowse"], { encoding: "utf8", stdio: "pipe" });
  const mount = out.split("\n").map((line) => line.split("\t").pop().trim()).find((field) => field.startsWith("/Volumes/"));
  if (!mount) throw new Error(`no mount point in: ${out}`);
  return mount;
}

// Ejects the image mounted at `volume`, files open on it or not, as a drive
// pulled out. Resolves once the volume is gone and the image detached.
async function detachDiskImage(image, volume) {
  const tries = [];
  for (let attempt = 1; attempt <= DETACH_TRIES; attempt += 1) {
    if (gone(image, volume)) break;
    // By device once the volume is unmounted but the image still attached.
    const target = attachedDevice(image) || volume;
    const result = run("hdiutil", ["detach", target, "-force"]);
    if (gone(image, volume)) break;
    // lsof takes a moment: asked after the first and the last failure only.
    const held = attempt === 1 || attempt === DETACH_TRIES ? `\n  open on ${volume}:\n${holders(volume)}` : "";
    tries.push(`try ${attempt}: hdiutil detach ${target} -force → ${result.ok ? "exit 0, but it is still there" : `exit ${result.status}`}${result.said ? `: ${result.said}` : ""}${held}`);
    if (attempt < DETACH_TRIES) await sleep(DETACH_PAUSE_MS);
  }
  if (!gone(image, volume)) throw new Error(`couldn't eject ${volume} (${image}):\n${tries.join("\n")}`);
  if (tries.length) console.warn(`[disk-image] ejected ${volume}, after ${tries.length} failed ${tries.length === 1 ? "try" : "tries"}:\n${tries.join("\n")}`);
}

module.exports = { createDiskImage, attachDiskImage, detachDiskImage };

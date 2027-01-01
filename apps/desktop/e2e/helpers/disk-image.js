// A disk image mounted under /Volumes stands in for an external drive or a
// network share, and ejecting it for the drive going away (macOS only:
// hdiutil). Every spec that mounts one uses it.
//
// Ejecting is two steps: the volume is unmounted, then the image's device
// (/dev/diskN) is let go. -force unmounts a volume with files open on it, but
// nothing ejects a device that a process has open: "couldn't eject "disk5" -
// Resource busy", with the volume already gone. On GitHub's macOS runner the
// system's storagekitd has it open now and then, for up to 5.3 s as seen
// (2027-01-01), while root there, not the app, runs `diskutil info` on it. So
// detachDiskImage() gives the two steps limits of their own. If it took more
// than one try, it prints what hdiutil said and who had the drive open; past
// a limit, it throws with the same.

const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");

const UNMOUNT_TRIES = 6;
const RELEASE_MS = 30_000; // for the device, from when the volume is gone
const DETACH_PAUSE_MS = 400;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function run(command, args, timeout = 20_000) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout });
  const said = [result.stderr, result.stdout].map((text) => (text || "").trim()).filter(Boolean).join("\n");
  return { ok: result.status === 0, status: result.status ?? result.signal ?? result.error?.code, said };
}

// What has files open on the volume, as lsof lists it; once that is
// unmounted, what has the device or a partition of it open. The system's own
// processes are listed to root only, which GitHub's runner lets anyone be.
function holders(volume, device) {
  const lsof = process.env.RUNNER_ENVIRONMENT === "github-hosted" ? ["sudo", "-n", "lsof"] : ["lsof"];
  const disk = device?.replace("/dev/", "");
  const nodes = fs.existsSync(volume) ? ["+f", "--", volume]
    : fs.readdirSync("/dev").filter((name) => disk && new RegExp(`^r?${disk}(s\\d+)*$`).test(name)).map((name) => `/dev/${name}`);
  if (!nodes.length) return "nothing";
  const lines = run(lsof[0], [...lsof.slice(1), "-n", "-P", "-w", ...nodes]).said.split("\n").filter(Boolean);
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
  const said = []; // about the first failure and the last: lsof takes a moment
  let failures = 0;
  let stillMounted = 0;
  let unmountedAt = null;
  while (!gone(image, volume)) {
    // By device once the volume is unmounted but the image still attached.
    const device = attachedDevice(image);
    const target = device || volume;
    const result = run("hdiutil", ["detach", target, "-force"]);
    if (gone(image, volume)) break;
    failures += 1;
    const mounted = fs.existsSync(volume);
    if (mounted) stillMounted += 1;
    else unmountedAt ??= Date.now();
    const last = mounted ? stillMounted >= UNMOUNT_TRIES : Date.now() - unmountedAt >= RELEASE_MS;
    if (failures === 1 || last) {
      said.push(`try ${failures}: hdiutil detach ${target} -force → ${result.ok ? "exit 0, but it is still there" : `exit ${result.status}`}${result.said ? `: ${result.said}` : ""}\n  ${mounted ? `open on ${volume}` : `the volume is gone; open on ${target}`}:\n${holders(volume, device)}`);
    }
    if (last) throw new Error(`couldn't ${mounted ? "unmount" : "detach"} ${volume} (${image}), ${failures} tries:\n${said.join("\n")}`);
    await sleep(DETACH_PAUSE_MS);
  }
  if (failures) {
    const waited = unmountedAt ? `, ${((Date.now() - unmountedAt) / 1000).toFixed(1)} s after its volume was gone` : "";
    console.warn(`[disk-image] ejected ${volume}, after ${failures} failed ${failures === 1 ? "try" : "tries"}${waited}:\n${said.join("\n")}`);
  }
}

module.exports = { createDiskImage, attachDiskImage, detachDiskImage };

// People recognition end to end with the face model the app ships
// (native/FaceEmbedding.mlpackage): real photos → the bundled Core ML model →
// person groups → the People UI → a name → the person's photos → a restart.
// 71-people-view runs with a stub model and 72-people-flows on embeddings
// baked into a fixture, so neither ever ran a scan; the 0.5.8 report did it
// by hand on real portraits.
//
// The photos are fixtures/people-images (AI-generated fictional people: Lin
// Xi alone four times, Chen Mo three, both on a rooftop). Needs the model
// fetched (npm run fetch:models) and macOS 14+; skips without it, which
// is the PR CI VM.
//
// The model has to be compiled before it loads. Each worker used to compile
// it into the temporary directory and leave the copy there, 125 MB a worker
// and three workers a scan; now the first compiles it into the app's folder
// and every later one loads that.
//
// The package has been converted anew since the people fixture was scanned,
// with the same id and version: what it makes of a face has to go on matching
// what libraries hold already.

const { test, expect } = require("@playwright/test");
const { execFile, execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const sharp = require("sharp");
const { launchApp, closeApp, collectCoverage, galleryCards, byImagePath, importThroughToolbar } = require("./helpers/app");
const { sqlite } = require("./helpers/sqlite");
const { pathDigest } = require("../electron/peopleModel");

const MODEL = path.resolve(__dirname, "..", "native", "FaceEmbedding.mlpackage", "Manifest.json");
const PET_MODEL = path.resolve(__dirname, "..", "native", "PetEmbedding.mlpackage", "Manifest.json");
const PEOPLE_IMAGES = path.resolve(__dirname, "fixtures", "people-images");
const WORKER = path.resolve(__dirname, "..", "native", "bin", "people-worker");

// Core ML compiles into the per-user temporary directory, whatever TMPDIR
// says. Another app compiling a model meanwhile would show up here too.
const USER_TEMP_DIR = process.platform === "darwin"
  ? execFileSync("getconf", ["DARWIN_USER_TEMP_DIR"], { encoding: "utf8" }).trim()
  : os.tmpdir();
const compiledInTemp = () => fs.readdirSync(USER_TEMP_DIR).filter((name) => /Embedding_.*\.mlmodelc$/.test(name));
// Several workers at once, wherever this runs: they share one compile.
const WORKERS_ENV = { PEOPLE_WORKERS: "3" };

test.describe("people recognition with the bundled face model", () => {
  test.skip(process.platform !== "darwin" || !fs.existsSync(MODEL), "needs the bundled face model (npm run fetch:models) on macOS");
  test.describe.configure({ mode: "serial" });

  let ctx, dir, tempBefore, faceCopy;
  const groups = {}; // who → { id, photos }
  const compiledDir = () => path.join(ctx.userDataDir, "people-compiled-models");
  const compiledCopies = () => fs.readdirSync(compiledDir()).filter((name) => /^[0-9a-f]{40}\.mlmodelc$/.test(name));
  const newInTemp = () => compiledInTemp().filter((name) => !tempBefore.has(name));
  const cards = () => galleryCards(ctx.window);
  const nameOf = (file) => path.basename(file);
  const openPeople = async () => {
    await ctx.window.getByRole("navigation").getByRole("button", { name: "People & Pets", exact: true }).click();
    await expect(ctx.window.getByRole("heading", { name: "People & Pets", exact: true })).toBeVisible();
  };
  const photosOf = (groupId) => ctx.window.evaluate(
    (id) => window.mediaWorkspace.browseImages({ status: "all", limit: 500, filters: { person_group: id } })
      .then((rows) => rows.map((row) => row.image_path)),
    groupId,
  );

  test.beforeAll(async () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-people-")));
    for (const name of fs.readdirSync(PEOPLE_IMAGES)) fs.copyFileSync(path.join(PEOPLE_IMAGES, name), path.join(dir, name));
    tempBefore = new Set(compiledInTemp());
    ctx = await launchApp({ testName: "people-real", peopleModel: "real", env: WORKERS_ENV });
    await expect(cards().first()).toBeVisible({ timeout: 15_000 });
    await ctx.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: picked });
    }, [dir]);
    await ctx.window.locator(".app-toolbar button").first().click();
    await ctx.window.getByRole("button", { name: "Import", exact: true }).click();
    await expect(ctx.window.locator(`[data-gallery-item='true'][data-image-path='${path.join(dir, "group_rooftop.jpg")}']`))
      .toBeVisible({ timeout: 60_000 });
    await expect.poll(() => ctx.window.evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 60_000 }).toBe(false);
  });

  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  test("Scan runs the model and groups each person's photos, and only theirs", async () => {
    test.setTimeout(240_000);
    await openPeople();
    await ctx.window.getByRole("button", { name: "Scan", exact: true }).first().click();
    await expect.poll(() => ctx.window.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus().then((s) => s?.status)), {
      timeout: 180_000, intervals: [1_000],
    }).toBe("succeeded");
    const status = await ctx.window.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus());
    expect(status.error || null).toBeNull();

    // The workers compiled the model once, into the app's folder: one copy,
    // its lock, no staging copy, and nothing left in the temporary directory.
    expect(newInTemp()).toEqual([]);
    const [copy, ...others] = compiledCopies();
    expect(others).toEqual([]);
    expect(fs.readdirSync(compiledDir()).sort()).toEqual([`.${copy}.lock`, copy].sort());
    faceCopy = { name: copy, ino: fs.statSync(path.join(compiledDir(), copy)).ino };

    const listed = await ctx.window.evaluate(() => window.mediaWorkspace.listPeopleGroups());
    for (const group of listed) {
      const photos = (await photosOf(group.group_id)).map(nameOf);
      for (const who of ["linxi", "chenmo"]) {
        const own = photos.filter((name) => name.startsWith(`${who}_`));
        if (own.length >= 2) {
          expect(groups[who], `${who} split over two groups`).toBeUndefined();
          // Nobody else's photo in it: the rooftop shot has both of them.
          expect(photos.filter((name) => !name.startsWith(`${who}_`) && name !== "group_rooftop.jpg")).toEqual([]);
          groups[who] = { id: group.group_id, photos };
        }
      }
    }
    expect(groups.linxi?.photos.filter((name) => name.startsWith("linxi_")).length).toBeGreaterThanOrEqual(3);
    expect(groups.chenmo?.photos.filter((name) => name.startsWith("chenmo_")).length).toBeGreaterThanOrEqual(2);
    expect(groups.linxi.id).not.toBe(groups.chenmo.id);

    // Both are on the wall, with a face crop that decodes.
    await ctx.window.getByRole("button", { name: "Refresh" }).first().click();
    for (const who of ["linxi", "chenmo"]) {
      const tile = ctx.window.locator(`[data-person-group="${groups[who].id}"]`);
      await expect(tile).toBeVisible({ timeout: 10_000 });
      await expect.poll(() => tile.locator("img").first().evaluate((img) => img.naturalWidth), { timeout: 10_000 }).toBeGreaterThan(0);
    }
  });

  test("a Chinese name sticks, and the person's photos are exactly their group", async () => {
    const tile = ctx.window.locator(`[data-person-group="${groups.linxi.id}"]`);
    await tile.getByRole("button", { name: "Add name", exact: true }).click();
    const popover = ctx.window.locator("div.fixed").filter({ has: ctx.window.getByPlaceholder("Type a name…") });
    await popover.getByPlaceholder("Type a name…").fill("林夕");
    await popover.getByRole("button", { name: "Name", exact: true }).click();
    await expect(tile.getByRole("button", { name: "林夕", exact: true })).toBeVisible();

    await ctx.window.getByRole("button", { name: "Open 林夕 in the library" }).click();
    await ctx.window.getByRole("button", { name: "View photos" }).click();
    await expect(cards()).toHaveCount(groups.linxi.photos.length, { timeout: 10_000 });
    const shown = await cards().evaluateAll((els) => els.map((el) => el.dataset.imagePath.split("/").pop()));
    expect(shown.sort()).toEqual([...groups.linxi.photos].sort());
  });

  test("after a restart the person, the name and the photos are still there", async () => {
    await collectCoverage(ctx.app);
    await ctx.app.close();
    ctx = { ...ctx, ...(await launchApp({ testName: "people-real", peopleModel: "real", reuseUserDataDir: ctx.userDataDir, keepCatalog: true, env: WORKERS_ENV })) };
    // On the person's photos, where it was left.
    await expect(ctx.window.getByTestId("gallery-title")).toHaveText("林夕", { timeout: 15_000 });
    await expect(cards()).toHaveCount(groups.linxi.photos.length);
    await openPeople();
    const tile = ctx.window.locator(`[data-person-group="${groups.linxi.id}"]`);
    await expect(tile.getByRole("button", { name: "林夕", exact: true })).toBeVisible({ timeout: 10_000 });
    expect((await photosOf(groups.linxi.id)).map(nameOf).sort()).toEqual([...groups.linxi.photos].sort());
    expect((await photosOf(groups.chenmo.id)).map(nameOf).sort()).toEqual([...groups.chenmo.photos].sort());
  });

  test("turning on pets later doesn't redo the faces, even when the photos no longer decode to the hashes on record", async () => {
    test.skip(!fs.existsSync(PET_MODEL), "needs the bundled pet model too");
    test.setTimeout(240_000);
    await collectCoverage(ctx.app);
    await ctx.app.close();
    // A macOS update can change how an untouched photo decodes: its pixel
    // hash no longer matches the one on record. The first pets scan used to
    // re-detect every such face, and a re-detected face left its person.
    sqlite(path.join(ctx.catalogDir, "catalog.sqlite3"),
      "UPDATE people_asset_index SET input_hash = 'decoded-by-another-macos-' || asset_id;");
    ctx = { ...ctx, ...(await launchApp({ testName: "people-real", peopleModel: "real", petModel: "real", reuseUserDataDir: ctx.userDataDir, keepCatalog: true, env: WORKERS_ENV })) };
    // On the people, where it was left.
    await expect(ctx.window.getByRole("heading", { name: "People & Pets", exact: true })).toBeVisible({ timeout: 15_000 });
    await ctx.window.evaluate(() => window.mediaWorkspace.setPetsEnabled(true));
    const before = await ctx.window.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus().then((s) => s?.jobId));
    await openPeople();
    await ctx.window.getByRole("button", { name: "Scan", exact: true }).first().click();
    await expect.poll(() => ctx.window.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus()), {
      timeout: 180_000, intervals: [1_000],
    }).toMatchObject({ status: "succeeded", jobId: expect.not.stringMatching(`^${before}$`) });
    const status = await ctx.window.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus());
    expect(status.result.faces).toBe(0);

    // The second scan's workers loaded the face model the first one compiled
    // (the very same copy) and compiled the pet model beside it.
    expect(newInTemp()).toEqual([]);
    expect(fs.statSync(path.join(compiledDir(), faceCopy.name)).ino).toBe(faceCopy.ino);
    expect(compiledCopies()).toHaveLength(2);

    const tile = ctx.window.locator(`[data-person-group="${groups.linxi.id}"]`);
    await expect(tile.getByRole("button", { name: "林夕", exact: true })).toBeVisible({ timeout: 10_000 });
    expect((await photosOf(groups.linxi.id)).map(nameOf).sort()).toEqual([...groups.linxi.photos].sort());
    // Chen Mo is still a candidate, rebuilt under a new id by every scan.
    const candidates = await ctx.window.evaluate(() => window.mediaWorkspace.listPeopleGroups());
    const grouped = await Promise.all(candidates.map(async (group) => (await photosOf(group.group_id)).map(nameOf).sort()));
    expect(grouped).toContainEqual([...groups.chenmo.photos].sort());
  });
});

test.describe("a library scanned with the face model package shipped up to 0.6.3", () => {
  test.skip(process.platform !== "darwin" || !fs.existsSync(MODEL), "needs the bundled face model (npm run fetch:models) on macOS");

  // pathDigest() of that package, whose faces the people fixture holds: Lin Xi
  // named with 5, and Chen Mo's 4 that nobody has named.
  const EARLIER_HASH = "743cae41246e637e62e67224211bafd71f2b297dcc696523ed8b4aeaa7613d6c";

  let ctx, dir;
  test.afterEach(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    ctx = dir = null;
  });

  test("keeps its people after the update, and a new photo joins the person it shows", async () => {
    test.setTimeout(180_000);
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-people-new-")));
    const added = path.join(dir, "chenmo_new.jpg");
    await sharp(path.join(PEOPLE_IMAGES, "chenmo_solo_00.jpg")).flop().resize({ width: 600 }).jpeg({ quality: 90 }).toFile(added);

    ctx = await launchApp({
      testName: "people-earlier-package",
      catalogFixture: "people",
      peopleModel: "real",
      env: WORKERS_ENV,
      prepareCatalog: (catalogDir) => {
        // As the scan records them now; the fixture is older than that.
        const stats = fs.readdirSync(PEOPLE_IMAGES).map((name) => {
          const { size, mtimeMs } = fs.statSync(path.join(PEOPLE_IMAGES, name));
          return `UPDATE people_asset_index SET file_size = ${size}, file_mtime = ${mtimeMs / 1000}
            WHERE asset_id IN (SELECT asset_id FROM assets WHERE canonical_path LIKE '%/${name}');`;
        });
        sqlite(path.join(catalogDir, "catalog.sqlite3"), `${stats.join("\n")}
          UPDATE face_models SET manifest_hash = '${EARLIER_HASH}';`);
        // The built-in model picked in Settings, under the key it had then.
        const settings = path.join(path.dirname(catalogDir), "afterframe", "settings.json");
        fs.mkdirSync(path.dirname(settings), { recursive: true });
        fs.writeFileSync(settings, JSON.stringify({
          peopleRecognition: { activeModelKey: `arcface-r100-coreml@b51b655@${EARLIER_HASH.slice(0, 16)}`, models: {} },
        }));
      },
    });
    const { window } = ctx;
    await expect(galleryCards(window)).toHaveCount(8, { timeout: 15_000 });
    const db = path.join(ctx.catalogDir, "catalog.sqlite3");
    const facesOfFixture = () => sqlite(db, `SELECT face_id FROM asset_faces JOIN assets USING (asset_id)
      WHERE canonical_path != '${added}' ORDER BY face_id`).split("\n");
    // Whose faces are together: the photos of Lin Xi, and of whoever has no name.
    const photosIn = (named) => sqlite(db, `SELECT canonical_path FROM person_groups JOIN person_group_faces USING (group_id)
      JOIN asset_faces USING (face_id) JOIN assets USING (asset_id) WHERE name ${named}`).split("\n").map((file) => path.basename(file)).sort();
    const linxi = ["group_rooftop.jpg", "linxi_portrait.jpg", "linxi_solo_00.jpg", "linxi_solo_01.jpg", "linxi_solo_02.jpg"];
    const chenmo = ["chenmo_portrait.jpg", "chenmo_solo_00.jpg", "chenmo_solo_01.jpg", "group_rooftop.jpg"];
    const facesBefore = facesOfFixture();
    expect(photosIn("= 'Lin Xi'")).toEqual(linxi);
    expect(photosIn("IS NULL")).toEqual(chenmo);
    expect(await window.evaluate(() => window.mediaWorkspace.listPeopleGroups().then((listed) => listed.length))).toBe(2);

    const settings = await window.evaluate(() => window.mediaWorkspace.getPeopleSettings());
    expect(settings.activeModel).toMatchObject({ source: "bundled", id: "arcface-r100-coreml", version: "b51b655", available: true });
    expect(settings.activeModel.manifestHash).not.toBe(EARLIER_HASH);
    // And that is the package in native/, not one fetched before it changed.
    expect((await pathDigest(path.dirname(MODEL))).sha256).toBe(settings.activeModel.manifestHash);
    expect(settings.models).toHaveLength(1);

    await importThroughToolbar(ctx.app, window, [dir]);
    await expect(window.locator(`[data-gallery-item='true']${byImagePath(added)}`)).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getImportStatus().then((s) => !!s?.running)), { timeout: 30_000 }).toBe(false);

    // The fixture comes with the scan that made it, which succeeded too.
    const earlierScan = await window.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus().then((s) => s.jobId));
    await window.getByRole("navigation").getByRole("button", { name: "People & Pets", exact: true }).click();
    await window.getByRole("button", { name: "Scan", exact: true }).first().click();
    await expect.poll(() => window.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus()), {
      timeout: 120_000, intervals: [500],
    }).toMatchObject({ status: "succeeded", jobId: expect.not.stringMatching(`^${earlierScan}$`) });
    const { result } = await window.evaluate(() => window.mediaWorkspace.getPeopleIndexStatus());

    // Only the new photo was read; the library's own faces are the same rows.
    expect(result).toMatchObject({ analyzed: 1, skipped: 8, faces: 1, failed: 0 });
    expect(facesOfFixture()).toEqual(facesBefore);
    // Her name stays on the same five, and the new face is with his other four.
    expect(photosIn("= 'Lin Xi'")).toEqual(linxi);
    expect(photosIn("IS NULL")).toEqual([...chenmo, path.basename(added)].sort());
    expect(await window.evaluate(() => window.mediaWorkspace.listPeopleGroups().then((listed) => listed.length))).toBe(2);
    await window.getByRole("button", { name: "Refresh" }).first().click();
    await expect(window.getByRole("button", { name: "Lin Xi", exact: true })).toBeVisible({ timeout: 10_000 });
    expect(sqlite(db, "SELECT manifest_hash FROM face_models")).toBe(settings.activeModel.manifestHash);
  });
});

test.describe("people-worker and the compiled model", () => {
  test.skip(process.platform !== "darwin" || !fs.existsSync(MODEL) || !fs.existsSync(WORKER), "needs the bundled face model and the built people-worker on macOS");

  let dir;
  test.afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

  const run = (args) => new Promise((resolve) => {
    execFile(WORKER, args, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
  });
  const passed = (result) => result.code === 0 && JSON.parse(result.stdout).embedding_dimensions === 512;
  const compiles = (results) => results.filter((result) => result.stderr.includes("compiled FaceEmbedding.mlpackage")).length;

  test("three workers starting together compile it once, a later one not at all, and none leaves a copy in the temporary directory", async () => {
    test.setTimeout(180_000);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-compiled-"));
    const tempBefore = new Set(compiledInTemp());
    const compiled = path.join(dir, "cache", "face.mlmodelc");
    const selfTest = () => run(["--model", path.dirname(MODEL), "--compiled-model", compiled, "--self-test"]);

    const together = await Promise.all([selfTest(), selfTest(), selfTest()]);
    expect(together.map(passed)).toEqual([true, true, true]);
    expect(compiles(together)).toBe(1);
    expect(fs.readdirSync(path.dirname(compiled)).sort()).toEqual([".face.mlmodelc.lock", "face.mlmodelc"]);

    const later = await selfTest();
    expect(passed(later)).toBe(true);
    expect(compiles([later])).toBe(0);

    // With nowhere to keep it (a model check from Settings), the worker
    // removes its own copy when it exits.
    expect(passed(await run(["--model", path.dirname(MODEL), "--self-test"]))).toBe(true);

    expect(compiledInTemp().filter((name) => !tempBefore.has(name))).toEqual([]);
  });

  // C2 (docs/review/2026-12-05-前后台资源争用梳理.md): a serving worker used
  // to climb past 2 GB over a scan because each photo left autoreleased
  // Vision/CoreImage surfaces behind, copied the RGBA buffer to hash it, and
  // allocated a fresh buffer per photo size that macOS malloc kept as dirty
  // empty blocks. With an autoreleasepool per request and one fixed scratch
  // buffer, footprint stays flat across photos of varying sizes.
  test("a serving worker's memory stays flat across many photos of varying sizes", async () => {
    test.setTimeout(180_000);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-e2e-worker-mem-"));
    const compiled = path.join(dir, "face.mlmodelc");
    const source = path.join(PEOPLE_IMAGES, "group_rooftop.jpg");
    const photos = [];
    for (let i = 0; i < 30; i += 1) {
      const width = 2400 + i * 50;
      const height = 1800 + i * 37;
      const file = path.join(dir, `size_${String(i).padStart(2, "0")}_${width}x${height}.jpg`);
      await sharp(source).resize(width, height, { fit: "fill" }).jpeg({ quality: 85 }).toFile(file);
      photos.push(file);
    }
    // Half transparent: catches stale bytes left in a reused pixel buffer.
    const transparent = path.join(dir, "alpha.png");
    const raw = Buffer.alloc(320 * 240 * 4, 0);
    for (let y = 0; y < 120; y += 1) {
      for (let x = 0; x < 320; x += 1) {
        const at = (y * 320 + x) * 4;
        raw[at] = 200; raw[at + 1] = 100; raw[at + 2] = 50; raw[at + 3] = 255;
      }
    }
    await sharp(raw, { raw: { width: 320, height: 240, channels: 4 } }).png().toFile(transparent);

    const footprintOf = (pid) => {
      const script = [
        "import ctypes, ctypes.util, json, sys",
        "class R(ctypes.Structure):",
        "    _fields_ = [('uuid', ctypes.c_uint8 * 16)] + [(f'f{i}', ctypes.c_uint64) for i in range(36)]",
        "r = R()",
        "assert ctypes.CDLL(ctypes.util.find_library('proc')).proc_pid_rusage(int(sys.argv[1]), 4, ctypes.byref(r)) == 0",
        "print(json.dumps({'mb': round(r.f7 / 1048576, 1), 'peak_mb': round(r.f28 / 1048576, 1)}))",
      ].join("\n");
      return JSON.parse(execFileSync("python3", ["-c", script, String(pid)], { encoding: "utf8" }));
    };

    const feedWorker = async (files, { measure = false } = {}) => {
      const child = spawn(WORKER, ["--model", path.dirname(MODEL), "--compiled-model", compiled, "--serve"], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      const lines = readline.createInterface({ input: child.stdout });
      const nextLine = () => new Promise((resolve, reject) => {
        const onLine = (line) => { child.off("exit", onExit); resolve(line); };
        const onExit = (code) => { lines.off("line", onLine); reject(new Error(`worker exited early (${code})`)); };
        lines.once("line", onLine);
        child.once("exit", onExit);
      });
      const answers = [];
      try {
        for (let i = 0; i < files.length; i += 1) {
          child.stdin.write(`${JSON.stringify({ id: String(i), asset_path: files[i] })}\n`);
          answers.push(JSON.parse(await nextLine()));
        }
        const mem = measure ? footprintOf(child.pid) : null;
        return { answers, mem };
      } finally {
        lines.close();
        child.stdin.end();
        await new Promise((resolve) => child.once("close", resolve));
      }
    };

    const baseline = await feedWorker([transparent]);
    expect(baseline.answers[0].ok).toBe(true);
    const { answers, mem } = await feedWorker([...photos, transparent], { measure: true });
    expect(answers.every((entry) => entry.ok)).toBe(true);
    expect(answers[0].faces.length).toBeGreaterThanOrEqual(2);
    expect(answers.at(-1).input_hash, "reused pixel buffer cleared before a transparent image").toBe(baseline.answers[0].input_hash);
    expect(mem.mb, `worker footprint after 30 varied photos: ${mem.mb} MB (peak ${mem.peak_mb} MB)`).toBeLessThan(550);
    expect(mem.peak_mb, `worker peak footprint: ${mem.peak_mb} MB`).toBeLessThan(750);
  });
});

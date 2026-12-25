// Synthetic metadata only. The source application's catalogs never participate.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { test, expect } = require("@playwright/test");
const { devPython } = require("../electron/sidecar/transport");
const { launchApp, closeApp, galleryCards } = require("./helpers/app");

function python(script, ...args) {
  return execFileSync(devPython(process.platform), ["-c", script, ...args], { encoding: "utf8", timeout: 30_000 }).trim();
}

async function openSources(app, file) {
  await app.evaluate(({ Menu, dialog }, target) => {
    dialog.showOpenDialog = async (...args) => {
      globalThis.lastPicker = args.at(-1);
      return { canceled: false, filePaths: [target] };
    };
    const fileMenu = Menu.getApplicationMenu().items.find((i) => i.label === "File");
    fileMenu.submenu.items.find((i) => i.label === "Import and Sync Catalogs…").click();
  }, file);
}

test("Lightroom preview, manual sync, retained local edits and unlink", async ({}, testInfo) => {
  const { app, window, userDataDir, catalogDir } = await launchApp({ testName: "sources", catalogFixture: "empty" });
  const source = path.join(userDataDir, "Travel.lrcat");
  const dest = path.join(catalogDir, "catalog.sqlite3");
  const panel = window.getByRole("dialog", { name: "Import and Sync Catalogs" });
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const values = () => python("import sqlite3,sys; print(sqlite3.connect(sys.argv[1]).execute('SELECT app_rating,app_flag FROM assets').fetchall())", dest);
  try {
    python(`from PIL import Image
import sqlite3,sys,pathlib
p=pathlib.Path(sys.argv[1])
Image.new("RGB",(90,60),"red").save(p.parent / "map.jpg")
db=sqlite3.connect(p)
db.executescript("""
CREATE TABLE AgLibraryRootFolder(id_local,absolutePath);
CREATE TABLE AgLibraryFolder(id_local,rootFolder,pathFromRoot);
INSERT INTO AgLibraryFolder VALUES(1,1,'');
CREATE TABLE AgLibraryFile(id_local,id_global,folder,baseName,extension);
INSERT INTO AgLibraryFile VALUES(1,'A',1,'map','jpg');
CREATE TABLE Adobe_images(id_local,id_global,rootFile,masterImage,rating,pick);
INSERT INTO Adobe_images VALUES(1,'v1',1,NULL,2,1),(2,'v2',1,1,5,-1);
CREATE TABLE AgLibraryCollection(id_local,name,creationId);
INSERT INTO AgLibraryCollection VALUES(1,'Road Trip','com.adobe.ag.library.collection');
CREATE TABLE AgLibraryCollectionImage(image,collection);
INSERT INTO AgLibraryCollectionImage VALUES(2,1);
""")
db.execute("INSERT INTO AgLibraryRootFolder VALUES(1,?)",(str(p.parent),))
db.commit()`, source);
    const original = fs.readFileSync(source);
    await openSources(app, source);
    await button("Lightroom Classic").click();
    await expect(panel.locator('[data-stat="versions"]')).toHaveText("2");
    await expect(panel.locator('[data-stat="added"]')).toHaveText("1");
    await testInfo.attach("catalog-preview", { body: await panel.screenshot({ path: testInfo.outputPath("lightroom.png") }), contentType: "image/png" });
    await button("Import").click();
    await expect(panel.getByText("Import complete")).toBeVisible({ timeout: 30000 });
    expect(values()).toBe("[(2, 1)]");
    expect(fs.readFileSync(source).equals(original)).toBe(true);
    await button("Close").last().click();
    await expect(galleryCards(window)).toHaveCount(1);
    await openSources(app, source);
    python("import sqlite3,sys; db=sqlite3.connect(sys.argv[1]);db.execute('UPDATE Adobe_images SET rating=4,pick=0');db.commit()", source);
    await button("Check Changes").click();
    await expect(panel.locator('[data-stat="added"]')).toHaveText("0");
    await expect(panel.locator('[data-stat="changed"]')).toHaveText("1");
    await window.evaluate(async () => {
      const api = window.mediaWorkspace;
      const [photo] = await api.browseImages({ status: "all", limit: 10 });
      await api.setAssetFlag([photo.asset_id], "reject");
    });
    await button("Apply Changes").click();
    await expect(panel.getByText("Import complete")).toBeVisible();
    await expect(panel.locator('[data-stat="conflicts"]')).toHaveText("1");
    expect(values()).toBe("[(4, -1)]");
    await button("Close").last().click();
    await openSources(app, source);
    await button("Unlink").click();
    await button("Unlink").click();
    await expect(button("Check Changes")).toHaveCount(0);
    await expect(panel.getByText(/Keep a catalog linked/)).toBeVisible();
    expect(values()).toBe("[(4, -1)]");
  } finally { await closeApp(app, userDataDir); }
});

test("Capture One managed originals are copied once and a stale plan cannot cross catalogs", async ({}, testInfo) => {
  const { app, window, userDataDir, catalogDir } = await launchApp({ testName: "c1", catalogFixture: "empty" });
  const bundle = path.join(userDataDir, "Sample.cocatalog");
  const source = path.join(bundle, "Sample.cocatalogdb");
  const originals = path.join(bundle, "Originals");
  const dest = path.join(userDataDir, "Copies");
  const other = path.join(userDataDir, "Other.afcatalog");
  const panel = window.getByRole("dialog", { name: "Import and Sync Catalogs" });
  const button = (name) => panel.getByRole("button", { name, exact: true });
  try {
    for (const dir of [originals, dest, other]) fs.mkdirSync(dir, { recursive: true });
    python(`from PIL import Image
import sqlite3,sys,pathlib
p=pathlib.Path(sys.argv[1])
Image.new("RGB",(60,90),"blue").save(p.parent / "Originals" / "water.jpg")
db=sqlite3.connect(p)
db.executescript("""
CREATE TABLE ZDOCUMENTCONTENT(ZDOCUMENTUUID);
INSERT INTO ZDOCUMENTCONTENT VALUES('C1');
CREATE TABLE ZPATHLOCATION(Z_PK,ZRELATIVEPATH,ZISRELATIVE);
INSERT INTO ZPATHLOCATION VALUES(1,'./Originals',1);
CREATE TABLE ZIMAGE(Z_PK,ZIMAGELOCATION,ZIMAGEFILENAME,ZIMAGEUUID);
INSERT INTO ZIMAGE VALUES(1,1,'water.jpg','w');
CREATE TABLE ZVARIANT(Z_PK,ZIMAGE,ZINDEX,ZCOMBINEDSETTINGS);
INSERT INTO ZVARIANT VALUES(1,1,127,11),(2,1,255,12);
CREATE TABLE ZVARIANTMETADATA(ZLAYER,ZBASIC_RATING);
INSERT INTO ZVARIANTMETADATA VALUES(11,3),(12,4);
""")`, source);
    await openSources(app, process.platform === "darwin" ? bundle : source);
    await button("Capture One").click();
    await expect(panel.locator('[data-stat="managed"]')).toHaveText("1");
    await panel.getByRole("checkbox", { name: /Copy managed originals/ }).check();
    await panel.screenshot({ path: testInfo.outputPath("capture-one.png") });
    await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, dest);
    await button("Import").click();
    await expect(panel.getByText("Import complete")).toBeVisible({ timeout: 30000 });
    await button("Close").last().click();
    await expect(galleryCards(window)).toHaveCount(1);
    const files = fs.readdirSync(dest);
    expect(files).toHaveLength(1);
    expect(fs.readFileSync(path.join(dest, files[0])).equals(fs.readFileSync(path.join(originals, "water.jpg")))).toBe(true);
    await openSources(app, source);
    await button("Check Changes").click();
    await button("Apply Changes").click();
    await expect(panel.getByText("Import complete")).toBeVisible();
    await expect(panel.locator('[data-stat="added"]')).toHaveText("0");
    expect(fs.readdirSync(dest)).toEqual(files);
    const blocked = await window.evaluate(async ([target, next]) => {
      const api = window.mediaWorkspace;
      const { sources } = await api.catalogSource({ action: "list", target });
      const { key } = await api.catalogSource({ action: "preview", id: sources[0].id, target });
      await api.switchCatalog(next);
      const wrong = await api.catalogSource({ action: "apply", key, target: next });
      await api.switchCatalog(target);
      const returned = await api.catalogSource({ action: "apply", key, target });
      return [wrong.error, returned.error];
    }, [catalogDir, other]);
    expect(blocked).toEqual(["changed", "changed"]);
    expect(fs.existsSync(path.join(other, "catalog.sqlite3"))).toBe(false);
  } finally { await closeApp(app, userDataDir); }
});

// TrackCrate runs on the Mac only, and so does its button.
test("a TrackCrate catalog brings its songs and playlists in, ready to play, and is never written to", async ({}, testInfo) => {
  test.skip(process.platform !== "darwin", "TrackCrate is a Mac app");
  const { app, window, userDataDir } = await launchApp({ testName: "trackcrate", catalogFixture: "empty" });
  const source = path.join(userDataDir, "Road Songs.tccatalog");
  const songs = path.join(userDataDir, "BGM");
  const panel = window.getByRole("dialog", { name: "Import and Sync Catalogs" });
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const contents = () => fs.readdirSync(source).map((name) => {
    const file = path.join(source, name);
    return [name, fs.statSync(file).mtimeMs, fs.readFileSync(file, "base64")];
  });
  try {
    for (const dir of [source, songs]) fs.mkdirSync(dir);
    fs.copyFileSync(path.join(__dirname, "fixtures/formats/tone.opus"), path.join(songs, "drive.opus"));
    python(`import sqlite3,sys,pathlib
p=pathlib.Path(sys.argv[1])
songs=(p.parent / "BGM").resolve()
db=sqlite3.connect(p / "catalog.sqlite3")
db.executescript("""
CREATE TABLE tc_info(key,value);
INSERT INTO tc_info VALUES('format_version','1'),('catalog_uuid','songs');
CREATE TABLE assets(asset_id,asset_type,canonical_path,metadata_json);
CREATE TABLE asset_tags(asset_id,tag);
INSERT INTO asset_tags VALUES('one','Ambient');
CREATE TABLE collections(collection_id,name,kind,sort_order);
INSERT INTO collections VALUES('B','Not yet','manual',1),('A','Night Drive','manual',0);
CREATE TABLE collection_items(collection_id,asset_id);
INSERT INTO collection_items VALUES('A','one'),('B','two');
""")
db.executemany("INSERT INTO assets VALUES(?,'audio',?,'{}')",[("one",str(songs/"drive.opus")),("two",str(songs/"gone.opus"))])
db.commit()`, source);
    const before = contents();
    await openSources(app, source);
    await button("TrackCrate").click();
    await expect(panel.locator('[data-stat="added"]')).toHaveText("1");
    await expect(panel.locator('[data-stat="offline"]')).toHaveText("1");
    await expect(panel.locator('[data-stat="albums"]')).toHaveText("2");
    const picker = await app.evaluate(() => globalThis.lastPicker);
    expect(picker.filters).toEqual([{ name: "TrackCrate", extensions: ["tccatalog"] }]);
    expect(picker.properties).toEqual(["openFile", "openDirectory"]);
    await button("Import").click();
    await expect(panel.getByText("Import complete")).toBeVisible({ timeout: 30000 });
    await button("Close").last().click();
    await expect(galleryCards(window)).toHaveCount(1);
    await galleryCards(window).first().dblclick();
    await expect(window.locator("[data-audio-player]").getByRole("button", { name: "Pause" })).toBeVisible();

    // The playlists are in a collection named after the catalog, in their own order. The missing song is in none.
    const row = (name) => window.getByTestId("sidebar-folder-scroll").locator("[data-collection-id]").filter({ hasText: name });
    await row("Road Songs").getByRole("button", { name: "Expand", exact: true }).click();
    await expect(window.getByTestId("sidebar-folder-scroll").locator("[data-collection-id] span.truncate")).toHaveText(["Road Songs", "Night Drive", "Not yet"]);
    await row("Not yet").click();
    await expect(galleryCards(window)).toHaveCount(0);
    await row("Night Drive").click();
    await expect(galleryCards(window)).toHaveCount(1);

    // The linked list names the catalog, and checking it again finds nothing new.
    await openSources(app, source);
    await expect(panel.getByText("Road Songs.tccatalog", { exact: true })).toBeVisible();
    await testInfo.attach("catalog-choices", { body: await panel.screenshot({ path: testInfo.outputPath("trackcrate.png") }), contentType: "image/png" });
    await button("Check Changes").click();
    await expect(panel.locator('[data-stat="existing"]')).toHaveText("1");
    await expect(panel.locator('[data-stat="added"]')).toHaveText("0");
    expect(contents()).toEqual(before);
  } finally { await closeApp(app, userDataDir); }
});

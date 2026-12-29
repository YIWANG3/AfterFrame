// A few small thumbnails of each library in the history, for the switcher at
// the top of the sidebar. Copies, kept with the app's own settings: a library
// on a drive that isn't connected still shows its photos, and the window never
// reads into a library that isn't open (media/allowlist.js).
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const originals = require("./media/originalFiles");

const COVERS = 4;
const SIDE = 128;

const isInside = (file, dir) => {
  const rel = path.relative(dir, file);
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
};

// The last thumbnails made in a library, off its database as it lies on the
// disk: nothing written, no locks. Only on the computer's own disk: this reads
// on the main thread.
function thumbnailsIn(library) {
  if (originals.onOtherVolume(library)) return [];
  const url = pathToFileURL(path.join(library, "catalog.sqlite3"));
  url.search = "immutable=1";
  let db;
  try {
    const { DatabaseSync } = require("node:sqlite");
    db = new DatabaseSync(url, { readOnly: true });
    return db.prepare(`SELECT relative_path FROM preview_entries WHERE kind = 'preview' AND status = 'ready'
      ORDER BY updated_at DESC LIMIT ${COVERS}`).all().map((row) => path.join(library, row.relative_path));
  } catch { return []; } finally { db?.close(); }
}

function createCovers({ dir, sharp }) {
  const known = new Map(); // library → its covers as data URLs
  const fileOf = (library) => path.join(dir, `${createHash("sha1").update(library).digest("hex")}.json`);

  // `files`: thumbnails of the library itself, nothing from elsewhere.
  async function keep(library, files) {
    const own = (Array.isArray(files) ? files : [])
      .filter((file) => typeof file === "string" && isInside(file, library)).slice(0, COVERS);
    const pictures = (await Promise.all(own.map(async (file) => {
      try {
        const data = await sharp(file).resize(SIDE, SIDE, { fit: "cover" }).jpeg({ quality: 78 }).toBuffer();
        return `data:image/jpeg;base64,${data.toString("base64")}`;
      } catch { return null; }
    }))).filter(Boolean);
    // Nothing to show yet (still importing, or none could be read) is not
    // written down: the next look may find some.
    if (!pictures.length) return known.get(library) || [];
    known.set(library, pictures);
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(fileOf(library), JSON.stringify(pictures));
    } catch (error) { console.warn("[library-covers]", error.message); }
    return pictures;
  }

  // A library opened before the app kept them gets them here, once.
  async function read(library) {
    if (known.has(library)) return known.get(library);
    let pictures = null;
    try { pictures = JSON.parse(await fs.promises.readFile(fileOf(library), "utf8")); } catch { /* none kept yet */ }
    if (!Array.isArray(pictures) || !pictures.length) return keep(library, thumbnailsIn(library));
    known.set(library, pictures);
    return pictures;
  }

  async function forget(libraries) {
    for (const library of libraries) {
      known.delete(library);
      await fs.promises.rm(fileOf(library), { force: true }).catch(() => {});
    }
  }

  return { keep, read, forget };
}

module.exports = { createCovers };

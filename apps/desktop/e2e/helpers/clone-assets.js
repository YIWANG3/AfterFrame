const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { restoreSeededMtimes } = require("./app");

// Clone one seeded row (asset, registry, preview), 001-red unless `source` names
// another stem, under new names, each with its own copy of the file so browse
// sees a present, unchanged source. Paging specs use it to build a catalog
// several pages of 180 long. The copies go in the catalog's clone-images/
// unless `dir` names another folder (165: one on a disk image).
function cloneAssets(catalogDir, stems, { source = "001-red", dir = path.join(catalogDir, "clone-images") } = {}) {
  const db = path.join(catalogDir, "catalog.sqlite3");
  // The SQL goes in on stdin: hundreds of clones make a statement longer than a
  // Windows command line may be (32K).
  const sqlite = (sql) => execFileSync("sqlite3", ["-cmd", ".timeout 10000", "-separator", "\t", db], { input: sql }).toString().trim();
  const [srcId, srcPath] = sqlite(
    `SELECT asset_id, canonical_path FROM assets WHERE stem = '${source}'`,
  ).split("\t");
  fs.mkdirSync(dir, { recursive: true });
  const values = [];
  for (const stem of stems) {
    const file = path.join(dir, `${stem}.jpg`);
    fs.copyFileSync(srcPath, file);
    values.push(`('image_${stem.replace(/\W/g, "_")}', '${stem}', '${file.replace(/'/g, "''")}')`);
  }
  sqlite(`
    CREATE TEMP TABLE clones(asset_id TEXT, stem TEXT, path TEXT);
    INSERT INTO clones VALUES ${values.join(",")};
    INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension,
                        fingerprint, file_size, modified_time, status, exists_on_disk, metadata_json)
      SELECT c.asset_id, a.asset_type, c.path, c.stem, c.stem, c.stem, a.extension,
             a.fingerprint || c.stem, a.file_size, a.modified_time, a.status, 1, a.metadata_json
      FROM clones c, assets a WHERE a.asset_id = '${srcId}';
    INSERT INTO image_lookup_registry (image_path, image_asset_id, match_status, score, resolver_version,
                                       feature_vector_json, candidate_json)
      SELECT c.path, c.asset_id, r.match_status, r.score, r.resolver_version, r.feature_vector_json, r.candidate_json
      FROM clones c, image_lookup_registry r WHERE r.image_asset_id = '${srcId}';
    INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status)
      SELECT 'preview_' || p.kind || '_' || c.asset_id, c.asset_id, p.kind, p.relative_path, p.width, p.height, p.status
      FROM clones c, preview_entries p WHERE p.asset_id = '${srcId}';
  `);
  // Each copy's mtime set to the one the catalog recorded, to the microsecond,
  // or browse reads the source as changed and the grid repairs it: a new
  // modified_time and a cache-busted thumbnail. Not fs.utimesSync: its float
  // seconds land 1 µs off now and then on Windows (e2e/139 failed so).
  restoreSeededMtimes(db);
}

module.exports = { cloneAssets };

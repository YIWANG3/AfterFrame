"""What Add Raw Sources did up to 0.6.3 to JPGs of the library: each of them
recorded a second time, as a RAW, with the file; shown as that from then on,
matched to itself, and the look-alike of its own RAW. The photo's own record
stayed behind with its rating, tags and collections.

    seed-raw-source-twins.py <catalog folder> <jpg>...
"""
import hashlib
import json
import shutil
import sqlite3
import sys
from pathlib import Path

catalog = Path(sys.argv[1])
assert catalog.parent.name.startswith("afterframe-e2e-")
db = sqlite3.connect(catalog / "catalog.sqlite3")
db.row_factory = sqlite3.Row
COLUMNS = ("canonical_path", "stem", "normalized_stem", "stem_key", "extension", "fingerprint", "file_size", "modified_time", "metadata_json")
for path in sys.argv[2:]:
    photo = db.execute(
        "SELECT assets.* FROM assets JOIN image_lookup_registry AS r ON r.image_asset_id = assets.asset_id WHERE r.image_path = ?", (path,)
    ).fetchone()
    # A source's reading of the file: its head and its size (metadata.quick_fingerprint).
    data = Path(path).read_bytes()
    fingerprint = hashlib.sha1(data[:65536] + b"head-only" + str(len(data)).encode()).hexdigest()
    twin = f"raw_{fingerprint[:24]}"
    db.execute(
        f"INSERT INTO assets (asset_id, asset_type, {', '.join(COLUMNS)}) VALUES (?, 'raw', {', '.join('?' * len(COLUMNS))})",
        (twin, *(fingerprint if column == "fingerprint" else photo[column] for column in COLUMNS)),
    )
    db.execute("UPDATE asset_files SET asset_id = ? WHERE path = ?", (twin, path))
    db.execute("DELETE FROM raw_metadata_cache WHERE path = ?", (path,))
    db.execute(
        "INSERT INTO raw_metadata_cache (raw_asset_id, path, stem, normalized_stem, stem_key, file_size, modified_time, fingerprint) "
        "SELECT asset_id, canonical_path, stem, normalized_stem, stem_key, file_size, modified_time, fingerprint FROM assets WHERE asset_id = ?",
        (twin,),
    )
    db.execute(
        "UPDATE image_lookup_registry SET image_asset_id = ?, raw_asset_id = ?, match_status = 'auto_bound', score = 0.94, candidate_json = ? WHERE image_path = ?",
        (twin, twin, json.dumps([{"raw_asset_id": twin, "score": 0.94}]), path),
    )
    preview = db.execute("SELECT * FROM preview_entries WHERE asset_id = ? AND kind = 'preview'", (photo["asset_id"],)).fetchone()
    relative = Path(preview["relative_path"])
    own = relative.with_name(f"{twin}{relative.suffix}")
    shutil.copyfile(catalog / relative, catalog / own)
    db.execute(
        "INSERT INTO preview_entries (cache_key, asset_id, kind, relative_path, width, height, status) VALUES (?, ?, 'preview', ?, ?, ?, 'ready')",
        (twin, twin, own.as_posix(), preview["width"], preview["height"]),
    )
    db.execute(
        "INSERT INTO asset_visual (asset_id, phash, hash_version, embedding, embedding_model) "
        "SELECT ?, 12345, hash_version, embedding, embedding_model FROM asset_visual WHERE asset_id = ?", (twin, photo["asset_id"]),
    )
    raw = db.execute("SELECT raw_asset_id FROM raw_pairs WHERE image_asset_id = ?", (photo["asset_id"],)).fetchone()
    if raw is not None:
        # The pair stayed the first record's.
        db.execute("UPDATE asset_visual SET dup_group = ? WHERE asset_id IN (?, ?)", (f"group_{twin}", twin, raw[0]))
        db.execute("UPDATE asset_visual SET phash = 12345 WHERE asset_id = ?", (raw[0],))
db.commit()
db.close()

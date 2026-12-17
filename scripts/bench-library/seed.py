"""Build a disposable gallery, not an import workload. Called only by run.cjs."""
import json
import os
import shutil
import subprocess
import sys
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageOps

from media_workspace import db
from media_workspace.db.colors import mark_colors_current
from media_workspace.visual import HASH_VERSION

FIXTURES = Path(__file__).resolve().parents[2] / "apps/desktop/e2e/fixtures"


def sources(root):
    """Copy first. No hard link in a run can change a checked-in file."""
    raw = FIXTURES / "raw"
    paths = [*sorted((FIXTURES / "test-images").glob("*.jpg")),
             FIXTURES / "real-images/B0016108.jpg", raw / "luna-morning.jpg"]
    pool = root / "pool"
    pool.mkdir()
    for i in range(20):
        source = raw / ("luna-evening.dng" if i else "luna-morning.dng") if i % 10 == 0 else paths[(i * 7) % len(paths)]
        file = pool / f"{i}{source.suffix}"
        shutil.copyfile(source, file)
        # Match what a browse stat will report, down to the microsecond.
        stamp = 1700000000 + i
        os.utime(file, (stamp, stamp))
        jpeg = source.with_suffix(".jpg")
        thumb = pool / f"thumb{i}.jpg"
        with Image.open(jpeg) as im:
            width, height = im.size
            im.draft("RGB", (1024, 1024))
            preview = ImageOps.exif_transpose(im)
            preview.thumbnail((512, 512))
            preview.convert("RGB").save(thumb, quality=85)
        yield file, thumb, (width, height), preview.size, datetime.fromtimestamp(stamp, timezone.utc).isoformat()


def seed(catalog, count, background):
    if (not catalog.parent.name.startswith("afterframe-e2e-bench-library-")
            or catalog.name != "empty.afcatalog" or any(catalog.iterdir())):
        raise ValueError("expected the launcher's new, empty benchmark catalog")
    if not 1000 <= count <= 100000 or count % 100:
        raise ValueError("count must be a multiple of 100 in [1000, 100000]")
    pool = list(sources(catalog.parent))
    base = datetime(2019, 1, 1, tzinfo=timezone.utc)
    with closing(db.connect(catalog / "catalog.sqlite3")) as conn, conn:
        db.init_db(conn)
        conn.execute("INSERT INTO collections(collection_id,name,kind) VALUES ('half','Half','manual')")
        for i in range(count):
            if i % 1000 == 0:
                folder = catalog.parent / "photos" / f"{i // 1000:03}"
                thumbs = catalog / "previews" / folder.name
                folder.mkdir(parents=True)
                thumbs.mkdir(parents=True)
            batch, index = divmod(i, len(pool))
            original, thumb, (w, h), (tw, th), modified = pool[index]
            # Rotate the private copies well below NTFS's hard-link limit.
            if batch and batch % 500 == 0:
                for source in (original, thumb):
                    copy = source.with_suffix(".new")
                    shutil.copy2(source, copy)
                    copy.replace(source)
            stem = ("beacon" if i % 100 == 1 else "frame") + f"-{i:06}"
            asset = f"bench_{i:06}"
            file = folder / (stem + original.suffix)
            preview = thumbs / f"{asset}.jpg"
            os.link(original, file)
            os.link(thumb, preview)
            taken = base + timedelta(minutes=i * 29)
            kind = "raw" if original.suffix == ".dng" else "image"
            # Camera metadata uses stored dimensions. The display shape below
            # describes the EXIF-oriented preview, as it does after import.
            metadata = json.dumps(dict(width=w, height=h, file_size=file.stat().st_size, modified_time=modified,
                                       capture_time=taken.isoformat(),
                                       camera_make="Bench", camera_model=f"Model {i % 7}", iso=100 << (i % 5)))
            conn.execute("""
                INSERT INTO assets (asset_id, asset_type, canonical_path, stem, normalized_stem, stem_key, extension,
                    fingerprint, file_size, modified_time, metadata_json, created_at, app_rating, display_shape)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (asset, kind, str(file), stem, stem, stem, original.suffix, asset, file.stat().st_size,
                  modified, metadata, taken.strftime("%Y-%m-%d %H:%M:%S"), 5 if i % 4 == 1 else None,
                  "portrait" if th > tw else "landscape"))
            conn.execute("INSERT INTO asset_files(file_id, asset_id, path, role) VALUES (?, ?, ?, 'primary')",
                         ("file_" + asset, asset, str(file)))
            conn.execute("""
                INSERT INTO image_lookup_registry (image_path,image_asset_id,match_status,score,resolver_version,
                    feature_vector_json,candidate_json) VALUES (?, ?, 'unmatched', 0, 'bench', '{}', '[]')
            """, (str(file), asset))
            db.upsert_preview_entry(conn, asset, "preview", preview.relative_to(catalog).as_posix(),
                                    tw, th, "ready", commit=False)
            if i % 2 == 0:
                conn.execute("INSERT INTO collection_items(collection_id,asset_id) VALUES ('half', ?)", (asset,))
            conn.execute("INSERT INTO asset_tags(asset_id,tag,source) VALUES (?, ?, 'manual')",
                         (asset, f"scene-{i % 200:03}"))
        if not background:
            # Synthetic markers for a library that has finished analysis. No
            # similarity, colour or embedding queries are timed against these.
            helper = FIXTURES.parents[1] / "native/bin/image-features"
            model = subprocess.check_output([helper, "--model"], text=True, timeout=30).strip() if helper.is_file() else None
            conn.execute("""
                INSERT INTO asset_visual(asset_id,phash,hash_version,embedding,embedding_model)
                SELECT asset_id,rowid,?,X'00000000',? FROM assets
            """, (HASH_VERSION, model))
            conn.execute("""
                INSERT INTO asset_colors(asset_id,rank,hex,share,l,a,b)
                SELECT asset_id,0,'#808080',1,53,0,0 FROM assets WHERE asset_type='image'
            """)
            mark_colors_current(conn)


if __name__ == "__main__":
    seed(Path(sys.argv[1]).resolve(), int(sys.argv[2]), "--background" in sys.argv)

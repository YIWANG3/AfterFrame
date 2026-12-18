"""Optional, offline Chinese-CLIP index. The model lives outside the catalog.

Only the desktop installer fetches files. The job and one-shot query processes
load the CPU runtime on demand and release it when they exit.
"""
from __future__ import annotations

import hashlib
import heapq
import json
import os
import re
import sqlite3
from functools import cache
from importlib.util import find_spec
from itertools import chain
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

from .catalog import CatalogPaths
from .db.browse import _status_clause
from .db.facets import _facet_clauses
from .db.raw_pairs import MERGED_RAW_ID_SQL
from .file_types import is_raw_file
from .formats import RAW_EXTENSIONS
from .local_image_job import run_local_image_job
from .metadata import iso_mtime, quick_fingerprint

# Change MODEL when either the weights or preprocessing changes. No unpinned
# downloads, custom code, pickle deserialization or model discovery.
REVISION = "f26904860903e70e050b8f48255e5f48401816e9"
MODEL = f"chinese-clip-b16-u8:{REVISION}:1"
# A conservative cosine floor for the pinned Chinese-CLIP weights. Revisit
# when the model or preprocessing changes. This is not a probability.
_STRONG_COSINE = 0.40
FILES = (
    ("onnx/model_uint8.onnx", 190213447, "af7e63ff546c8c0dc8aab1b35b81e0ef30ddcd4a2c2c6789a2c1f024e0416107"),
    ("tokenizer.json", 439124, "7dfbf1966ebf99d471c3796e9b457329d2b2182b817e144f1e904b957745c839"),
)
_VISIBLE = f"""
    FROM image_lookup_registry AS registry
    JOIN assets ON assets.asset_id=registry.image_asset_id
    LEFT JOIN asset_semantic s ON s.asset_id=assets.asset_id AND s.model=?
        AND s.fingerprint=assets.fingerprint AND s.file_size=assets.file_size AND s.modified_time=assets.modified_time
    WHERE {_status_clause("all")}
"""
_RAW_READY = """(s.asset_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM preview_entries p WHERE p.asset_id=assets.asset_id AND p.kind='preview'
        AND p.status='ready' AND p.relative_path!=''
))"""
_SCOPE = _VISIBLE + f""" AND (
        (assets.asset_type='image' AND lower(assets.extension) NOT IN ({','.join('?' for _ in RAW_EXTENSIONS)}))
        OR (assets.asset_type='raw' AND {_RAW_READY})
    )
"""
_PARAMS = (MODEL, *sorted(RAW_EXTENSIONS))


def _directory() -> Path:
    return Path(os.environ["AFTERFRAME_SEMANTIC_DIR"])


def _linked(directory: Path) -> bool:
    # Windows junctions, including dangling ones, are not symlinks.
    return directory.is_symlink() or (hasattr(directory, "is_junction") and directory.is_junction())


def status(connection: sqlite3.Connection, counts: bool, probe: bool = False, changes: bool = False) -> dict[str, Any]:
    available = all(find_spec(module) for module in ("onnxruntime", "tokenizers"))
    if probe:
        # Packaged smoke test only. find_spec cannot detect missing DLLs.
        import onnxruntime
        from tokenizers import Tokenizer

        available = bool(Tokenizer and "CPUExecutionProvider" in onnxruntime.get_available_providers())
    directory = _directory()
    try:
        installed = not _linked(directory) and all((directory / Path(name).name).stat().st_size == size for name, size, _ in FILES)
    except OSError:
        installed = False
    info = {"available": available, "installed": installed, "present": os.path.lexists(directory),
            "revision": REVISION, "files": FILES}
    if changes:
        # A durable, cheap trigger. Never send a whole import payload or
        # rescan the catalog on every job exit, including our own.
        # A watched scan only discovers files. Its subsequent import is the
        # change. The preview job rebuilds JPEG/HD tiers, not RAW thumbnails.
        source = connection.execute(
            "SELECT job_id, status FROM jobs WHERE job_type='import' ORDER BY created_at DESC, rowid DESC LIMIT 1"
        ).fetchone()
        info["sources"] = [list(source) if source else None]
    if counts:
        info["waitingForPreview"] = connection.execute(
            "SELECT count(*) " + _VISIBLE + f" AND assets.asset_type='raw' AND NOT {_RAW_READY}", (MODEL,)
        ).fetchone()[0]
        row = connection.execute("SELECT count(*) AS total, count(s.asset_id) AS indexed " + _SCOPE, _PARAMS).fetchone()
        info.update(dict(row))
        info["stored"] = connection.execute("SELECT count(*) FROM asset_semantic").fetchone()[0]
    return info


def clear(connection: sqlite3.Connection) -> dict:
    with connection:
        connection.execute("BEGIN IMMEDIATE")
        if connection.execute("SELECT 1 FROM jobs WHERE job_type='semantic' AND status IN ('queued','running','paused')").fetchone():
            raise RuntimeError("Index in use")
        return {"deleted": connection.execute("DELETE FROM asset_semantic").rowcount}


def _verified_files() -> tuple[Path, Path]:
    if _linked(_directory()):
        raise ValueError("Invalid model directory")
    paths = []
    for name, size, digest in FILES:
        path = _directory() / Path(name).name
        with path.open("rb") as stream:
            if path.stat().st_size != size or hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                raise ValueError("Invalid search model")
        paths.append(path)
    return paths[0], paths[1]


class Encoder:
    def __init__(self):
        model, tokenizer = _verified_files()
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.tokenizer = Tokenizer.from_file(str(tokenizer))
        self.tokenizer.enable_truncation(max_length=52)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        options.inter_op_num_threads = 1
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = ort.InferenceSession(str(model), sess_options=options, providers=["CPUExecutionProvider"])
        self.run_options = ort.RunOptions()
        self.run_options.only_execute_path_to_fetches = True

    def _encode(self, ids, pixels, output):
        import numpy as np

        tokens = np.array([ids], dtype=np.int64)
        inputs = {"input_ids": tokens, "attention_mask": np.ones_like(tokens), "pixel_values": pixels}
        vector = self.session.run([output], inputs, self.run_options)[0][0]
        norm = np.linalg.norm(vector)
        if vector.shape != (512,) or not np.isfinite(norm) or norm <= 0:
            raise ValueError("Invalid embedding")
        return vector / norm

    def image(self, image: Image.Image) -> bytes:
        import numpy as np

        rgb = np.asarray(image.resize((224, 224), Image.Resampling.BICUBIC), dtype=np.float32)
        mean = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
        std = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
        pixels = np.ascontiguousarray(((rgb / 255 - mean) / std).transpose(2, 0, 1)[None])
        return self._encode([101, 102], pixels, "image_embeds").astype("<f2").tobytes()

    def text(self, query: str):
        import numpy as np

        ids = self.tokenizer.encode(query.lower()).ids
        if len(ids) <= 2:
            raise ValueError("Empty description")
        return self._encode(ids, np.zeros((1, 3, 224, 224), dtype=np.float32), "text_embeds")


def _targets(connection: sqlite3.Connection, payload: dict) -> list[str]:
    if "asset_ids" in payload:  # Resume the original snapshot.
        return payload["asset_ids"]
    return [row[0] for row in connection.execute("SELECT assets.asset_id " + _SCOPE + " AND s.asset_id IS NULL", _PARAMS)]


def _raw_thumbnail(connection: sqlite3.Connection, catalog: CatalogPaths, asset_id: str) -> Path | None:
    entry = connection.execute("""
        SELECT relative_path FROM preview_entries
        WHERE asset_id=? AND kind='preview' AND status='ready'
    """, (asset_id,)).fetchone()
    if not entry or not entry[0]:
        return None
    # A catalog can come from another machine. Do not follow a crafted entry
    # or a symlink to an image outside this catalog's thumbnail directory.
    relative = Path(entry[0])
    if not relative.parts or relative.parts[0] != catalog.previews_dir.name or ".." in relative.parts:
        return None
    root = catalog.root.resolve() / catalog.previews_dir.name
    path = (catalog.root / relative).resolve()
    return path if path.is_relative_to(root) else None


def _index(connection, asset_id, encoder, catalog):
    row = connection.execute("""SELECT canonical_path, fingerprint, file_size, modified_time, asset_type
        FROM assets WHERE asset_id=? AND asset_type IN ('image','raw')""", (asset_id,)).fetchone()
    if row is None:
        return "skipped"
    raw = row["asset_type"] == "raw"
    try:
        # The existing 512px preview is enough for the 224px encoder input.
        # Never probe an offline RAW original or trigger full development.
        path = _raw_thumbnail(connection, catalog, asset_id) if raw else Path(row["canonical_path"])
        if path is None:
            return "unavailable"
        before = path.stat()
        if not raw:
            if is_raw_file(path):
                return "skipped"
            if before.st_size != row["file_size"] or (iso_mtime(path, before) != row["modified_time"] and not any(
                quick_fingerprint(path, stat_result=before, mode=mode) == row["fingerprint"] for mode in ("head-tail", "head-only")
            )):
                return "changed"
        with Image.open(path) as source:
            source.draft("RGB", (1024, 1024))
            image = ImageOps.exif_transpose(source).convert("RGB")
    except (FileNotFoundError, PermissionError, NotADirectoryError):
        return "unavailable"
    except Exception:
        return "failed"
    # Runtime failures must fail the job, not be counted as unreadable photos.
    vector = encoder().image(image)
    try:
        if raw and _raw_thumbnail(connection, catalog, asset_id) != path:
            return "changed"
        after = path.stat()
    except (OSError, ValueError, RuntimeError):
        return "unavailable"
    if (before.st_size, before.st_mtime_ns, before.st_ino) != (after.st_size, after.st_mtime_ns, after.st_ino):
        return "changed"
    with connection:
        saved = connection.execute("""
            INSERT INTO asset_semantic (asset_id, model, vector, fingerprint, file_size, modified_time)
            SELECT asset_id, ?, ?, fingerprint, file_size, modified_time FROM assets
            WHERE asset_id=? AND canonical_path=? AND fingerprint=? AND file_size=? AND modified_time=?
            ON CONFLICT(asset_id) DO UPDATE SET model=excluded.model, vector=excluded.vector, fingerprint=excluded.fingerprint,
                file_size=excluded.file_size, modified_time=excluded.modified_time
        """, (MODEL, vector, asset_id, row["canonical_path"], row["fingerprint"], row["file_size"], row["modified_time"]))
    return "indexed" if saved.rowcount else "changed"


def run_job(connection: sqlite3.Connection, job_id: str, catalog: CatalogPaths) -> dict:
    encoder = cache(Encoder)
    return run_local_image_job(connection, job_id, "semantic", _targets,
                               lambda asset_id, _: _index(connection, asset_id, encoder, catalog))


def vocabulary(connection: sqlite3.Connection) -> dict:
    """Local names for the dialog, independent of the view and facet top-N.
    Use indexed columns and only send distinct labels, never photo rows.
    """
    return {
        "cities": [dict(row) for row in connection.execute("""
            SELECT city_en AS value, MAX(city_zh) AS label_zh FROM asset_locations
            WHERE city_en IS NOT NULL AND city_en != '' GROUP BY city_en
        """)],
        "cameras": [{"value": row[0]} for row in connection.execute(
            "SELECT DISTINCT meta_camera_model FROM assets WHERE meta_camera_model > ''")],
        "lenses": [{"value": row[0]} for row in connection.execute(
            "SELECT DISTINCT meta_lens_model FROM assets WHERE meta_lens_model > ''")],
    }


def _description_conditions(intent: dict) -> tuple[str, list]:
    if not isinstance(intent, dict) or intent.keys() - {"filters", "make", "scene"}:
        raise ValueError("Invalid description filters")
    if not isinstance(intent.get("scene", ""), str):
        raise ValueError("Invalid scene")
    filters = intent.get("filters", {})
    allowed = {"date_from", "date_to", "rating_min", "rating_max", "asset_type", "country", "city", "camera", "lens"}
    if not isinstance(filters, dict) or filters.keys() - allowed:
        raise ValueError("Invalid description filters")
    for key, value in filters.items():
        if key in {"rating_min", "rating_max"}:
            if type(value) is not int or not 0 <= value <= 5:
                raise ValueError("Invalid rating")
        elif not isinstance(value, str) or not value.strip() or len(value) > 512:
            raise ValueError("Invalid description filter")
    if filters.get("asset_type", "raw") != "raw":
        raise ValueError("Invalid description filters")
    condition, values = _facet_clauses({k: v for k, v in filters.items() if k != "asset_type"})
    if filters.get("asset_type") == "raw":
        # In a merged pair the JPEG is the visible, indexed representative.
        condition += f" AND (assets.asset_type='raw' OR {MERGED_RAW_ID_SQL} IS NOT NULL)"
    make = intent.get("make")
    if make is not None and (not isinstance(make, str) or not make.strip() or len(make) > 512):
        raise ValueError("Invalid camera make")
    if make:
        # Same precedence as db.browse.camera_makes. A model can contain the
        # brand even if neither file provides the separate EXIF make.
        condition += """
            AND instr(lower(COALESCE(
                (SELECT NULLIF(TRIM(json_extract(raw.metadata_json, '$.camera_make')), '')
                 FROM assets raw WHERE raw.asset_id=registry.raw_asset_id),
                NULLIF(TRIM(json_extract(assets.metadata_json, '$.camera_make')), ''),
                assets.meta_camera_model
            )), lower(?)) > 0"""
        values.append(make)
    return " " + condition, values


def _within_view(connection: sqlite3.Connection, scope: dict) -> tuple[str, list]:
    """Reuse the gallery predicates, including smart rules and keyword joins.
    A collection is another intersection, even if a filter also names one.
    """
    from .db.browse import _VIEW_JOINS, _uses_anno, _view_where
    from .db.facets import _facet_clauses

    where, params = _view_where(scope.get("status") or "all", scope.get("search"), scope.get("filters"), scope.get("base"))
    if collection := scope.get("collectionId"):
        clause, values = _facet_clauses({
            "in_collection": [collection], "in_collection_descendants": scope.get("includeDescendants", True),
        })
        where += " " + clause
        params.extend(values)
    if anchor := scope.get("similarTo"):
        from .db.visual import SIMILAR_VIEW_MAX, find_similar

        matches = find_similar(connection, anchor, limit=SIMILAR_VIEW_MAX)
        where += " AND assets.asset_id IN (SELECT value FROM json_each(?))"
        params.append(json.dumps([anchor, *(m["asset_id"] for m in matches)]))
    joins = _VIEW_JOINS if _uses_anno(where) else ""
    return f""" AND assets.asset_id IN (
        SELECT assets.asset_id FROM image_lookup_registry AS registry
        JOIN assets ON assets.asset_id=registry.image_asset_id {joins} WHERE {where}
    )""", params


# Remove a leading request, never occurrences of "show", "photo" or "找"
# inside a scene. In "find me on a beach" the pronoun is part of the scene.
_EN_REQUEST = re.compile(
    r"(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?"
    r"(?:show\s+me|find|search\s+for|i(?:['’]d\s+like|\s+want)\s+to\s+see)\s+",
    re.IGNORECASE,
)
_EN_PHOTOS = re.compile(
    r"(?:me\s+)?(?:(?:all|some|a)\s+)?(?:my\s+)?(?:photos?|pictures?|images?)\s+of\s+", re.IGNORECASE,
)
_ZH_REQUEST = re.compile(
    r"(?:(?:能不能|能否|可以)?请?(?:帮我|给我|为我|我想)(?:查找|搜索|搜一下|找一找|找)|"
    r"请?(?:查找|搜一下|找一下|找一找|找(?=一张|几张|图库|相册)))"
    r"(?:一下)?\s*"
)
_ZH_LIBRARY = re.compile(r"^在?(?:我的)?(?:图库|相册)[里中]的?(?:(?:所有|全部)的?)?")
_ZH_PHOTOS = re.compile(r"的(?:照片|相片|图片|图)$")


def _visual_query(scene: str) -> str:
    """Keep the subject within CLIP's token budget without changing the displayed query or filters."""
    text = scene.rstrip("？?！!。 ")
    if match := _EN_REQUEST.match(text):
        photos = _EN_PHOTOS.match(text, match.end())
        subject = text[(photos or match).end():]
    elif match := _ZH_REQUEST.match(text):
        subject = text[match.end():]
        # “找出…的照片” is a common request. A bare “出” may start a
        # description like “出海的船”. Keep quantifiers such as “所有人”.
        if text[:match.end()].endswith("找") and subject.startswith("出") and _ZH_PHOTOS.search(subject):
            subject = subject[1:]
        subject = _ZH_LIBRARY.sub("", subject, count=1)
        subject = re.sub(r"^(?:一张|几张|全部的|所有的)\s*", "", subject)
        subject = _ZH_PHOTOS.sub("", subject).strip()
    else:
        return scene
    return subject if any(char.isalnum() for char in subject) else scene


def search(connection: sqlite3.Connection, query: str, *, scope: dict | None = None) -> list[str]:
    return search_result(connection, query, scope=scope)["ids"]


def search_result(connection: sqlite3.Connection, query: str, *, scope: dict | None = None) -> dict:
    import numpy as np

    if not query.strip() or len(query) > 512:
        raise ValueError("Invalid description")
    allowed = {"strongOnly", "intent", "status", "search", "filters", "base", "collectionId", "includeDescendants", "similarTo"}
    if scope is not None and (not isinstance(scope, dict) or scope.keys() - allowed):
        raise ValueError("Invalid semantic search scope")
    strong_only = (scope or {}).get("strongOnly", False)
    if not isinstance(strong_only, bool):
        raise ValueError("Invalid strongOnly option")
    intent = (scope or {}).get("intent", {})
    condition, values = _description_conditions(intent)
    scene = intent.get("scene", query).strip()
    if len(scene) > 512:
        raise ValueError("Invalid scene")
    if not scene and not condition.strip():
        raise ValueError("Missing description filters")
    view = {k: v for k, v in (scope or {}).items() if k not in ("intent", "strongOnly")}
    if view:
        view_condition, view_values = _within_view(connection, view)
        condition += view_condition
        values.extend(view_values)

    def has_index() -> bool:
        # Only a scoped miss needs to distinguish a library without an
        # index. Keep this on the same cancellable sidecar connection.
        return bool(scope and connection.execute(
            "SELECT 1 " + _SCOPE + " AND s.asset_id IS NOT NULL LIMIT 1", _PARAMS).fetchone())

    if not scene:
        ids = [row[0] for row in connection.execute(
            "SELECT assets.asset_id " + _SCOPE + " AND s.asset_id IS NOT NULL" + condition
            + " ORDER BY assets.meta_capture_time DESC, assets.asset_id LIMIT 100", (*_PARAMS, *values))]
        return {"ids": ids, "hasIndex": bool(ids) or has_index(), "scored": False}

    rows = connection.execute("SELECT assets.asset_id, s.vector " + _SCOPE + " AND s.asset_id IS NOT NULL" + condition,
                              (*_PARAMS, *values))
    try:
        first = rows.fetchmany(512)
        if not first:
            return {"ids": [], "hasIndex": has_index(), "scored": False}
        scored = False
        target = Encoder().text(_visual_query(scene))

        def scores():
            nonlocal scored
            for batch in chain([first], iter(lambda: rows.fetchmany(512), [])):
                valid = [(key, blob) for key, blob in batch if isinstance(blob, bytes) and len(blob) == 1024]
                if not valid:
                    continue
                matrix = np.frombuffer(b"".join(blob for _, blob in valid), dtype="<f2").reshape(-1, 512).astype(np.float32)
                with np.errstate(invalid="ignore"):
                    norms = np.linalg.norm(matrix, axis=1)
                    dots = matrix @ target
                for (key, _), dot, norm in zip(valid, dots, norms, strict=True):
                    if np.isfinite(norm) and norm > 0 and np.isfinite(dot):
                        scored = True
                        similarity = float(dot / norm)
                        if not strong_only or similarity >= _STRONG_COSINE:
                            yield (-similarity, key)

        return {"ids": [key for _, key in heapq.nsmallest(100, scores())], "hasIndex": True, "scored": scored}
    finally:
        rows.close()

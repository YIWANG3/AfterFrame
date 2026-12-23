"""Capture One catalogs, including referenced files and package-managed originals."""
from __future__ import annotations

import os
from pathlib import Path

from .snapshot import Photo, Snapshot, SourceError, Tables, Version, number, original


def database(path: Path) -> Path:
    if path.suffix.lower() == ".cocatalogdb":
        return path
    if path.suffix.lower() != ".cocatalog" or not path.is_dir():
        raise SourceError("schema")
    files = [p for p in path.iterdir() if p.suffix.lower() == ".cocatalogdb" and p.is_file() and not p.is_symlink()]
    named = [p for p in files if p.stem == path.stem]
    if len(named or files) != 1:
        raise SourceError("schema")
    return (named or files)[0]


def _albums(t: Tables, data: Snapshot, images: dict[int, Photo], variants: dict[int, Version], root: int | None) -> None:
    if not (t.has("ZENTITIES", "Z_ENT ZNAME") and t.has("ZCOLLECTION", "Z_PK Z_ENT ZNAME")):
        return
    entities = dict(t.rows("ZENTITIES", "Z_ENT ZNAME"))
    system = "ZLASTIMPORTSCOLLECTION ZLASTCAPTURESCOLLECTION ZTRASHCOLLECTION ZALLIMAGESCOLLECTION"
    rows = [dict(r) for r in t.rows("ZCOLLECTION", "Z_PK Z_ENT ZNAME", "ZPARENT ZUUID ZSMARTCRITERIA " + system)]
    blocked = {r[col] for r in rows for col in system.split() if r.get(col)}
    while children := {r["Z_PK"] for r in rows if r.get("ZPARENT") in blocked} - blocked:
        blocked.update(children)
    allowed = {"AlbumCollection", "ProjectCollection", "VirtualFolderCollection", "GroupCollection"}
    ids = {r["Z_PK"]: str(r.get("ZUUID") or r["Z_PK"]) for r in rows
           if r["Z_PK"] != root and r["Z_PK"] not in blocked and r["ZNAME"] and not r.get("ZSMARTCRITERIA")
           and entities.get(r["Z_ENT"]) in allowed}
    for row in rows:
        if row["Z_PK"] in ids:
            data.albums[ids[row["Z_PK"]]] = (row["ZNAME"], ids.get(row.get("ZPARENT"), ""))
    has_images = t.has("ZIMAGEINCOLLECTION", "ZIMAGE ZCOLLECTION")
    has_variants = t.has("ZVARIANTINCOLLECTION", "ZVARIANT ZCOLLECTION")
    if not (has_images or has_variants):
        return
    for v in variants.values():
        v.albums = []
    if has_images:
        for image, album in t.rows("ZIMAGEINCOLLECTION", "ZIMAGE ZCOLLECTION"):
            if image in images and album in ids:
                members = min(images[image].versions, key=lambda v: (v.rank, v.key)).albums
                if members is not None:
                    members.append(ids[album])
    if has_variants:
        for key, album in t.rows("ZVARIANTINCOLLECTION", "ZVARIANT ZCOLLECTION"):
            if key in variants and album in ids:
                members = variants[key].albums
                if members is not None:
                    members.append(ids[album])


def capture_one(t: Tables, data: Snapshot) -> None:
    root = None
    if t.has("ZDOCUMENTCONTENT", "ZDOCUMENTUUID"):
        doc = next(iter(t.rows("ZDOCUMENTCONTENT", "ZDOCUMENTUUID", "ZROOTCOLLECTION")), None)
        if doc:
            data.identity = str(doc[0] or "")
            root = dict(doc).get("ZROOTCOLLECTION")
    locations = {r["Z_PK"]: dict(r) for r in t.rows("ZPATHLOCATION", "Z_PK ZRELATIVEPATH ZISRELATIVE", "ZMACROOT ZWINROOT")}
    images: dict[int, Photo] = {}
    for row in t.rows("ZIMAGE", "Z_PK ZIMAGEFILENAME ZIMAGELOCATION", "ZIMAGEUUID ZISTRASHED ZISINSIDECATALOG"):
        image = dict(row)
        if image.get("ZISTRASHED"):
            data.discarded += 1
            continue
        loc = locations.get(row["ZIMAGELOCATION"], {})
        folder = loc.get("ZRELATIVEPATH") or ""
        managed = bool(image.get("ZISINSIDECATALOG") or loc.get("ZISRELATIVE"))
        base = str(data.path.parent) if managed else loc.get("ZWINROOT" if os.name == "nt" else "ZMACROOT")
        path = original(base, folder, row["ZIMAGEFILENAME"], managed=managed) if base else None
        if path and not managed and path.is_relative_to(data.path.parent / "Originals"):
            managed = True
        key = str(image.get("ZIMAGEUUID") or f"local:{row['Z_PK']}")
        if key in data.photos:
            raise SourceError("schema")
        images[row["Z_PK"]] = data.photos[key] = Photo(key, path, managed)

    metadata = {}
    if t.has("ZVARIANTMETADATA", "ZLAYER"):
        metadata = {r[0]: dict(r) for r in t.rows("ZVARIANTMETADATA", "ZLAYER", "ZBASIC_RATING ZCOLOR_TAG_INDEX ZCONTENT_KEYWORDS")
                    if r[0] is not None}
    variants: dict[int, Version] = {}
    layers = "ZCOMBINEDSETTINGS ZADJUSTMENTLAYER ZDEFAULTLAYER"
    for row in t.rows("ZVARIANT", "Z_PK ZIMAGE", "ZINDEX ZVARIANTUUID " + layers):
        if row["ZIMAGE"] not in images:
            continue
        variant = dict(row)
        meta = next((metadata[variant[k]] for k in layers.split() if variant.get(k) in metadata), {})
        v = Version(str(variant.get("ZVARIANTUUID") or f"local:{row['Z_PK']}"), int(variant.get("ZINDEX") or 0))
        if "ZBASIC_RATING" in meta:
            v.rating = number(meta["ZBASIC_RATING"], 0, 5)
            v.rating_empty = meta["ZBASIC_RATING"] in (None, "")
        if "ZCOLOR_TAG_INDEX" in meta:
            v.color = str(meta["ZCOLOR_TAG_INDEX"] or 0)
        if "ZCONTENT_KEYWORDS" in meta:
            values = (meta["ZCONTENT_KEYWORDS"] or "").split(",")
            v.tags = [key.replace("|", "/") for word in values if (key := word.partition("||")[0].strip())]
        images[row["ZIMAGE"]].versions.append(v)
        variants[row["Z_PK"]] = v
    for photo in images.values():
        if not photo.versions:
            photo.versions.append(Version(photo.key, 0))
    _albums(t, data, images, variants, root)

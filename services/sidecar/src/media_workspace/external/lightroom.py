"""Lightroom Classic catalog adapter. One file can have many virtual copies."""
from __future__ import annotations

from .snapshot import Photo, Snapshot, SourceError, Tables, Version, number, original


def _keywords(t: Tables, images: dict[int, Version]) -> None:
    if not (t.has("AgLibraryKeyword", "id_local name") and t.has("AgLibraryKeywordImage", "image tag")):
        return
    for version in images.values():
        version.tags = []
    nodes = {r["id_local"]: (r["name"], dict(r).get("parent")) for r in t.rows("AgLibraryKeyword", "id_local name", "parent")}
    for image, key in t.rows("AgLibraryKeywordImage", "image tag"):
        if image not in images:
            continue
        words: list[str] = []
        seen: set[int] = set()
        while key in nodes and key not in seen:
            seen.add(key)
            name, key = nodes[key]
            if name:
                words.append(name)
        tags = images[image].tags
        if words and tags is not None:
            tags.append("/".join(reversed(words)))


def _albums(t: Tables, data: Snapshot, images: dict[int, Version]) -> None:
    if not (t.has("AgLibraryCollection", "id_local name creationId") and t.has("AgLibraryCollectionImage", "image collection")):
        return
    for version in images.values():
        version.albums = []
    for row in t.rows("AgLibraryCollection", "id_local name creationId", "parent systemOnly id_global"):
        meta = dict(row)
        if meta.get("systemOnly") not in (None, "", 0, "0") or not row["name"]:
            continue
        if row["creationId"] not in ("com.adobe.ag.library.group", "com.adobe.ag.library.collection"):
            continue
        data.albums[str(row["id_local"])] = (row["name"], str(meta.get("parent") or ""))
    for image, album in t.rows("AgLibraryCollectionImage", "image collection"):
        if image in images and str(album) in data.albums:
            albums = images[image].albums
            if albums is not None:
                albums.append(str(album))


def lightroom(t: Tables, data: Snapshot) -> None:
    roots = dict(t.rows("AgLibraryRootFolder", "id_local absolutePath"))
    folders = {key: (roots.get(root), sub or "") for key, root, sub in t.rows("AgLibraryFolder", "id_local rootFolder pathFromRoot")}
    files: dict[int, Photo] = {}
    for row in t.rows("AgLibraryFile", "id_local folder baseName extension", "id_global"):
        key = str(dict(row).get("id_global") or f"local:{row['id_local']}")
        root, folder = folders.get(row["folder"], (None, ""))
        name = f"{row['baseName']}.{row['extension']}"
        files[row["id_local"]] = Photo(key, original(root, folder, name) if root else None)

    images: dict[int, Version] = {}
    for row in t.rows("Adobe_images", "id_local rootFile", "id_global masterImage copyName rating pick colorLabels"):
        photo = files.get(row["rootFile"])
        if not photo:
            raise SourceError("schema")
        meta = dict(row)
        version = Version(
            str(meta.get("id_global") or f"local:{row['id_local']}"),
            int(meta.get("masterImage") not in (None, 0, row["id_local"])),
            meta.get("copyName") or "",
            number(row["rating"], 0, 5) if "rating" in meta else None,
            number(row["pick"], -1, 1) if "pick" in meta else None,
            meta.get("colorLabels"),
            rating_empty="rating" in meta and row["rating"] in (None, ""),
            flag_empty="pick" in meta and row["pick"] in (None, ""),
        )
        images[row["id_local"]] = version
        photo.versions.append(version)
        if data.photos.setdefault(photo.key, photo) is not photo:
            raise SourceError("schema")
    _keywords(t, images)
    _albums(t, data, images)

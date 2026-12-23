"""Copy managed originals to an explicit destination with no overwrite."""
from __future__ import annotations

import hashlib
import os
import shutil
from pathlib import Path

from .snapshot import Snapshot, SourceError


def digest(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def copy_original(data: Snapshot, key: str, source: Path, folder: str, catalog: Path) -> tuple[Path, str]:
    try:
        destination = Path(folder).resolve(strict=True)
        if (not destination.is_dir() or destination.is_relative_to(data.path.parent / "Originals") or destination.is_relative_to(catalog)
                or any(p.suffix.lower() in (".afcatalog", ".cocatalog") for p in [destination, *destination.parents])):
            raise SourceError("copy")
        if not source.is_relative_to(data.path.parent / "Originals") or source.resolve() != source:
            raise SourceError("copy")
        identifier = (data.identity or str(data.path)) + "/" + key
        prefix = hashlib.sha256(identifier.encode()).hexdigest()[:16]
        path = destination / (prefix + "-" + source.name)
        checksum = digest(source)
        if path.exists() or path.is_symlink():
            # A retry after interruption may find its own completed copy.
            if path.is_symlink() or not path.is_file() or path.samefile(source) or digest(path) != checksum:
                raise SourceError("copy")
            return path, checksum
        if shutil.disk_usage(destination).free < source.stat().st_size:
            raise SourceError("copy")
        # Exclusive creation also works on exFAT and shares without hard
        # links. Never remove a pre-existing file, even on a failed copy.
        created = None
        try:
            with source.open("rb") as src, path.open("xb") as out:
                created = os.fstat(out.fileno())
                shutil.copyfileobj(src, out, length=1024 * 1024)
            if digest(path) != checksum or destination.resolve() != destination:
                raise SourceError("copy")
        except (OSError, SourceError):
            if created and created.st_ino and os.path.samestat(created, path.lstat()):
                path.unlink()
            raise
        return path, checksum
    except OSError as exc:
        raise SourceError("copy") from exc

"""Whose version an AI repaint is (list_repaint_history, repair_resource_sets):
by the job that made it before anything a file's name or its stack says."""
from __future__ import annotations

import tempfile
import unittest
from hashlib import sha1
from pathlib import Path

from media_workspace.db import (
    attach_asset_to_resource_set,
    connect,
    create_job,
    delete_image_asset_from_catalog,
    get_resource_set_for_asset,
    init_db,
    list_repaint_history,
    relink_asset,
    repair_resource_sets,
    upsert_image_asset,
)
from media_workspace.db.maintenance import fold_copies
from media_workspace.metadata import quick_fingerprint, stable_asset_id
from media_workspace.models import ImageCandidate


class RepaintHistoryCase(unittest.TestCase):
    """A library as registering a file leaves it (derived.py), without its previews."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.root = Path(temp_dir.name).resolve()
        self.connection = connect(self.root / "catalog.sqlite")
        self.addCleanup(self.connection.close)
        init_db(self.connection)
        self.at: dict[str, str] = {}  # each photo's id → its file, from the root

    def photo(self, name: str, picture: str | None = None, *, raw: bool = False) -> str:
        """The file at `name`, in the library: `picture` is what it is of."""
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(picture or name)
        fingerprint = quick_fingerprint(path)
        given = dict.fromkeys(ImageCandidate.__dataclass_fields__)
        asset_id = upsert_image_asset(self.connection, ImageCandidate(**{
            **given, "asset_id": stable_asset_id("image", fingerprint, str(path)), "path": path, "stem": path.stem,
            "normalized_stem": path.stem, "stem_key": path.stem, "extension": path.suffix, "fingerprint": fingerprint,
            "file_size": path.stat().st_size, "modified_time": "2026-12-23T08:00:00",
        }))
        if raw:
            self.connection.execute("UPDATE assets SET asset_type = 'raw' WHERE asset_id = ?", (asset_id,))
        # The library has the time of each to the second: in the order they came here.
        self.connection.execute("UPDATE assets SET created_at = datetime('2026-12-23', ? || ' seconds') WHERE asset_id = ?", (len(self.at), asset_id))
        self.connection.commit()
        self.at[asset_id] = name
        return asset_id

    def repaint(self, of: str, *, older: bool = False) -> str:
        """An AI repaint of the photo at `of`, its file beside that. `older`: by a
        version of the app whose jobs have the photo's path and not its id."""
        origin = self.connection.execute(
            "SELECT a.asset_id, a.asset_type FROM asset_files f JOIN assets a ON a.asset_id = f.asset_id WHERE f.path = ?", (str(self.root / of),)
        ).fetchone()
        name = str(Path(of).with_name(f"{Path(of).stem}_ai-repaint_{sha1(f'{of}{len(self.at)}'.encode()).hexdigest()[:8]}.png"))
        asset_id = self.photo(name)
        attach_asset_to_resource_set(
            self.connection, asset_id, version_kind="ai_repaint", origin_asset_id=None if origin["asset_type"] == "raw" else origin["asset_id"],
        )
        asked = {} if older else {"origin_asset_id": origin["asset_id"]}
        create_job(
            self.connection, "ai_repaint", {"origin_path": str(self.root / of), **asked}, status="succeeded",
            result={"asset_id": asset_id, "output_path": str(self.root / name)},
        )
        return asset_id

    def remove(self, asset_id: str) -> None:
        delete_image_asset_from_catalog(self.connection, self.root, asset_id)

    def move(self, asset_id: str, name: str) -> None:
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        (self.root / self.at[asset_id]).rename(path)
        relink_asset(self.connection, asset_id, path)
        self.at[asset_id] = name

    def opened_again(self) -> None:
        """What the app does each time it opens a library."""
        repair_resource_sets(self.connection)

    def listed(self, name: str) -> dict[str, str | None]:
        """The repaints the AI panel is given for the photo at `name`, and what each is said to be made of."""
        return {entry["asset_id"]: entry["parent_asset_id"] for entry in list_repaint_history(self.connection, str(self.root / name))}

    def versions_of(self, name: str) -> list[str]:
        """Those the panel then lists as versions of the photo (versionRows.js, repaintsOfThis)."""
        listed = self.listed(name)
        ids = {asset_id for asset_id, at in self.at.items() if at == name}
        while made := {asset_id for asset_id, of in listed.items() if of is None or of in ids} - ids:
            ids |= made
        return [asset_id for asset_id in listed if asset_id in ids]


class WhoseRepaintTest(RepaintHistoryCase):
    def test_a_raws_repaint_is_no_version_of_another_photo_of_its_name(self) -> None:
        # Camera numbers come again. Nor of the JPG beside the RAW.
        for older in (False, True):
            with self.subTest(older=older):
                year = "2026" if older else "2025"
                other, raw = self.photo(f"{year}/a/IMG_7.jpg"), self.photo(f"{year}/b/IMG_7.dng", raw=True)
                beside = self.photo(f"{year}/b/IMG_7.jpg", "the JPG of it")
                made = self.repaint(f"{year}/b/IMG_7.dng", older=older)
                self.opened_again()
                self.assertEqual(self.versions_of(f"{year}/b/IMG_7.dng"), [made])
                self.assertEqual(self.listed(f"{year}/b/IMG_7.dng"), {made: raw})
                self.assertEqual([self.versions_of(self.at[photo]) for photo in (other, beside)], [[], []])

    def test_nor_where_an_older_version_of_the_app_has_put_it_with_that_one(self) -> None:
        other, raw = self.photo("2019/IMG_7.jpg"), self.photo("2026/IMG_7.dng", raw=True)
        made = self.repaint("2026/IMG_7.dng", older=True)
        self.connection.execute("DELETE FROM resource_set_items WHERE asset_id = ?", (made,))
        attach_asset_to_resource_set(self.connection, made, origin_asset_id=other, version_kind="ai_repaint")
        self.assertEqual(self.listed("2019/IMG_7.jpg"), {made: raw})
        self.assertEqual((self.versions_of("2019/IMG_7.jpg"), self.versions_of("2026/IMG_7.dng")), ([], [made]))

    def test_the_repaint_of_a_saved_copy_stays_the_copys_once_that_has_left_the_library(self) -> None:
        photo, copy = self.photo("abbey.jpg"), self.photo("abbey-post.jpg")
        attach_asset_to_resource_set(self.connection, copy, origin_asset_id=photo)
        own, of_copy = self.repaint("abbey.jpg"), self.repaint("abbey-post.jpg")
        again = self.repaint(self.at[of_copy])
        self.assertEqual(self.versions_of("abbey.jpg"), [own])
        self.remove(copy)
        self.assertEqual(self.listed("abbey.jpg"), {again: of_copy, of_copy: copy, own: photo})
        self.assertEqual(self.versions_of("abbey.jpg"), [own])

    def test_a_job_of_an_older_version_of_the_app_does_not_know_a_photo_that_left(self) -> None:
        # Nor whether that was a copy or a repaint: it is listed, with the photo it is kept with.
        photo, copy = self.photo("abbey.jpg"), self.photo("abbey-post.jpg")
        attach_asset_to_resource_set(self.connection, copy, origin_asset_id=photo)
        of_copy = self.repaint("abbey-post.jpg", older=True)
        self.remove(copy)
        self.assertEqual(self.listed("abbey.jpg"), {of_copy: None})

    def test_what_was_made_of_a_repaint_that_is_gone_is_the_photos(self) -> None:
        for older in (False, True):
            with self.subTest(older=older):
                photo = self.photo(f"{older}.jpg")
                first = self.repaint(f"{older}.jpg", older=older)
                second = self.repaint(self.at[first])
                third = self.repaint(self.at[second])
                self.remove(first)
                self.remove(second)
                self.assertEqual(self.listed(f"{older}.jpg"), {third: photo})

    def test_nor_is_it_lost_where_the_job_of_that_one_does_not_know_the_photo_any_more(self) -> None:
        photo = self.photo("inbox/shot.jpg")
        first = self.repaint("inbox/shot.jpg", older=True)
        second = self.repaint(self.at[first])
        self.move(photo, "trip/shot.jpg")
        self.remove(first)
        for _ in range(2):
            self.assertEqual(self.listed("trip/shot.jpg"), {second: None})
            self.assertEqual(self.versions_of("trip/shot.jpg"), [second])
            self.opened_again()  # and is not taken out of the photo's stack for being in another folder

    def test_a_renamed_photo_keeps_its_repaints_and_the_one_in_its_place_has_none(self) -> None:
        for older in (False, True):
            with self.subTest(older=older):
                photo = self.photo(f"inbox/{older}.jpg")
                made = self.repaint(f"inbox/{older}.jpg", older=older)
                self.move(photo, f"trip/{older}-1.jpg")
                self.photo(f"inbox/{older}.jpg", "the next card's")
                self.opened_again()
                self.assertEqual(self.listed(f"trip/{older}-1.jpg"), {made: photo})
                self.assertEqual(self.listed(f"inbox/{older}.jpg"), {})

    def test_a_photo_removed_and_added_again_has_its_repaints(self) -> None:
        # One alone goes into the photo's stack as the library is opened, two have a stack of
        # their own by then. An id is made of the content too: written over, it is another.
        for older in (False, True):
            for picture in (None, "written over"):
                for count in (1, 2):
                    with self.subTest(older=older, picture=picture, count=count):
                        name = f"{older}{picture}{count}.jpg"
                        self.photo(f"elsewhere/{name}")  # and there is an older one of its name
                        photo = self.photo(name)
                        made = [self.repaint(name, older=older) for _ in range(count)]
                        self.remove(photo)
                        back = self.photo(name, picture)
                        attach_asset_to_resource_set(self.connection, back)
                        self.assertEqual(back == photo, picture is None)
                        self.opened_again()
                        self.assertEqual(self.listed(name), dict.fromkeys(reversed(made), back))
                        self.assertEqual(self.listed(f"elsewhere/{name}"), {})

    def test_and_what_was_made_of_those(self) -> None:
        photo = self.photo("shot.jpg")
        first = self.repaint("shot.jpg")
        second = self.repaint(self.at[first])
        third = self.repaint(self.at[second])
        self.remove(photo)
        back = self.photo("shot.jpg", "written over")
        attach_asset_to_resource_set(self.connection, back)
        self.opened_again()
        self.assertEqual(self.listed("shot.jpg"), {third: second, second: first, first: back})
        # Of a RAW, what was asked for of the RAW itself.
        raw = self.photo("raw.dng", raw=True)
        of_raw = self.repaint("raw.dng")
        self.repaint(self.at[of_raw])
        self.assertEqual(self.listed("raw.dng"), {of_raw: raw})

    def test_the_repaint_of_a_photo_that_has_left_is_nobodys_elses(self) -> None:
        for older in (False, True):
            with self.subTest(older=older):
                other, photo = self.photo(f"2019/{older}.jpg"), self.photo(f"2026/{older}.jpg")
                made = self.repaint(f"2026/{older}.jpg", older=older)
                self.remove(photo)
                self.opened_again()
                self.assertEqual(self.listed(self.at[other]), {})
                self.assertEqual(get_resource_set_for_asset(self.connection, made)["role"], "primary")

    def test_a_photo_that_took_its_copys_place_has_what_was_made_of_either(self) -> None:
        photo = self.photo("card/shot.jpg", "the picture")
        made = self.repaint("card/shot.jpg")
        copy = self.photo("disk/shot.jpg", "the picture")
        of_copy = [self.repaint("disk/shot.jpg") for _ in range(2)]
        # While its repaints hang on the copy it is not folded away.
        (self.root / "card/shot.jpg").unlink()
        self.assertEqual(fold_copies(self.connection, self.root, [photo]), [])
        # Removed and added again, it has a stack to itself.
        self.remove(copy)
        self.assertEqual(self.photo("disk/shot.jpg", "the picture"), copy)
        attach_asset_to_resource_set(self.connection, copy)
        self.assertEqual(fold_copies(self.connection, self.root, [photo]), [photo])
        self.assertEqual(self.listed("disk/shot.jpg"), {**dict.fromkeys(reversed(of_copy), photo), made: photo})

    def test_a_library_made_anew_of_the_folder_goes_by_the_names(self) -> None:
        names = ["mole.jpg", "mole_version.png", "mole_ai-repaint_11111111.png", "mole_version_ai-repaint_0a62ceb6.png"]
        photo, version, made, of_version = map(self.photo, names)
        self.opened_again()
        self.assertEqual(self.listed("mole.jpg"), {of_version: version, made: photo})
        self.assertEqual((self.versions_of("mole.jpg"), self.versions_of("mole_version.png")), ([made], [of_version]))

    def test_the_jobs_are_read_once_however_many_repaints_there_are(self) -> None:
        # A list of versions waits for it, and nothing leads to a job by its repaint.
        self.photo("shot.jpg")
        made = [self.repaint("shot.jpg") for _ in range(5)]
        read: list[str] = []
        self.connection.set_trace_callback(read.append)
        self.assertEqual(len(self.listed("shot.jpg")), len(made))
        self.assertEqual(sum("FROM jobs" in statement for statement in read), 1)


class RepaintStackTest(RepaintHistoryCase):
    """The stack a lone repaint is put in as the library is opened: the Inspector's versions are its."""

    def test_it_is_the_photos_the_job_names(self) -> None:
        self.photo("2019/IMG_7.jpg")
        photo, raw = self.photo("2026/IMG_7.jpg"), self.photo("2026/IMG_8.dng", raw=True)
        self.photo("2019/IMG_8.jpg")
        made, of_raw = self.repaint("2026/IMG_7.jpg"), self.repaint("2026/IMG_8.dng")
        again = self.repaint(self.at[made])
        for asset_id in (made, again):
            self.connection.execute("DELETE FROM resource_set_items WHERE asset_id = ?", (asset_id,))
        self.opened_again()
        placed = {asset_id: get_resource_set_for_asset(self.connection, asset_id) for asset_id in (photo, made, again, of_raw)}
        self.assertEqual({placed[asset_id]["primary_asset_id"] for asset_id in (photo, made, again)}, {photo})
        self.assertEqual(
            [(placed[asset_id]["parent_asset_id"], placed[asset_id]["version_kind"]) for asset_id in (made, again)], [(photo, "ai_repaint"), (made, "ai_repaint")]
        )
        # A RAW is in none: its repaint heads one of its own.
        self.assertEqual((placed[of_raw]["role"], placed[of_raw]["parent_asset_id"]), ("primary", None))
        self.assertEqual(self.listed("2026/IMG_8.dng"), {of_raw: raw})


if __name__ == "__main__":
    unittest.main()

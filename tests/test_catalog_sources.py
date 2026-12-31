"""Small, purpose-built databases. Never open an installed application's catalog."""
from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from PIL import Image

from media_workspace.catalog import ensure_catalog
from media_workspace.db.assets import originals_outside_roots, set_asset_flag, set_asset_rating
from media_workspace.db.core import connect, init_db
from media_workspace.db.tags import add_asset_tag
from media_workspace.external.reader import read
from media_workspace.external.sync import command, run


class SourceTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.catalog = ensure_catalog(self.root / "Dest.afcatalog")
        self.db = connect(self.catalog.db_path)
        self.addCleanup(self.db.close)
        init_db(self.db)
        self.src = self.root / "Demo.lrcat"
        for name in ("a", "b", "other"):
            Image.new("RGB", (16, 12), (ord(name[0]), 0, 0)).save(self.root / f"{name}.jpg")
        self.sql("""
            CREATE TABLE AgLibraryRootFolder(id_local, absolutePath);
            CREATE TABLE AgLibraryFolder(id_local, rootFolder, pathFromRoot);
            INSERT INTO AgLibraryFolder VALUES(1,1,'');
            CREATE TABLE AgLibraryFile(id_local,id_global,folder,baseName,extension);
            INSERT INTO AgLibraryFile VALUES(1,'A',1,'a','jpg');
            CREATE TABLE Adobe_images(id_local,id_global,rootFile,masterImage,copyName,rating,pick,colorLabels);
            INSERT INTO Adobe_images VALUES(2,'v2',1,1,'Alt',5,-1,'Red'),(1,'v1',1,NULL,NULL,2,1,'Green');
            CREATE TABLE AgLibraryCollection(id_local,name,creationId,parent,systemOnly);
            INSERT INTO AgLibraryCollection VALUES (1,'Travel','com.adobe.ag.library.group',0,0),
                (2,'Print','com.adobe.ag.library.collection',1,0),(3,'Smart','smart',0,0);
            CREATE TABLE AgLibraryCollectionImage(image,collection);
            INSERT INTO AgLibraryCollectionImage VALUES(2,2),(1,3);
            CREATE TABLE AgLibraryKeyword(id_local,name,parent);
            INSERT INTO AgLibraryKeyword VALUES(1,'Place',0),(2,'Japan',1);
            CREATE TABLE AgLibraryKeywordImage(image,tag);
            INSERT INTO AgLibraryKeywordImage VALUES(1,2);
        """)
        with closing(sqlite3.connect(self.src)) as db:
            db.execute("INSERT INTO AgLibraryRootFolder VALUES(1,?)", (str(self.root),))
            db.commit()

    def sql(self, text):
        with closing(sqlite3.connect(self.src / "catalog.sqlite3" if self.src.is_dir() else self.src)) as db:
            db.executescript(text)
            db.commit()

    def preview(self):
        return run(self.db, self.catalog, {"action": "preview", "path": str(self.src)})

    def apply(self, **options):
        return run(self.db, self.catalog, {**self.preview(), "action": "apply", **options})["stats"]

    def rows(self, query):
        return [tuple(row) for row in self.db.execute(query)]

    def test_virtual_copy_membership_and_idempotence(self):
        original = self.src.read_bytes()
        stats = self.preview()["stats"]
        self.assertEqual((stats["photos"], stats["versions"], stats["albums"]), (1, 2, 2))
        self.assertEqual(self.rows("SELECT * FROM assets"), [])
        self.assertEqual(self.apply()["added"], 1)
        self.assertEqual(self.apply()["added"], 0)
        self.assertEqual(self.rows("SELECT app_rating,app_flag FROM assets"), [(2, 1)])
        self.assertEqual(self.rows("SELECT tag FROM asset_tags"), [("Place/Japan",)])
        self.assertEqual(self.rows("SELECT name FROM collections JOIN collection_items USING(collection_id)"), [("Print",)])
        self.assertEqual(self.rows("SELECT COUNT(*) FROM collections"), [(3,)])
        record = json.loads(self.rows("SELECT data_json FROM catalog_source_items")[0][0])
        self.assertEqual(record["versions"][1]["color"], "Red")
        self.assertEqual(self.src.read_bytes(), original)
        self.assertEqual(self.rows("SELECT path FROM catalog_roots"), [])

    def test_clear_conflict_and_manual_edits(self):
        self.apply()
        self.sql("UPDATE Adobe_images SET rating=NULL,pick=0 WHERE id_local=1")
        self.assertEqual(self.apply()["changed"], 1)
        self.assertEqual(self.rows("SELECT app_rating,app_flag FROM assets"), [(0, 0)])
        asset = self.rows("SELECT asset_id FROM assets")[0][0]
        set_asset_rating(self.db, [asset], 0)
        set_asset_flag(self.db, [asset], "reject")
        add_asset_tag(self.db, asset, "Place/Japan")
        self.db.execute("UPDATE collection_items SET catalog_source=NULL")
        self.db.commit()
        self.sql("""UPDATE Adobe_images SET rating=4,pick=1 WHERE id_local=1;
                    UPDATE AgLibraryCollection SET name='Book' WHERE id_local=2;
                    DELETE FROM AgLibraryKeywordImage; DELETE FROM AgLibraryCollectionImage""")
        self.assertEqual(self.apply()["conflicts"], 1)
        self.assertEqual(self.rows("SELECT app_rating,app_flag FROM assets"), [(0, -1)])
        self.assertEqual(self.rows("SELECT tag,source FROM asset_tags"), [("Place/Japan", "user")])
        self.assertEqual(self.rows("SELECT name FROM collections JOIN collection_items USING(collection_id)"), [("Book",)])

    def test_removed_members_and_offline_original_kept(self):
        self.apply()
        self.sql("DELETE FROM AgLibraryKeywordImage; DELETE FROM AgLibraryCollectionImage;")
        self.apply()
        self.assertFalse(self.rows("SELECT * FROM asset_tags"))
        self.assertFalse(self.rows("SELECT * FROM collection_items"))
        (self.root / "a.jpg").rename(self.root / "new.jpg")
        self.assertEqual(self.apply()["offline"], 1)
        self.sql("UPDATE AgLibraryFile SET baseName='new'")
        self.assertEqual(self.apply()["added"], 0)
        self.assertEqual(self.rows("SELECT canonical_path FROM assets"), [(str(self.root / "new.jpg"),)])
        self.sql("DELETE FROM Adobe_images")
        self.apply()
        self.assertEqual(self.rows("SELECT count(*) FROM assets"), [(1,)])

    def test_locked_changed_wrong_identity_unknown_schema(self):
        plan = {**self.preview(), "action": "apply"}
        marker = Path(str(self.src) + ".lock")
        marker.touch()
        self.assertEqual(command(self.db, self.catalog, plan), {"error": "busy"})
        marker.unlink()
        self.sql("UPDATE Adobe_images SET rating=3")
        self.assertEqual(command(self.db, self.catalog, plan), {"error": "changed"})
        self.apply()
        self.sql("UPDATE AgLibraryFile SET id_global='other'")
        request = {"action": "preview", "path": str(self.src)}
        self.assertEqual(command(self.db, self.catalog, request), {"error": "identity"})
        self.sql("DROP TABLE Adobe_images")
        self.assertEqual(command(self.db, self.catalog, request), {"error": "schema"})

    def test_unlink_preserves_and_once_reuses(self):
        self.apply()
        sid = run(self.db, self.catalog, {"action": "list"})["sources"][0]["id"]
        self.assertFalse(run(self.db, self.catalog, {"action": "unlink", "id": sid})["sources"])
        self.assertEqual(self.apply(linked=False)["added"], 0)
        self.assertEqual(self.rows("SELECT COUNT(*) FROM collections"), [(3,)])
        self.assertFalse(run(self.db, self.catalog, {"action": "list"})["sources"])

    def test_the_app_may_show_the_one_file_and_not_its_folder(self):
        self.apply()
        one = [str(self.root / "a.jpg")]
        self.assertEqual(originals_outside_roots(self.db), one)
        self.assertEqual(self.rows("SELECT path FROM catalog_roots"), [])
        # Unlinked, the photo stays in the library, and is shown as before.
        sid = run(self.db, self.catalog, {"action": "list"})["sources"][0]["id"]
        run(self.db, self.catalog, {"action": "unlink", "id": sid})
        self.assertEqual(originals_outside_roots(self.db), one)

    def test_optional_columns(self):
        self.sql("ALTER TABLE Adobe_images DROP COLUMN rating; DROP TABLE AgLibraryKeywordImage")
        version = read(self.src).photos["A"].versions[0]
        self.assertIsNone(version.rating)
        self.assertIsNone(version.tags)

    def test_501_exact_paths(self):
        with closing(sqlite3.connect(self.src)) as src:
            for n in range(2, 502):
                file = self.root / f"pic-{n}.jpg"
                file.write_bytes((self.root / "a.jpg").read_bytes())
                src.execute("INSERT INTO AgLibraryFile VALUES(?,?,1,?,'jpg')", (n, str(n), file.stem))
                src.execute("INSERT INTO Adobe_images VALUES(?,?,?,NULL,NULL,NULL,NULL,NULL)", (n + 1, f"v{n+1}", n))
            src.commit()
        self.assertEqual(self.apply()["added"], 501)
        self.assertEqual(self.rows("SELECT COUNT(*) FROM assets"), [(501,)])
        self.assertEqual(self.rows("SELECT COUNT(*) FROM catalog_roots"), [(0,)])
        self.assertFalse(self.rows("SELECT 1 FROM asset_files WHERE path LIKE '%/other.jpg'"))
        self.assertEqual(self.apply()["added"], 0)

    def test_user_removal_survives_source_rename(self):
        from media_workspace.db.maintenance import delete_image_asset_from_catalog

        self.apply()
        asset = self.rows("SELECT asset_id FROM assets")[0][0]
        delete_image_asset_from_catalog(self.db, self.catalog.root, asset)
        self.sql("UPDATE AgLibraryFile SET baseName='b'")
        self.assertEqual(self.apply()["skipped"], 1)
        self.assertFalse(self.rows("SELECT asset_id FROM assets"))

    def capture_one(self):
        package = self.root / "Trip.cocatalog"
        originals = package / "Originals"
        originals.mkdir(parents=True)
        (originals / "b.jpg").write_bytes((self.root / "b.jpg").read_bytes())
        self.src = package / "Trip.cocatalogdb"
        self.sql("""
            CREATE TABLE ZDOCUMENTCONTENT(ZDOCUMENTUUID,ZROOTCOLLECTION);
            INSERT INTO ZDOCUMENTCONTENT VALUES('doc',99);
            CREATE TABLE ZPATHLOCATION(Z_PK,ZMACROOT,ZWINROOT,ZISRELATIVE,ZRELATIVEPATH);
            INSERT INTO ZPATHLOCATION VALUES(2,NULL,NULL,1,'./Originals');
            CREATE TABLE ZIMAGE(Z_PK,ZIMAGEUUID,ZIMAGELOCATION,ZIMAGEFILENAME,ZISTRASHED,ZISINSIDECATALOG);
            INSERT INTO ZIMAGE VALUES(1,'a',1,'a.jpg',0,0),(2,'b',2,'b.jpg',0,1),(3,'c',1,'other.jpg',1,0);
            CREATE TABLE ZVARIANT(Z_PK,ZIMAGE,ZINDEX,ZVARIANTUUID,ZCOMBINEDSETTINGS,ZDEFAULTLAYER);
            INSERT INTO ZVARIANT VALUES(1,1,127,'v1',11,21),(2,1,255,'v2',12,22),(3,2,127,'v3',NULL,23);
            CREATE TABLE ZVARIANTMETADATA(ZLAYER,ZBASIC_RATING,ZCOLOR_TAG_INDEX,ZCONTENT_KEYWORDS);
            INSERT INTO ZVARIANTMETADATA VALUES(11,1,2,'Nature||0,Nature|Water||1'),(12,5,4,''),(21,3,0,''),(23,4,3,'');
            CREATE TABLE ZENTITIES(Z_ENT,ZNAME);
            INSERT INTO ZENTITIES VALUES(7,'AlbumCollection'),(8,'ProjectCollection');
            CREATE TABLE ZCOLLECTION(Z_PK,ZNAME,Z_ENT,ZUUID,ZPARENT,ZTRASHCOLLECTION);
            INSERT INTO ZCOLLECTION VALUES(99,'Root',8,'root',NULL,4),(1,'Travel',8,'proj',99,NULL),
                (2,'Selects',7,'album',1,NULL),(4,'Trash',7,'trash',99,NULL);
            CREATE TABLE ZIMAGEINCOLLECTION(ZIMAGE,ZCOLLECTION);
            INSERT INTO ZIMAGEINCOLLECTION VALUES(2,2);
            CREATE TABLE ZVARIANTINCOLLECTION(ZVARIANT,ZCOLLECTION);
            INSERT INTO ZVARIANTINCOLLECTION VALUES(2,2);
        """)
        with closing(sqlite3.connect(self.src)) as db:
            db.execute("INSERT INTO ZPATHLOCATION VALUES(1,?,?,0,'')", (str(self.root), str(self.root)))
            db.commit()
        return originals / "b.jpg"

    def test_capture_one_copy_skip_reuse_variants_and_metadata(self):
        original = self.capture_one()
        baseline = (self.src.read_bytes(), original.read_bytes())
        data = read(self.src.parent)
        self.assertEqual(data.identity, "doc")
        self.assertEqual(len(data.photos), 2)
        self.assertEqual(data.photos["a"].versions[1].albums, ["album"])
        self.assertEqual(data.photos["a"].versions[0].color, "2")
        self.assertEqual(self.apply()["skipped"], 2)
        self.assertEqual(self.rows("SELECT app_rating FROM assets"), [(1,)])
        self.assertEqual(self.rows("SELECT tag FROM asset_tags ORDER BY tag"), [("Nature",), ("Nature/Water",)])
        self.assertEqual(self.rows("SELECT name FROM collections JOIN collection_items USING(collection_id)"), [("Selects",)])
        dest = self.root / "copies"
        dest.mkdir()
        self.assertEqual(self.apply(destination=str(dest))["added"], 1)
        self.assertEqual((self.src.read_bytes(), original.read_bytes()), baseline)
        self.assertEqual(self.rows("SELECT COUNT(*) FROM collection_items"), [(2,)])
        self.assertEqual(self.rows("SELECT app_rating FROM assets ORDER BY app_rating"), [(1,), (4,)])
        self.assertNotIn((str(original),), self.rows("SELECT canonical_path FROM assets"))
        self.sql("UPDATE ZVARIANTMETADATA SET ZBASIC_RATING=0 WHERE ZLAYER=23; DELETE FROM ZVARIANTINCOLLECTION;")
        self.assertEqual(self.apply()["managed"], 0)
        self.assertEqual(self.rows("SELECT app_rating FROM assets ORDER BY app_rating"), [(0,), (1,)])
        self.assertEqual(self.rows("SELECT COUNT(*) FROM collection_items"), [(1,)])
        self.assertEqual([p.read_bytes() for p in dest.iterdir()], [original.read_bytes()])
        self.sql("DROP TABLE ZVARIANTMETADATA")
        self.apply()
        self.assertEqual(self.rows("SELECT app_rating FROM assets ORDER BY app_rating"), [(0,), (1,)])

    def test_capture_one_rejects_internal_destination_and_traversal(self):
        original = self.capture_one()
        request = {**self.preview(), "action": "apply", "destination": str(original.parent)}
        self.assertEqual(command(self.db, self.catalog, request), {"error": "copy"})
        self.sql("UPDATE ZPATHLOCATION SET ZRELATIVEPATH='../' WHERE Z_PK=2")
        self.assertIsNone(read(self.src).photos["b"].path)
        self.assertEqual(self.preview()["stats"]["offline"], 1)

    def trackcrate(self):
        """A package as TrackCrate writes it, beside its music folder: one song there, one gone, and a cover."""
        songs = self.root / "BGM"
        songs.mkdir()
        fixture = Path(__file__).resolve().parents[1] / "apps/desktop/e2e/fixtures/formats/tone.opus"
        song = songs / "夜 Night [ABC].opus"
        song.write_bytes(fixture.read_bytes())
        self.src = self.root / "Songs.tccatalog"
        self.src.mkdir()
        self.sql("""
            CREATE TABLE tc_info(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            INSERT INTO tc_info VALUES('format_version','1'),('catalog_uuid','songs-uuid'),('music_folder','BGM');
            CREATE TABLE assets(asset_id TEXT PRIMARY KEY, asset_type TEXT, canonical_path TEXT, metadata_json TEXT);
            CREATE TABLE asset_tags(asset_id TEXT, tag TEXT, source TEXT);
            INSERT INTO asset_tags VALUES('audio_song','Ambient','file'),('audio_song','Lo-Fi','file');
            CREATE TABLE collections(collection_id TEXT PRIMARY KEY, name TEXT, kind TEXT, sort_order INTEGER);
            CREATE TABLE collection_items(collection_id TEXT, asset_id TEXT);
        """)
        with closing(sqlite3.connect(self.src / "catalog.sqlite3")) as db:
            db.executemany("INSERT INTO assets VALUES(?,?,?,?)", [
                ("audio_song", "audio", str(song), '{"title": "Night"}'),
                ("audio_gone", "audio", str(songs / "gone.opus"), "{}"),
                ("image_cover", "image", str(self.root / "a.jpg"), "{}"),
            ])
            db.commit()
        return song

    def package(self):
        return {path.name: (path.read_bytes(), path.stat().st_mtime_ns) for path in self.src.iterdir()}

    def test_trackcrate_songs_are_imported_in_place_and_the_package_is_untouched(self):
        song = self.trackcrate()
        before = self.package()
        self.assertEqual({key: photo.versions[0].name for key, photo in read(self.src).photos.items()},
                         {"audio_song": "Night", "audio_gone": "gone"})
        stats = self.preview()["stats"]
        self.assertEqual((stats["photos"], stats["added"], stats["offline"]), (2, 1, 1))
        self.assertEqual(self.apply()["added"], 1)
        self.assertEqual(self.rows("SELECT asset_type,canonical_path FROM assets"), [("audio", str(song))])
        self.assertEqual(self.rows("SELECT tag,source FROM asset_tags ORDER BY tag"), [("Ambient", "catalog"), ("Lo-Fi", "catalog")])
        # Checked again by its id, the way the linked list does it.
        source, = run(self.db, self.catalog, {"action": "list"})["sources"]
        self.assertEqual((source["kind"], source["path"]), ("trackcrate", str(self.src)))
        stats = run(self.db, self.catalog, {"action": "preview", "id": source["id"]})["stats"]
        self.assertEqual((stats["added"], stats["existing"], stats["changed"]), (0, 1, 0))
        self.assertEqual(self.package(), before)

    def test_trackcrate_follows_a_moved_song_a_removed_tag_and_a_song_that_comes_back(self):
        song = self.trackcrate()
        self.apply()
        asset = self.rows("SELECT asset_id FROM assets")
        moved = song.rename(song.with_name("Night.opus"))
        self.sql(f"UPDATE assets SET canonical_path='{moved}' WHERE asset_id='audio_song'; DELETE FROM asset_tags WHERE tag='Lo-Fi'")
        self.assertEqual(self.apply()["changed"], 1)
        self.assertEqual(self.rows("SELECT asset_id FROM assets"), asset)
        self.assertEqual(self.rows("SELECT canonical_path FROM assets"), [(str(moved),)])
        self.assertEqual(self.rows("SELECT tag FROM asset_tags"), [("Ambient",)])
        moved.with_name("gone.opus").write_bytes(moved.read_bytes() + b"another song")
        stats = self.apply()
        self.assertEqual((stats["added"], stats["offline"]), (1, 0))

    def playlists(self):
        """Each folder with the one it is in and how many songs it has, in the order of the sidebar."""
        return self.rows("""SELECT c.name, p.name, (SELECT count(*) FROM collection_items i WHERE i.collection_id=c.collection_id)
            FROM collections c LEFT JOIN collections p ON p.collection_id=c.parent_collection_id
            ORDER BY p.name IS NOT NULL, c.sort_order""")

    def test_trackcrate_playlists_become_collections_and_follow_changes(self):
        self.trackcrate()
        self.apply()
        self.assertEqual(self.playlists(), [])
        # A catalog that was imported before gets its playlists too. One with nothing downloaded yet is empty.
        self.sql("""
            INSERT INTO collections VALUES('B','Credits','manual',1),('A','Road','manual',0),('C','Later','manual',2),('D','Rules','smart',3);
            INSERT INTO collection_items VALUES('A','audio_song'),('A','audio_gone'),('B','audio_song'),('D','audio_song');
        """)
        self.assertEqual(self.preview()["stats"]["albums"], 3)
        self.assertEqual(self.apply()["changed"], 1)
        self.assertEqual(self.playlists(), [("Songs", None, 0), ("Road", "Songs", 1), ("Credits", "Songs", 1), ("Later", "Songs", 0)])
        self.assertEqual(self.apply()["changed"], 0)
        # Renamed there, taken out of one, put in another. What was added here stays.
        self.db.execute("""INSERT INTO collection_items(collection_id,asset_id)
            SELECT collection_id, (SELECT asset_id FROM assets) FROM collections WHERE name='Songs'""")
        self.db.commit()
        self.sql("""
            UPDATE collections SET name='Trip' WHERE collection_id='A';
            DELETE FROM collection_items WHERE collection_id='B';
            INSERT INTO collection_items VALUES('C','audio_song');
        """)
        self.apply()
        self.assertEqual(self.playlists(), [("Songs", None, 1), ("Trip", "Songs", 1), ("Credits", "Songs", 0), ("Later", "Songs", 1)])

    def test_trackcrate_refuses_a_newer_format_a_missing_identity_and_a_write_in_progress(self):
        self.trackcrate()
        request = {"action": "preview", "path": str(self.src)}
        journal = self.src / "catalog.sqlite3-journal"
        journal.touch()
        self.assertEqual(command(self.db, self.catalog, request), {"error": "busy"})
        journal.unlink()
        for change in ("UPDATE tc_info SET value='2' WHERE key='format_version'",
                       "UPDATE tc_info SET value='1' WHERE key='format_version'; DELETE FROM tc_info WHERE key='catalog_uuid'",
                       "DROP TABLE tc_info"):
            self.sql(change)
            self.assertEqual(command(self.db, self.catalog, request), {"error": "schema"})
        (self.src / "catalog.sqlite3").unlink()
        self.assertEqual(command(self.db, self.catalog, request), {"error": "unavailable"})
        self.assertFalse(self.rows("SELECT * FROM assets"))

    def test_raw_pair_and_change_of_representative(self):
        from media_workspace.db import raw_pairs
        from media_workspace.reverse_lookup import resolve_image_batch

        fixtures = Path(__file__).resolve().parents[1] / "apps/desktop/e2e/fixtures/raw"
        for ext in ("jpg", "dng"):
            (self.root / f"pair.{ext}").write_bytes((fixtures / f"luna-morning.{ext}").read_bytes())
        resolve_image_batch(self.db, [self.root / "pair.jpg"])
        self.sql("UPDATE AgLibraryFile SET baseName='pair',extension='dng'")
        self.apply()
        self.assertEqual(self.rows("SELECT app_rating FROM assets"), [(2,), (2,)])
        self.assertEqual(self.rows("SELECT count(*) FROM raw_pairs"), [(1,)])
        self.assertEqual(self.rows("SELECT asset_id FROM collection_items"), self.rows("SELECT image_asset_id FROM raw_pairs"))
        self.sql("UPDATE Adobe_images SET masterImage=CASE WHEN id_local=1 THEN 2 ELSE NULL END")
        self.apply()
        self.assertEqual(self.rows("SELECT app_rating FROM assets"), [(5,), (5,)])
        raw_pairs.set_mode(self.db, "separate")
        self.sql("DELETE FROM AgLibraryCollectionImage")
        self.apply()
        self.assertFalse(self.rows("SELECT * FROM collection_items"))

    def test_duplicate_catalog_and_nonempty_wal(self):
        self.apply()
        clone = self.root / "Copy.lrcat"
        clone.write_bytes(self.src.read_bytes())
        request = {"action": "preview", "path": str(clone)}
        self.assertEqual(command(self.db, self.catalog, request), {"error": "identity"})
        wal = Path(str(clone) + "-wal")
        wal.write_bytes(b"pending")
        self.assertEqual(command(self.db, self.catalog, request), {"error": "busy"})
        self.assertEqual(wal.read_bytes(), b"pending")
        self.assertFalse(Path(str(clone) + "-shm").exists())

    def test_preview_does_not_authorize_newly_available_files(self):
        path = self.root / "a.jpg"
        moved = path.rename(self.root / "offline.jpg")
        plan = {**self.preview(), "action": "apply"}
        moved.rename(path)
        self.assertEqual(command(self.db, self.catalog, plan), {"error": "changed"})
        self.assertFalse(self.rows("SELECT * FROM assets"))

    def test_copy_retry_and_collision(self):
        from media_workspace.external.managed import copy_original

        original = self.capture_one()
        data = read(self.src)
        dest = self.root / "copies"
        dest.mkdir()
        copy, checksum = copy_original(data, "b", original, str(dest), self.catalog.root)
        self.assertEqual(copy_original(data, "b", original, str(dest), self.catalog.root), (copy, checksum))
        copy.write_bytes(b"local content")
        plan = {**self.preview(), "action": "apply", "destination": str(dest)}
        self.assertEqual(command(self.db, self.catalog, plan), {"error": "copy"})
        self.assertEqual(copy.read_bytes(), b"local content")
        self.assertFalse(self.rows("SELECT * FROM catalog_sources"))

    def test_two_catalogs_contribute_one_tag_and_keep_independent_albums(self):
        self.apply()
        first = self.src
        self.src = self.root / "Second.lrcat"
        self.src.write_bytes(first.read_bytes())
        self.sql("UPDATE AgLibraryFile SET id_global='other'")
        self.assertEqual(self.apply()["added"], 0)
        self.assertEqual(self.rows("SELECT count(*) FROM asset_tags"), [(1,)])
        self.assertEqual(self.rows("SELECT count(*) FROM collection_items"), [(2,)])
        self.sql("DELETE FROM AgLibraryKeywordImage")
        self.apply()
        self.assertEqual(self.rows("SELECT count(*) FROM asset_tags"), [(1,)])
        self.src = first
        self.sql("DELETE FROM AgLibraryKeywordImage")
        self.apply()
        self.assertFalse(self.rows("SELECT * FROM asset_tags"))

    def test_unrated_photo_keeps_xmp_until_first_real_rating(self):
        from media_workspace.reverse_lookup import resolve_image_batch

        resolve_image_batch(self.db, [self.root / "a.jpg"])
        self.db.execute("""UPDATE assets SET app_rating=4,metadata_json=json_set(metadata_json,'$.rating',4)""")
        self.db.commit()
        self.sql("UPDATE Adobe_images SET rating=NULL WHERE id_local=1")
        self.apply()
        self.assertEqual(self.rows("SELECT app_rating FROM assets"), [(4,)])
        self.sql("UPDATE Adobe_images SET rating=3 WHERE id_local=1")
        self.apply()
        self.assertEqual(self.rows("SELECT app_rating FROM assets"), [(3,)])
        asset = self.rows("SELECT asset_id FROM assets")[0][0]
        set_asset_rating(self.db, [asset], 1)
        self.assertEqual(self.apply()["conflicts"], 0)
        self.sql("UPDATE Adobe_images SET rating=2 WHERE id_local=1")
        self.assertEqual(self.apply()["conflicts"], 1)
        self.assertEqual(self.apply()["conflicts"], 0)
        self.assertEqual(self.rows("SELECT app_rating FROM assets"), [(1,)])

    def test_skipped_decoder_file_does_not_lose_indexed_siblings(self):
        from unittest.mock import patch

        from media_workspace.external.sync import _index

        self.sql("""INSERT INTO AgLibraryFile VALUES(2,'B',1,'b','jpg');
                    INSERT INTO Adobe_images VALUES(3,'v3',2,NULL,NULL,1,0,'')""")
        # Simulate the normal import job skipping an unreadable original.
        with patch("media_workspace.external.sync._index", side_effect=lambda db, cat, paths: _index(db, cat, paths[:1])):
            result = self.apply()
        self.assertEqual((result["added"], result["skipped"]), (1, 1))
        self.assertEqual(self.rows("SELECT COUNT(*) FROM catalog_source_items JOIN assets USING(asset_id)"), [(1,)])
        self.assertEqual(self.apply()["added"], 1)
        self.assertEqual(self.rows("SELECT COUNT(*) FROM catalog_source_items"), [(2,)])

    def test_stale_copy_plan_is_rejected_before_writing(self):
        self.capture_one()
        self.apply()
        folder = self.root / "out"
        folder.mkdir()
        plan = {**self.preview(), "action": "apply", "destination": str(folder)}
        self.apply()
        self.assertEqual(command(self.db, self.catalog, plan), {"error": "changed"})
        self.assertEqual(list(folder.iterdir()), [])

    def test_interrupted_managed_copy_cleans_only_its_own_file_and_retries(self):
        from unittest.mock import patch

        from media_workspace.external.managed import copy_original
        from media_workspace.external.snapshot import SourceError

        original = self.capture_one()
        data = read(self.src)
        dest = self.root / "copies"
        dest.mkdir()
        args = (data, "b", original, str(dest), self.catalog.root)

        def interrupted(src, out, **kwargs):
            out.write(src.read(10))
            raise OSError("volume full")

        with patch("media_workspace.external.managed.shutil.copyfileobj", side_effect=interrupted):
            with self.assertRaisesRegex(SourceError, "copy"):
                copy_original(*args)
        self.assertFalse(list(dest.iterdir()))
        path, _ = copy_original(*args)
        self.assertEqual(original.read_bytes(), path.read_bytes())
        path.unlink()
        with patch("media_workspace.external.managed.digest", side_effect=["source", "wrong"]):
            with self.assertRaisesRegex(SourceError, "copy"):
                copy_original(*args)
        self.assertFalse(list(dest.iterdir()))

        def replaced(path):
            if path == original:
                return "source"
            path.rename(dest / "opened")
            path.write_bytes(b"another file")
            return "wrong"

        with patch("media_workspace.external.managed.digest", side_effect=replaced):
            with self.assertRaisesRegex(SourceError, "copy"):
                copy_original(*args)
        self.assertEqual(path.read_bytes(), b"another file")

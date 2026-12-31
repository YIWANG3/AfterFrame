"""The day a photo or a video was shot is the one it was here, wherever it is
read: a camera writes its own clock's time, a video's file the moment in UTC
(db/capture_time.py)."""
import json
import os
import tempfile
import time
import unittest
from datetime import UTC, date, datetime, timedelta
from datetime import time as clock
from pathlib import Path
from unittest.mock import patch

from media_workspace.db import connect, init_db, list_image_assets, search_index, upsert_registry
from media_workspace.db.assets import upsert_clip_asset
from media_workspace.db.browse import get_facet_values
from media_workspace.db.capture_time import shot_here
from media_workspace.db.collections import add_collection_items, collection_stats, create_collection
from media_workspace.db.folders import list_folders
from media_workspace.db.locations import list_map_points, set_asset_location
from media_workspace.db.stats import catalog_stats
from media_workspace.models import MatchDecision

# Two clips and the moment each was shot. In California it was half past eleven in the evening of
# May 31, and noon on June 1; in Shanghai the afternoon of June 1, and three in the morning of June 2.
CLIPS = {"evening": "2026-06-01T06:30:00Z", "noon": "2026-06-01T19:00:00Z"}


@unittest.skipUnless(hasattr(time, "tzset"), "needs tzset")
class VideoDayTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.db = connect(self.root / "catalog.sqlite")
        self.addCleanup(self.db.close)
        init_db(self.db)
        for stem, stamp in CLIPS.items():
            self.clip(stem, stamp)
        self.addCleanup(time.tzset)

    def clip(self, stem, stamp):
        path = str(self.root / "clips" / f"{stem}.mp4")
        upsert_clip_asset(
            self.db, path=path, asset_id=stem, stem=stem, normalized_stem=stem, stem_key=stem, extension=".mp4",
            fingerprint=stem, file_size=1000, modified_time="2026-07-01T00:00:00+00:00", asset_type="video",
            metadata={"creationDate": stamp, "width": 1920, "height": 1080, "duration": 2.0},
        )
        upsert_registry(self.db, MatchDecision(
            image_asset_id=stem, image_path=Path(path), status="unmatched", score=0.0, raw_asset_id=None, feature_vector={},
        ))

    def zone(self, name):
        patched = patch.dict(os.environ, {"TZ": name})
        patched.start()
        self.addCleanup(patched.stop)
        time.tzset()

    def shot_on(self, **filters):
        return sorted(row["asset_id"] for row in list_image_assets(self.db, "all", filters=filters))

    def test_a_date_range_goes_by_the_day_here(self):
        self.zone("America/Los_Angeles")
        self.assertEqual(self.shot_on(date_from="2026-05-31", date_to="2026-05-31"), ["evening"])
        self.assertEqual(self.shot_on(date_from="2026-06-01", date_to="2026-06-01"), ["noon"])
        self.zone("Asia/Shanghai")
        self.assertEqual(self.shot_on(date_from="2026-06-01", date_to="2026-06-01"), ["evening"])
        self.assertEqual(self.shot_on(date_from="2026-06-02", date_to="2026-06-02"), ["noon"])
        self.zone("UTC")
        self.assertEqual(self.shot_on(date_from="2026-06-01", date_to="2026-06-01"), ["evening", "noon"])

    def test_the_last_days_go_by_the_day_here_too(self):
        self.zone("Etc/GMT+12")
        late = datetime.combine(date.today() - timedelta(days=8), clock(23, 30))  # the next day in UTC
        self.clip("evening", late.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"))
        self.assertEqual(self.shot_on(date_within_days=7), [])
        self.assertEqual(self.shot_on(date_within_days=8), ["evening"])

    def test_the_calendar_offers_the_days_here(self):
        self.zone("America/Los_Angeles")
        self.assertEqual(get_facet_values(self.db)["capture_time"], {"min": "2026-05-31T23:30:00", "max": "2026-06-01T12:00:00"})

    def test_the_statistics_count_them_on_those_days_and_hours(self):
        self.clip("new-year", "2026-01-01T05:00:00Z")
        self.zone("America/Los_Angeles")
        stats = catalog_stats(self.db)
        self.assertEqual(stats["rhythm"]["days"], [["2025-12-31", 1], ["2026-05-31", 1], ["2026-06-01", 1]])
        self.assertEqual([hour for hour, count in enumerate(stats["rhythm"]["hours"]) if count], [12, 21, 23])
        self.assertEqual((stats["overview"]["first"], stats["overview"]["last"]), ("2025-12-31T21:00:00", "2026-06-01T12:00:00"))
        self.assertEqual({row["year"]: row["bytes"] for row in stats["storage"]["by_year"]}, {"2025": 1000, "2026": 2000})

    def test_a_collection_and_a_folder_span_the_days_here(self):
        # A photo's, shot after the clip was, though as written it is before the clip's in UTC.
        self.db.execute("UPDATE assets SET metadata_json = json_set(metadata_json, '$.capture_time', '2026-06-01T01:00:00') WHERE asset_id = 'noon'")
        album = create_collection(self.db, "Shoot")["collection_id"]
        add_collection_items(self.db, album, list(CLIPS))
        self.zone("America/Los_Angeles")
        span = ("2026-05-31T23:30:00", "2026-06-01T01:00:00")
        stats = collection_stats(self.db)[album]
        self.assertEqual((stats["captured_from"], stats["captured_to"]), span)
        folder = next(row for row in list_folders(self.db)["folders"] if row["name"] == "clips")
        self.assertEqual((folder["captured_from"], folder["captured_to"]), span)

    def test_the_map_and_discover_read_the_time_here(self):
        set_asset_location(self.db, "evening", latitude=34.05, longitude=-118.24)
        self.zone("America/Los_Angeles")
        self.assertEqual([row["capture_time"] for row in list_map_points(self.db, status="all")], ["2026-05-31T23:30:00"])

    def test_the_search_box_finds_a_written_date(self):
        self.zone("America/Los_Angeles")
        search_index.catch_up(self.db, everything=True)
        self.assertEqual([row["asset_id"] for row in list_image_assets(self.db, "all", search="2026-05-31")], ["evening"])
        self.assertEqual([row["asset_id"] for row in list_image_assets(self.db, "all", search="2026-06-01")], ["noon"])

    def here(self, stamp):
        return self.db.execute(f"SELECT {shot_here('stamp')} FROM (SELECT ? AS stamp)", (stamp,)).fetchone()[0]

    def test_a_time_with_no_zone_is_left_alone(self):
        self.zone("Asia/Shanghai")
        for stamp, here in (("2026-06-01T06:30:00", "2026-06-01T06:30:00"), ("2026-06-01T20:30:00.250Z", "2026-06-02T04:30:00.250"),
                            ("2026-06-01T20:30Z", "2026-06-02T04:30:00"), ("2026-06-01", "2026-06-01"), ("2026-02-29T10:30:00Z", "2026-02-29T10:30:00"),
                            ("", ""), (None, None)):
            self.assertEqual(self.here(stamp), here, json.dumps(stamp))

    def test_the_clock_is_that_years(self):
        # The clocks had gone ahead on March 11 in 2040; Samoa was east of the date line until 2011.
        self.zone("America/Los_Angeles")
        self.assertEqual(self.here("2040-03-20T07:30:00Z"), "2040-03-20T00:30:00")
        self.zone("Pacific/Apia")
        self.assertEqual(self.here("2010-06-01T12:00:00Z"), "2010-06-01T01:00:00")
        self.assertEqual(self.here("2040-06-01T12:00:00Z"), "2040-06-02T01:00:00")


if __name__ == "__main__":
    unittest.main()

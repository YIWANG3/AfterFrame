"""What a photo's link to a RAW is, in SQL: shared by the queries that show
photos and the ones that change the link (reverse_lookup.py matches them,
raw_sources.py unlinks them)."""
from __future__ import annotations

# The user's "this RAW is not where the photo came from" (reject_match):
# matching again never offers that RAW for that photo.
NOT_SOURCE_OF = "not_source_of"

# The photo was made in the app from that RAW itself (derived.register_image_file:
# the editor, a split, an AI repaint), so its RAW was recorded, not matched:
# certain, and with no candidates. Unlinking leaves it alone. Needs the
# `registry` alias.
MADE_FROM_RAW = "(registry.match_status = 'manual_confirmed' AND registry.score = 1.0 AND registry.candidate_json = '[]')"
# image_lookup_registry's columns of a photo that has no RAW (any more).
UNLINKED = (
    "raw_asset_id = NULL, match_status = 'unmatched', score = 0, feature_vector_json = '{}', "
    "confirmed_at = NULL, updated_at = CURRENT_TIMESTAMP"
)
# A photo whose file another record has. Up to 0.6.3 a source's scan made that
# one (source_twins), or the next opening did, of a file that is in two folders,
# or the next import, where the photo had been renamed and its source was gone
# again. Two such photos of one file: the newer, which the library showed last.
TWINS_SQL = """
    SELECT photo.asset_id AS photo_id, photo.canonical_path AS path, files.asset_id AS twin_id
    FROM assets AS photo
    JOIN asset_files AS files ON files.path = photo.canonical_path AND files.asset_id != photo.asset_id
    WHERE photo.asset_type = 'image'
    ORDER BY photo.created_at, photo.asset_id
"""
# Where a photo's RAW is, for a query that has it as `raw_assets`: where it is
# matched from. Its own file, where it is a photo of the library too, can be
# gone, and a source have a copy of it.
RAW_PATH = (
    "COALESCE((SELECT cache.path FROM raw_metadata_cache AS cache WHERE cache.raw_asset_id = raw_assets.asset_id), raw_assets.canonical_path)"
)
# For a gallery or detail row (needs `assets` too): whether its RAW was found
# by matching, so it can be unlinked; and whether, without a RAW, one was
# ruled out for it, so matching from scratch could find it again.
RAW_LINK_COLUMNS = f"""\
            (registry.raw_asset_id IS NOT NULL AND NOT {MADE_FROM_RAW}) AS raw_linked,
            (registry.raw_asset_id IS NULL AND EXISTS (
                SELECT 1 FROM asset_links AS ruled_out
                WHERE ruled_out.child_asset_id = assets.asset_id AND ruled_out.relation_type = '{NOT_SOURCE_OF}'
            )) AS raw_ruled_out"""

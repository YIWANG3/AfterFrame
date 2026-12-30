# Catalog schema version. This is the only authoritative version declaration;
# migration code and the public db package both import it from here.
SCHEMA_VERSION = 19


SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS catalog_sources (
        source_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        identity TEXT NOT NULL,
        linked INTEGER NOT NULL,
        revision TEXT NOT NULL,
        signature TEXT NOT NULL,
        albums_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    # No FK to assets: a forgotten photo must stay forgotten on the next sync.
    """
    CREATE TABLE IF NOT EXISTS catalog_source_items (
        source_id TEXT NOT NULL REFERENCES catalog_sources(source_id) ON DELETE CASCADE,
        file_key TEXT NOT NULL,
        asset_id TEXT,
        data_json TEXT NOT NULL,
        PRIMARY KEY (source_id, file_key)
    )
    """,
    """
    CREATE INDEX IF NOT EXISTS idx_source_asset ON catalog_source_items(asset_id)
    """,
    """
    CREATE TABLE IF NOT EXISTS catalog_source_tags (
        source_id TEXT NOT NULL REFERENCES catalog_sources(source_id) ON DELETE CASCADE,
        asset_id TEXT NOT NULL REFERENCES assets(asset_id) ON DELETE CASCADE,
        tag TEXT NOT NULL,
        PRIMARY KEY (asset_id, tag, source_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS catalog_info (
        catalog_id INTEGER PRIMARY KEY CHECK (catalog_id = 1),
        catalog_path TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        place_data_version TEXT,
        colors_version TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS catalog_roots (
        root_id TEXT PRIMARY KEY,
        root_type TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS assets (
        asset_id TEXT PRIMARY KEY,
        asset_type TEXT NOT NULL,
        canonical_path TEXT NOT NULL,
        stem TEXT NOT NULL,
        normalized_stem TEXT NOT NULL,
        stem_key TEXT NOT NULL,
        extension TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        modified_time TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        exists_on_disk INTEGER NOT NULL DEFAULT 1,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS asset_files (
        file_id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL,
        discovered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS asset_links (
        link_id TEXT PRIMARY KEY,
        parent_asset_id TEXT NOT NULL,
        child_asset_id TEXT NOT NULL,
        relation_type TEXT NOT NULL,
        recipe_json TEXT NOT NULL DEFAULT '{}',
        confidence REAL NOT NULL DEFAULT 1,
        confirmed_by TEXT,
        confirmed_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(parent_asset_id, child_asset_id, relation_type),
        FOREIGN KEY(parent_asset_id) REFERENCES assets(asset_id),
        FOREIGN KEY(child_asset_id) REFERENCES assets(asset_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS raw_metadata_cache (
        raw_asset_id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        stem TEXT NOT NULL,
        normalized_stem TEXT NOT NULL,
        stem_key TEXT NOT NULL,
        capture_time TEXT,
        camera_model TEXT,
        lens_model TEXT,
        width INTEGER,
        height INTEGER,
        aspect_ratio REAL,
        file_size INTEGER NOT NULL,
        modified_time TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        metadata_level TEXT NOT NULL DEFAULT 'full',
        fingerprint_level TEXT NOT NULL DEFAULT 'head-tail',
        enrichment_status TEXT NOT NULL DEFAULT 'done',
        cached_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(raw_asset_id) REFERENCES assets(asset_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS image_lookup_registry (
        image_path TEXT PRIMARY KEY,
        image_asset_id TEXT NOT NULL,
        raw_asset_id TEXT,
        match_status TEXT NOT NULL,
        score REAL NOT NULL DEFAULT 0,
        resolver_version TEXT NOT NULL,
        feature_vector_json TEXT NOT NULL DEFAULT '{}',
        candidate_json TEXT NOT NULL DEFAULT '[]',
        confirmed_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(image_asset_id) REFERENCES assets(asset_id),
        FOREIGN KEY(raw_asset_id) REFERENCES assets(asset_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS jobs (
        job_id TEXT PRIMARY KEY,
        job_type TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT NOT NULL DEFAULT '{}',
        progress REAL NOT NULL DEFAULT 0,
        priority INTEGER NOT NULL DEFAULT 50,
        pause_requested INTEGER NOT NULL DEFAULT 0,
        resume_cursor_json TEXT NOT NULL DEFAULT '{}',
        attempt_count INTEGER NOT NULL DEFAULT 0,
        error_text TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS app_settings (
        setting_key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS preview_entries (
        cache_key TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        width INTEGER,
        height INTEGER,
        status TEXT NOT NULL DEFAULT 'pending',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS resource_sets (
        set_id TEXT PRIMARY KEY,
        primary_asset_id TEXT NOT NULL,
        raw_asset_id TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(primary_asset_id) REFERENCES assets(asset_id),
        FOREIGN KEY(raw_asset_id) REFERENCES assets(asset_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS resource_set_items (
        set_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('primary', 'raw', 'version')),
        version_kind TEXT,
        parent_asset_id TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (set_id, asset_id),
        FOREIGN KEY(set_id) REFERENCES resource_sets(set_id) ON DELETE CASCADE,
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id),
        FOREIGN KEY(parent_asset_id) REFERENCES assets(asset_id)
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_roots_type ON catalog_roots(root_type)",
    "CREATE INDEX IF NOT EXISTS idx_assets_type ON assets(asset_type)",
    # Covers summary()'s asset_type counts over exists_on_disk = 1 without
    # scanning the assets table (which grows to hundreds of MB with RAW sources).
    "CREATE INDEX IF NOT EXISTS idx_assets_type_exists ON assets(asset_type, exists_on_disk)",
    "CREATE INDEX IF NOT EXISTS idx_assets_stem_key ON assets(stem_key)",
    "CREATE INDEX IF NOT EXISTS idx_assets_fingerprint ON assets(fingerprint)",
    "CREATE INDEX IF NOT EXISTS idx_asset_links_parent ON asset_links(parent_asset_id)",
    "CREATE INDEX IF NOT EXISTS idx_asset_links_child ON asset_links(child_asset_id)",
    "CREATE INDEX IF NOT EXISTS idx_raw_cache_stem_key ON raw_metadata_cache(stem_key)",
    "CREATE INDEX IF NOT EXISTS idx_raw_cache_capture_time ON raw_metadata_cache(capture_time)",
    # Covers summary()'s raw_fast_only / raw_enriched counts without reading the
    # full raw_metadata_cache table on catalogs with 100k+ RAW sources.
    "CREATE INDEX IF NOT EXISTS idx_raw_cache_enrichment ON raw_metadata_cache(metadata_level, enrichment_status)",
    "CREATE INDEX IF NOT EXISTS idx_registry_status ON image_lookup_registry(match_status)",
    # browse_collection and origin-binding lookups join on image_asset_id
    "CREATE INDEX IF NOT EXISTS idx_registry_image_asset ON image_lookup_registry(image_asset_id)",
    # The browse query LEFT JOINs preview_entries twice on (asset_id, kind) —
    # without this index SQLite builds a transient index on every browse call.
    "CREATE INDEX IF NOT EXISTS idx_preview_entries_asset ON preview_entries(asset_id, kind)",
    "CREATE INDEX IF NOT EXISTS idx_resource_sets_primary ON resource_sets(primary_asset_id)",
    "CREATE INDEX IF NOT EXISTS idx_resource_set_items_asset ON resource_set_items(asset_id)",
    "CREATE INDEX IF NOT EXISTS idx_resource_set_items_parent ON resource_set_items(parent_asset_id)",
    # Removing a photo finds its rows by asset id in every table that points
    # at it, and so does the foreign-key check on DELETE FROM assets. Without
    # these, every photo removed read these tables whole: removing a folder
    # of 5,000 from a catalog of 50,000 took a minute, with the catalog
    # answering nothing else meanwhile (#505).
    "CREATE INDEX IF NOT EXISTS idx_asset_files_asset ON asset_files(asset_id)",
    "CREATE INDEX IF NOT EXISTS idx_registry_raw_asset ON image_lookup_registry(raw_asset_id)",
    "CREATE INDEX IF NOT EXISTS idx_resource_sets_raw ON resource_sets(raw_asset_id)",
    """
    CREATE TABLE IF NOT EXISTS collections (
        collection_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('manual', 'smart')),
        parent_collection_id TEXT,
        rules_json TEXT NOT NULL DEFAULT '[]',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(parent_collection_id) REFERENCES collections(collection_id) ON DELETE SET NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS collection_items (
        collection_id TEXT NOT NULL,
        asset_id TEXT NOT NULL,
        added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (collection_id, asset_id),
        FOREIGN KEY(collection_id) REFERENCES collections(collection_id) ON DELETE CASCADE,
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id)
    )
    """,
    # Nested folders: a folder's children are looked up by parent (sidebar
    # tree, subtree walks for browsing and deleting).
    "CREATE INDEX IF NOT EXISTS idx_collections_parent ON collections(parent_collection_id)",
    "CREATE INDEX IF NOT EXISTS idx_collection_items_asset ON collection_items(asset_id)",
    """
    CREATE TABLE IF NOT EXISTS asset_semantic (
        vector_id INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id TEXT NOT NULL UNIQUE REFERENCES assets(asset_id) ON DELETE CASCADE,
        model TEXT NOT NULL,
        vector BLOB NOT NULL CHECK(length(vector) = 1536),
        fingerprint TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        modified_time TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS asset_local_text (
        asset_id TEXT PRIMARY KEY REFERENCES assets(asset_id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        engine TEXT NOT NULL,
        languages TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        modified_time TEXT NOT NULL,
        recognized_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS asset_ai_annotations (
        asset_id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1,
        caption TEXT,
        tags_json TEXT NOT NULL DEFAULT '[]',
        location_json TEXT,
        detected_text TEXT,
        raw_response TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS asset_tags (
        asset_id TEXT NOT NULL,
        tag TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'ai',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (asset_id, tag),
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
    )
    """,
    # Same-shot RAW+JPG (db/raw_pairs.py): the JPG is the photo a merged pair
    # shows as; 'split' is a pair taken apart in a pre-release build (there is
    # no per-photo split now), never made again.
    """
    CREATE TABLE IF NOT EXISTS raw_pairs (
        image_asset_id TEXT PRIMARY KEY REFERENCES assets(asset_id) ON DELETE CASCADE,
        raw_asset_id TEXT NOT NULL UNIQUE REFERENCES assets(asset_id) ON DELETE CASCADE,
        state TEXT NOT NULL DEFAULT 'paired' CHECK (state IN ('paired', 'split')),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_asset_tags_tag ON asset_tags(tag)",
    "CREATE INDEX IF NOT EXISTS idx_asset_tags_asset ON asset_tags(asset_id)",
    """
    CREATE TABLE IF NOT EXISTS face_models (
        model_id TEXT NOT NULL,
        model_version TEXT NOT NULL,
        kind TEXT NOT NULL,
        manifest_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ready',
        installed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (model_id, model_version)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS people_asset_index (
        asset_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        model_version TEXT NOT NULL,
        input_hash TEXT,
        status TEXT NOT NULL,
        face_count INTEGER NOT NULL DEFAULT 0,
        error_text TEXT,
        file_size INTEGER,
        file_mtime REAL,
        indexed_at TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (asset_id, model_id, model_version),
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE,
        FOREIGN KEY(model_id, model_version) REFERENCES face_models(model_id, model_version) ON DELETE CASCADE
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS asset_faces (
        face_id TEXT PRIMARY KEY,
        asset_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        model_version TEXT NOT NULL,
        bbox_json TEXT NOT NULL,
        landmarks_json TEXT NOT NULL,
        quality TEXT NOT NULL,
        detection_confidence REAL NOT NULL,
        embedding_blob BLOB NOT NULL,
        thumbnail_key TEXT,
        -- 'person', or 'cat' / 'dog' for a pet model's row: then bbox_json is
        -- the animal's body and landmarks_json its head box (or []).
        subject TEXT NOT NULL DEFAULT 'person',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE,
        FOREIGN KEY(model_id, model_version) REFERENCES face_models(model_id, model_version) ON DELETE CASCADE
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS person_groups (
        group_id TEXT PRIMARY KEY,
        model_id TEXT NOT NULL,
        model_version TEXT NOT NULL,
        name TEXT,
        state TEXT NOT NULL DEFAULT 'candidate' CHECK (state IN ('candidate', 'confirmed', 'ignored')),
        cover_face_id TEXT,
        -- What its members are: 'person', 'cat' or 'dog' (never mixed).
        subject TEXT NOT NULL DEFAULT 'person',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(model_id, model_version) REFERENCES face_models(model_id, model_version) ON DELETE CASCADE,
        FOREIGN KEY(cover_face_id) REFERENCES asset_faces(face_id) ON DELETE SET NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS person_group_faces (
        group_id TEXT NOT NULL,
        face_id TEXT NOT NULL UNIQUE,
        membership_state TEXT NOT NULL DEFAULT 'automatic' CHECK (membership_state IN ('automatic', 'confirmed', 'rejected')),
        source TEXT NOT NULL DEFAULT 'automatic' CHECK (source IN ('automatic', 'user_confirmed', 'user_split', 'user_merged')),
        reviewed_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (group_id, face_id),
        FOREIGN KEY(group_id) REFERENCES person_groups(group_id) ON DELETE CASCADE,
        FOREIGN KEY(face_id) REFERENCES asset_faces(face_id) ON DELETE CASCADE
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_people_asset_index_model_status ON people_asset_index(model_id, model_version, status)",
    "CREATE INDEX IF NOT EXISTS idx_asset_faces_asset_model ON asset_faces(asset_id, model_id, model_version)",
    "CREATE INDEX IF NOT EXISTS idx_person_groups_model_state ON person_groups(model_id, model_version, state)",
    "CREATE INDEX IF NOT EXISTS idx_person_group_faces_face ON person_group_faces(face_id)",
    # Tombstones for files removed from the catalog while left on disk. A watched
    # directory would otherwise auto-re-import them on the next catch-up scan. We
    # record one only when the file still exists on disk at delete time (a
    # disk-delete trashes the file first, so its stat fails and no row is written
    # — exactly the rows we'd never need). file_size + mtime let an auto-import
    # tell "the same file the user removed" (suppress) from "the editor re-saved
    # to this path" (let it back in, dropping the stale tombstone).
    """
    CREATE TABLE IF NOT EXISTS deleted_files (
        path TEXT PRIMARY KEY,
        file_size INTEGER NOT NULL,
        mtime REAL NOT NULL,
        deleted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    # Normalized photo locations for the map (one effective location per asset;
    # priority manual > exif > ai lives in the app layer, not here). Exact GPS
    # points store min/max == the point; AI city/admin locations (Phase 2) store
    # their bounding box for intersection queries while latitude/longitude stay
    # the marker centroid. The companion R*Tree below is maintained by the app
    # layer in the same transaction as this table — no triggers.
    """
    CREATE TABLE IF NOT EXISTS asset_locations (
        location_id INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_id TEXT NOT NULL UNIQUE,
        latitude REAL NOT NULL CHECK(latitude BETWEEN -90 AND 90),
        longitude REAL NOT NULL CHECK(longitude BETWEEN -180 AND 180),
        min_latitude REAL NOT NULL,
        max_latitude REAL NOT NULL,
        min_longitude REAL NOT NULL,
        max_longitude REAL NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('manual', 'exif', 'ai')),
        accuracy_m REAL,
        precision_level TEXT CHECK(precision_level IN ('exact', 'locality', 'admin1', 'country')),
        confidence REAL,
        place_id TEXT,
        country_code TEXT,
        admin1 TEXT,
        locality TEXT,
        landmark TEXT,
        resolver_version TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        -- Canonical city from the offline gazetteer (schema 9): what the City
        -- filter matches. `locality` above stays the model's free text.
        city_key TEXT,
        city_en TEXT,
        city_zh TEXT,
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
    )
    """,
    # asset_id already has an implicit unique index; only place/source need one.
    "CREATE INDEX IF NOT EXISTS idx_asset_locations_place ON asset_locations(place_id)",
    "CREATE INDEX IF NOT EXISTS idx_asset_locations_source ON asset_locations(source)",
    "CREATE INDEX IF NOT EXISTS idx_asset_locations_country ON asset_locations(country_code)",
    # Dominant colours of a photo (schema 10): up to five swatches from its
    # preview, most prominent first, with CIELab for the colour filter.
    """
    CREATE TABLE IF NOT EXISTS asset_colors (
        asset_id TEXT NOT NULL,
        rank INTEGER NOT NULL,
        hex TEXT NOT NULL,
        share REAL NOT NULL,
        l REAL NOT NULL,
        a REAL NOT NULL,
        b REAL NOT NULL,
        PRIMARY KEY (asset_id, rank),
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_asset_locations_city ON asset_locations(city_key)",
    # What each photo looks like, from its 512 px preview: a perceptual hash,
    # a feature print when a Mac made one, and the look-alike group it fell
    # into (db/visual.py). The visual job fills it.
    """
    CREATE TABLE IF NOT EXISTS asset_visual (
        asset_id TEXT PRIMARY KEY,
        phash INTEGER,
        hash_version TEXT,
        embedding BLOB,
        embedding_model TEXT,
        dup_group TEXT,
        analyzed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(asset_id) REFERENCES assets(asset_id) ON DELETE CASCADE
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_asset_visual_group ON asset_visual(dup_group)",
    # Tags as entities (db/tags.py): groups, one row per distinct tag, other
    # spellings. asset_tags keeps naming tags by string; no FK from it here.
    """
    CREATE TABLE IF NOT EXISTS tag_groups (
        group_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('builtin', 'custom')),
        sort_order INTEGER NOT NULL DEFAULT 0,
        ai_fill INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS tag_groups_deleted (
        group_id TEXT PRIMARY KEY
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS tags (
        tag TEXT PRIMARY KEY,
        group_id TEXT REFERENCES tag_groups(group_id) ON DELETE SET NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_tags_group ON tags(group_id)",
    """
    CREATE TABLE IF NOT EXISTS tag_aliases (
        alias TEXT PRIMARY KEY,
        tag TEXT NOT NULL REFERENCES tags(tag) ON UPDATE CASCADE ON DELETE CASCADE
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_tag_aliases_tag ON tag_aliases(tag)",
    """
    CREATE VIRTUAL TABLE IF NOT EXISTS asset_location_rtree USING rtree(
        location_id,
        min_longitude,
        max_longitude,
        min_latitude,
        max_latitude
    )
    """,
]

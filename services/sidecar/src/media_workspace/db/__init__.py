"""Domain-split data layer. The names re-exported here are the ones callers
import from the package; module-private helpers and functions only used
through their own submodule (db.colors, db.core, …) are not re-exported."""

from ..schema import SCHEMA_VERSION
from .assets import (
    STALE_PREVIEW,
    confirm_match,
    count_assets_for_annotation,
    count_assets_missing_display_shape,
    dedupe_preview_entries,
    get_duplicate_assets,
    get_registry,
    is_candidate_at,
    list_assets_for_annotation,
    list_assets_for_preview,
    list_assets_missing_display_shape,
    list_catalog_roots,
    list_collage_sources,
    list_collages_using_asset,
    list_pending,
    list_repaint_history,
    load_capture_ids,
    load_raw_cache,
    load_raw_cache_index,
    load_raw_candidates,
    load_raw_candidates_by_camera,
    load_raw_candidates_by_camera_token,
    load_raw_candidates_by_capture_window,
    load_raw_candidates_taken_between,
    load_raw_enrichment_candidates,
    mark_previews_stale,
    originals_outside_roots,
    reject_match,
    rejected_raw_sources,
    set_asset_description,
    set_asset_flag,
    set_asset_rating,
    set_display_shape,
    upsert_catalog_root,
    upsert_clip_asset,
    upsert_image_asset,
    upsert_preview_entry,
    upsert_raw_asset,
    upsert_registry,
)
from .browse import (
    browse_collection,
    camera_makes,
    description_fields,
    find_by_keywords,
    get_facet_values,
    get_image_asset_detail,
    get_image_asset_detail_by_path,
    list_image_assets,
    list_version_siblings,
    locate_image_asset,
    row_tags,
    search_facet_values,
)
from .collections import (
    add_collection_items,
    add_collection_paths,
    collection_contents,
    create_collection,
    delete_collection,
    list_collections,
    missing_from_collection,
    move_collection,
    move_collection_items,
    remove_collection_items,
    reorder_collections,
    undo_move_collection_items,
    update_collection,
)
from .colors import get_asset_colors
from .core import connect, init_db, set_catalog_path
from .detail import asset_detail
from .edit_recipes import drop_edit_recipe, gc_edit_assets, get_edit_recipe, list_edit_outputs, store_edit_recipe
from .folders import forget_image_roots
from .jobs import (
    create_job,
    get_job,
    get_latest_job,
    is_cancel_requested,
    is_pause_requested,
    list_active_jobs,
    list_jobs,
    request_job_cancel,
    request_job_pause,
    request_job_resume,
    update_job,
)
from .locations import (
    clear_asset_locations,
    delete_asset_location,
    get_asset_location,
    list_map_points,
    manual_location_of_file,
    resolve_ai_locations,
    selection_locations,
    set_asset_location,
    set_asset_locations,
    set_manual_asset_location,
    undo_asset_locations,
    upsert_ai_asset_location,
    upsert_asset_location_from_metadata,
)
from .maintenance import (
    delete_image_asset_from_catalog,
    relink_asset,
    relink_assets_from_folder,
    remove_missing,
    remove_photos,
    summary,
    verify_assets,
)
from .people import (
    PET_CLUSTER_THRESHOLD,
    PET_SUBJECTS,
    assign_face_to_group,
    assign_faces_to_group,
    get_asset_people,
    get_people_asset_index,
    get_person_group_detail,
    list_asset_faces,
    list_people_index_candidates,
    list_person_groups,
    list_similar_person_groups,
    merge_person_groups,
    rebuild_candidate_groups,
    remove_face_from_group,
    remove_faces_from_group,
    replace_asset_faces,
    set_person_group_cover,
    set_person_group_name,
    set_person_group_state,
    set_person_groups_state,
    upsert_face_model,
    upsert_people_asset_index,
)
from .resource_sets import (
    attach_asset_to_resource_set,
    find_image_asset_ids_by_stem,
    get_resource_set_for_asset,
    list_image_assets_missing_resource_set,
    list_singleton_primary_resource_sets,
    reassign_asset_to_resource_set,
    remove_raw_from_resource_sets,
    repair_resource_sets,
    split_incorrectly_merged_sets,
    split_shared_asset_ids,
)
from .settings import get_app_setting
from .tags import (
    add_asset_tag,
    add_asset_tags,
    delete_tag,
    get_asset_tags,
    list_selection_tags,
    list_tag_groups,
    list_tags_grouped,
    list_top_tags,
    merge_tags,
    pin_tag,
    regroup_by_vocabulary,
    remove_asset_tag,
    remove_asset_tags,
    rename_tag,
    set_tag_group,
    tag_groups_for,
)
from .tags import (
    create_group as create_tag_group,
)
from .tags import (
    delete_group as delete_tag_group,
)
from .tags import (
    reuse_hints as tag_reuse_hints,
)
from .tags import (
    update_group as update_tag_group,
)

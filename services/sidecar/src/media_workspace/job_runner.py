"""Where cli.py, external/sync.py and some tests still import the job runners
from. Each job is a module of jobs/; what they share is jobs/lifecycle.py."""
from .jobs.ai_repaint_job import run_ai_repaint_job
from .jobs.annotation_job import run_annotation_job
from .jobs.colors_job import run_colors_job
from .jobs.enrichment_job import run_enrichment_job
from .jobs.import_job import run_import_job
from .jobs.orientation_job import run_orientation_job
from .jobs.people_index_job import run_people_index_job
from .jobs.preview_job import run_preview_job
from .jobs.text_image_job import run_text_image_job
from .jobs.verify_job import run_verify_job
from .jobs.visual_job import run_visual_job
from .jobs.watched_scan_job import run_watched_scan_job

__all__ = [
    "run_ai_repaint_job",
    "run_annotation_job",
    "run_colors_job",
    "run_enrichment_job",
    "run_import_job",
    "run_orientation_job",
    "run_people_index_job",
    "run_preview_job",
    "run_text_image_job",
    "run_verify_job",
    "run_visual_job",
    "run_watched_scan_job",
]

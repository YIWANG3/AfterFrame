from __future__ import annotations

import unittest
from unittest.mock import patch

from media_workspace import analysis_pacing


class AnalysisPacingTests(unittest.TestCase):
    def test_burst_is_bounded_and_expires_without_a_resume_message(self):
        with (
            patch.dict("os.environ", {"AFTERFRAME_BROWSE_PIPE": ""}),
            patch.object(analysis_pacing.os, "read", side_effect=[b"...", b""]),
            patch.object(analysis_pacing.time, "monotonic", side_effect=[2.0, 2.1, 2.6]),
            patch.object(analysis_pacing.time, "sleep") as sleep,
        ):
            pacer = analysis_pacing.AnalysisPacer()
            pacer.before_photo()
            sleep.assert_not_called()
            pacer._listen()
            pacer.before_photo()
            pacer.before_photo()
            sleep.assert_called_once_with(0.025)

    def test_missing_pipe_is_harmless(self):
        with (
            patch.dict("os.environ", {"AFTERFRAME_BROWSE_PIPE": ""}),
            patch.object(analysis_pacing.os, "read", side_effect=OSError),
            patch.object(analysis_pacing.time, "sleep") as sleep,
        ):
            pacer = analysis_pacing.AnalysisPacer()
            pacer._listen()
            pacer.before_photo()
            sleep.assert_not_called()

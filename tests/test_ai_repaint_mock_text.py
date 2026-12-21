"""The mock provider's handwriting (offline dev and the e2e specs) is the same kind of
picture on every system: a line of words 160 px high, as wide as they are. On Windows
it fell back to Pillow's 10 px font, a speck that made a sticker about as tall as wide,
too tall for the margin 184's case 6 drags it into."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from PIL import Image, ImageFont

from media_workspace.ai_repaint import run_mock_text_image


def _ink(prompt: str) -> tuple[int, int]:
    """The width and height of the black the mock draws for `prompt`."""
    with tempfile.TemporaryDirectory() as temp_dir:
        out = Path(temp_dir) / "hand.png"
        run_mock_text_image(out, prompt)
        with Image.open(out) as img:
            box = img.convert("L").point(lambda v: 255 if v < 128 else 0).getbbox()
    assert box is not None
    return box[2] - box[0], box[3] - box[1]


class MockTextImageTest(unittest.TestCase):
    def test_the_words_are_a_line_160_px_high_on_this_system(self) -> None:
        width, height = _ink("把「墨迹的框」写成手写字")
        self.assertGreaterEqual(height, 100)
        self.assertGreater(width, 2 * height)

    def test_with_none_of_the_fonts_pillows_own_draws_them_as_high(self) -> None:
        truetype = ImageFont.truetype

        # No font file on this system; Pillow's own, which it reads from memory, is there.
        def no_files(font: object, *args: object, **kwargs: object) -> object:
            if isinstance(font, (str, Path)):
                raise OSError("no font")
            return truetype(font, *args, **kwargs)  # type: ignore[arg-type]

        with mock.patch.object(ImageFont, "truetype", side_effect=no_files):
            width, height = _ink("把「墨迹的框」写成手写字")
        self.assertGreaterEqual(height, 100)
        self.assertGreater(width, 2 * height)


if __name__ == "__main__":
    unittest.main()

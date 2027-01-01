"""The depth map off a Mac (depth_model.py): what the model is given, and what is made of its answer."""
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from importlib.util import find_spec
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image

from media_workspace import depth_model
from media_workspace.cli import main
from media_workspace.depth_model import HEIGHT, WIDTH, compute_depth, read_upright
from media_workspace.picture_model import _encoded, _field

TURN = Image.Transpose


def brightness_model() -> bytes:
    """depth = the mean of the three colours, as an ONNX file made by hand."""
    def number(field, value):
        return _encoded(field << 3) + _encoded(value)

    def value(field, name, *shape):
        sizes = b"".join(_field(1, number(1, size) if size else _field(2, b"any")) for size in shape)
        return _field(field, _field(1, name) + _field(2, _field(1, number(1, 1) + _field(2, sizes))))

    axes = _field(5, _field(1, b"axes") + number(8, 1) + number(20, 7))
    keep = _field(5, _field(1, b"keepdims") + number(3, 0) + number(20, 2))
    node = _field(1, _field(1, b"pixel_values") + _field(2, b"depth") + _field(4, b"ReduceMean") + axes + keep)
    graph = node + _field(2, b"brightness") + value(11, b"pixel_values", 1, 3, 0, 0) + value(12, b"depth", 1, 0, 0)
    return number(1, 8) + _field(2, b"\x01") + _field(7, graph) + _field(8, _field(1, b"") + number(2, 17))


class DepthModelTests(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        # Dark on the left, bright on the right, and a bright top: no two turns of it look alike.
        across = np.tile(np.linspace(0, 200, 90, dtype=np.uint8), (60, 1))
        across[:12] = 255
        self.scene = Image.fromarray(across).convert("RGB")

    def write(self, name, image, turn=None, **options):
        path = self.folder / name
        if turn:
            tag = Image.Exif()
            tag[0x0112] = turn
            options["exif"] = tag.tobytes()
        image.save(path, **options)
        return path

    def assert_upright(self, path, orientation, size=(90, 60)):
        picture, width, height = read_upright(path, orientation)
        self.assertEqual((picture.size, picture.mode, width, height), ((WIDTH, HEIGHT), "RGB", *size))
        seen = np.asarray(picture.convert("L"), np.float32)
        expected = np.asarray(self.scene.convert("L").resize((WIDTH, HEIGHT), Image.Resampling.BILINEAR), np.float32)
        self.assertLess(np.abs(seen - expected).mean(), 4, path.name)

    def test_the_photo_is_read_the_way_up_the_editor_shows_it(self):
        sideways = self.scene.transpose(TURN.ROTATE_90)
        self.assert_upright(self.write("plain.png", self.scene), 1)
        self.assert_upright(self.write("turned.jpg", sideways, 6, quality=95), 6)
        self.assert_upright(self.write("mirrored.jpg", self.scene.transpose(TURN.FLIP_LEFT_RIGHT), 2, quality=95), 2)
        # An AVIF is turned by its container, whatever the caller says.
        self.assert_upright(self.write("turned.avif", sideways, 6, quality=90), 1)
        # And not by its XMP, which the editor does not read.
        xmp = b'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description tiff:Orientation="3"/></x:xmpmeta>'
        self.assert_upright(self.write("noted.avif", self.scene, quality=90, xmp=xmp), 1)

    def test_a_photo_whose_exif_cannot_be_read_has_its_depth(self):
        self.assert_upright(self.write("broken.jpg", self.scene, quality=95, exif=b"Exif\0\0no TIFF header"), 1)

    def test_a_tag_the_editor_does_not_turn_by_is_no_turn(self):
        # A WebP's: the editor shows it as it is stored.
        picture, width, height = read_upright(self.write("tagged.webp", self.scene, 6, lossless=True), 1)
        self.assertEqual((width, height), (90, 60))
        self.assertGreater(np.asarray(picture)[:60].mean(), 250)

    def test_every_kind_of_pixel_is_seen_as_it_looks(self):
        grey = self.scene.convert("L")
        self.assert_upright(self.write("grey.png", grey), 1)
        self.assert_upright(self.write("grey16.png", Image.fromarray(np.asarray(grey, np.uint16) * 257)), 1)
        self.assert_upright(self.write("cmyk.jpg", self.scene.convert("CMYK"), quality=95), 1)
        self.assert_upright(self.write("indexed.gif", self.scene.quantize(255)), 1)
        self.assert_upright(self.write("plain.bmp", self.scene), 1)

    def test_what_is_see_through_is_black(self):
        photo = Image.new("RGBA", (80, 60), (255, 255, 255, 255))
        photo.paste((255, 255, 255, 0), (0, 0, 40, 60))
        seen = np.asarray(read_upright(self.write("half.png", photo), 1)[0])
        self.assertEqual((seen[:, : WIDTH // 2 - 8].max(), seen[:, WIDTH // 2 + 8 :].min()), (0, 255))
        # Of a grey PNG, one of its greys.
        for depth in (np.uint8, np.uint16):
            grey = np.full((60, 80), np.iinfo(depth).max, depth)
            key = np.iinfo(depth).max // 2
            grey[:, :40] = key
            seen = np.asarray(read_upright(self.write("keyed.png", Image.fromarray(grey), transparency=key), 1)[0])
            self.assertEqual((seen[:, : WIDTH // 2 - 8].max(), seen[:, WIDTH // 2 + 8 :].min()), (0, 255))

    def test_the_map_goes_from_0_the_farthest_to_255_the_nearest(self):
        given = []

        def infer(_model, pixels):
            given.append(pixels)
            return np.linspace(-3, 9, HEIGHT * WIDTH, dtype=np.float32).reshape(1, HEIGHT, WIDTH)

        target = self.folder / "map.tmp"
        with patch.object(depth_model, "_infer", infer):
            said = compute_depth(self.write("white.png", Image.new("RGB", (30, 20), "white")), target, Path("model"))
        self.assertEqual(said, {"space": "S1", "width": WIDTH, "height": HEIGHT, "srcW": 30, "srcH": 20})
        self.assertEqual((given[0].shape, given[0].dtype), ((1, 3, HEIGHT, WIDTH), np.float32))
        np.testing.assert_allclose(given[0][0, :, 0, 0], [2.2489, 2.4286, 2.64], rtol=1e-4)
        with Image.open(target) as image:
            self.assertEqual((image.format, image.mode, image.size), ("PNG", "RGBA", (WIDTH, HEIGHT)))
            values = np.asarray(image)
        self.assertEqual((values[0, 0].tolist(), values[-1, -1].tolist()), ([0, 0, 0, 255], [255] * 4))

    def test_a_flat_answer_is_a_flat_map_and_no_numbers_are_an_error(self):
        photo, target = self.write("grey.png", Image.new("RGB", (30, 20), "grey")), self.folder / "map.tmp"
        with patch.object(depth_model, "_infer", return_value=np.full((1, HEIGHT, WIDTH), 2, np.float32)):
            compute_depth(photo, target, Path("model"))
        self.assertEqual(np.asarray(Image.open(target))[..., 0].max(), 0)
        target.unlink()
        with patch.object(depth_model, "_infer", return_value=np.full((1, HEIGHT, WIDTH), np.nan, np.float32)):
            with self.assertRaisesRegex(ValueError, "no numbers"):
                compute_depth(photo, target, Path("model"))
        self.assertFalse(target.exists())

    def test_the_command_answers_in_json_with_no_catalog_open(self):
        photo, target = self.write("upright.jpg", self.scene), self.folder / "map.tmp"
        command = ["compute-depth", "--source", str(photo), "--target", str(target), "--model", "model", "--orientation", "6"]
        with patch.object(depth_model, "_infer", return_value=np.zeros((1, HEIGHT, WIDTH), np.float32)), redirect_stdout(io.StringIO()) as said:
            self.assertEqual(main(command), 0)
        self.assertEqual(json.loads(said.getvalue()), {"space": "S1", "width": WIDTH, "height": HEIGHT, "srcW": 60, "srcH": 90})
        self.assertTrue(target.exists())

        for error, words in ((RuntimeError("no kernel\nfor this node"), "no kernel"), (MemoryError(), "MemoryError")):
            with patch.object(depth_model, "_infer", side_effect=error), redirect_stderr(io.StringIO()) as why:
                self.assertEqual(main(command), 1)
            self.assertEqual(why.getvalue(), f"Depth inference failed: {words}\n")

    @unittest.skipUnless(find_spec("onnxruntime"), "the ONNX runtime is not installed")
    def test_the_runtime_runs_a_model_from_its_file(self):
        model = self.folder / "brightness.onnx"
        model.write_bytes(brightness_model())
        target = self.folder / "map.tmp"
        compute_depth(self.write("scene.png", self.scene), target, model)
        seen = np.asarray(Image.open(target))[..., 0].astype(np.float32)
        expected = np.asarray(self.scene.convert("L").resize((WIDTH, HEIGHT), Image.Resampling.BILINEAR), np.float32)
        self.assertLess(np.abs(seen - expected).max(), 2)


if __name__ == "__main__":
    unittest.main()

"""The picture model's files, read where they are (picture_model.py)."""
import os
import struct
import sys
import tempfile
import unittest
from importlib.util import find_spec
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

from media_workspace import picture_model
from media_workspace.picture_model import _encoded, _field


def number(field, value):
    return _encoded(field << 3) + _encoded(value)


def tensor(name, values):
    values = np.asarray(values, "<f4")
    return _field(5, b"".join(number(1, size) for size in values.shape) + number(2, 1) + _field(8, name.encode()) + _field(9, values.tobytes()))


def value(field, name, *shape):
    dimensions = b"".join(_field(1, number(1, size)) for size in shape)
    return _field(field, _field(1, name.encode()) + _field(2, _field(1, number(1, 1) + _field(2, dimensions))))


def small_model(weights, offset):
    """y = x @ weights + offset, as an ONNX file made by hand."""
    def node(operation, inputs, output):
        return _field(1, b"".join(_field(1, name.encode()) for name in inputs) + _field(2, output.encode()) + _field(4, operation.encode()))

    graph = (node("MatMul", ("x", "weights"), "m") + node("Add", ("m", "offset"), "y") + _field(2, b"small")
             + tensor("weights", weights) + tensor("offset", offset)
             + value(11, "x", 1, weights.shape[0]) + value(12, "y", 1, weights.shape[1]))
    return number(1, 8) + _field(2, b"\x01") + _field(7, graph) + _field(8, _field(1, b"") + number(2, 17))


class PictureModelTests(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, AFTERFRAME_SEMANTIC_DIR=str(self.folder)))
        self.weights = np.random.default_rng(1).normal(size=(24, 40)).astype(np.float32)
        self.offset = np.arange(40, dtype=np.float32)
        self.model = small_model(self.weights, self.offset)
        (self.folder / "small.onnx").write_bytes(self.model)
        self.enterContext(patch.object(picture_model, "FILES", (("onnx/small.onnx", len(self.model), ""),)))

    def test_the_outline_leaves_the_large_weights_in_the_file(self):
        outline = picture_model._outline(self.folder / "small.onnx")
        self.assertLess(len(outline), len(self.model) - self.weights.nbytes + 100)
        self.assertNotIn(self.weights.tobytes(), outline)
        self.assertIn(self.offset.tobytes(), outline)
        at = self.model.index(self.weights.tobytes())
        self.assertIn(b"offset\x12" + bytes([len(str(at))]) + str(at).encode(), outline)
        self.assertNotEqual(at % 4, 0, "as in the real files, the weights do not begin at a multiple of four")

    @unittest.skipUnless(find_spec("onnxruntime"), "the ONNX runtime is not installed")
    def test_the_runtime_reads_them_there(self):
        session = picture_model._session("small.onnx")
        x = np.random.default_rng(2).normal(size=(1, 24)).astype(np.float32)
        np.testing.assert_allclose(session.run(None, {"x": x})[0], x @ self.weights + self.offset, rtol=1e-5, atol=1e-5)
        # The file may go while the model is open, on a system that lets it.
        del session
        (self.folder / "small.onnx").unlink()

    def test_what_is_no_model_is_refused(self):
        (self.folder / "broken.onnx").write_bytes(self.model[:-200])
        with self.assertRaises((ValueError, IndexError)):
            picture_model._outline(self.folder / "broken.onnx")

    def test_installed_means_every_file_whole_in_a_folder_of_its_own(self):
        self.assertTrue(picture_model.installed())
        with patch.object(Path, "is_junction", return_value=True, create=True):
            self.assertFalse(picture_model.installed())
        (self.folder / "small.onnx").write_bytes(self.model[:-1])
        self.assertFalse(picture_model.installed())
        with self.assertRaisesRegex(ValueError, "not installed"), patch.dict("sys.modules", onnxruntime=unittest.mock.Mock()):
            picture_model._session("small.onnx")
        (self.folder / "small.onnx").unlink()
        self.assertFalse(picture_model.installed())
        with patch.dict(os.environ):
            del os.environ["AFTERFRAME_SEMANTIC_DIR"]
            self.assertFalse(picture_model.installed())

    def test_a_text_ends_where_it_ends(self):
        given = []

        class Tokenizer:
            """As the published file has it: an end after every text, and 64 places filled up."""
            filled = True

            @classmethod
            def from_file(cls, _path):
                return cls()

            def no_padding(self):
                self.filled = False

            def encode(self, text):
                ids = [*range(10, 10 + len(text.split())), 1]
                return SimpleNamespace(ids=ids + [0] * (64 - len(ids)) * self.filled)

        def run(_names, inputs):
            given.append(inputs["input_ids"])
            return [np.ones((1, picture_model.DIMENSIONS), np.float32)]

        with (patch.dict(sys.modules, tokenizers=SimpleNamespace(Tokenizer=Tokenizer)),
              patch.object(picture_model, "_session", return_value=SimpleNamespace(run=run))):
            encoder = picture_model.TextEncoder()
            for words in (2, 63, 64, 200):
                encoder("a " * words)
        short, full, over, far_over = (ids[0].tolist() for ids in given)
        self.assertEqual(short, [10, 11, 1] + [0] * 61)  # and no second end in the last place
        self.assertEqual(full, [*range(10, 73), 1])
        self.assertEqual((over, far_over), (full, full))
        self.assertTrue(all(ids.shape == (1, 64) and ids.dtype == np.int64 for ids in given))

    def test_the_common_vector_belongs_to_the_model(self):
        size = picture_model.COMMON_PATH.stat().st_size
        self.assertEqual(size, struct.calcsize("<e") * picture_model.DIMENSIONS)


if __name__ == "__main__":
    unittest.main()

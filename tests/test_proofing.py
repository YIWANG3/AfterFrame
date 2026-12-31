"""Soft proofing (proofing.py): which profiles are offered, and the table one becomes.

The printers here are made by these tests: real ones belong to their makers."""
from __future__ import annotations

import base64
import contextlib
import io
import json
import struct
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

from media_workspace import cli, proofing
from media_workspace.color_profiles import adobe_rgb_icc, display_p3_icc

_D50 = (0.9642, 1.0, 0.8249)
PAPER_L, INK_L = 94.0, 16.0


def _s15f16(value: float) -> bytes:
    return struct.pack(">i", round(value * 65536))


def _desc(text: str) -> bytes:
    name = text.encode("ascii") + b"\x00"
    return b"desc" + bytes(4) + struct.pack(">I", len(name)) + name + bytes(78)


def _lab16(lightness: float, a: float, b: float) -> tuple[int, int, int]:
    """ICC v2's 16-bit Lab."""
    return round(lightness * 652.8), round((a + 128) * 256), round((b + 128) * 256)


def _table(channels: int, points: list[tuple[int, ...]], out: int) -> bytes:
    """An mft2 tag with two points an axis and straight curves."""
    head = b"mft2" + bytes(4) + struct.pack(">BBBB", channels, out, 2, 0)
    head += b"".join(_s15f16(v) for v in (1, 0, 0, 0, 1, 0, 0, 0, 1)) + struct.pack(">HH", 2, 2)
    straight = struct.pack(">HH", 0, 65535)
    return head + straight * channels + b"".join(struct.pack(f">{out}H", *point) for point in points) + straight * out


def printer_icc(name: str = "Test Paper", space: bytes = b"RGB ", device: bytes = b"prtr", tables: bool = True) -> bytes:
    """A printer of dull colours on paper of L* 94 with ink of L* 16."""
    channels = 4 if space == b"CMYK" else 3
    to_lab = []
    for index in range(2**channels):
        bits = [(index >> (channels - 1 - i)) & 1 for i in range(channels)]
        red, green, blue = bits if channels == 3 else [(1 - bit) * (1 - bits[3]) for bit in bits[:3]]
        light = 0.25 * red + 0.6 * green + 0.15 * blue
        to_lab.append(_lab16(INK_L + (PAPER_L - INK_L) * light, 40 * (red - green), 40 * (green - blue)))
    # Lab to ink: by lightness alone, which is all these tests ask of it.
    to_ink = []
    for index in range(8):
        level = 65535 if index & 4 else 0
        to_ink.append((level,) * 3 if channels == 3 else (0, 0, 0, 65535 - level))
    tags = [(b"desc", _desc(name)), (b"cprt", b"text" + bytes(4) + b"none\x00"),
            (b"wtpt", b"XYZ " + bytes(4) + b"".join(_s15f16(v * 0.85) for v in _D50))]
    if tables:
        tags += [(b"A2B0", _table(channels, to_lab, 3)), (b"A2B1", _table(channels, to_lab, 3)),
                 (b"B2A0", _table(3, to_ink, channels)), (b"B2A1", _table(3, to_ink, channels))]
    offset, index, data = 132 + 12 * len(tags), b"", b""
    for signature, body in tags:
        body += bytes(-len(body) % 4)
        index += struct.pack(">4sII", signature, offset + len(data), len(body))
        data += body
    body = struct.pack(">I", len(tags)) + index + data
    return (struct.pack(">I", 128 + len(body)) + b"none" + struct.pack(">I", 0x02100000) + device + space + b"Lab "
            + bytes(12) + b"acsp" + bytes(28) + b"".join(_s15f16(v) for v in _D50) + bytes(48) + body)


def points(table: bytes) -> np.ndarray:
    """The table by [blue][green][red]."""
    return np.frombuffer(table, np.uint8).reshape(proofing.GRID, proofing.GRID, proofing.GRID, 4).astype(int)


class TableTest(unittest.TestCase):
    def test_the_paper_is_not_pure_white_and_the_ink_not_black(self) -> None:
        # Swapping LittleCMS's two intents raises nothing: the paper is just 255.
        for space in (b"RGB ", b"CMYK"):
            for intent in proofing.INTENTS:
                with self.subTest(space=space, intent=intent):
                    table = points(proofing.build_table(printer_icc(space=space), intent, True))
                    self.assertLess(table[-1, -1, -1, :3].max(), 250)
                    self.assertGreater(table[-1, -1, -1, :3].min(), 200)
                    self.assertGreater(table[0, 0, 0, :3].min(), 15)

    def test_without_the_paper_white_stays_white(self) -> None:
        for space in (b"RGB ", b"CMYK"):
            with self.subTest(space=space):
                table = points(proofing.build_table(printer_icc(space=space), "relative", False))
                self.assertGreaterEqual(table[-1, -1, -1, :3].min(), 254)
                self.assertLess(table[0, 0, 0, :3].max(), 8)

    def test_the_distance_is_of_what_the_printer_cannot_print(self) -> None:
        table = points(proofing.build_table(printer_icc(), "relative", True))
        limit = 5 * proofing.DISTANCE_SCALE
        self.assertGreater(table[0, -1, 0, 3], limit)       # pure green
        self.assertLess(table[-1, -1, -1, 3], limit)        # the paper itself
        self.assertEqual(table[0, 0, 0, 3], 0)              # near black is never marked
        self.assertEqual(table[4, 0, 0, 3], 0)

    def test_red_varies_fastest(self) -> None:
        grid = np.asarray(proofing._grid()).reshape(-1, 3)
        self.assertEqual(grid[1].tolist(), [8, 0, 0])
        self.assertEqual(grid[proofing.GRID].tolist(), [0, 8, 0])
        self.assertEqual(grid[proofing.GRID**2].tolist(), [0, 0, 8])

    def test_the_table_is_in_display_p3(self) -> None:
        # P3's green primary, XYZ 0.29198 0.69225 0.04189 under D50, as Lab.
        lab = proofing.ImageCms.createProfile("LAB")
        green = proofing.Image.new("RGB", (1, 1), (0, 255, 0))
        out = proofing._lab(proofing._apply(green, proofing.ImageCms.buildTransform(
            proofing._open(display_p3_icc()), lab, "RGB", "LAB", proofing.INTENTS["relative"])))[0]
        for value, expected in zip(out, (86.6, -106.5, 102.9), strict=True):
            self.assertAlmostEqual(float(value), expected, delta=1.5)


class ProfilesTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.imported = self.root / "imported"
        self.system = self.root / "system"
        self.system.mkdir()

    def names(self) -> list[tuple[str, str]]:
        return [(e["name"], e["source"]) for e in proofing.list_profiles([("imported", self.imported), ("system", self.system)])]

    def refused(self, data: bytes) -> str:
        source = self.root / "given.icc"
        source.write_bytes(data)
        with self.assertRaises(proofing.UnusableProfile) as caught:
            proofing.import_profile(source, self.imported)
        self.assertFalse(self.imported.exists())
        return caught.exception.reason

    def test_only_printers_of_colour_are_listed(self) -> None:
        deep = self.system / "maker" / "Profiles"
        deep.mkdir(parents=True)
        (deep / "matte.ICM").write_bytes(printer_icc("Matte"))
        (deep / "press.icc").write_bytes(printer_icc("Press", b"CMYK"))
        (deep / "gray.icc").write_bytes(printer_icc("Gray", b"GRAY"))
        (deep / "screen.icc").write_bytes(adobe_rgb_icc())
        (deep / "broken.icc").write_bytes(b"not a profile")
        (deep / "readme.txt").write_bytes(printer_icc("Not by its name"))
        self.assertEqual(self.names(), [("Matte", "system"), ("Press", "system")])

    def test_the_same_profile_is_listed_once_and_namesakes_by_their_files(self) -> None:
        (self.system / "a.icc").write_bytes(printer_icc("Glossy"))
        (self.system / "b.icc").write_bytes(printer_icc("Glossy"))
        self.assertEqual(self.names(), [("Glossy", "system")])
        (self.system / "c.icc").write_bytes(printer_icc("Glossy", b"CMYK"))
        self.assertEqual(self.names(), [("Glossy (a)", "system"), ("Glossy (c)", "system")])

    def test_an_import_is_a_copy_made_once(self) -> None:
        source = self.root / "Fine Art.icm"
        source.write_bytes(printer_icc("Fine Art"))
        first = proofing.import_profile(source, self.imported)
        self.assertEqual(proofing.import_profile(source, self.imported), first)
        self.assertEqual([f.name for f in self.imported.iterdir()], ["Fine Art.icc"])
        # Another profile of the same file name keeps both.
        source.write_bytes(printer_icc("Fine Art 2"))
        self.assertNotEqual(proofing.import_profile(source, self.imported)["id"], first["id"])
        self.assertEqual(sorted(f.name for f in self.imported.iterdir()), ["Fine Art (2).icc", "Fine Art.icc"])
        source.unlink()
        self.assertEqual(self.names(), [("Fine Art", "imported"), ("Fine Art 2", "imported")])

    def test_why_a_file_is_refused(self) -> None:
        self.assertEqual(self.refused(adobe_rgb_icc()), "not_printer")
        self.assertEqual(self.refused(printer_icc(space=b"GRAY")), "gray")
        self.assertEqual(self.refused(b"not a profile"), "unreadable")
        self.assertEqual(self.refused(printer_icc(tables=False)), "unreadable")
        self.assertEqual(self.refused(printer_icc()[:200]), "unreadable")


class CommandsTest(unittest.TestCase):
    def run_cli(self, *argv: str) -> object:
        out = io.StringIO()
        with contextlib.redirect_stdout(out), mock.patch.object(cli, "ensure_catalog", side_effect=AssertionError("needs no catalog")):
            self.assertEqual(cli.main(["--catalog", "/nowhere", *argv]), 0)
        return json.loads(out.getvalue())

    def test_import_list_and_table(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            source, imported = Path(tmp) / "Matte.icc", Path(tmp) / "kept"
            source.write_bytes(printer_icc("Matte"))
            added = self.run_cli("proof-import", "--source", str(source), "--imported", str(imported))
            (entry,) = self.run_cli("proof-profiles", "--imported", str(imported), "--folder", str(Path(tmp) / "none"))
            self.assertEqual(entry["id"], added["id"])
            table = ["proof-table", "--path", entry["path"], "--id", entry["id"]]
            shown, plain = self.run_cli(*table, "--paper"), self.run_cli(*table, "--intent", "perceptual")
            self.assertEqual(shown["size"], proofing.GRID)
            self.assertEqual(len(base64.b64decode(shown["table"])), proofing.GRID**3 * 4)
            self.assertNotEqual(shown["table"], plain["table"])
            # Another file is there now: not the one that was chosen.
            Path(entry["path"]).write_bytes(printer_icc("Glossy"))
            self.assertEqual(self.run_cli(*table), {"problem": "missing"})
            Path(entry["path"]).unlink()
            self.assertEqual(self.run_cli(*table), {"problem": "missing"})


if __name__ == "__main__":
    unittest.main()

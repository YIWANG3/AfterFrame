#!/usr/bin/env python3
"""The fixtures for e2e/79-more-formats.spec.js and the Opus tests, made once on a Mac:

    python3 make-format-fixtures.py

- layered.psd: the HEIC fixture (../heic/iphone-style.heic) rewritten as a
  Photoshop file by sips at 320 px — a flattened composite, which is what
  Pillow and Image I/O read. Chromium can't decode PSD, so the lightbox gets
  it through the same JPEG transcode as HEIC (electron/media/protocol.js).
- pixel.gif / pixel.bmp: a 64×48 gradient from Pillow (the GIF palettised).
- clip.mts / clip.3gp: three seconds of ffmpeg's test pattern as H.264 with a
  keyframe every 12 frames and B-frames, as a camcorder writes it, in an
  MPEG-TS container (AVCHD) and a 3GP one. AVFoundation reads both
  (`video-tool probe` and `poster` succeed), as does the FFmpeg the Windows
  build bundles. Not a one-second clip: MPEG-TS has no index, so FFmpeg seeks
  it by position and lands on the keyframe at or after the target — in a clip
  with a single keyframe, the poster's seek to 0.5 s found no frame at all.
- tone.opus: three seconds of a pulsing tone in an Ogg container, with a title
  and an artist. For 178-audio, 223-catalog-sources and the Python tests.
- turned.jxl / clear.jxl (237-jpeg-xl): a red, green, blue and yellow corner on
  grey, 900×600. Pillow, sips and this ffmpeg write no JPEG XL, so this script
  doesn't make them: libjxl did, from its C API at distance 1. `turned` is
  Display P3 in a container, with the camera, date and ISO in its EXIF and the
  orientation 6 (600×900 upright: blue, red, yellow, green from the top left).
  `clear` is sRGB and goes from transparent at the top to opaque at the bottom.
- hdr.jxl / moving.jxl (tests/test_jxl_image.py), 120×80, by the FFmpeg of the
  Windows builds (libjxl, distance 1): four bands in PQ and BT.2020, which are
  18 % grey, sRGB's 200, 40, 40, white at 203 cd/m² and white at 1000; and an
  animation of a red frame and two blue ones.

The HEIF-family files the spec imports (.HIF, .heif) are the HEIC fixture
copied under those names at test time: the bytes are the same format.
"""
from __future__ import annotations

import subprocess
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
HEIC = HERE.parent / "heic" / "iphone-style.heic"


def main() -> int:
    subprocess.run(["sips", "-s", "format", "psd", "-Z", "320", str(HEIC), "--out", str(HERE / "layered.psd")], check=True, capture_output=True)
    width, height = 64, 48
    gradient = Image.new("RGB", (width, height))
    gradient.putdata([(x * 255 // width, y * 255 // height, 80) for y in range(height) for x in range(width)])
    gradient.save(HERE / "pixel.bmp")
    gradient.convert("P", palette=Image.Palette.ADAPTIVE).save(HERE / "pixel.gif")
    pattern = ["-f", "lavfi", "-i", "testsrc2=size=160x90:rate=25"]
    h264 = ["-t", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "12", "-bf", "2"]
    subprocess.run(["ffmpeg", "-v", "error", "-y", *pattern, "-f", "lavfi", "-i", "sine=frequency=440", *h264, "-c:a", "aac", "-f", "mpegts", str(HERE / "clip.mts")], check=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", *pattern, *h264, "-an", "-f", "3gp", str(HERE / "clip.3gp")], check=True)
    pulse = "[0][1]amultiply,volume=0.3"
    tags = ["-metadata", "title=Night Drive", "-metadata", "artist=Sea Breeze"]
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-f", "lavfi", "-i", "sine=frequency=3:duration=3", "-filter_complex", pulse, *tags, "-c:a", "libopus", "-b:a", "24k", str(HERE / "tone.opus")], check=True)
    for name in ("layered.psd", "pixel.gif", "pixel.bmp", "clip.mts", "clip.3gp", "tone.opus"):
        print(f"{name}: {(HERE / name).stat().st_size // 1024} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

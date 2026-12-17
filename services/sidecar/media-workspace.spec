# PyInstaller build of the sidecar, for macOS and Windows:
#
#   cd services/sidecar
#   pyinstaller media-workspace.spec --distpath dist --noconfirm
#
# It writes dist/media-workspace/ (one folder, not one file: a one-file build
# unpacks itself on every start). electron-builder ships that folder as
# Resources/sidecar/media-workspace, and the app runs media-workspace(.exe)
# inside it (electron/sidecar/transport.js). Build on the platform you ship:
# PyInstaller does not cross-compile.
#
# Install the sidecar with the extras the release should carry first, e.g.
# `pip install -e ".[jimeng]" pyinstaller`: modules imported lazily (Pillow's
# HEIF plugin, the Volcengine SDK) are bundled only when they are installed.

from importlib.util import find_spec
import os
import sys

from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata

# pathex below only reaches Analysis. The collect_* calls run first, and unless
# media_workspace is pip-installed they can't import it and collect nothing,
# with only a warning.
sys.path.insert(0, os.path.join(SPECPATH, "src"))

hiddenimports = collect_submodules("media_workspace")
# media_workspace/data: the offline gazetteer, country borders and names, the
# simplified/traditional Chinese table, and the annotation system prompt.
datas = collect_data_files("media_workspace")
if not datas:
    raise SystemExit("media-workspace.spec: no media_workspace/data files found")

# LibRaw, through rawpy, reads every RAW (raw_decode.py). It's imported where
# it's used, so a build without it would only fail on the first RAW. Its
# dist-info carries the LibRaw (LGPL-2.1) and rawpy (MIT) licence texts.
try:
    import rawpy  # noqa: F401
except ImportError:
    raise SystemExit("media-workspace.spec: rawpy is not installed (pip install -e .)") from None
hiddenimports.append("rawpy")
datas += copy_metadata("rawpy")

# Fail at package time when the optional runtime is incomplete. Include
# distribution metadata and license files alongside the native extensions.
if sys.platform == "win32" or find_spec("onnxruntime") or find_spec("tokenizers"):
    import onnxruntime
    from tokenizers import Tokenizer

    if not Tokenizer or "CPUExecutionProvider" not in onnxruntime.get_available_providers():
        raise SystemExit("Local search requires the ONNX CPU runtime")
    datas += copy_metadata("onnxruntime")
    datas += copy_metadata("tokenizers")

# The Windows offline recognizer reads these ONNX files and config.yaml
# relative to its package. A missing wheel must fail the release build.
if sys.platform == "win32":
    ocr_data = collect_data_files("rapidocr_onnxruntime")
    if len([file for file, _ in ocr_data if file.endswith(".onnx")]) < 3:
        raise SystemExit("Missing Windows OCR models. Install the sidecar with Python 3.12.")
    datas += ocr_data
    datas += copy_metadata("rapidocr-onnxruntime")

a = Analysis(
    ["entry.py"],
    pathex=["src"],
    datas=datas,
    hiddenimports=hiddenimports,
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="media-workspace",
    console=True,
    upx=False,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    name="media-workspace",
    upx=False,
)

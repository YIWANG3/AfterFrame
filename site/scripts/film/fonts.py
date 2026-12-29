"""The film's title face: 思源宋体 (Noto Serif SC) and, for Latin, Newsreader,
cut down to the words the two home pages say in it.

    python3 site/scripts/film/fonts.py <folder with the two sources>

Run it again whenever a title or a caption changes: film.test.mjs fails when a
character is missing. Needs fontTools. The sources are not in the repository:
    https://github.com/google/fonts  at 8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5
    ofl/notoserifsc/NotoSerifSC[wght].ttf     saved as NotoSerifSC.ttf
    ofl/newsreader/Newsreader[opsz,wght].ttf  saved as Newsreader.ttf
"""
import hashlib
import re
import sys
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SITE = Path(__file__).resolve().parents[2]
OUT = SITE.parent / "docs/assets/film"
FAMILY = "AfterFrame Title"
SHA = {
    "NotoSerifSC": "050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9",
    "Newsreader": "8a08d13f8a6c0d51be379a60af84f945f65369a67e509ee3c3bdcc421254d7c1",
}
# Over and under the baseline, in ems: the characters sit where the system's
# do. In the files, not in the CSS: Safari has no ascent-override.
ASCENT, DESCENT = 0.881, 0.119


def said() -> set[str]:
    """Every character of the titles and the captions, on both pages."""
    text = ""
    for page in ("index.html", "workspace-zh.html"):
        html = (SITE / page).read_text("utf-8")
        text += "".join(a or b for a, b in re.findall(r"<h[12]>(.*?)</h[12]>|<li><p>(.*?)</p>", html))
    return set(re.sub(r"<[^>]+>", "", text))


def cut(source: Path, name: str, out: str, chars: set[int], axes: dict) -> set[int]:
    path = source / f"{name}.ttf"
    if hashlib.sha256(path.read_bytes()).hexdigest() != SHA[name]:
        sys.exit(f"{path} is not the version this was made with")
    font = TTFont(path)
    options = Options()
    options.layout_features = ["kern", "liga", "locl", "mark", "mkmk", "ccmp"]
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    options.notdef_outline = True
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=chars)
    subsetter.subset(font)
    font = instantiateVariableFont(font, axes)
    em = font["head"].unitsPerEm
    up, down = round(ASCENT * em), round(DESCENT * em)
    font["hhea"].ascent, font["hhea"].descent, font["hhea"].lineGap = up, -down, 0
    os2 = font["OS/2"]
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = up, -down, 0
    os2.usWinAscent, os2.usWinDescent = up, down
    os2.version = max(os2.version, 4)
    os2.fsSelection |= 1 << 7
    for record in font["name"].names:
        new = {1: FAMILY, 3: f"{FAMILY} {name}", 4: FAMILY, 6: FAMILY.replace(" ", "")}.get(record.nameID)
        if new:
            record.string = new
    font.flavor = "woff"
    font.save(OUT / out)
    print(out, len(font.getBestCmap()), "characters", round((OUT / out).stat().st_size / 1024), "KB")
    return set(font.getBestCmap())


def ranges(chars: set[int]) -> str:
    runs: list[list[int]] = []
    for c in sorted(chars):
        if runs and c == runs[-1][1] + 1:
            runs[-1][1] = c
        else:
            runs.append([c, c])
    return ", ".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in runs)


def main() -> None:
    source = Path(sys.argv[1])
    words = {ord(c) for c in said()}
    latin = set(range(0x20, 0x7F)) | {ord(c) for c in "’‘“”–…"}
    han = {c for c in words if c >= 0x2E80} | {ord(c) for c in "，。、：；？！「」"}
    css = SITE / "film.css"
    text = css.read_text("utf-8")
    for name, out, chars, axes in (
        ("Newsreader", "title-latin.woff", latin, {"wght": (300, 400), "opsz": (28, 72)}),
        ("NotoSerifSC", "title-zh.woff", han, {"wght": (300, 400)}),
    ):
        got = cut(source, name, out, chars, axes)
        text, n = re.subn(rf'({re.escape(out)}".*?unicode-range: )[^;]*;', lambda m: f"{m.group(1)}{ranges(got)};", text, flags=re.S)
        assert n == 1, out
    css.write_text(text, "utf-8")


main()

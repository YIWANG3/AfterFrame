"""The site's type: 思源宋体 (Noto Serif SC) and, for Latin, Newsreader, cut down
to the words its pages say.

    python3 site/scripts/film/fonts.py <folder with the sources>

Run it again whenever a page's words change: film.test.mjs fails when a character
is missing. Needs fontTools. The sources are not in the repository:
    https://github.com/google/fonts  at 8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5
    ofl/notoserifsc/NotoSerifSC[wght].ttf     saved as NotoSerifSC.ttf
    ofl/newsreader/Newsreader[opsz,wght].ttf  saved as Newsreader.ttf
Newsreader has all of ASCII whatever the pages say: without its source,
title-latin.woff stays as it is.

title-zh.woff is what the Chinese home page says, text-zh.woff what the other
pages say on top of that, signs.woff the arrows and the like, for both languages.
"""
import hashlib
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SITE = Path(__file__).resolve().parents[2]
OUT = SITE.parent / "docs/assets/film"
FAMILY = "AfterFrame Serif"
SHA = {
    "NotoSerifSC": "050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9",
    "Newsreader": "8a08d13f8a6c0d51be379a60af84f945f65369a67e509ee3c3bdcc421254d7c1",
}
# Over and under the baseline, in ems: the characters sit where the system's
# do. In the files, not in the CSS: Safari has no ascent-override.
ASCENT, DESCENT = 0.881, 0.119


VOID = {"area", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
# The windows redrawn from the app are in the system's face, these two labels aside.
APP, NOT_APP = {"lib", "ed-win", "mk-card", "find-ui", "org", "ppl"}, {"mk-lut", "mk-cut"}


class Words(HTMLParser):
    """What a page says in the site's face."""

    def __init__(self) -> None:
        super().__init__()
        self.open: list[tuple[str, bool]] = []
        self.said = ""

    def handle_starttag(self, tag, attrs):
        if tag in VOID:
            return
        classes = set((dict(attrs).get("class") or "").split())
        out = bool(self.open) and self.open[-1][1]
        if tag in ("head", "script", "style", "svg", "pre", "code") or classes & APP:
            out = True
        if classes & NOT_APP:
            out = False
        self.open.append((tag, out))
        # The download button's own words for each build.
        self.said += dict(attrs).get("data-label") or ""

    def handle_endtag(self, tag):
        if tag in VOID:  # <br /> is a start and an end
            return
        while self.open and self.open.pop()[0] != tag:
            pass

    def handle_data(self, data):
        if self.open and not self.open[-1][1]:
            self.said += data


def said(*pages: str) -> set[str]:
    words = Words()
    for page in pages:
        words.feed((SITE / page).read_text("utf-8"))
    return set(words.said)


def cut(source: Path, name: str, out: str, chars: set[int], axes: dict) -> set[int]:
    path = source / f"{name}.ttf"
    if hashlib.sha256(path.read_bytes()).hexdigest() != SHA[name]:
        sys.exit(f"{path} is not the version this was made with")
    font = TTFont(path)
    options = Options()
    options.layout_features = ["kern", "liga", "locl", "mark", "mkmk", "ccmp", "halt", "chws"]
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
    latin = set(range(0x20, 0x7F)) | {ord(c) for c in "’‘“”–…"}
    # What is typed on the home page, and the version on the download page.
    typed = re.search(r"say: '([^']*[\u4e00-\u9fff][^']*)'", (SITE / "film.js").read_text("utf-8"))[1]
    # All the marks in the one file: they only close up on each other within a font.
    marks = set("，。、：；？！「」（）《》“”‘’…")
    home = {ord(c) for c in said("workspace-zh.html") | set(typed) | marks}
    chinese = home | {ord(c) for c in said("download-zh.html", "guide-zh.html", "privacy-zh.html") | set("版本")}
    every = chinese | {ord(c) for c in said("index.html", "download.html", "guide.html", "privacy.html")}
    signs = {c for c in every if 0x7F < c < 0x2E80} - latin
    # A Chinese page's quotation marks are a character wide: the Chinese file has them too.
    han = {c for c in chinese if c >= 0x2E80 or c in latin and c > 0x7F}
    css = SITE / "theme.css"
    text = css.read_text("utf-8")
    for name, out, chars, axes in (
        ("Newsreader", "title-latin.woff", latin, {"wght": (300, 400), "opsz": (28, 72)}),
        ("NotoSerifSC", "signs.woff", signs, {"wght": (300, 600)}),
        ("NotoSerifSC", "title-zh.woff", han & home, {"wght": (300, 600)}),
        ("NotoSerifSC", "text-zh.woff", han - home, {"wght": (300, 600)}),
    ):
        if name == "Newsreader" and not (source / f"{name}.ttf").exists():
            print(out, "kept: no", f"{name}.ttf")
            continue
        got = cut(source, name, out, chars, axes)
        if chars - got:
            print("  not in it:", "".join(map(chr, sorted(chars - got))))
        text, n = re.subn(rf'({re.escape(out)}".*?unicode-range: )[^;]*;', lambda m: f"{m.group(1)}{ranges(got)};", text)
        assert n == 1, out
    css.write_text(text, "utf-8")


main()

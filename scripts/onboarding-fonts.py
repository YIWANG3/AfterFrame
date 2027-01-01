"""The serif of the onboarding's titles (index.css, .chalk-title), cut down to the
Chinese characters they have, 思源宋体 (Noto Serif SC), and to basic Latin,
Newsreader, both OFL.

    python3 scripts/onboarding-fonts.py <folder with NotoSerifSC.ttf>

Run it again whenever a title changes (the keys are in titles.json beside the
fonts): onboardingFonts.test.js fails when a character is missing. Needs
fontTools. site/scripts/film/fonts.py says where NotoSerifSC.ttf comes from;
Newsreader is taken from the site's own cut, which has all of ASCII.
"""
import json
import re
import sys
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "apps/desktop/src"
OUT = APP / "assets/fonts/onboarding"
FAMILY = "AfterFrame Title"


def titles(lang: str) -> str:
    words = json.loads((APP / f"i18n/locales/{lang}/app.json").read_text("utf-8"))
    said = ""
    for key in json.loads((OUT / "titles.json").read_text("utf-8")):
        value = words
        for part in key.split("."):
            value = value[part]
        said += value
    return said


def cut(source: Path, out: str, chars: set[int], axes: dict) -> set[int]:
    font = TTFont(source)
    options = Options()
    options.layout_features = ["kern", "liga", "ccmp", "locl", "mark", "mkmk"]
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=chars)
    subsetter.subset(font)
    font = instantiateVariableFont(font, axes)
    for record in font["name"].names:
        if record.nameID in (1, 3, 4):
            record.string = FAMILY
        elif record.nameID == 6:
            record.string = FAMILY.replace(" ", "")
    font.flavor = "woff"
    font.save(OUT / out)
    got = set(font.getBestCmap())
    print(out, len(got), "characters", round((OUT / out).stat().st_size / 1024, 1), "KB")
    return got


def ranges(chars: set[int]) -> str:
    runs: list[list[int]] = []
    for c in sorted(chars):
        if runs and c == runs[-1][1] + 1:
            runs[-1][1] = c
        else:
            runs.append([c, c])
    return ", ".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in runs)


def main() -> None:
    latin = set(range(0x20, 0x7F)) | {ord(c) for c in "’“”…"}
    chinese = {ord(c) for c in titles("zh-CN")} - latin
    css = APP / "index.css"
    text = css.read_text("utf-8")
    for source, out, chars, axes in (
        (ROOT / "docs/assets/film/title-latin.woff", "title-latin.woff", latin, {"wght": 400, "opsz": 36}),
        (Path(sys.argv[1]) / "NotoSerifSC.ttf", "title-zh.woff", chinese, {"wght": 400}),
    ):
        got = cut(source, out, chars, axes)
        if chars - got:
            sys.exit("not in it: " + "".join(map(chr, sorted(chars - got))))
        text, n = re.subn(rf"(onboarding/{re.escape(out)}.*?unicode-range: )[^;]*;", lambda m: f"{m.group(1)}{ranges(got)};", text, flags=re.S)
        assert n == 1, out
    css.write_text(text, "utf-8")


main()

"""Compare offline description ranking on repository fixtures with pinned local weights."""
from collections import Counter, defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image, ImageOps

from media_workspace import semantic
from media_workspace.catalog import CatalogPaths
from media_workspace.preview_service import PreviewService

DESKTOP = Path(__file__).resolve().parents[2] / "apps" / "desktop"
FIXTURES = DESKTOP / "e2e" / "fixtures"
# Each row ends in the short Chinese/English pair. Earlier phrases reproduce
# the original 24-query benchmark on the expanded set.
CASES = [
    ("larry_01 mimi_01 mimi_02 mimi_03 mimi_04", "猫", "猫咪的照片", "找一张小猫的图", "a photo of a cat", "一只猫", "cat"),
    ("bo_01 bo_02", "狗", "小狗的照片", "帮我找一张有狗的图", "a photo of a dog", "黑白色的狗", "black and white dog"),
    ("sealions_01", "海狮", "浮标上的海狮", "几只海狮挤在一起", "sea lions on a buoy", "海上的浮标", "sea lions"),
    ("IMG_0695-Enhanced-NR-3", "夜晚的铁塔", "亮着灯的高塔", "蓝色夜空下的铁塔", "an illuminated tower at night", "深蓝夜空中的高塔", "a tower against a blue night sky"),
    ("B0016108", "梵高自画像", "带画框的油画", "画框里的人物肖像", "a framed painted portrait", "梵高的自画像", "a self portrait of Van Gogh"),
    ("0Y1A6707-9", "旧金山天际线", "城市里的尖顶高楼", "傍晚有月亮和高楼的照片", "a city skyline with the moon", "月亮下的尖顶高楼", "the moon above a skyscraper"),
    ("group_rooftop", "屋顶上的合影", "a group of people on a rooftop"),
    ("luna-morning", "蓝天白云下的帝国大厦", "the Empire State Building under a blue sky"),
    ("luna-evening", "黄昏河边的布鲁克林大桥", "Brooklyn Bridge at dusk"),
    ("mimi_01 mimi_02 mimi_03 mimi_04", "布偶猫", "a ragdoll cat"),
]
LOCAL_CASES = [
    ("帮我找几张海狮挤在一起的照片", "sealions_01"),
    ("我想搜一下浮标，不是狗", "sealions_01"),
    ("相册里有没有灯光亮起来的铁塔", "IMG_0695-Enhanced-NR-3"),
    ("帮我找画框里的油画", "B0016108"),
    ("请给我找一张月亮下的高楼", "0Y1A6707-9"),
    ("找出海边的桥", "luna-evening"),
    ("Can you find the three people posing together?", "group_rooftop"),
    ("I'd like to see the Brooklyn Bridge at sunset", "luna-evening"),
    ("Show me cats without dogs", "larry_01 mimi_01 mimi_02 mimi_03 mimi_04"),
    ("I remember a photo of a very tall building in the daytime", "luna-morning"),
    ("Please find me a picture of the painting in its frame", "B0016108"),
    ("Find the photograph with a dog, not a cat", "bo_01 bo_02"),
]

MISSING = ["雪山下的湖泊", "水下的海龟", "盘子里的披萨", "白色婚纱", "滑雪的人", "开满樱花的公园",
           "snowy mountains over a lake", "a sea turtle underwater", "pizza on a plate",
           "a white wedding dress", "a person skiing", "a park with cherry blossoms"]


def photos():
    for folder in ("test-images", "real-images", "people-images", "pet-images"):
        for path in sorted((FIXTURES / folder).glob("*.jpg")):
            with Image.open(path) as im:
                im.draft("RGB", (1024, 1024))
                yield path.stem, ImageOps.exif_transpose(im).convert("RGB")
    with TemporaryDirectory() as directory:
        service = PreviewService(CatalogPaths(Path(directory)))
        for path in sorted((FIXTURES / "raw").glob("*.dng")):
            preview = service.output_path(path.stem, "preview")
            service._render_raw(path, preview, "preview", {})
            with Image.open(preview) as im:
                yield path.stem, ImageOps.exif_transpose(im).convert("RGB")


def queries():
    for names, *phrases in CASES:
        for phrase in phrases[:-2]:
            yield "original", phrase, names.split()
        zh, en = phrases[-2:]
        yield "short", zh, names.split()
        yield "short", en, names.split()
        for query in (zh, en):
            for request in requests(query):
                yield "ask-en" if query.isascii() else "ask-zh", request, names.split()
    for phrase, names in LOCAL_CASES:
        yield "varied", phrase, names.split()
    for query in MISSING:
        for phrase in (query, *requests(query)):
            yield "missing", phrase, []


def requests(query):
    if query.isascii():
        yield f"Could you please show me all my pictures of {query}?"
        yield f"Find photos of {query}"
        yield f"Show me {query}"
    else:
        yield f"能不能帮我找一下图库里所有{query}的照片？"
        yield f"请帮我找出{query}的图片"
        yield f"我想搜一下{query}"


def vectors(encoder):
    matrix = []
    names = []
    for name, image in photos():
        # Simulate a burst with a small crop and an alternate resolution.
        w, h = image.size
        small = image.copy()
        small.thumbnail((320, 320))
        for variant in (image, image.crop((w // 20, h // 20, w, h)), small):
            matrix.append(np.frombuffer(encoder.image(variant), dtype="<f2"))
            names.append(name)
    matrix = np.asarray(matrix, dtype=np.float32)
    assert {key for case in CASES for key in case[0].split()} <= set(names)
    return matrix, names


def measure():
    encoder = semantic.Encoder()
    matrix, names = vectors(encoder)
    norms = np.linalg.norm(matrix, axis=1)
    cache = {}
    totals = defaultdict(Counter)
    print(f"{len(set(names))} originals, {len(names)} indexed images, strong >= {semantic._STRONG_COSINE}")
    for group, query, targets in queries():
        for mode, text in (("verbatim", query), ("current", semantic._visual_query(query))):
            if text not in cache:
                cache[text] = (matrix @ encoder.text(text)) / norms
            scores = cache[text]
            order = np.argsort(-scores, kind="stable")
            for strong in (False, True):
                # Keep duplicate frames in the ranking. Count incorrect results
                # once per source per query so a burst can't triple the penalty.
                top = [names[i] for i in order if not strong or float(scores[i]) >= semantic._STRONG_COSINE][:10]
                counts = totals[group, mode, strong]
                counts["queries"] += 1
                hit = bool(set(top).intersection(targets))
                counts["first"] += int(bool(top) and top[0] in targets)
                counts["top10"] += int(hit)
                counts["wrong"] += len(set(top).difference(targets))
                counts["misses"] += int(bool(targets) and not hit)
                distinct = list(dict.fromkeys(names[i] for i in order
                                               if not strong or float(scores[i]) >= semantic._STRONG_COSINE))
                counts["unique"] += int(bool(set(distinct[:10]).intersection(targets)))
                counts["empty"] += int(not top)
                if strong and ((targets and not hit) or (not targets and top)):
                    print("check strong:", mode, query, "=>", top)
    print("group    input     strong   queries  first  top10 misses unique  wrong  empty")
    for (group, mode, strong), counts in totals.items():
        values = (counts[k] for k in ("queries", "first", "top10", "misses", "unique", "wrong", "empty"))
        print(f"{group:8} {mode:9} {str(strong):6}", *(f"{value:6}" for value in values))


if __name__ == "__main__":
    measure()

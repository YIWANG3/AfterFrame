"""How good an answer is. Everything here works on plain numbers: photos are
their place in the library's list."""
from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass, replace

FIRST = 20
MEASURES = ("recall", "precision", "first", "rank", "total", "blank", "hidden", "unnoted", "known")
SAME = 0.02  # a smaller difference between two scores is none


@dataclass
class Score:
    """`recall`: of the photos that must be found, the share that is shown.
    `precision`: of the photos shown that anything is known about, the share
    that is right. `first`: how good the first 20 are (1: nothing better could
    stand there). `rank`: 1 over the place of the first right photo. None:
    there is nothing to say. `total` sums it up.

    With the pictures also `hidden`: the share of the right photos that is
    only among the weaker matches; `unnoted`: of the ones that only their look
    can find, the share that is shown; `known`: the share of the first 20 that
    anything is known about. A photo nothing is known about keeps its place
    and is neither right nor wrong. Were it known, `total` could be more (it is
    right) or less (it is wrong, or one of many right ones that were missed):
    `known` says how much of the answer was judged at all."""

    recall: float | None
    precision: float | None
    first: float | None
    total: float | None
    count: int
    hidden: float | None = None
    known: float | None = None
    rank: float | None = None
    unnoted: float | None = None

    @property
    def blank(self) -> float | None:
        """1: there are right photos, and none of them is shown."""
        return None if self.recall is None else float(self.recall == 0)


def first_page(found: Sequence[int], must: set[int], right: set[int], size: int = FIRST) -> float | None:
    """Normalized discounted gain: 1 for a photo that must be there, a half
    for one that is right too, less the further down it stands."""
    def gain(values: Iterable[float]) -> float:
        return sum(value / math.log2(place + 2) for place, value in enumerate(values))

    best = gain(([1.0] * len(must) + [0.5] * len(right - must))[:size])
    if not best:
        return None
    return gain(1.0 if photo in must else 0.5 if photo in right else 0.0 for photo in found[:size]) / best


def rank(found: Sequence[int], right: set[int]) -> float:
    return next((1 / place for place, photo in enumerate(found, 1) if photo in right), 0.0)


def balance(recall: float | None, precision: float | None) -> float:
    """Their harmonic mean: finding everything with everything else is no use."""
    return 2 * recall * precision / (recall + precision) if recall and precision else 0.0


def score_text(found: Sequence[int], must: set[int], right: set[int], *, nothing: bool = False, judged: set[int] | None = None) -> Score:
    """`judged`: the photos with a known answer, when that isn't all of them."""
    count = len(found)
    if nothing:
        return Score(None, None, None, 0.0 if found else 1.0, count)
    if judged is not None and not judged:
        return Score(None, None, None, None, count)
    told = found if judged is None else [photo for photo in found if photo in judged]
    if judged is not None and not must:  # marked, and every one of them wrong: what is right, nobody said
        return Score(None, 0.0 if told else None, None, None, count)
    recall = len(must.intersection(found)) / len(must) if must else None
    precision = sum(photo in right for photo in told) / len(told) if told else None
    first = first_page(found, must, right)
    return Score(recall, precision, first, (balance(recall, precision) + (first or 0.0)) / 2, count, rank=rank(found, right))


def score_visual(found: Sequence[int], strong: int, must: set[int], right: set[int], judged: set[int], unnoted: set[int] = frozenset()) -> Score:
    """The first `strong` of them are shown, the others are "weaker matches",
    a click away. What is shown is scored, the way words are: a right photo
    that is not is a miss."""
    # What the notes say outright and what they mention is told apart for
    # words, not for a picture: either shows it.
    shown = found[:strong]
    score = score_text(shown, right, right, judged=judged)
    if score.total is None:
        return score
    page = shown[:FIRST]
    return replace(score, hidden=_share(right, found[strong:]), unnoted=_share(right & unnoted, shown),
                   known=sum(photo in judged for photo in page) / len(page) if page else None)


def _share(photos: set[int], found: Sequence[int]) -> float | None:
    return len(photos.intersection(found)) / len(photos) if photos else None


def score_original(found: Sequence[int], strong: int, must: set[int], unnoted: set[int] = frozenset()) -> Score:
    """A sentence about one photo: how far down that photo is. The others
    may fit the sentence as well, so nothing is said of them."""
    shown = found[:strong]
    if not must:  # marked: it is not that photo
        return Score(None, None, None, None, strong)
    first = first_page(shown, must, must) or 0.0
    return Score(_share(must, shown), None, first, first, strong, rank=rank(shown, must), hidden=_share(must, found[strong:]), unnoted=_share(must & unnoted, shown))


def score_absent(strong: int) -> Score:
    """Nothing in the library looks like it: no photo may be a strong match."""
    return Score(None, None, None, 0.0 if strong else 1.0, strong)


def mean(values: Iterable[float | None]) -> float | None:
    known = [value for value in values if value is not None]
    return sum(known) / len(known) if known else None


def percentile(values: Sequence[float], share: float) -> float | None:
    """The nearest-rank percentile."""
    if not values:
        return None
    return sorted(values)[max(0, math.ceil(share * len(values)) - 1)]


def change(old: Score, new: Score) -> str:
    if old.total is None or new.total is None:
        return "unknown"
    difference = new.total - old.total
    return "same" if abs(difference) < SAME else "better" if difference > 0 else "worse"


def gained(*categories: tuple[Sequence[Score], Sequence[Score]]) -> tuple[float, float] | None:
    """How much better the same questions were answered, and roughly how far
    that is to be trusted: 1.96 standard errors to either side, as if no two
    questions were about the same photos. Of several categories each counts
    the same, as in the averages: this is the difference between two of them."""
    middles, errors = [], []
    for old, new in categories:
        by = [after.total - before.total for before, after in zip(old, new, strict=True) if before.total is not None and after.total is not None]
        if len(by) == 1:
            return None
        if by:
            middles.append(middle := sum(by) / len(by))
            errors.append(sum((value - middle) ** 2 for value in by) / (len(by) - 1) / len(by))
    return (sum(middles) / len(middles), 1.96 * math.sqrt(sum(errors)) / len(errors)) if middles else None


def summary(scores: Sequence[Score]) -> dict:
    return {
        "questions": len(scores), "scored": sum(score.total is not None for score in scores),
        **{name: mean(getattr(score, name) for score in scores) for name in MEASURES},
        "empty": sum(score.count == 0 for score in scores),
    }


def as_dict(score: Score) -> dict:
    return asdict(score) | {"blank": score.blank}

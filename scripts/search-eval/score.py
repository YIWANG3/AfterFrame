"""How good an answer is. Everything here works on plain numbers: photos are
their place in the library's list."""
from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass, replace

FIRST = 20
MEASURES = ("recall", "precision", "first", "total", "blank", "hidden", "known")
SAME = 0.02  # a smaller difference between two scores is none


@dataclass
class Score:
    """`recall`: of the photos that must be found, the share that was.
    `precision`: of the photos found, the share that is right. `first`: how
    good the first 20 are (1: nothing better could stand there). None: there
    is nothing to say. `total` sums it up. Of the pictures also `hidden`: the
    share of the right photos that is only among the weaker matches, and
    `known`: the share of the first 20 that anything is known about."""

    recall: float | None
    precision: float | None
    first: float | None
    total: float | None
    count: int
    hidden: float | None = None
    known: float | None = None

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


def balance(recall: float | None, precision: float | None) -> float:
    """Their harmonic mean: finding everything with everything else is no use."""
    return 2 * recall * precision / (recall + precision) if recall and precision else 0.0


def score_text(found: Sequence[int], must: set[int], right: set[int], *, nothing: bool = False, judged: set[int] | None = None) -> Score:
    """`judged`: the photos with a known answer, when that isn't all of them.
    The others are passed over, as if they had not been found."""
    count = len(found)
    if nothing:
        return Score(None, None, None, 0.0 if found else 1.0, count)
    if judged is not None:
        found = [photo for photo in found if photo in judged]
        if not judged:
            return Score(None, None, None, None, count)
        if not must:  # marked, and every one of them wrong
            return Score(None, 0.0 if found else None, None, 0.0 if found else 1.0, count)
    recall = len(must.intersection(found)) / len(must) if must else None
    precision = sum(photo in right for photo in found) / len(found) if found else None
    first = first_page(found, must, right)
    return Score(recall, precision, first, (balance(recall, precision) + (first or 0.0)) / 2, count)


def score_visual(found: Sequence[int], strong: int, must: set[int], right: set[int], judged: set[int]) -> Score:
    """The first `strong` of them are shown, the others are "weaker matches",
    a click away. What is shown is scored, the way words are: a right photo
    that is not is a miss."""
    # What the notes say outright and what they mention is told apart for
    # words, not for a picture: either shows it.
    score = score_text(found[:strong], right, right, judged=judged)
    if not right:
        return replace(score, count=strong)
    page = found[:min(strong, FIRST)]
    return replace(score, count=strong, hidden=len(right.intersection(found[strong:])) / len(right),
                   known=sum(photo in judged for photo in page) / len(page) if page else None)


def score_original(found: Sequence[int], must: set[int]) -> Score:
    """A sentence about one photo: how far down that photo is. The others
    may fit the sentence as well, so nothing is said of them."""
    place = next((place for place, photo in enumerate(found) if photo in must), None)
    first = 1 / math.log2(place + 2) if place is not None and place < FIRST else 0.0
    return Score(float(place is not None), None, first, first, len(found))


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


def summary(scores: Sequence[Score]) -> dict:
    return {
        "questions": len(scores), "scored": sum(score.total is not None for score in scores),
        **{name: mean(getattr(score, name) for score in scores) for name in MEASURES},
        "empty": sum(score.count == 0 for score in scores),
    }


def as_dict(score: Score) -> dict:
    return asdict(score)

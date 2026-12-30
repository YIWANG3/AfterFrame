"""How good an answer is. Everything here works on plain numbers: photos are
their place in the library's list."""
from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from dataclasses import asdict, dataclass

FIRST = 20
SAME = 0.02  # a smaller difference between two scores is none
VISUAL_LIMIT = 100  # the picture search never answers with more


@dataclass
class Score:
    """`recall`: of the photos that must be found, the share that was.
    `precision`: of the photos found, the share that is right. `first`: how
    good the first 20 are (1: nothing better could stand there). None: there
    is nothing to say. `total` sums it up."""

    recall: float | None
    precision: float | None
    first: float | None
    total: float | None
    count: int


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
    """The picture search ranks; it doesn't decide. So its first 20 are the
    score. `recall` is of the 100 it may answer with, `precision` of the ones
    it calls a strong match."""
    known = [photo for photo in found if photo in judged]
    if not judged or not right:
        return Score(None, None, None, None if not judged else 0.0, strong)
    sure = [photo for photo in found[:strong] if photo in judged]
    recall = sum(photo in right for photo in known) / min(VISUAL_LIMIT, len(right))
    precision = sum(photo in right for photo in sure) / len(sure) if sure else None
    # What the notes say outright and what they mention is told apart for
    # words, not for a picture: either shows it.
    first = first_page(known, right, right)
    return Score(min(1.0, recall), precision, first, first, strong)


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
        **{name: mean(getattr(score, name) for score in scores) for name in ("recall", "precision", "first", "total")},
        "empty": sum(score.count == 0 for score in scores),
    }


def as_dict(score: Score) -> dict:
    return asdict(score)

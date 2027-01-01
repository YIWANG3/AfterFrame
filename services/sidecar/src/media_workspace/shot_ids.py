"""What a camera's own numbers (metadata.capture_ids) say of two files: one
shot or two. Nothing, mostly, but where both have the number."""
from __future__ import annotations

from typing import Any

SAME, CONFLICT, UNKNOWN = "same", "conflict", "unknown"


def capture_ids_of(value: dict[str, Any] | None) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def serial_relation(image_ids: dict[str, Any], raw_ids: dict[str, Any]) -> str:
    """One body or two. A public and an internal serial are different
    numbers for the same body (a Lightroom export of a Sony RAW): unknown."""
    image_serial, raw_serial = image_ids.get("serial"), raw_ids.get("serial")
    if not image_serial or not raw_serial:
        return UNKNOWN
    image_kind, _, image_value = str(image_serial).partition(":")
    raw_kind, _, raw_value = str(raw_serial).partition(":")
    if image_kind != raw_kind:
        return UNKNOWN
    return SAME if image_value == raw_value else CONFLICT


def shot_relation(image_ids: dict[str, Any], raw_ids: dict[str, Any]) -> str:
    """One shot or two, by the numbers the body gives each shot. Lightroom's
    aux:ImageNumber is the shutter count for some makes only: agreeing with
    it says one shot, differing from it says nothing."""
    same = False
    for key in ("unique_id", "shot_count"):
        image_value, raw_value = image_ids.get(key), raw_ids.get(key)
        if image_value is None or raw_value is None:
            continue
        if image_value != raw_value:
            return CONFLICT
        same = True
    for one, other in ((image_ids, raw_ids), (raw_ids, image_ids)):
        number = one.get("aux_image_number")
        if number is not None and number == other.get("shot_count"):
            same = True
    return SAME if same else UNKNOWN


def subsec_relation(image_ids: dict[str, Any], raw_ids: dict[str, Any]) -> str:
    """The capture time's fraction of a second, to the digits both wrote."""
    image_subsec, raw_subsec = image_ids.get("subsec"), raw_ids.get("subsec")
    if not image_subsec or not raw_subsec:
        return UNKNOWN
    digits = min(len(str(image_subsec)), len(str(raw_subsec)))
    return SAME if str(image_subsec)[:digits] == str(raw_subsec)[:digits] else CONFLICT


def two_shots(one: dict[str, Any] | None, other: dict[str, Any] | None) -> bool:
    """Whether any of them says these can't be one shot."""
    return CONFLICT in (relation(capture_ids_of(one), capture_ids_of(other)) for relation in (serial_relation, shot_relation, subsec_relation))

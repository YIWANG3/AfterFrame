"""When a photo or a video was shot, by the clock here.

A camera writes what its own clock showed, with no zone. A video's file has the
moment, in UTC, kept with a Z at its end (video.py, ffmpeg_video.py): half past
eleven at night in California is the next day in it. Whatever orders by the time
or goes by the day reads both through shot_here(), so that a video is of the
same day in the gallery, the date filter, the statistics and Discover.
"""
from __future__ import annotations

import sqlite3
from datetime import datetime


def shot_here(stamp: str) -> str:
    """SQL for the capture time in the column `stamp`, by the clock here."""
    return f"(CASE WHEN substr({stamp}, -1) = 'Z' THEN clock_here({stamp}) ELSE {stamp} END)"


def _clock_here(stamp: str) -> str:
    seconds, fraction = stamp[:-1][:19], stamp[:-1][19:]
    try:
        here = datetime.fromisoformat(f"{seconds}+00:00").astimezone()
    except (ValueError, OverflowError, OSError):  # no such time, or one Windows doesn't know the clock of
        return seconds + fraction
    return here.replace(tzinfo=None).isoformat() + fraction


def register(connection: sqlite3.Connection) -> None:
    """Not SQLite's own 'localtime': it takes the clock changes of a year before
    1970 or after 2037 from another one."""
    connection.create_function("clock_here", 1, _clock_here)

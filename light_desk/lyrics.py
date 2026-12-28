"""Finds the chorus from time-stamped lyrics. Only times and "this line equals that line" are kept, never the text."""

from __future__ import annotations

import logging
import re
from urllib.parse import quote

log = logging.getLogger("light_desk")
API = "https://lrclib.net/api/get"
Line = tuple[float, int]  # start in seconds, number of the line, equal lines have equal numbers


def parse(text: str) -> list[Line]:
    rows = []
    for row in text.splitlines():
        stamps = re.findall(r"\[(\d+):(\d+(?:\.\d+)?)\]", row)
        words = re.sub(r"[\W_]+", " ", re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", row).lower()).strip()
        rows += [(int(m) * 60 + float(s), words) for m, s in stamps]
    numbers: dict[str, int] = {}
    # an empty line marks the end of singing, number -1
    return [(round(t, 2), numbers.setdefault(w, len(numbers)) if w else -1) for t, w in sorted(rows)][:600]


def stretches(lines: list[Line]) -> tuple[list[tuple[float, float]], list[tuple[float, float]]]:
    """Where the chorus is and where anything is sung, as (start, end). A chorus: several lines in a row that come back later."""
    ends = [min(lines[i + 1][0], t + 7) if i + 1 < len(lines) else t + 5 for i, (t, _) in enumerate(lines)]
    places: dict[int, list[float]] = {}
    for t, n in lines:
        places.setdefault(n, []).append(t)
    again = {n for n, ts in places.items() if n >= 0 and max(ts) - min(ts) > 20}
    sung: list[tuple[float, float]] = []
    chorus: list[list] = []
    before = False
    for (t, n), end in zip(lines, ends, strict=True):
        if n < 0:
            before = False
            continue
        if sung and t - sung[-1][1] < 4:
            sung[-1] = (sung[-1][0], end)
        else:
            sung.append((t, end))
        if n in again:
            if before and t - chorus[-1][1] < 6:
                chorus[-1][1], chorus[-1][2] = end, chorus[-1][2] | {n}
            else:
                chorus.append([t, end, {n}])
        before = n in again
    good = [(a, b) for a, b, ns in chorus if len(ns) >= 2 and b - a >= 6]
    return (good if len(good) >= 2 else []), sung


def names(title: str, artist: str) -> tuple[str, str]:
    """Title without additions such as "Remastered 2011", and only the first artist."""
    plain = re.sub(r"\s+[-–]\s+.*(remaster|version|edit|mix|live|mono|stereo).*$|\s*[(\[][^)\]]*(feat|ft\.|with|remaster|version|edit)[^)\]]*[)\]]", "", title, flags=re.I).strip()
    return plain or title, re.split(r"\s*[/;]\s*|,\s+|\s+feat\.?\s+", artist)[0] or artist


async def look_up(session, title: str, artist: str, duration: float, version: str) -> list[Line] | None:
    """None: could not ask, try again another time. Empty: there are none."""
    for t, a in dict.fromkeys([(title, artist), names(title, artist)]):
        try:
            async with session.get(f"{API}?track_name={quote(t, safe='')}&artist_name={quote(a, safe='')}&duration={round(duration)}", headers={"User-Agent": f"ha-light-desk/{version} (https://github.com/alexregier/ha-light-desk)"}, timeout=10) as r:
                if r.status == 404:
                    continue
                if r.status != 200:
                    return None
                found = parse((await r.json(content_type=None)).get("syncedLyrics") or "")
                if found:
                    return found
        except Exception as e:  # no network, odd answer: the show goes on without
            log.info("No answer about lyrics: %s", type(e).__name__)
            return None
    return []

"""Mood and energy of a song from reccobeats.com. A microphone level cannot tell happy from sad, a catalog can.
If the title is not found there, Deezer knows the ISRC, a number that is the same for one recording everywhere.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from urllib.parse import quote

from lyrics import names

log = logging.getLogger("light_desk")
RECCO, DEEZER = "https://api.reccobeats.com/v1", "https://api.deezer.com"
WANTED = ("energy", "valence", "danceability", "acousticness")


def plain(s: object) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "", s)


def same(title: str, artist: str, duration: float, t: object, artists: list, seconds: float) -> bool:
    """Another catalog, slightly other names: the title has to begin alike, one artist has to match, and so does the length."""
    a, b, who = plain(title), plain(t), plain(artist)
    return bool(a and b and who) and (a.startswith(b) or b.startswith(a)) and any(x and (x in who or who in x) for x in map(plain, artists)) and abs(seconds - duration) <= 6


async def look_up(session, title: str, artist: str, duration: float, version: str) -> dict[str, float] | None:
    """None: could not ask, try again another time. Empty: not found."""

    async def get(url: str) -> dict:
        async with session.get(url, headers={"User-Agent": f"ha-light-desk/{version}", "Accept": "application/json"}, timeout=10) as r:
            if r.status in (400, 404):
                return {}
            r.raise_for_status()
            d = await r.json(content_type=None)
            if isinstance(d, dict) and d.get("error") and d["error"].get("code") != 800:  # Deezer reports a full quota like this, 800 is: no data
                raise ValueError("refused")
            return d if isinstance(d, dict) else {}

    def rows(d: dict, key: str) -> list[dict]:
        x = d.get(key)
        return [r for r in x if isinstance(r, dict)] if isinstance(x, list) else []

    t, a = names(title, artist)
    try:
        found = next((r.get("id") for r in rows(await get(f"{RECCO}/track/search?searchText={quote(f'{t} {a}', safe='')}"), "content")
                      if same(t, a, duration, r.get("trackTitle"), [x.get("name") for x in rows(r, "artists")], float(r.get("durationMs") or 0) / 1000)), None)  # fmt: skip
        if not found:
            hit = next((r for r in rows(await get(f"{DEEZER}/search?q={quote(f'artist:"{a}" track:"{t}"', safe='')}"), "data")
                        if same(t, a, duration, r.get("title"), [(r.get("artist") or {}).get("name")], float(r.get("duration") or 0))), None)  # fmt: skip
            isrc = hit and (hit.get("isrc") or (await get(f"{DEEZER}/track/{int(hit['id'])}")).get("isrc"))
            if isrc and re.fullmatch(r"[A-Z0-9]{12}", str(isrc)):
                found = next((r.get("id") for r in rows(await get(f"{RECCO}/track?ids={isrc}"), "content")), None)
        if not found or not re.fullmatch(r"[0-9a-zA-Z-]{10,40}", str(found)):
            return {}
        d = await get(f"{RECCO}/track/{found}/audio-features")
        out = {k: round(float(d[k]), 2) for k in WANTED if isinstance(d.get(k), (int, float)) and 0 <= d[k] <= 1}
        return out if len(out) == len(WANTED) else {}
    except Exception as e:  # no network, odd answer: the show goes on without
        log.info("No answer about the mood: %s", type(e).__name__)
        return None

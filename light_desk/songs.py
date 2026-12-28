"""Remembers how songs are built. The first time a song plays, its parts are only known as they come.
Meanwhile its loudness is noted every half second. With that the whole song is judged at once, which is
far more reliable, and from the second time on every peak is known in advance. Parts set by hand always win,
and they also teach the limits between calm, verse and peak that all other songs are judged by.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import math
from collections.abc import Callable
from pathlib import Path

import numpy as np

from lyrics import Line, stretches
from repeats import find_chorus

log = logging.getLogger("light_desk")
CELL = 0.5  # seconds
KINDS = ("calm", "verse", "build", "drop", "bridge", "outro")
LEVELS = ("calm", "verse", "drop")  # what loudness tells apart. A build leads to a peak, a bridge is the odd one out before the last
CALM, PEAK = 6.75, 2.5  # dB below the loud parts of the song: more is calm, less is a peak
KEEP_SONGS = 1000
TONES = 40
MIN_PART = 2.0  # seconds
Part = tuple[float, str]


def clean_parts(parts, end: float) -> list[Part]:
    """Sorted, inside the song, neighbours differ, starts at 0. Raises ValueError for anything else than parts."""
    if not isinstance(parts, list) or not 0 < len(parts) <= 200:
        raise ValueError("no parts")
    out: list[Part] = []
    for at, kind in sorted((float(p[0]), p[1]) for p in parts):
        if kind not in KINDS or not math.isfinite(at):
            raise ValueError("unknown part")
        at = max(0.0, at)
        if at >= end:
            continue
        if out and at - out[-1][0] < 0.25:
            out.pop()
        if not out or out[-1][1] != kind:
            out.append((round(at, 2), kind))
    if not out:
        raise ValueError("no parts")
    out[0] = (0.0, out[0][1])
    return out


def kind_at(parts: list[Part], t: float) -> str:
    return next((k for at, k in reversed(parts) if at <= t), parts[0][1])


class Song:
    def __init__(self, title: str, artist: str, duration: float) -> None:
        self.title, self.artist, self.duration = title, artist, duration
        self.cells = np.full((max(1, math.ceil(duration / CELL)), 3), np.nan, np.float32)
        self.count = np.zeros(len(self.cells), np.uint8)  # how often each cell was heard
        self.tones = np.zeros((len(self.cells), TONES), np.float32)  # which notes sound, strongest is 1, all 0: not known
        self.mood: dict[str, float] | None = None  # energy, valence, danceability, acousticness from a catalog, None: not asked yet
        self.plays = 0
        self.mine: list[Part] = []  # set by hand
        self.upto = 0.0  # up to here, the rest was not known yet
        self.parts: list[Part] = []  # found by itself, empty until enough of the song was heard
        self.lines: list[Line] | None = None  # when which line is sung, None: not asked yet
        self.sung_for: list[Line] | None = None
        self.sung: tuple[list, list] | None = None
        self.by_sound = False
        self.ones: list[float] = []  # some moments that are the first beat of a bar
        self.one_by_hand = False

    @property
    def heard(self) -> float:
        return float((self.count > 0).mean())

    def note(self, i: int, value: np.ndarray) -> None:
        if 0 <= i < len(self.cells):
            n = min(int(self.count[i]), 4)  # recent plays keep some weight
            self.cells[i] = value[:3] if n == 0 else (self.cells[i] * n + value[:3]) / (n + 1)
            self.count[i] = n + 1
            tone = value[3:]
            if len(tone) == TONES and tone.max() > 0:
                tone = tone / tone.max()
                self.tones[i] = (self.tones[i] * n + tone) / (n + 1) if self.tones[i].any() else tone
                self.sung = None

    def gaps(self) -> np.ndarray:
        """dB below the loud parts per cell, all bands alike, like Analyzer.gap but with the whole song as the measure."""
        x = np.maximum(self.cells, -60)
        known = ~np.isnan(self.cells[:, 0])
        for b in range(3):
            x[:, b] = np.interp(np.arange(len(x)), np.flatnonzero(known), x[known, b])
        smooth = np.stack([np.convolve(np.pad(x[:, b], 2, "edge"), np.ones(5) / 5, "valid") for b in range(3)], 1)
        gap = np.minimum(np.percentile(smooth, 90, 0) - smooth, 20).mean(1)
        return np.where(smooth.mean(1) < -50, 20, gap)

    def singing(self) -> tuple[list, list]:
        """Chorus and the rest of the singing, from the lyrics. Without them from what comes back in the sound. Worked out once."""
        if self.sung_for is not self.lines or self.sung is None:
            self.sung_for, self.sung = self.lines, stretches(self.lines or [])
            self.by_sound = False
            if not self.sung[0] and self.tones.any(1).mean() > 0.8 and self.heard >= 0.8:
                self.sung = find_chorus(self.tones, self.gaps(), CELL)
                self.by_sound = bool(self.sung[0])
        return self.sung

    def signal(self) -> np.ndarray:
        """gaps(), helped by lyrics or repetition: a chorus counts as louder, other singing as less of a peak."""
        gap = self.gaps()
        chorus, sung = self.singing()
        if chorus:
            t = np.arange(len(gap)) * CELL
            inside = lambda l: np.any([(t >= a - 0.25) & (t < b) for a, b in l], 0)  # noqa: E731
            c, s = inside(chorus), inside(sung)
            gap = np.where(c, gap - 2.5, np.where(s & (gap < CALM - 0.2), np.minimum(gap + 1.5, CALM - 0.2), gap))
        return gap

    def judge(self, limits: tuple[float, float]) -> None:
        if self.heard < 0.8:
            return
        gap, (calm, peak) = self.signal(), limits
        loud = gap[gap < peak]
        if len(loud) > 0.55 * len(gap):  # loud nearly all the time: only the louder half of it can be peaks, if there is one
            cut = split(loud)
            if cut is not None:
                peak = cut
        path = smooth_path(gap, calm, peak)
        n, parts = len(gap), [(0.0, LEVELS[path[0]])]
        for i in range(1, n):
            if path[i] != path[i - 1]:  # the real step is where the sound changes most, close by
                lo, hi = max(2, i - 5), min(n - 2, i + 6)
                at = max(range(lo, hi), key=lambda j: abs(gap[j : j + 2].mean() - gap[j - 2 : j].mean()), default=i)
                parts.append((max(at * CELL, parts[-1][0] + 0.5), LEVELS[path[i]]))
        # Loud from the start on: a song does not open with its peak, so the first loud stretch counts as verse.
        if parts[0][1] == "drop":
            end = parts[1][0] if len(parts) > 1 else self.duration
            parts[0] = (0.0, "verse")
            if end > 40:
                parts.insert(1, (32.0, "drop"))
        last = max((i for i, p in enumerate(parts) if p[1] == "drop"), default=-1)
        if 0 <= last < len(parts) - 1:
            parts = [*parts[: last + 1], (parts[last + 1][0], "outro")]
        drops = [i for i, p in enumerate(parts) if p[1] == "drop"]
        if len(drops) >= 3 and parts[drops[-1]][0] - parts[drops[-2] + 1][0] >= 8:
            parts = [*parts[: drops[-2] + 1], (parts[drops[-2] + 1][0], "bridge"), *parts[drops[-1] :]]
        parts = self.add_builds(parts, self.gaps())
        self.parts = clean_parts([list(p) for p in parts], self.duration)

    @staticmethod
    def add_builds(parts: list[Part], gap: np.ndarray) -> list[Part]:
        """The last stretch before a peak leads up to it: long if the sound rises for long, otherwise short."""
        out: list[Part] = []
        for i, (at, kind) in enumerate(parts):
            out.append((at, kind))
            if kind == "drop" or i + 1 == len(parts) or parts[i + 1][1] != "drop":
                continue
            end = parts[i + 1][0]
            a, b = int(max(at, end - 16) / CELL), int(end / CELL)
            n = max(1, (b - a) // 4)
            rises = gap[a : a + n].mean() - gap[max(a, b - n - 1) : max(a + 1, b - 1)].mean() > 3
            length = min(16.0 if rises else 6.0, (end - at) / 2)
            if end - at < 8:
                out[-1] = (at, "build")
            else:
                out.append((end - length, "build"))
        return out

    def teach(self) -> tuple[float | None, float | None] | None:
        """The limits for calm and peak that would have found what was set by hand, None if it says nothing about one."""
        if not self.mine or self.heard < 0.5:
            return None
        gap = self.signal()
        pairs = [(g, kind_at(self.mine, i * CELL)) for i, g in enumerate(gap) if self.count[i] and i * CELL < self.upto]
        rank = {"calm": 2, "verse": 1, "drop": 0}
        g, want = np.array([p[0] for p in pairs if p[1] in rank]), np.array([rank[p[1]] for p in pairs if p[1] in rank])
        best = []
        for level, usual, tries in ((2, CALM, np.arange(3, 12.1, 0.25)), (1, PEAK, np.arange(0.5, 6.1, 0.25))):
            if not (want >= level).any() or not (want < level).any():
                best.append(None)
                continue
            wrong = [((g >= x) != (want >= level)).mean() + 0.004 * abs(x - usual) for x in tries]
            best.append(float(tries[int(np.argmin(wrong))]))
        return (best[0], best[1]) if best != [None, None] else None

    # --- file ---
    def dump(self) -> dict:
        x = np.where(np.isnan(self.cells), 0, np.clip(np.nan_to_num(self.cells) + 100, 1, 120) * 2).round().astype(np.uint8)
        return {"v": 1, "title": self.title, "artist": self.artist, "duration": self.duration, "plays": self.plays, "mine": self.mine, "upto": self.upto, "parts": self.parts, "lines": self.lines, "ones": self.ones, "oneByHand": self.one_by_hand, "mood": self.mood,
                "tones": base64.b64encode(np.round(self.tones * 255).astype(np.uint8).tobytes()).decode() if self.tones.any() else "",
                "cells": base64.b64encode(x.tobytes()).decode(), "count": base64.b64encode(self.count.tobytes()).decode()}  # fmt: skip

    @classmethod
    def load(cls, d: dict) -> Song:
        s = cls(str(d["title"]), str(d["artist"]), float(d["duration"]))
        x = np.frombuffer(base64.b64decode(d["cells"]), np.uint8).reshape(-1, 3).astype(np.float32)
        count = np.frombuffer(base64.b64decode(d["count"]), np.uint8).copy()
        if len(x) == len(s.cells) == len(count):
            s.cells, s.count = np.where(x == 0, np.nan, x / 2 - 100).astype(np.float32), count
        s.plays, s.upto = int(d["plays"]), float(d["upto"])
        s.mine = clean_parts([list(p) for p in d["mine"]], s.duration) if d["mine"] else []
        s.parts = clean_parts([list(p) for p in d["parts"]], s.duration) if d["parts"] else []
        if isinstance(d.get("lines"), list):
            s.lines = [(float(t), int(n)) for t, n in d["lines"]]
        tones = np.frombuffer(base64.b64decode(d.get("tones") or ""), np.uint8)
        if len(tones) == s.tones.size:
            s.tones = tones.reshape(s.tones.shape).astype(np.float32) / 255
        if isinstance(d.get("mood"), dict):
            s.mood = {str(k): float(v) for k, v in d["mood"].items()}
        s.ones, s.one_by_hand = [float(x) for x in d.get("ones") or []], bool(d.get("oneByHand"))
        return s


def split(x: np.ndarray) -> float | None:
    """The value that divides x best into two groups, or None if there are no two groups."""
    v = np.sort(x)
    n = len(v)
    lo, hi = int(n * 0.2), int(n * 0.8)
    if hi - lo < 4:
        return None
    c = np.cumsum(v)
    k = np.arange(lo, hi)
    a, b = c[k - 1] / k, (c[-1] - c[k - 1]) / (n - k)
    j = int(((k * (n - k)) * (b - a) ** 2).argmax())
    return float((a[j] + b[j]) / 2) if b[j] - a[j] > 1 else None


def smooth_path(gap: np.ndarray, calm: float, peak: float) -> np.ndarray:
    """Calm, verse or peak per cell with as few changes as the sound allows."""
    cost = np.stack([np.maximum(0, calm - gap), np.maximum(0, peak - gap) + np.maximum(0, gap - calm), np.maximum(0, gap - peak)], 1)
    change = 9.0  # dB times cells that a change has to be worth
    total, back = cost[0].copy(), np.zeros((len(gap), 3), np.int8)
    for i in range(1, len(gap)):
        j = int(total.argmin())
        stay = total <= total[j] + change
        back[i] = np.where(stay, np.arange(3), j)
        total = np.where(stay, total, total[j] + change) + cost[i]
    path = np.zeros(len(gap), np.int8)
    path[-1] = int(total.argmin())
    for i in range(len(gap) - 1, 0, -1):
        path[i - 1] = back[i][path[i]]
    return path


class Library:
    """One small file per song."""

    def __init__(self, folder: Path, write: Callable[[Path, bytes], None]) -> None:
        self.folder, self.write = folder, write
        self.lessons: dict[str, list[float | None]] = {}
        try:
            d = json.loads((folder / "lessons.json").read_text())
            self.lessons = {str(k): [None if x is None else float(x) for x in (v[0], v[1])] for k, v in d.items()}
        except (OSError, ValueError, TypeError, AttributeError, IndexError, KeyError):
            pass

    @property
    def limits(self) -> tuple[float, float]:
        """Every corrected song counts once, the built-in values count like three."""
        calm, peak = ([usual] * 3 + [v[i] for v in self.lessons.values() if v[i] is not None] for i, usual in enumerate((CALM, PEAK)))
        return sum(calm) / len(calm), sum(peak) / len(peak)

    def file(self, title: str, artist: str, duration: float) -> Path:
        name = hashlib.sha1(f"{artist}|{title}|{round(duration)}".encode()).hexdigest()[:20]  # another length is another recording
        return self.folder / f"{name}.song"

    def get(self, title: str, artist: str, duration: float) -> Song:
        path = self.file(title, artist, duration)
        try:
            return Song.load(json.loads(path.read_text()))
        except FileNotFoundError:
            pass
        except (OSError, ValueError, KeyError, TypeError):
            log.warning("Notes about %s are damaged, starting over", title)
        return Song(title, artist, duration)

    def put(self, s: Song) -> None:
        path = self.file(s.title, s.artist, s.duration)
        lesson = s.teach()
        before = dict(self.lessons)
        if lesson:
            self.lessons[path.stem] = [x and round(x, 2) for x in lesson]
        else:
            self.lessons.pop(path.stem, None)
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            new = not path.exists()
            self.write(path, json.dumps(s.dump()).encode())
            if self.lessons != before:
                self.write(self.folder / "lessons.json", json.dumps(self.lessons).encode())
            if new:
                self.tidy()
        except OSError:
            log.exception("Could not save notes about a song")

    def forget(self, s: Song) -> None:
        path = self.file(s.title, s.artist, s.duration)
        try:
            path.unlink(missing_ok=True)
            if self.lessons.pop(path.stem, None):
                self.write(self.folder / "lessons.json", json.dumps(self.lessons).encode())
        except OSError:
            log.exception("Could not delete notes about a song")

    def tidy(self) -> None:
        files = sorted(self.folder.glob("*.song"), key=lambda f: f.stat().st_mtime)
        for f in [f for f in files if f.stem not in self.lessons][: max(0, len(files) - KEEP_SONGS)]:
            f.unlink()


class Listener:
    """Follows the song that plays: where it is, what is known about it, and notes what is new."""

    def __init__(self, library: Library) -> None:
        self.library = library
        self.song: Song | None = None
        self.times: list[tuple[float, float | None]] = []  # (from this time on, time at which the song would be at 0, None: not known)
        self.live: list[Part] = []  # parts as they came, in song time
        self.noted: float | None = None  # song time up to which cells are noted in this go
        self.fresh = 0  # cells noted since the last save
        self.run, self.counted = 0, False  # cells noted in this play, and whether it already counts as one
        self.before: tuple = ()  # what was going on before a pause
        self.sizes: dict[int, float] = {}
        self.version = 0  # changes when the pages need a new picture
        self.known: list[Part] = []  # parts known for the whole song when it started, or since they were set by hand

    def start(self, title: str, artist: str, duration: float) -> None:
        self.finish()
        if self.song:
            self.before = (self.song.title, self.song.artist, self.song.duration), self.live, self.run, self.counted
        self.times, self.live, self.noted, self.fresh, self.known, self.sizes = [], [], None, 0, [], {}
        self.song, self.run, self.counted = None, 0, False
        if title and 20 <= duration <= 1200:  # no radio streams, no mixes of an hour
            self.song = self.library.get(title, artist, duration)
            if self.song.heard >= 0.8:
                self.song.judge(self.library.limits)  # with everything learned since
            self.known = self.song.parts
            if self.before and self.before[0] == (title, artist, duration):  # goes on after a pause
                _, self.live, self.run, self.counted = self.before
        self.version += 1

    def progress(self, at: float, position: float, speed: float) -> None:
        """Music Assistant says: at this time the song is at this position."""
        if speed != 1:
            return  # paused
        zero = at - position
        last = next((z for t, z in reversed(self.times) if t <= at), None)
        if last is None or abs(last - zero) > 0.15 or self.times[-1][1] is None:  # smaller differences are only jitter
            self.times = [x for x in self.times if x[0] < at][-20:] + [(at, zero)]

    def lose(self, at: float) -> None:
        """A skip or seek: from then on the position is not known until Music Assistant tells it."""
        if self.times and self.times[-1][0] < at - 1:
            self.times.append((at, None))

    def position(self, t: float) -> float | None:
        if not self.song:
            return None
        zero = next((z for at, z in reversed(self.times) if at <= t), None)
        if zero is None:
            return None
        p = t - zero
        return p if -0.5 < p < self.song.duration + 2 else None

    def track(self) -> list[Part]:
        """Best knowledge of the parts: by hand, from earlier plays, or as they came."""
        s = self.song
        if not s:
            return []
        rest = self.known or self.live
        if not s.mine:
            return rest
        if s.upto >= s.duration - 1 or not rest:
            return s.mine
        out = [*s.mine, (s.upto, kind_at(rest, s.upto)), *[p for p in rest if p[0] > s.upto + 0.5]]
        return clean_parts([list(p) for p in out], s.duration)

    def complete(self) -> bool:
        s = self.song
        return bool(s and (self.known or (s.mine and s.upto >= s.duration - 1)))

    def tick(self, t: float, section: str, level: Callable[[float, float], np.ndarray | None]) -> None:
        """What plays right now. level gives the mean loudness between two times."""
        s, p = self.song, self.position(t)
        if not s or p is None:
            return
        p = max(0.0, p)
        if self.noted is not None and self.noted > 0.8 * s.duration and p < 5:  # the same song once more
            times = self.times
            self.start(s.title, s.artist, s.duration)
            self.times, s = times, self.song
        if self.noted is None or not -0.3 < p - self.noted < 3 * CELL:  # joined or jumped
            self.noted = p
            if p < 5:
                self.run, self.counted = 0, False  # from the start
            self.live = [x for x in self.live if x[0] < p]
        if not self.live or self.live[-1][1] != section:
            self.live.append((p if self.live else 0.0, section))
            self.version += 1
        i = math.ceil(self.noted / CELL)
        while (i + 1) * CELL <= p:
            x = level(t - p + i * CELL, t - p + (i + 1) * CELL)
            if x is not None:
                s.note(i, x)
                self.fresh += 1
                self.run += 1
            i += 1
        self.noted = max(self.noted, i * CELL) if i * CELL <= p else self.noted

    def finish(self) -> None:
        """The song is over or left. What was heard is worth keeping from ten seconds on."""
        s = self.song
        if s and self.fresh >= 10 / CELL:
            if not self.counted and self.run * CELL > 0.5 * s.duration:
                s.plays, self.counted = s.plays + 1, True
            s.judge(self.library.limits)
            self.library.put(s)
        self.fresh = 0

    def edit(self, parts, upto) -> None:
        """Parts set by hand, or None to go back to what was found."""
        s = self.song
        if not s:
            return
        if parts is None:
            s.mine, s.upto = [], 0.0
        else:
            mine, end = clean_parts(parts, s.duration), s.duration if self.complete() else min(s.duration, max(0.0, float(upto)))
            s.mine, s.upto = mine, end
        self.sizes = {}
        s.judge(self.library.limits)
        self.library.put(s)
        self.version += 1

    def by_lyrics(self, t: float, ear: dict) -> dict | None:
        """First time: the lyrics already say where the chorus is, the ear judges the rest."""
        s, p = self.song, self.position(t)
        if not s or p is None or not s.lines:
            return None
        chorus, sung = s.singing()
        if s.by_sound:
            return None
        if not chorus:
            return None
        zero, nth = t - p, sum(1 for a, b in chorus if b <= p)
        now = next(((a, b) for a, b in chorus if a <= p < b), None)
        if now:
            return {"section": "drop" if ear["section"] != "calm" else "verse", "start": zero + now[0], "nth": nth, "next": "", "end": None, "size": None}
        out = dict(ear)
        if out["section"] == "drop" and any(a <= p < b for a, b in sung):
            out["section"] = "verse"  # loud, but no chorus
        since = max((zero + b for a, b in chorus if b <= p), default=0)
        out["start"] = max(out["start"], since)
        after = next((a for a, _ in chorus if a > p), None)
        if after is not None and (out["end"] is None or out["end"] > zero + after - 2):
            out |= {"next": "drop", "end": zero + after}
        return out

    def forget(self) -> None:
        """Starts over with this song, as if it played for the first time."""
        s = self.song
        if not s:
            return
        self.library.forget(s)
        self.song, self.known, self.sizes, self.before = Song(s.title, s.artist, s.duration), [], {}, ()
        self.live, self.noted, self.fresh, self.run, self.counted = [], None, 0, 0, False
        self.version += 1

    def parts_around(self, t: float, snap: Callable[[float, bool], float]) -> dict | None:
        """Section and what follows, for a song whose parts are known here. None: go by ear. snap moves a time to the nearest beat, or bar for parts not set by hand."""
        s, p = self.song, self.position(t)
        if not s or p is None:
            return None
        zero, done = t - p, self.complete()
        if not done and not (s.mine and p < s.upto):
            return None
        parts = self.track() if done else s.mine
        starts = [zero + parts[0][0]] + [snap(zero + x[0], bool(s.mine)) for x in parts[1:]]
        i = max((j for j, x in enumerate(starts) if x <= t), default=0)
        out = {"section": parts[i][1], "start": starts[i], "nth": sum(1 for x in parts[:i] if x[1] == parts[i][1]), "next": "", "end": None, "size": None}
        if i + 1 < len(parts):
            out |= {"next": parts[i + 1][1], "end": starts[i + 1]}
        if done and out["section"] == "drop":
            if i not in self.sizes:
                self.sizes[i] = self.size(parts, i)
            out["size"] = self.sizes[i]
        return out

    def size(self, parts: list[Part], i: int) -> float:
        """How big this peak may get, 0 to 1. The biggest one of the song gets everything, the others leave room for it."""
        s, drops = self.song, [j for j, x in enumerate(parts) if x[1] == "drop"]
        ends = [x[0] for x in parts[1:]] + [s.duration]
        gap = s.gaps() if s.heard >= 0.8 else np.zeros(len(s.cells))
        loud = {j: float(gap[int(parts[j][0] / CELL) : max(int(parts[j][0] / CELL) + 1, int(ends[j] / CELL))].mean()) for j in drops}
        best = max(j for j in drops if loud[j] < min(loud.values()) + 0.7)  # nearly alike: the last one
        return 1.0 if i == best else round(0.25 + 0.5 * drops.index(i) / max(1, len(drops) - 1), 2)

    def picture(self) -> dict | None:
        """For the pages."""
        s = self.song
        if not s:
            return None
        return {"title": s.title, "artist": s.artist, "duration": s.duration, "parts": self.track(), "complete": self.complete(), "mine": bool(s.mine), "plays": s.plays, "lyrics": bool(s.singing()[0]) and not s.by_sound, "repeats": s.by_sound, "one": "hand" if s.one_by_hand else "heard" if s.ones else "",
                "heard": round(s.heard, 2), "corrected": len(self.library.lessons), "version": self.version}  # fmt: skip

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
import re
from collections.abc import Callable, Sequence
from pathlib import Path

import numpy as np

from grid import Grid, clean, fit
from lyrics import Line, stretches
from repeats import find_chorus

log = logging.getLogger("light_desk")
CELL = 0.5  # seconds
KINDS = ("calm", "verse", "build", "drop", "bridge", "outro")
LEVELS = ("calm", "verse", "drop")  # what loudness tells apart. A build leads to a peak, a bridge is the odd one out before the last
CALM, PEAK = 6.75, 2.5  # dB below the loud parts of the song: more is calm, less is a peak
KEEP_SONGS = 1000
TONES = 40
SHORTEST = 7.0  # seconds, shorter parts join a neighbour
TURN = 4.0  # so many dB the sound has to change inside a part to count
METHOD = 2  # goes up when songs should be judged again after an update
Part = tuple[float, str]
Wrong = tuple[float, float, str]  # from, to, what it is not


def clean_parts(parts, end: float, by_hand: bool = False) -> list[Part]:
    """Sorted, inside the song, starts at 0. Neighbours of the same kind become one. Not by hand: there a part may be split first and changed later, and an empty kind leaves the stretch to the automatic. Raises ValueError for anything else than parts."""
    if not isinstance(parts, list) or not parts:
        raise ValueError("no parts")
    out: list[Part] = []
    for at, kind in sorted((float(p[0]), p[1]) for p in parts):
        if (kind not in KINDS and not (by_hand and kind == "")) or not math.isfinite(at):
            raise ValueError("unknown part")
        at = max(0.0, at)
        if at >= end:
            continue
        if out and at - out[-1][0] < 0.25:
            out.pop()
        if not out or out[-1][1] != kind or by_hand:
            out.append((round(at, 2), kind))
    if not out:
        raise ValueError("no parts")
    out[0] = (0.0, out[0][1])
    return out


def clean_wrong(wrong, end: float) -> list[Wrong]:
    """Judgements that were called wrong, newest last. If nothing would be left for a stretch, only the newest counts there."""
    if not isinstance(wrong, list) or len(wrong) > 200:
        raise ValueError("no list")
    out: list[Wrong] = []
    for a, b, kind in ((float(x[0]), float(x[1]), x[2]) for x in wrong):
        if kind not in KINDS or not (math.isfinite(a) and math.isfinite(b)) or not 0 <= a < b:
            raise ValueError("unknown part")
        new = (round(a, 2), round(min(b, end), 2), kind)
        near = [w for w in out if covers(w, a, b)]
        if set(LEVELS) <= {w[2] for w in near} | {kind}:
            out = [w for w in out if w not in near]
        if new not in out and new[0] < new[1]:
            out.append(new)
    return out


def covers(w: Wrong, a: float, b: float) -> bool:
    """Whether a wrong judgement is about the stretch from a to b: they share more than half of the shorter one."""
    return min(w[1], b) - max(w[0], a) > 0.5 * min(w[1] - w[0], b - a)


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
        self.cut = [0.0, 0.0]  # seconds at the start and end that were mixed with other songs and do not count
        self.mine: list[Part] = []  # set by hand
        self.wrong: list[Wrong] = []  # what the automatic must not say again
        self.upto = 0.0  # up to here, the rest was not known yet
        self.parts: list[Part] = []  # found by itself, empty until enough of the song was heard
        self.lines: list[Line] | None = None  # when which line is sung, None: not asked yet
        self.sung_for: list[Line] | None = None
        self.sung: tuple[list, list] | None = None
        self.repeats: tuple[list, list] = ([], [])  # chorus and other stretches that come back in the sound
        self.unsure: bool | None = None  # the parts may well be wrong, None: judged before this was asked
        self.judged: list = []  # method and limits behind parts
        self.ones: list[float] = []  # some moments that are the first beat of a bar
        self.one_by_hand = False
        self.grid: Grid = []  # its beats, empty until it was heard long enough

    @property
    def heard(self) -> float:
        a, b = int(self.cut[0] / CELL), len(self.count) - int(self.cut[1] / CELL)
        return float((self.count[a:b] > 0).mean()) if b > a else 0.0

    def note(self, i: int, value: np.ndarray) -> None:
        if 0 <= i < len(self.cells):
            n = min(int(self.count[i]), 4)  # recent plays keep some weight
            self.cells[i] = value[:3] if n == 0 else (self.cells[i] * n + value[:3]) / (n + 1)
            self.count[i] = n + 1
            tone = value[3:]
            if len(tone) == TONES and tone.max() > 0:
                tone = tone / tone.max()
                self.tones[i] = (self.tones[i] * n + tone) / (n + 1) if self.tones[i].any() else tone

    def gaps(self) -> np.ndarray:
        return loudness(self.cells)

    def singing(self) -> tuple[list, list]:
        """Chorus and the rest of the singing, from the lyrics. Worked out once."""
        if self.sung is None or self.sung_for is not self.lines:
            self.sung_for, self.sung = self.lines, stretches(self.lines or [])
        return self.sung

    def signal(self) -> np.ndarray:
        """gaps(), helped by lyrics or repetition."""
        return helped(self.gaps(), self.singing() if self.singing()[0] else self.repeats, 0)

    def judge(self, limits: tuple[float, float]) -> None:
        if self.heard < 0.8:
            return
        self.repeats = find_chorus(self.tones, self.gaps(), CELL) if not self.singing()[0] and self.tones.any(1).sum() > 0.8 * (self.count > 0).sum() else ([], [])
        self.parts = find_parts(self.signal(), self.gaps(), limits, self.duration, True, self.wrong)
        self.unsure = self.doubtful(limits)
        self.judged = [METHOD, round(limits[0], 2), round(limits[1], 2)]

    def doubtful(self, limits: tuple[float, float]) -> bool:
        """One part fills nearly everything, or slightly other limits would give quite other parts."""
        ends = [x[0] for x in self.parts[1:]] + [self.duration]
        if max(b - a[0] for a, b in zip(self.parts, ends, strict=True)) > 0.7 * self.duration:
            return True
        alike = {"build": "verse", "bridge": "verse", "outro": "calm"}
        kinds = lambda parts: np.array([alike.get(k, k) for k in (kind_at(parts, (i + 0.5) * CELL) for i in range(len(self.cells)))])  # noqa: E731
        now, args = kinds(self.parts), (self.signal(), self.gaps())
        return any((kinds(find_parts(*args, (limits[0] + a, limits[1] + b), self.duration, True, self.wrong)) == now).mean() < 0.7 for a, b in ((-1, 0), (1, 0), (0, -1), (0, 1)))

    def outdated(self, limits: tuple[float, float]) -> bool:
        return self.judged != [METHOD, round(limits[0], 2), round(limits[1], 2)]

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
        return {"v": 1, "title": self.title, "artist": self.artist, "duration": self.duration, "plays": self.plays, "cut": self.cut, "mine": self.mine, "wrong": self.wrong, "upto": self.upto, "parts": self.parts, "judged": self.judged, "unsure": self.unsure, "repeats": self.repeats, "lines": self.lines, "ones": self.ones, "oneByHand": self.one_by_hand, "beats": self.grid, "mood": self.mood,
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
        s.cut = [float(x) for x in d.get("cut") or (0, 0)]
        s.mine = clean_parts([list(p) for p in d["mine"]], s.duration, True) if d["mine"] else []
        s.wrong = clean_wrong(d.get("wrong") or [], s.duration)
        s.parts = clean_parts([list(p) for p in d["parts"]], s.duration) if d["parts"] else []
        s.judged = d.get("judged") or []
        s.unsure = d.get("unsure")
        s.repeats = tuple([(float(a), float(b)) for a, b in x] for x in d.get("repeats") or ([], []))
        if isinstance(d.get("lines"), list):
            s.lines = [(float(t), int(n)) for t, n in d["lines"]]
        tones = np.frombuffer(base64.b64decode(d.get("tones") or ""), np.uint8)
        if len(tones) == s.tones.size:
            s.tones = tones.reshape(s.tones.shape).astype(np.float32) / 255
        if isinstance(d.get("mood"), dict):
            s.mood = {str(k): float(v) for k, v in d["mood"].items()}
        s.ones, s.one_by_hand = [float(x) for x in d.get("ones") or []], bool(d.get("oneByHand"))
        s.grid = clean(d.get("beats") or [])  # "grid" in files of 0.8 and 0.9 can have the wrong tempo
        return s


def find_turns(cells: np.ndarray, tones: np.ndarray) -> list[int]:
    """Where the sound changes for good inside one part, for example drums or a second guitar come in. Compares several seconds on both sides, so chords and fills do not count."""
    n, w, out = len(cells), round(8 / CELL), []
    if n < 2 * w or np.isnan(cells[:, 0]).mean() > 0.2:
        return out
    x = np.concatenate([np.nan_to_num(cells, nan=float(np.nanmean(cells))), 12 * np.log2(0.1 + tones.reshape(n, 8, -1).mean(2))], 1)
    # The change has to hold: both halves of the time after differ from both halves of the time before.
    half = np.stack([np.median(x[i : i + w // 2], 0) for i in range(n - w // 2 + 1)])
    step = np.zeros(n)
    for i in range(w, n - w + 1):
        before, after = half[[i - w, i - w // 2]], half[[i, i + w // 2]]
        apart = np.maximum(after.min(0) - before.max(0), before.min(0) - after.max(0)).clip(0)
        step[i] = apart[:3].max() + 0.5 * apart[3:].mean()
    for i in np.argsort(-step):
        if step[i] < TURN:
            break
        if all(abs(i - j) >= 1.5 * w for j in out):
            out.append(int(i))
    return sorted(out)


def loudness(cells: np.ndarray) -> np.ndarray:
    """dB below the loud parts per cell, all bands alike, like Analyzer.gap but with everything heard as the measure."""
    x = np.maximum(cells, -60)
    known = np.flatnonzero(~np.isnan(cells[:, 0]))
    for b in range(3):
        x[:, b] = np.interp(np.arange(len(x)), known, x[known, b])
    smooth = np.stack([np.convolve(np.pad(x[:, b], 2, "edge"), np.ones(5) / 5, "valid") for b in range(3)], 1)
    gap = np.minimum(np.percentile(smooth, 90, 0) - smooth, 20).mean(1)
    return np.where(smooth.mean(1) < -50, 20, gap)


def helped(gap: np.ndarray, spans: tuple[list, list], first: float) -> np.ndarray:
    """A chorus counts as louder, other singing or returning stretches as less of a peak. first: song time of the first cell."""
    chorus, rest = spans
    if not chorus:
        return gap
    t = first + np.arange(len(gap)) * CELL
    inside = lambda l: np.any([(t >= a - 0.25) & (t < b) for a, b in l], 0) if l else np.zeros(len(t), bool)  # noqa: E731
    return np.where(inside(chorus), gap - 2.5, np.where(inside(rest) & (gap < CALM - 0.2), np.minimum(gap + 1.5, CALM - 0.2), gap))


def find_parts(gap: np.ndarray, sound: np.ndarray, limits: tuple[float, float], end: float, whole: bool, wrong: Sequence[Wrong] = ()) -> list[Part]:
    """Parts from the loudness per cell. gap may be helped, sound is the plain one. wrong: what it must not say.
    Not whole: the song still plays. This is what can be said so far, and it changes as more is heard."""
    calm, peak = between(gap, limits[0], 2.0), between(gap, limits[1], 0.5)
    loud = gap[gap < peak]
    if len(loud) > 0.55 * len(gap):  # loud nearly all the time: only the louder half of it can be peaks, if there is one
        half = split(loud)
        if half is not None:
            peak = half
    no = lambda kind, a, b: any(w[2] == kind and covers(w, a, b) for w in wrong)  # noqa: E731
    path = other_path(gap, calm, peak, wrong) if wrong else smooth_path(gap, calm, peak)
    n, parts = len(gap), [(0.0, LEVELS[path[0]])]
    for i in range(1, n):
        if path[i] != path[i - 1]:  # the real step is where the sound changes most, close by
            lo, hi = max(2, i - 5), min(n - 2, i + 6)
            at = max(range(lo, hi), key=lambda j: abs(gap[j : j + 2].mean() - gap[j - 2 : j].mean()), default=i)
            parts.append((max(at * CELL, parts[-1][0] + 0.5), LEVELS[path[i]]))
    parts = join_short(parts, gap, end, calm, peak, whole)
    # A song hardly opens with its peak: a first loud stretch without a verse before it counts as verse for a while.
    first = next((i for i, p in enumerate(parts) if p[1] == "drop"), None)
    if first is not None and not any(p[1] == "verse" for p in parts[:first]):
        at, stop = parts[first][0], parts[first + 1][0] if first + 1 < len(parts) else end
        if (first == 0 or not whole or stop - at > 40) and not no("verse", at, stop):
            parts[first] = (at, "verse")
            if stop - at > 40:
                parts.insert(first + 1, (at + 32, "drop"))
    if not whole and first is not None and parts[first][1] == "drop" and parts[first][0] < 40:
        # Early on nothing says how loud it will get. Only a clear step up from the verse is taken for a peak.
        at, stop = parts[first][0], parts[first + 1][0] if first + 1 < len(parts) else end
        a, b, c = (int(x / CELL) for x in (parts[first - 1][0] if first else 0, at, stop))
        if (b - a < 12 / CELL or gap[a:b].mean() - gap[b : max(c, b + 1)].mean() < 2) and not no("verse", at, stop):
            parts[first] = (at, "verse")
    if whole:
        last = max((i for i, p in enumerate(parts) if p[1] == "drop"), default=-1)
        if 0 <= last < len(parts) - 1 and not no("outro", parts[last + 1][0], end):
            parts = [*parts[: last + 1], (parts[last + 1][0], "outro")]
        drops = [i for i, p in enumerate(parts) if p[1] == "drop"]
        if len(drops) >= 3 and parts[drops[-1]][0] - parts[drops[-2] + 1][0] >= SHORTEST and not no("bridge", parts[drops[-2] + 1][0], parts[drops[-1]][0]):
            parts = [*parts[: drops[-2] + 1], (parts[drops[-2] + 1][0], "bridge"), *parts[drops[-1] :]]
    parts = add_builds(clean_parts([list(p) for p in parts], end), sound)
    stops = [p[0] for p in parts[1:]] + [end]
    return clean_parts([list(p) for p, stop in zip(parts, stops, strict=True) if p[1] != "build" or not no("build", p[0], stop)], end)


def between(gap: np.ndarray, usual: float, reach: float) -> float:
    """A limit close to the usual one where this song has few cells, so none of its parts lies right on it."""
    tries = np.arange(-reach, reach + 0.01, 0.25)
    return usual + float(min(tries, key=lambda d: (np.abs(gap - usual - d) < 0.8).mean() + 0.04 * abs(d)))


def join_short(parts: list[Part], gap: np.ndarray, end: float, calm: float, peak: float, whole: bool) -> list[Part]:
    """Short parts take the kind of the neighbour they are closer to in loudness, shortest first. The last one of a song that still plays has only begun."""
    middle = {"calm": calm + 3, "verse": (calm + peak) / 2, "drop": peak - 1}
    while len(parts) > 1:
        stops = [p[0] for p in parts[1:]] + [end]
        i = min(range(len(parts) - (not whole)), key=lambda j: stops[j] - parts[j][0])
        at, stop = parts[i][0], stops[i]
        if stop - at >= SHORTEST:
            break
        level = float(gap[int(at / CELL) : max(int(at / CELL) + 1, int(stop / CELL))].mean())
        near = [parts[j][1] for j in (i - 1, i + 1) if 0 <= j < len(parts)]
        parts[i] = (at, min(near, key=lambda k: abs(middle[k] - level)))
        parts = [p for j, p in enumerate(parts) if j == 0 or parts[j - 1][1] != p[1]]
    return parts


def add_builds(parts: list[Part], gap: np.ndarray) -> list[Part]:
    """A build is only where the sound really rises towards a peak, step by step. Rock mostly jumps into its chorus, that has none."""
    out: list[Part] = []
    for i, (at, kind) in enumerate(parts):
        out.append((at, kind))
        if kind == "drop" or i + 1 == len(parts) or parts[i + 1][1] != "drop":
            continue
        end = parts[i + 1][0]
        for length in (16.0, 8.0):
            if end - at < length + 6:
                continue
            x = gap[int((end - length) / CELL) : int(end / CELL) - 2]  # without the step into the peak itself
            quarter = [float(q.mean()) for q in np.array_split(x, 4)]
            if quarter[0] - quarter[3] > 3 and all(p - q > -0.3 for p, q in zip(quarter, quarter[1:], strict=False)):
                out.append((end - length, "build"))
                break
    return out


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


def other_path(gap: np.ndarray, calm: float, peak: float, wrong: Sequence[Wrong]) -> np.ndarray:
    """smooth_path without what was called wrong. That holds for the whole stretch found there, also if it got longer since."""
    extra = np.zeros((len(gap), 3))
    for _ in range(3 * len(wrong) + 1):
        path = smooth_path(gap, calm, peak, extra)
        cut = [0, *(np.flatnonzero(np.diff(path)) + 1).tolist(), len(path)]
        bad = [(a, b) for a, b in zip(cut, cut[1:], strict=False) if any(LEVELS[path[a]] == w[2] and covers(w, a * CELL, b * CELL) for w in wrong)]
        if not bad:
            break
        for a, b in bad:
            extra[a:b, path[a]] += 100
    return path


def smooth_path(gap: np.ndarray, calm: float, peak: float, extra: np.ndarray | float = 0) -> np.ndarray:
    """Calm, verse or peak per cell with as few changes as the sound allows."""
    cost = np.stack([np.maximum(0, calm - gap), np.maximum(0, peak - gap) + np.maximum(0, gap - calm), np.maximum(0, gap - peak)], 1) + extra
    change = 10.0  # dB times cells that a change has to be worth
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
        self.rows: dict[str, tuple[int, dict]] = {}  # what overview() read before
        self.recount()

    def recount(self) -> None:
        self.count = sum(1 for _ in self.folder.glob("*.song"))

    @property
    def limits(self) -> tuple[float, float]:
        """Every corrected song counts once, the built-in values count like three."""
        calm, peak = ([usual] * 3 + [v[i] for v in list(self.lessons.values()) if v[i] is not None] for i, usual in enumerate((CALM, PEAK)))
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

    def open(self, stem: str) -> Song | None:
        try:
            return Song.load(json.loads((self.folder / f"{stem}.song").read_text())) if re.fullmatch("[0-9a-f]{20}", stem) else None
        except (OSError, ValueError, KeyError, TypeError):
            return None

    def overview(self) -> list[dict]:
        """All songs, the last one played first. Files that did not change are not read again."""
        rows = {}
        for f in self.folder.glob("*.song"):
            try:
                at = f.stat().st_mtime_ns
                row = self.rows.get(f.stem)
                if not row or row[0] != at:
                    d = json.loads(f.read_text())
                    unsure = d.get("unsure")
                    if unsure is None and d["parts"]:
                        s = Song.load(d)
                        unsure = s.doubtful(self.limits)
                    row = at, {"id": f.stem, "title": d["title"], "artist": d["artist"], "plays": d["plays"], "known": bool(d["parts"]), "mine": bool(d["mine"]), "unsure": bool(unsure and not d["mine"])}
                rows[f.stem] = row
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                continue  # just deleted, or damaged
        self.rows = rows
        return [r for _, r in sorted(rows.values(), key=lambda x: -x[0])]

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
            self.recount()
            if self.lessons.pop(path.stem, None):
                self.write(self.folder / "lessons.json", json.dumps(self.lessons).encode())
        except OSError:
            log.exception("Could not delete notes about a song")

    def tidy(self) -> None:
        files = sorted(self.folder.glob("*.song"), key=lambda f: f.stat().st_mtime)
        for f in [f for f in files if f.stem not in self.lessons][: max(0, len(files) - KEEP_SONGS)]:
            f.unlink()
        self.recount()


class Listener:
    """Follows the song that plays: where it is, what is known about it, and notes what is new."""

    def __init__(self, library: Library, later: Callable[[Callable[[], None]], object] | None = None) -> None:
        """later: runs slow work in one other thread, in order, and returns something with result(). Without it everything runs at once."""
        self.library, self.later, self.job = library, later, None
        self.fades = [10.0]  # seconds two songs overlap at a change, the last few. Music Assistant can fade them into each other
        self.mixed = False  # this song came in over another one
        self.guess: list[Part] = []  # what can be said about the song so far, from the first cell of this go on
        self.guess_at = self.chorus_at = 0.0  # song time of the next guess, and of the next search for a chorus
        self.found: tuple[list, list] = ([], [])  # stretches that came back so far
        self.now: tuple[str, float] | None = None  # kind and start of the part that counts as playing
        self.doubt = 0  # guesses in a row that see the present differently
        self.song: Song | None = None
        self.times: list[tuple[float, float | None]] = []  # (from this time on, time at which the song would be at 0, None: not known)
        self.live: list[Part] = []  # parts as they came, in song time
        self.noted: float | None = None  # song time up to which cells are noted in this go
        self.fresh = 0  # cells noted since the last save
        self.beats: list[tuple[float, float, float]] = []  # song time, beat and tempo as followed in this go
        self.snares: list[tuple[float, float]] = []  # song time and strength
        self.since = 0  # first cell of this go
        self.run, self.counted = 0, False  # cells noted in this play, and whether it already counts as one
        self.before: tuple = ()  # what was going on before a pause
        self.sizes: dict[int, float] = {}
        self.turns: dict[int, list[float]] = {}  # per part: when its sound changes
        self.version = 0  # changes when the pages need a new picture
        self.known: list[Part] = []  # parts known for the whole song when it started, or since they were set by hand

    @property
    def fade(self) -> float:
        return min(max(self.fades), 0.1 * self.song.duration) if self.song else max(self.fades)

    def changed(self, left: float | None, begun: float | None) -> None:
        """Another song took over, with so many seconds left of the last one and so many of the new one already gone. Both together is the overlap."""
        self.mixed = left is not None and left < 30
        if self.mixed and begun is not None and begun < 30:
            overlap = max(0.0, left) + max(0.0, begun)
            self.fades = [*self.fades[-2:], min(20.0, overlap + 1) if overlap > 1 else 0.0]
        self.since = max(self.since, math.ceil(self.fade / CELL)) if self.mixed else self.since

    def clean(self, i: int) -> bool:
        """Whether a cell holds only this song."""
        return (not self.mixed or i * CELL >= self.fade) and (i + 1) * CELL <= self.song.duration - self.fade

    def work(self, f: Callable[[], None]) -> None:
        if self.later:
            self.job = self.later(f)
        else:
            f()

    def start(self, title: str, artist: str, duration: float) -> None:
        self.finish()
        last = self.song
        if last:
            self.before = (last.title, last.artist, last.duration), self.live, self.run, self.counted, last
        self.times, self.live, self.noted, self.fresh, self.known, self.sizes, self.turns = [], [], None, 0, [], {}, {}
        self.song, self.run, self.counted, self.beats, self.snares = None, 0, False, [], []
        self.restart_guess()
        if title and 20 <= duration <= 1200:  # no radio streams, no mixes of an hour
            key = (title, artist, duration)
            if self.before and self.before[0] == key:  # goes on after a pause, or once more
                if self.job:
                    self.job.result()
                _, self.live, self.run, self.counted, self.song = self.before
            else:
                self.song = self.library.get(title, artist, duration)
                if self.song.heard >= 0.8 and self.song.outdated(self.library.limits):
                    self.song.judge(self.library.limits)  # with everything learned since
            self.known = self.song.parts
        self.version += 1

    def restart_guess(self) -> None:
        self.guess, self.guess_at, self.chorus_at, self.found, self.now, self.doubt = [], 0.0, 75.0, ([], []), None, 0
        self.anew = False  # something was called wrong, so the next judgement counts at once

    def progress(self, at: float, position: float, speed: float) -> None:
        """Music Assistant says: at this time the song is at this position."""
        if speed != 1:
            return  # paused
        zero = at - position
        last = next((z for t, z in reversed(self.times) if t <= at), None)
        if last is None or abs(last - zero) > 0.15 or self.times[-1][1] is None:  # smaller differences are only jitter
            self.times = [x for x in self.times if x[0] < at][-20:] + [(at, zero)]

    def beat(self, t: float, beat: float, bpm: float, hits: list[tuple[float, int, float]]) -> None:
        """Where the beats are, found by ear. Twice a second is enough. hits: as in Analyzer"""
        p = self.position(t)
        if p is not None and (not self.beats or not 0 <= p - self.beats[-1][0] < 0.5):
            last = max(self.beats[-1][0], p - 2) if self.beats else p
            self.beats.append((p, beat, bpm))
            self.snares += [(at - t + p, v) for at, kind, v in hits if kind == 1 and last < at - t + p <= p]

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
            return self.filled(rest)
        return clean_parts([list(p) for p in [*self.filled(rest), *[p for p in rest if p[0] > self.held()]]], s.duration, True)

    def filled(self, rest: list[Part]) -> list[Part]:
        """The parts set by hand, with the automatic in the stretches left to it."""
        mine, out = self.song.mine, []
        for (at, kind), stop in zip(mine, [p[0] for p in mine[1:]] + [self.song.duration], strict=True):
            if kind:
                out.append((at, kind))
            else:
                found = [(at, kind_at(rest, at + 2) if rest else "verse"), *[p for p in rest if at + 2 < p[0] < stop - 2]]
                out += found[1:] if out and out[-1][1] == found[0][1] else found
        return clean_parts([list(p) for p in out], self.song.duration, True)

    def held(self) -> float:
        """What was set by hand holds until the automatic finds the next part after this time. One that has just begun gets the time a part needs."""
        s = self.song
        return s.upto + (SHORTEST if s.upto - s.mine[-1][0] < 2 else 0.5)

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
            self.live = []
        if self.noted is None or not -0.3 < p - self.noted < 3 * CELL:  # joined or jumped
            self.noted = p
            if p < 5:
                self.run, self.counted = 0, False  # from the start
            self.live = [x for x in self.live if x[0] < p]
            self.restart_guess()
            self.chorus_at = max(75.0, p + 40)
            j = math.ceil(p / CELL)  # everything heard right before, also before a pause, helps to judge
            while j > 0 and s.count[max(0, j - 3) : j].any():
                j -= 1
            self.since = max(j, math.ceil(self.fade / CELL) if self.mixed else 0)
        if not self.guess and (not self.live or self.live[-1][1] != section):
            self.live.append((p if self.live else 0.0, section))
            self.version += 1
        i = math.ceil(self.noted / CELL)
        while (i + 1) * CELL <= p:
            x = level(t - p + i * CELL, t - p + (i + 1) * CELL) if self.clean(i) else None
            if x is not None:
                s.note(i, x)
                self.fresh += 1
                self.run += 1
            i += 1
        self.noted = max(self.noted, i * CELL) if i * CELL <= p else self.noted
        if not self.complete() and i - self.since >= 12 / CELL and p >= self.guess_at and self.clean(i):
            self.guess_at = p + 2
            self.look_back(p, i, t - p, level)

    def look_back(self, p: float, i: int, zero: float, level: Callable[[float, float], np.ndarray | None]) -> None:
        """Judges everything heard so far once more, with the seconds that are already here but not played yet. So earlier parts get corrected too."""
        s, first = self.song, self.since * CELL
        ahead = []
        while len(ahead) < 40 and self.clean(i + len(ahead)) and (x := level(zero + (i + len(ahead)) * CELL, zero + (i + len(ahead) + 1) * CELL)) is not None:
            ahead.append(x[:3])
        cells = np.concatenate([s.cells[self.since : i], np.array(ahead, np.float32).reshape(-1, 3)])[: len(s.cells) - self.since]
        if np.isnan(cells[:, 0]).mean() > 0.2:
            return
        if p >= self.chorus_at and not s.singing()[0]:
            self.chorus_at = p + 20
            tones, plain = s.tones[self.since : i].copy(), loudness(s.cells[self.since : i])

            def search() -> None:
                self.found = tuple([(a + first, b + first) for a, b in x] for x in find_chorus(tones, plain, CELL))

            self.work(search)
        sound = loudness(cells)
        gap = helped(sound, s.singing() if s.singing()[0] else self.found, first)
        parts = [(a + first, k) for a, k in find_parts(gap, sound, self.library.limits, len(cells) * CELL, False, [(a - first, b - first, k) for a, b, k in s.wrong if b > first])]
        old = [x for x in self.live if x[0] < first - 0.5] if first > self.fade + 1 or not self.mixed and first else []
        self.guess = clean_parts([list(x) for x in [*old, *(parts if old else [(0.0, parts[0][1]), *parts[1:]])]], s.duration)
        shown = [x for x in self.guess if x[0] <= p]
        if shown != self.live:
            self.live, self.version = shown, self.version + 1
        # What plays now changes at once if the step is fresh. If an older judgement turns out wrong, only when that is seen again.
        j = max(j for j, x in enumerate(self.guess) if x[0] <= p)
        at, kind = self.guess[j]
        if self.now is None or p < self.now[1] or p - at < 4 or self.anew:
            if self.now is None or self.now[0] != kind:
                self.now = (kind, at)
            self.doubt, self.anew = 0, False
        elif kind != self.now[0]:
            self.doubt += 1
            if self.doubt >= 2 and p - self.now[1] >= SHORTEST:
                self.now, self.doubt = (kind, at), 0
        else:
            self.doubt = 0

    def heard_so_far(self, t: float) -> dict | None:
        """The part that plays at t and what follows, as far as it can be said. None: ask the analyzer."""
        p = self.position(t)
        if not self.guess or p is None or not self.now:
            return None
        zero, (kind, at) = t - p, self.now
        after = next((x for x in self.guess if x[0] > max(at, p - 4) and x[1] != kind), None)
        if after and after[0] <= p:
            kind, at = after[1], after[0]
            after = next((x for x in self.guess if x[0] > p), None)
        nth = sum(1 for x in self.guess if x[1] == kind and x[0] < at - 1)
        return {"section": kind, "start": zero + at, "nth": nth, "next": after[1] if after else "", "end": zero + after[0] if after else None, "size": None}

    def finish(self) -> None:
        """The song is over or left. What was heard is worth keeping from ten seconds on."""
        s = self.song
        if s and self.fresh >= 10 / CELL:
            if not self.counted and self.run * CELL > 0.5 * s.duration:
                s.plays, self.counted = s.plays + 1, True

            s.cut = [self.fade * self.mixed, self.fade]
            if s.plays > 1:  # what an earlier play heard cleanly counts
                s.cut = [0.0 if s.count[0] else s.cut[0], 0.0 if s.count[-1] else s.cut[1]]

            beats, snares = self.beats, self.snares

            def keep() -> None:
                s.grid = fit(beats, s.duration, snares) or s.grid
                s.judge(self.library.limits)
                self.library.put(s)

            self.work(keep)
        self.fresh = 0

    def edit(self, parts, upto, wrong=()) -> None:
        """Parts set by hand, or None to go back to what was found. wrong: judgements the automatic must not repeat."""
        s = self.song
        if not s:
            return
        if isinstance(parts, list) and len(parts) > 200:
            raise ValueError("too many parts")
        no = clean_wrong(list(wrong), s.duration)
        if parts is None:
            s.mine, s.upto = [], 0.0
        else:
            mine, end = clean_parts(parts, s.duration, True), s.duration if self.complete() else min(s.duration, max(0.0, float(upto)))
            s.mine, s.upto = mine, max(end, mine[-1][0])
        again, s.wrong = no != s.wrong, no
        self.sizes, self.turns = {}, {}
        s.judge(self.library.limits)
        if again:
            self.guess_at, self.anew = 0.0, True
            if self.known:
                self.known = s.parts
        self.library.put(s)
        self.version += 1

    def by_lyrics(self, t: float, ear: dict) -> dict | None:
        """First time: the lyrics already say where the chorus is, the ear judges the rest."""
        s, p = self.song, self.position(t)
        if not s or p is None or not s.lines or any(a <= p < b for a, b, _ in s.wrong):
            return None
        chorus, sung = s.singing()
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

    def viewer(self, stem: str) -> Listener | None:
        """For looking at and correcting any song. The one that plays, or was just left, is not opened twice."""
        if self.job:
            self.job.result()
        near = [s for s in (self.song, self.before[4] if self.before else None) if s and self.library.file(s.title, s.artist, s.duration).stem == stem]
        if near and near[0] is self.song:
            return self
        s = near[0] if near else self.library.open(stem)
        if not s:
            return None
        if s.heard >= 0.8 and s.outdated(self.library.limits):
            s.judge(self.library.limits)  # as the next play would
        v = Listener(self.library)
        v.song, v.known = s, s.parts
        return v

    def forget(self) -> None:
        """Starts over with this song, as if it played for the first time."""
        s = self.song
        if not s:
            return
        if self.job:
            self.job.result()
        self.library.forget(s)
        self.restart_guess()
        self.song, self.known, self.sizes, self.turns, self.before = Song(s.title, s.artist, s.duration), [], {}, {}, ()
        self.live, self.noted, self.fresh, self.run, self.counted, self.beats, self.snares = [], None, 0, 0, False, [], []
        self.version += 1

    def parts_around(self, t: float, snap: Callable[[float, bool], float]) -> dict | None:
        """Section and what follows, for a song whose parts are known here. None: go by ear. snap moves a time to the nearest beat, or bar for parts not set by hand."""
        s, p = self.song, self.position(t)
        if not s or p is None:
            return None
        zero, done = t - p, self.complete()
        if not done and (not s.mine or any(self.held() < x[0] <= p for x in self.live)):
            return None
        parts = clean_parts([list(x) for x in (self.track() if done else self.filled(self.live))], s.duration)  # two of a kind are one for the light
        starts = [zero + parts[0][0]] + [snap(zero + x[0], bool(s.mine)) for x in parts[1:]]
        i = max((j for j, x in enumerate(starts) if x <= t), default=0)
        out = {"section": parts[i][1], "start": starts[i], "nth": sum(1 for x in parts[:i] if x[1] == parts[i][1]), "next": "", "end": None, "size": None, "turn": 0}
        if i + 1 < len(parts):
            out |= {"next": parts[i + 1][1], "end": starts[i + 1]}
        if done and out["section"] == "drop":
            if i not in self.sizes:
                self.sizes[i] = self.size(parts, i)
            out["size"] = self.sizes[i]
        if done and s.heard >= 0.8:
            if i not in self.turns:
                a, b = (int(x / CELL) for x in (parts[i][0], parts[i + 1][0] if i + 1 < len(parts) else s.duration))
                self.turns[i] = [(a + k) * CELL for k in find_turns(s.cells[a:b], s.tones[a:b])]
            out["turn"] = sum(1 for x in self.turns[i] if snap(zero + x, False) <= t)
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
        return {"title": s.title, "artist": s.artist, "duration": s.duration, "parts": self.track(), "complete": self.complete(), "mine": bool(s.mine), "wrong": s.wrong, "plays": s.plays, "lyrics": bool(s.singing()[0]), "repeats": bool(s.repeats[0]) and not s.singing()[0], "one": "hand" if s.one_by_hand else "heard" if s.ones else "",
                "heard": round(s.heard, 2), "corrected": len(self.library.lessons), "version": self.version}  # fmt: skip

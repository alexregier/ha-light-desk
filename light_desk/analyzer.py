"""Finds tempo, beats and song parts in audio that arrives ahead of playback.

Times are seconds on the server clock. push() takes audio with its play time, state() answers
for any moment, usually "now", while the analysis is already a few seconds further.
"""

from __future__ import annotations

import bisect
import math

import numpy as np

RATE = 100  # feature frames per second
WIN = 2048
KEEP = 120 * RATE


class Analyzer:
    def __init__(self, sample_rate: int = 48000) -> None:
        self.sr = sample_rate
        self.hop = sample_rate // RATE
        f = np.fft.rfftfreq(WIN, 1 / sample_rate)
        self.bands = [(f >= a) & (f < b) for a, b in ((30, 160), (160, 2000), (2000, 9000))]
        self.window = np.hanning(WIN).astype(np.float32)
        edges = 110 * 2 ** (np.arange(41) / 9)  # 40 bands of notes, to notice when the chord changes
        self.notes = np.stack([(f >= a) & (f < b) if ((f >= a) & (f < b)).any() else np.abs(f - (a + b) / 2) == np.abs(f - (a + b) / 2).min() for a, b in zip(edges, edges[1:], strict=False)]).astype(np.float32)
        self.ease = (0.0, 0.0)  # learned from corrections: shifts the limits for calm and peak, in dB
        self.reset()

    def reset(self) -> None:
        self.buf = np.zeros(0, np.float32)
        self.t0: float | None = None  # play time of frame 0
        self.db = np.zeros((0, 3), np.float32)  # loudness per band
        self.onset = np.zeros(0, np.float32)
        self.tone = np.zeros((0, 40), np.float32)  # loudness per note band
        self.changes: list[tuple[int, float]] = []  # per beat of this song: number, how much the harmony changed there
        self.one = ""  # how we know which beat is the first of a bar: '', 'heard', 'told'
        self.one_at, self.one_by = 0.0, 0  # the count is right from this time on, before that it was off by this
        # Analysis runs ahead of playback, so older tempo values are still needed: (time, beat at that time, bpm)
        self.anchors: list[tuple[float, float, float]] = [(0.0, 0.0, 120.0)]
        self.locked = False
        self.votes, self.candidate = 0, 0.0
        self.parts: list[tuple[float, str, int]] = []  # start time, name, how many before in this song
        self.song_t = 0.0  # when the song starts that is being analysed
        self.next_song: float | None = None  # announced, but its audio is not here yet
        self.since = 0.0  # continuous audio since then: no skip, same song
        self.characters: list[tuple[float, dict]] = []  # per song: start, last measurement
        self.external: list[tuple[float, bool]] = []  # beats from Music Assistant
        self.last_track = self.last_part = self.last_character = 0
        self.want: tuple[str, float, int] = ("", 0.0, 0)
        self.held, self.verse = 0, -60.0

    # --- input ---
    def push(self, mono: np.ndarray, play_time: float) -> None:
        end = self.end_time + len(self.buf) / self.sr if self.t0 is not None else None
        if end is not None and self.t0 < play_time < end - 0.08:
            self.cut(play_time)
        elif end is not None and 0.08 < play_time - end < 2:
            mono = np.concatenate([np.zeros(int((play_time - end) * self.sr), np.float32), mono])  # lost audio
        elif end is None or abs(play_time - end) > 0.08:
            self.reset()
            self.t0 = self.song_t = self.since = play_time
        self.buf = np.concatenate([self.buf, mono])
        rows, flux, tones = [], [], []
        while len(self.buf) >= WIN:
            spec = np.abs(np.fft.rfft(self.buf[:WIN] * self.window)) ** 2
            rows.append([10 * math.log10(float(spec[b].sum()) / WIN**2 * 8 + 1e-9) for b in self.bands])
            tones.append(np.sqrt(self.notes @ spec.astype(np.float32)))
            self.buf = self.buf[self.hop :]
        if not rows:
            return
        new = np.array(rows, np.float32)
        prev = self.db[-3:] if len(self.db) >= 3 else np.repeat(new[:1], 3, 0)
        ext = np.concatenate([prev, new])
        rise = np.clip(ext[3:] - ext[:-3], 0, 18) * np.clip((ext[3:] + 60) / 60, 0, 1)
        flux = rise @ np.array([1.6, 0.7, 0.9], np.float32)
        self.db = np.concatenate([self.db, new])
        self.onset = np.concatenate([self.onset, flux])
        self.tone = np.concatenate([self.tone, np.array(tones, np.float32)])
        if len(self.db) > KEEP + 1000:
            drop = len(self.db) - KEEP
            self.db, self.onset, self.tone = self.db[drop:], self.onset[drop:], self.tone[drop:]
            self.t0 += drop / RATE
            self.last_track -= drop
            self.last_part -= drop
            self.last_character -= drop
        if self.next_song is not None and self.end_time >= self.next_song:
            self.start_song(self.next_song)
        n, in_song = len(self.db), len(self.db) - self.frame(self.song_t)
        if n - self.last_track >= 40:
            self.last_track = n
            self.track()
            self.find_one()
        if n - self.last_part >= 25 and in_song >= 300:
            self.last_part = n
            self.find_part()
        if n - self.last_character >= RATE and in_song >= 12 * RATE:
            self.last_character = n
            self.characters = [c for c in self.characters if c[0] != self.song_t][-3:] + [(self.song_t, self.measure())]

    @property
    def end_time(self) -> float:
        return (self.t0 or 0.0) + len(self.db) / RATE

    def frame_time(self, i: float) -> float:
        """Center of the analysis window of frame i."""
        return (self.t0 or 0.0) + i / RATE + WIN / 2 / self.sr

    def frame(self, t: float) -> int:
        return min(len(self.db), max(0, int((t - (self.t0 or 0.0)) * RATE)))

    def cut(self, from_time: float) -> None:
        """Forget audio from from_time on, after a skip or seek."""
        if self.t0 is None:
            return
        i = max(0, int((from_time - self.t0) * RATE))
        self.db, self.onset, self.tone, self.buf = self.db[:i], self.onset[:i], self.tone[:i], self.buf[:0]
        self.changes, self.one = [], ""  # the count starts again
        self.t0 = from_time - i / RATE if i else from_time
        self.parts = [p for p in self.parts if p[0] < from_time]
        self.anchors = [a for a in self.anchors if a[0] < from_time] or self.anchors[:1]
        self.cut_beats(from_time)
        self.song_t, self.since, self.next_song, self.locked = min(self.song_t, from_time), from_time, None, False
        self.last_track, self.last_part, self.last_character = min(self.last_track, i), min(self.last_part, i), min(self.last_character, i)
        self.want = ("", 0.0, 0)

    def cut_beats(self, from_time: float) -> None:
        self.external = [b for b in self.external if b[0] < from_time]

    def new_song(self, at: float) -> None:
        """A song starts at this time. Often announced before its audio arrives, the current one goes on until then."""
        if self.t0 is None or self.end_time < at:
            self.next_song = at
        else:
            self.start_song(at)

    def start_song(self, at: float) -> None:
        self.next_song, self.song_t, self.since, self.locked, self.votes = None, at, at, False, 0
        self.parts = [p for p in self.parts if p[0] < at - 0.5] + [(at, "calm", 0)]
        self.want, self.verse = ("", 0.0, 0), -60.0
        self.changes, self.one = [], ""

    def add_beat(self, at: float, downbeat: bool) -> None:
        """A beat that Music Assistant worked out itself. Better than ours, so it wins."""
        self.external.append((at, downbeat))
        self.external = self.external[-64:]
        if len(self.external) >= 5:
            gaps = np.diff([b[0] for b in self.external[-17:]])
            gap = float(np.median(gaps))
            if 0.25 < gap < 1.2:
                beat = round(self.beat_at(at)) if self.locked else round(self.anchors[-1][1]) + 1
                if downbeat:
                    beat = 4 * round(beat / 4)
                if at > self.anchors[-1][0]:
                    self.anchor(at, float(beat), 60 / gap)
                self.locked = True

    # --- tempo and beat ---
    @property
    def bpm(self) -> float:
        """The newest tempo. What plays right now can still be slower or faster, see anchor_at()."""
        return self.anchors[-1][2]

    def anchor(self, t: float, beat: float, bpm: float) -> None:
        old = t - 60  # far longer than any audio arrives ahead
        while len(self.anchors) > 1 and self.anchors[1][0] < old:
            self.anchors.pop(0)
        self.anchors = [a for a in self.anchors if a[0] < t] + [(t, beat, bpm)]

    def anchor_at(self, t: float) -> tuple[float, float, float]:
        return self.anchors[max(0, bisect.bisect_right(self.anchors, t, key=lambda a: a[0]) - 1)]

    def beat_at(self, t: float) -> float:
        at, beat, bpm = self.anchor_at(t)
        return beat + (t - at) * bpm / 60

    def track(self) -> None:
        if self.external and self.external[-1][0] > self.end_time - 6:
            return
        o = self.onset[max(self.frame(self.since), len(self.onset) - 900) :].astype(np.float64)
        n = len(o)
        if n < 300:
            return
        mean = o.mean()
        if mean < 1e-3:
            return
        o = np.minimum(o, mean * 7) - mean
        power = float((o * o).sum()) or 1.0
        spec = np.fft.rfft(o, 2 * n)
        ac = np.fft.irfft(spec * np.conj(spec))[:n] / np.arange(n, 0, -1)
        cand = np.arange(70, 185, 0.5)
        lag = 60 * RATE / cand
        look = lambda k: np.interp(lag * k, np.arange(n), ac)  # noqa: E731
        score = (look(1) + 0.6 * look(2) + 0.4 * look(4)) * np.exp(-0.5 * (np.log2(cand / 125) / 0.8) ** 2)
        b = float(cand[int(score.argmax())])
        if float(score.max()) * n / power < 0.12:
            return
        if self.locked and abs(b / self.bpm - 1) > 0.04:
            if self.candidate and abs(b / self.candidate - 1) < 0.03:
                self.votes += 1
            else:
                self.candidate, self.votes = b, 1
            if self.votes < 5:
                b = self.bpm
            else:
                self.locked = False
                self.changes, self.one = [], ""  # another tempo, the count starts again
        else:
            self.votes = 0
        idx = np.arange(n)
        best = (-1e9, b, 0.0)
        for v in np.linspace(b * 0.985, b * 1.015, 13):
            step = 60 * RATE / v
            k = np.arange(int(n / step))
            w = 0.97**k
            ends = np.arange(n - 1, n - 1 - step, -0.5)
            pos = ends[:, None] - k[None, :] * step
            s = (np.interp(pos, idx, o) * w).sum(1)
            j = int(s.argmax())
            if s[j] > best[0]:
                best = (float(s[j]), float(v), float(ends[j]))
        # a rise is visible about 1.5 frames after the hit
        at = self.frame_time(len(self.onset) - n + best[2] - 1.5)
        now_beat = self.beat_at(at)
        if not self.locked:  # valid from the start of this song or stretch of audio, not only from here
            start = max(self.since, self.anchors[-1][0] + 0.01)
            self.anchor(start, round(now_beat) - (at - start) * best[1] / 60, best[1])
            self.locked, self.votes = True, 0
            return
        err = now_beat - round(now_beat)
        self.anchor(at, now_beat - err * (0.15 if abs(err) > 0.3 else 0.4), self.bpm + 0.25 * (best[1] - self.bpm))

    # --- the first beat of a bar ---
    def find_one(self) -> None:
        """Chords nearly always change on the first beat of a bar. That is measured per beat until one of the four stands out."""
        if self.one or not self.locked or (self.external and self.external[-1][0] > self.end_time - 6):
            return
        begin = max(self.song_t, self.since)
        n = self.changes[-1][0] + 1 if self.changes else math.ceil(self.beat_at(begin)) + 1
        while True:
            at, beat, bpm = self.anchor_at(self.end_time)
            t = [at + (n + k - beat) * 60 / bpm for k in (-1, 0, 1)]
            if t[2] > self.end_time - 0.1:
                break
            i = [int((x - self.frame_time(0)) * RATE) for x in t]
            if i[0] >= 0:
                a, b = (self.tone[x + 6 : y - 3].mean(0) for x, y in ((i[0], i[1]), (i[1], i[2])))
                a, b = a / (np.linalg.norm(a) + 1e-6), b / (np.linalg.norm(b) + 1e-6)
                self.changes.append((n, float(1 - a @ b)))
            n += 1
        if len(self.changes) < 32:
            return
        num, x = np.array([c[0] for c in self.changes]), np.array([c[1] for c in self.changes])
        x = np.minimum(x, np.percentile(x, 95))  # a new part is one change, not proof
        mean = np.array([x[num % 4 == k].mean() for k in range(4)])
        best = int(mean.argmax())
        rest = np.delete(mean, best)
        noise = x[num % 4 != best].std() / math.sqrt(len(x) / 4) + 1e-6
        if mean[best] - rest.max() > 3.5 * noise and mean[best] > 1.25 * rest.max():
            self.shift(self.end_time - 1.5, -best)  # not later, the next tempo anchor may lie up to a beat back
            self.one = "heard"

    def counted(self, t: float) -> bool:
        return bool(self.one) and t >= self.one_at

    def shift(self, t: float, by: int) -> int:
        """Counts the beats differently from t on, by at most two."""
        by = (by + 1) % 4 - 1
        if by:
            now = (t, self.beat_at(t) + by, self.anchor_at(t)[2])
            self.anchors = [a for a in self.anchors if a[0] < t] + [now] + [(a, b + by, v) for a, b, v in self.anchors if a > t]
        self.changes, self.one_at, self.one_by = [], t, by
        return by

    def tell_one(self, at: float, t: float) -> int:
        """The beat at this time is the first of a bar. Counts from t on. Returns by how many beats the count changed."""
        by = self.shift(t, -(round(self.beat_at(at)) % 4))
        self.one = "told"
        return by

    def to_one(self, t: float) -> float:
        """Seconds from t to the closest first beat, negative if it is over."""
        b = self.beat_at(t) + (self.one_by if t < self.one_at else 0)
        return (4 * round(b / 4) - b) * 60 / self.anchor_at(t)[2]

    # --- song parts ---
    def gap(self, i: int) -> float:
        """How many dB the sound around frame i is below the loud parts of this song.

        Bass, middle and highs count alike: a chorus often adds cymbals and guitars, not volume.
        """
        lo = max(self.frame(self.song_t), len(self.db) - 90 * RATE)
        ref = np.maximum(self.db[lo:], -60)
        smooth = ref[: len(ref) // 50 * 50].reshape(-1, 50, 3).mean(1)
        cur = np.maximum(self.db[max(lo, i - 70) : i + 70], -60).mean(0)
        return float(np.minimum(np.percentile(smooth, 90, 0) - cur, 20).mean())

    def find_part(self) -> None:
        i = len(self.db) - 71
        t = self.frame_time(i)
        if not self.parts:
            self.parts.append((self.song_t, "calm", 0))
        start, name, _ = self.parts[-1]
        g, level = self.gap(i), float(np.maximum(self.db[max(0, i - 70) : i + 70], -60).mean())
        age, song_age = (t - start) * self.bpm / 60, t - self.song_t
        calm, peak = self.ease
        if level < -50 or g > 7.5 + calm or (name == "calm" and g > 6 + calm):
            new = "calm"
        elif g < 2 + peak or (name == "drop" and g < 3 + peak):
            # The first loud part is usually a verse. Only a step up from it, or time, makes a peak.
            seen = [p for p in self.parts if p[1] == "verse" and p[0] >= self.song_t - 0.1]
            stepped = bool(seen) and level > self.verse + 1.5 and song_age > 15
            new = "drop" if song_age > 40 or stepped or name == "drop" else "verse"
        else:
            new = "verse"
        if new == "verse" and song_age < 15:
            self.verse = max(self.verse, level)  # a step this early is the band coming in, not a chorus
        elif new == "verse":
            self.verse = level if name != "verse" else self.verse + 0.15 * (level - self.verse) if level < self.verse + 1.5 else self.verse
        # a change counts once it has held for about a second, so slopes are not mistaken for parts
        if new == name:
            self.want = ("", 0.0, 0)
            return
        if self.want[0] != new:
            self.want = (new, t if self.want[2] == 0 else self.want[1], self.want[2] + 1)
            self.held = 1
            return
        self.held += 1
        if self.held >= 4 and age >= 6:
            ref, ref_beat, bpm = self.anchor_at(self.want[1])
            at = ref + (round(self.beat_at(self.want[1])) - ref_beat) * 60 / bpm
            nth = sum(1 for p in self.parts if p[1] == new and p[0] >= self.song_t - 0.1)
            self.parts = [*self.parts[-60:], (max(at, start + 0.1), new, nth)]
            self.want = ("", 0.0, 0)

    def character(self, t: float) -> dict[str, float] | None:
        """Measured character of the song that plays at this time."""
        start = max((p for p in (self.song_t, *(c[0] for c in self.characters)) if p <= t), default=None)
        return next((c for s, c in self.characters if s == start), None)

    def measure(self) -> dict[str, float]:
        """Mood cannot be heard this way and stays neutral."""
        lo = self.frame(self.song_t)
        d, o = self.db[lo:], self.onset[lo:]
        c = lambda x: round(float(min(1, max(0, x))), 2)  # noqa: E731
        loud = c((np.percentile(d.max(1), 80) + 34) / 24)
        bright = c((np.median(d[:, 2]) - np.median(d[:, 1]) + 22) / 22)
        bass = c((np.median(d[:, 0]) - np.median(d[:, 1]) + 12) / 24)
        thr = o.mean() * 2
        hits = int(((o[1:-1] > thr) & (o[1:-1] >= o[:-2]) & (o[1:-1] > o[2:])).sum()) / (len(o) / RATE)
        density = c(hits / 5)
        seg = d[: len(d) // 200 * 200].reshape(-1, 200, 3).mean((1, 2))
        return {
            "energy": c(0.45 * loud + 0.25 * density + 0.15 * bright + 0.15 * c((self.bpm - 70) / 90)),
            "valence": 0.5,
            "danceability": c(0.25 + 0.4 * bass + 0.35 * density),
            "acousticness": c(1 - 0.75 * loud - 0.35 * bass),
            "hardness": c(0.55 * loud * (0.4 + 0.6 * bright) + 0.25 * density + 0.15 * bass),
            "dynamics": c((np.percentile(seg, 92) - np.percentile(seg, 8)) / 18),
        }

    # --- output ---
    def sound(self, a: float, b: float) -> np.ndarray | None:
        """Mean loudness of the 3 bands and of the 40 note bands between two times, None if that audio is not here."""
        if self.t0 is None:
            return None
        i, j = (int((t - self.frame_time(0)) * RATE) for t in (a, b))
        return np.concatenate([self.db[i:j].mean(0), self.tone[i:j].mean(0)]) if 0 <= i < j <= len(self.db) else None

    def on_beat(self, t: float, exact: bool = True) -> float:
        """The time of the beat closest to t. Not exact: the start of a bar if one is close."""
        if not self.locked:
            return t
        at, beat, bpm = self.anchor_at(t)
        b = self.beat_at(t)
        n = 4 * round(b / 4)
        if exact or not self.counted(t) or abs(n - b) > 1.6:
            n = round(b)
        return at + (n - beat) * 60 / bpm

    def around(self, t: float) -> dict:
        """The part that plays at t, as heard."""
        i = bisect.bisect_right([p[0] for p in self.parts], t) - 1
        start, name, nth = self.parts[i] if i >= 0 else (t, "calm", 0)
        following = self.parts[i + 1] if i + 1 < len(self.parts) else None
        return {"section": name, "start": start, "nth": nth, "next": following[1] if following else "", "end": following[0] if following else None, "size": None}

    def accent(self, t: float) -> str:
        """A moment that stands out from the music around it and is over within a bar: "stop" if the band pauses, "hit" if it is louder. Else "". """
        if not self.locked or self.t0 is None:
            return ""
        at, beat, bpm = self.anchor_at(t)
        now, first = math.floor(self.beat_at(t)), self.frame_time(0)
        frames = [int((at + (now + k - beat) * 60 / bpm - first) * RATE) for k in range(-16, 6)]
        if frames[0] < 0 or frames[18] > len(self.db):
            return ""
        beats = [self.db[a:b].max(1) for a, b in zip(frames, frames[1:], strict=False) if b <= len(self.db)]
        for name, sign, least, v in (("stop", -1, 8, [x.max() for x in beats]), ("hit", 1, 3, [10 * np.log10(np.mean(10 ** (x / 10)) + 1e-9) for x in beats])):
            x = sign * (np.array(v) - np.median(v))
            limit = max(least, 4 * float(np.median(np.abs(x))))  # music that jumps around all the time has no outliers
            begin = 16
            while begin > 11 and x[begin - 1] > limit:
                begin -= 1
            if x[16] > limit and begin > 12 and x[17:].size and x[17 : begin + 5].min(initial=99) < limit / 2 and (x[:begin] > limit).sum() < 3:
                return name
        return ""

    def jump(self, start: float) -> float | None:
        """By how many dB the music steps up at this time. Bass that comes in counts too, as after a build that is loud without it. None: not heard."""
        if self.t0 is None:
            return None
        i = self.frame(start)
        before, after = self.db[max(0, i - 3 * RATE) : max(0, i)], self.db[max(0, i) : max(0, i) + RATE]
        if len(before) < RATE or len(after) < RATE // 2:
            return None
        a, b = (np.append(10 * np.log10(np.mean(10 ** (np.maximum(x, -60) / 10), 0)), 10 * np.log10(np.mean(10 ** (np.maximum(x, -60).max(1) / 10)))) for x in (before, after))
        return round(float(max(b[3] - a[3], (b[0] - a[0]) / 2 if b[0] > a[0] else -99)), 1)

    def state(self, t: float, known: dict | None = None) -> dict:
        """known: the part that plays at t with its start and end, if this song was heard before."""
        beat, bpm = self.beat_at(t), self.anchor_at(t)[2]
        p = known or self.around(t)
        k = int((t - self.frame_time(0)) * RATE) if self.t0 is not None else -1
        level = 0.0
        if 0 <= k < len(self.db):
            ref = float(np.percentile(self.db[max(0, k - 1500) : k + 1].max(1), 95))
            level = min(1.0, max(0.0, 1 + (float(self.db[k].max()) - ref) / 24))
        return {
            "beat": beat, "bpm": round(bpm, 2), "level": round(level, 3), "section": p["section"], "nth": p["nth"], "beatsIn": max(0.0, (t - p["start"]) * bpm / 60),
            "next": p["next"], "nextIn": max(0.0, p["end"] - t) * bpm / 60 if p["end"] is not None else None, "size": p["size"], "turn": p.get("turn", 0), "accent": self.accent(t), "jump": self.jump(p["start"]) if 0 <= t - p["start"] < 6 else None,
            "locked": self.locked, "beatSource": "Music Assistant" if self.external and self.external[-1][0] > t - 4 else "own analysis", "one": self.one if self.counted(t) else "",
            "ahead": round(max(0.0, self.end_time - t), 2),
        }

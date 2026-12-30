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
DRUMS = np.concatenate([[30, 50, 70, 90, 120, 160], np.geomspace(200, 14000, 20)])  # edges of the bands in which drums are looked for, in Hz
LOW, BODY, NOISE = slice(0, 5), slice(5, 9), slice(12, 25)  # kick; skin and wires of a snare. A guitar rises in some of the high bands, a snare in all
SNARE = 12  # how much more than an average moment a snare says about where the beats are
EIGHTHS = 0.5  # how much the eighths count for the tempo. They tell it from two thirds or four fifths of it
GONE = 0.5  # below this share of the best one, the tempo does not fit at all
CLEAR = 0.9  # the tempo stays unless it fits less than this share of the best one
MEMORY = 0.97  # per check, so half of the weight is on the last 9 seconds
STEP = (1.6, 1.4)  # how many times louder the bands of a kick and a snare have to get at once
HIT_DELAY = 0.01  # seconds from a hit to the frame in which it shows


class Analyzer:
    def __init__(self, sample_rate: int = 48000) -> None:
        self.sr = sample_rate
        self.hop = sample_rate // RATE
        f = np.fft.rfftfreq(WIN, 1 / sample_rate)
        self.bands = [(f >= a) & (f < b) for a, b in ((30, 160), (160, 2000), (2000, 9000))]
        self.window = np.hanning(WIN).astype(np.float32)
        edges = 110 * 2 ** (np.arange(41) / 9)  # 40 bands of notes, to notice when the chord changes
        self.notes = np.stack([(f >= a) & (f < b) if ((f >= a) & (f < b)).any() else np.abs(f - (a + b) / 2) == np.abs(f - (a + b) / 2).min() for a, b in zip(edges, edges[1:], strict=False)]).astype(np.float32)
        wide = np.stack([(f >= a) & (f < b) for a, b in zip(DRUMS, DRUMS[1:], strict=False)]).astype(np.float32)
        self.strokes = wide / wide.sum(1, keepdims=True).clip(1)
        self.ease = (0.0, 0.0)  # learned from corrections: shifts the limits for calm and peak, in dB
        self.reset()

    def reset(self) -> None:
        self.buf = np.zeros(0, np.float32)
        self.t0: float | None = None  # play time of frame 0
        self.db = np.zeros((0, 3), np.float32)  # loudness per band
        self.onset = np.zeros(0, np.float32)
        self.tone = np.zeros((0, 40), np.float32)  # loudness per note band
        self.drum = np.zeros((0, len(DRUMS) - 1), np.float32)  # loudness per drum band
        self.hits: list[tuple[float, int, float]] = []  # drum hits: time, 0 kick or 1 snare, strength up to 1
        self.strong = [0.0, 0.0]  # loudness of a usual kick and snare in this song
        self.changes: list[tuple[int, float]] = []  # per beat of this song: number, how much the harmony changed there
        self.one = ""  # how we know which beat is the first of a bar: '', 'heard', 'told'
        self.one_at, self.one_by = 0.0, 0  # the count is right from this time on, before that it was off by this
        # Analysis runs ahead of playback, so older tempo values are still needed: (time, beat at that time, bpm)
        self.anchors: list[tuple[float, float, float]] = [(0.0, 0.0, 120.0)]
        self.guide: tuple[np.ndarray, np.ndarray] | None = None  # remembered beats: times and beats, straight in between
        self.late, self.against, self.misled = 0.0, 0, False  # how much later they come, checks in a row that contradict, given up in this song
        self.locked = False
        self.votes, self.candidate = 0, 0.0
        self.tempos: np.ndarray | float = 0.0  # how well each tempo fitted so far in this song, older checks count less
        self.lost = 0  # checks in a row in which the tempo did not fit at all
        self.sure = 0  # checks that found the beats where they were expected, up to 40. The more, the longer something else has to last to count
        self.astray, self.odd = 0, 0.0  # checks in a row that found them elsewhere, and where
        self.parts: list[tuple[float, str, int]] = []  # start time, name, how many before in this song
        self.song_t = 0.0  # when the song starts that is being analysed
        self.next_song: float | None = None  # announced, but its audio is not here yet
        self.since = 0.0  # continuous audio since then: no skip, same song
        self.characters: list[tuple[float, dict]] = []  # per song: start, last measurement
        self.external: list[tuple[float, bool]] = []  # beats from Music Assistant
        self.last_track = self.last_part = self.last_character = self.last_hit = 0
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
        rows, flux, tones, strokes = [], [], [], []
        while len(self.buf) >= WIN:
            spec = np.abs(np.fft.rfft(self.buf[:WIN] * self.window)) ** 2
            rows.append([10 * math.log10(float(spec[b].sum()) / WIN**2 * 8 + 1e-9) for b in self.bands])
            spec = spec.astype(np.float32)
            tones.append(np.sqrt(self.notes @ spec))
            strokes.append(np.sqrt(self.strokes @ spec))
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
        self.drum = np.concatenate([self.drum, np.array(strokes, np.float32)])
        if len(self.db) > KEEP + 1000:
            drop = len(self.db) - KEEP
            self.db, self.onset, self.tone, self.drum = self.db[drop:], self.onset[drop:], self.tone[drop:], self.drum[drop:]
            self.last_hit -= drop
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
        if n - self.last_hit >= 50:
            self.last_hit = n
            self.find_hits()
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
        self.db, self.onset, self.tone, self.drum, self.buf = self.db[:i], self.onset[:i], self.tone[:i], self.drum[:i], self.buf[:0]
        self.hits, self.last_hit = [h for h in self.hits if h[0] < from_time], min(self.last_hit, i)
        self.changes, self.one, self.guide = [], "", None  # the count starts again
        self.t0 = from_time - i / RATE if i else from_time
        self.parts = [p for p in self.parts if p[0] < from_time]
        self.anchors = [a for a in self.anchors if a[0] < from_time] or self.anchors[:1]
        self.cut_beats(from_time)
        self.song_t, self.since, self.next_song, self.locked = min(self.song_t, from_time), from_time, None, False
        self.astray, self.sure, self.tempos, self.lost = 0, 0, 0.0, 0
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
        self.strong, self.astray, self.sure, self.tempos, self.lost = [0.0, 0.0], 0, 0, 0.0, 0
        self.next_song, self.song_t, self.since, self.locked, self.votes = None, at, at, False, 0
        self.parts = [p for p in self.parts if p[0] < at - 0.5] + [(at, "calm", 0)]
        self.want, self.verse = ("", 0.0, 0), -60.0
        self.changes, self.one, self.guide, self.misled = [], "", None, False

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

    def pulse(self, begin: int) -> np.ndarray:
        """Where something begins to sound, per frame from this one on. All 0 in silence."""
        o = self.onset[begin:].astype(np.float64)
        mean = o.mean() if len(o) else 0
        if mean < 1e-3:
            return np.zeros(len(o))
        o = np.minimum(o, mean * 7)
        # Snares fall on the beat, kicks and guitars often between two. Without this fast songs are easily followed half a beat off.
        # But a kick on every beat, as in house, wins against something that sounds between all of them: that is a hi-hat, a snare comes on every second beat.
        recent = [h for h in self.hits if h[0] > self.frame_time(begin)]
        kicks, snares = (np.diff([h[0] for h in recent if h[1] == k]) for k in (0, 1))
        step = float(np.median(kicks)) if len(kicks) >= 6 else 0.0
        floor = 0.3 < step < 0.75 and (np.abs(kicks / step - 1) < 0.08).mean() > 0.8 and len(snares) > 0 and float(np.median(snares)) < 1.3 * step
        for t, kind, v in recent:
            i = round((t - self.frame_time(0)) * RATE + 1.5) - begin
            if kind == (0 if floor else 1) and 1 <= i < len(o) - 1:
                o[i - 1 : i + 2] += SNARE * mean * v * np.array([0.5, 1, 0.5])
        return o

    def lead(self, grid: list[list[float]], zero: float, counted: str, now: float) -> None:
        """This song is known: its beats, its start on our clock and whether the first beat of a bar is, too. Counts from now on."""
        t, b = np.array(grid, float).T
        b = b + 4 * round((self.beat_at(now) - float(np.interp(now, t + zero, b))) / 4)  # no big jump in the count
        self.guide, self.late, self.against, self.locked = (t + zero, b), 0.0, 0, True
        self.changes, self.one, self.one_at, self.one_by, self.astray, self.sure, self.votes = [], counted, now, 0, 0, 0, 0
        self.follow(now)

    def follow(self, since: float | None = None) -> bool:
        """The remembered beats, moved to where they are heard: the position in a song is only known to about a tenth of a second. False: they do not fit."""
        t, b = self.guide
        end = self.end_time
        begin = max(self.frame(self.since), len(self.onset) - 1200)
        o, first = self.pulse(begin), self.frame_time(begin) + 1.5 / RATE
        n0, n1 = math.ceil(np.interp(first, t, b)), math.floor(np.interp(end, t, b))
        if n1 - n0 >= 4 and o.any():
            at = np.interp(np.arange(n0, n1 + 1), b, t)
            beat = float(np.median(np.diff(at)))
            shifts = np.arange(-beat / 2, beat / 2, 0.005)
            score = np.interp((at[:, None] + shifts - first) * RATE, np.arange(len(o)), o, 0, 0).mean(0)
            near = np.abs(shifts) <= min(0.2, 0.42 * beat)
            likely = np.where(near, score * (1 - 0.3 * (shifts / 0.2) ** 2), 0)
            i = int(likely.argmax())
            if score[i] > 1.4 * o.mean():
                by = float(shifts[i]) - self.late
                self.astray = self.astray + 1 if abs(by) > 0.04 else 0  # a fill or a break for a moment moves nothing
                if since is not None or not 0 < self.astray < 6:
                    self.late += (1.0 if since is not None else 0.25) * by
            # Another place fits far better, or there are drums and no place fits at all: another recording, or it was learned wrong.
            nowhere = score.max() < 2.2 * o.mean() and sum(1 for h in self.hits if h[0] > end - 8) >= 8
            self.against = self.against + 1 if nowhere or score.max() > 1.5 * score[i] else max(0, self.against - 1)
            if self.against > 20 and self.on_snares() < 0.3:
                self.guide, self.locked, self.misled = None, False, True
                return False
        begin, step = (since, 4.0) if since is not None else (max(end - 0.4, self.anchors[-1][0] + 0.01), 60.0)
        while begin < end or since is not None:
            x, y = np.interp([begin - self.late, begin - self.late + 4], t, b) if begin - self.late + 4 < t[-1] else (0.0, 0.0)
            bpm = (y - x) * 15 if y > x else self.bpm
            self.anchor(begin, float(x) if y > x else self.beat_at(begin), float(bpm))
            begin, since = begin + step, None
        return True

    def on_snares(self) -> float:
        """How well the beats fit the snares of the last half minute: 1 all on a beat, -1 all between two, 0 not known."""
        recent = [(self.beat_at(t), v) for t, kind, v in self.hits if kind == 1 and t > max(self.since, self.end_time - 30)]
        return sum(v * math.cos(2 * math.pi * b) for b, v in recent) / sum(v for _, v in recent) if len(recent) >= 8 else 0.0

    def track(self) -> None:
        if self.external and self.external[-1][0] > self.end_time - 6:
            return
        if self.guide and self.follow():
            return
        o = self.pulse(max(self.frame(self.since), len(self.onset) - 900))
        n = len(o)
        if n < 300 or not o.any():
            return
        o -= o.mean()
        power = float((o * o).sum()) or 1.0
        spec = np.fft.rfft(o, 2 * n)
        ac = np.fft.irfft(spec * np.conj(spec))[:n] / np.arange(n, 0, -1)
        cand = np.arange(70, 185, 0.5)
        lag = 60 * RATE / cand
        look = lambda k: np.interp(lag * k, np.arange(n), ac)  # noqa: E731
        score = (look(1) + 0.6 * look(2) + 0.4 * look(4) + EIGHTHS * look(0.5)) * np.exp(-0.5 * (np.log2(cand / 125) / 0.8) ** 2)
        if float(score.max()) * n / power < 0.12:
            return
        # A few bars can suit two thirds or four fifths of the tempo just as well. Over a longer time only the right one does.
        # But if the current one does not fit at all any more, the song really changed: what was before no longer counts.
        self.lost = self.lost + 1 if self.locked and float(np.interp(self.bpm, cand, score)) < GONE * float(score.max()) else 0
        if self.lost >= 4:
            self.tempos, self.sure, self.lost, self.votes, self.candidate = 0.0, 0, 0, 4, float(cand[int(score.argmax())])
        self.tempos = MEMORY * self.tempos + score * n / power
        b = float(cand[int(self.tempos.argmax())])
        if self.locked and float(np.interp(self.bpm, cand, self.tempos)) > CLEAR * float(self.tempos.max()):
            b = self.bpm  # another one has to be clearly better
        if self.locked and abs(b / self.bpm - 1) > 0.04:
            if self.candidate and abs(b / self.candidate - 1) < 0.03:
                self.votes += 1
            else:
                self.candidate, self.votes = b, 1
            if self.votes < 5 + self.sure // 4:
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
            self.locked, self.votes, self.sure, self.astray = True, 0, 0, 0
            return
        err = now_beat - round(now_beat)
        if abs(err) <= 0.12:
            self.sure, self.astray = min(40, self.sure + 1), 0
        else:  # a fill, a break, or really somewhere else? Only if it lasts, at the same place
            same = self.astray and abs((err - self.odd + 0.5) % 1 - 0.5) < 0.12
            self.astray, self.odd = self.astray + 1 if same else 1, err
            if self.astray < 4 + self.sure // 4:
                return
            if abs(err) > 0.3:  # between the beats. The snares of the last half minute know better than a moment
                if self.on_snares() < 0.2:
                    self.anchor(at, float(round(now_beat)), best[1])
                    self.changes, self.one, self.astray, self.sure = [], "", 0, 0
                return
        self.anchor(at, now_beat - err * 0.4, self.bpm + 0.25 * (best[1] - self.bpm))

    # --- drums ---
    def find_hits(self) -> None:
        """Kick and snare in the last seconds. Judged again as more arrives, so a hit is final once some seconds after it are here."""
        begin = max(self.frame(max(self.song_t, self.since)), len(self.drum) - 1200)
        x, n = self.drum[begin:], len(self.drum) - begin
        if n < 150:
            return
        rise = np.zeros_like(x)
        rise[5:] = (x[5:] - x[:-5]).clip(0)
        kick = rise[:, LOW].mean(1)
        # A snare rises everywhere and stays for a moment. What a kick explains is taken off.
        after, before = np.stack([x[k : n - 4 + k] for k in range(5)]).mean(0), np.full_like(x, np.inf)
        before[5:] = np.minimum(np.minimum(x[2:-3], x[1:-4]), x[:-5])
        up = np.zeros_like(x)
        up[: n - 4] = (after - before[: n - 4]).clip(0)
        up = np.minimum(1.5, up / (np.percentile(up, 98, 0) + 1e-9))
        snare = (np.median(up[:, NOISE], 1) ** 0.4 * up[:, BODY].mean(1) ** 0.6 - 0.4 * up[:, LOW].mean(1)).clip(0)
        if self.locked:
            snare = snare * self.usual(snare, begin)
        since, found = max(0, n - 500), []
        for kind, line, least, bands in ((0, kick, 0.55, LOW), (1, snare, 0.5, NOISE)):
            for i, v in self.peaks(line, least, since):
                here, was = x[i : i + 4, bands].max(0), x[max(0, i - 6) : i - 2, bands].min(0)
                loud = float((here - was).mean())
                # A bass line or a strummed guitar swells, a drum jumps. And in a break without drums nothing small may pass for one.
                if np.median(here / (was + 1e-7)) >= STEP[kind] and loud >= 0.5 * self.strong[kind]:
                    found.append((self.frame_time(begin + i) - HIT_DELAY * (kind == 0), kind, v))
                    self.strong[kind] += (0.1 if loud < self.strong[kind] else 0.02) * (loud - self.strong[kind])
        cut = self.frame_time(begin + since) - 0.02
        self.hits = [h for h in self.hits if h[0] < cut and h[0] > self.end_time - 60] + sorted(found)

    def drums(self, t: float) -> list | None:
        """Hits around t as [seconds from t, kind, strength], None if no drums play. A guitar can pass for a snare, hardly ever for a kick, so kicks decide."""
        beat = 60 / self.anchor_at(t)[2]
        if sum(1 for at, kind, _ in self.hits if kind == 0 and t - 8 * beat < at < t + 2 * beat) < 2:
            return None
        return [[round(at - t, 3), kind, v] for at, kind, v in self.hits if -0.3 < at - t < 0.5]

    def usual(self, line: np.ndarray, begin: int) -> np.ndarray:
        """Snares keep to their places in the bar. Weight per frame: how strong this place is on average, in sixteenths of two beats."""
        first, last = self.frame_time(begin), self.frame_time(begin + len(line) - 1)
        turns = [a[0] for a in self.anchors if first < a[0] < last]
        t = np.array([first, *turns, last])
        place = np.interp(first + np.arange(len(line)) / RATE, t, [self.beat_at(x) for x in t])
        step = np.round(place * 4).astype(int)
        step -= int(step.min()) // 8 * 8
        top = np.zeros(int(step.max()) + 1)
        np.maximum.at(top, step, line)
        there = np.bincount(step, minlength=len(top)) > 0
        mean = np.array([top[k::8][there[k::8]].mean() if there[k::8].any() else 0 for k in range(8)])
        return 0.25 + 0.75 * (mean / (mean.max() + 1e-9))[step % 8] ** 1.5

    @staticmethod
    def peaks(line: np.ndarray, least: float, since: int) -> list[tuple[int, float]]:
        """Clear peaks from frame since on, with their strength against the strong ones around."""
        out: list[tuple[int, float]] = []
        top = np.lib.stride_tricks.sliding_window_view(line, 9).max(1)
        measure: dict[int, tuple[float, float]] = {}  # per half second: strong and usual values around it
        for i in (np.flatnonzero((line[4:-4] >= top) & (line[4:-4] > 0)) + 4).tolist():
            if i < since or i > len(line) - 6 or (out and i - out[-1][0] < 8):
                continue
            v, k = line[i], i // 50
            if k not in measure:
                around = np.sort(line[max(0, k * 50 - 275) : k * 50 + 325])
                measure[k] = float(around[int(0.97 * (len(around) - 1))]), float(around[len(around) // 2])
            strong, usual = measure[k]
            if v > least * strong and v > 2 * usual:
                out.append((i, round(min(1.0, float(v) / (1.3 * strong + 1e-9)), 2)))
        return out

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
        if by and self.guide:
            self.guide = (self.guide[0], self.guide[1] + by)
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
            "locked": self.locked, "hits": self.drums(t), "beatSource": "Music Assistant" if self.external and self.external[-1][0] > t - 4 else "memory" if self.guide else "own analysis", "one": self.one if self.counted(t) else "",
            "ahead": round(max(0.0, self.end_time - t), 2),
        }

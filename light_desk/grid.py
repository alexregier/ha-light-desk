"""The beat grid of a song that was heard before. While a song plays, its tempo and beats are only found bit by bit.
Afterwards everything measured is put together into one grid, which is there from the first second of the next play.
"""

from __future__ import annotations

import numpy as np

Grid = list[list[float]]  # [song time in seconds, beat] at some points, straight in between


def fit(samples: list[tuple[float, float, float]], duration: float, snares: list[tuple[float, float]] | None = None) -> Grid:
    """samples: song time, beat and tempo as they were followed. Beats may have been counted anew or half a beat off for a while,
    so only where they lie between two beats is used. snares: song time and strength. They fall on the beat, which tells it from the middle between two.
    Empty if they do not agree on one steady tempo, as with some live recordings."""
    x = np.array(samples, float).reshape(-1, 3)
    if len(x) < 60 or x[:, 0].max() - x[:, 0].min() < max(40.0, 0.4 * duration):
        return []
    t, beat, bpm = x.T
    usual = float(np.median(bpm))
    same = np.abs(bpm / usual - 1) < 0.02
    if same.mean() < 0.55:
        return []
    t, beat = t[same], beat[same]
    angle = np.exp(4j * np.pi * beat)  # the same for a beat and the middle between two

    def best(tempos: np.ndarray) -> tuple[float, complex]:
        found = [(angle * np.exp(-4j * np.pi * t * v / 60)).mean() for v in tempos]
        i = int(np.abs(found).argmax())
        return float(tempos[i]), found[i]

    tempo, _ = best(np.arange(usual * 0.99, usual * 1.01, 0.05))
    tempo, fits = best(np.arange(tempo - 0.06, tempo + 0.06, 0.004))
    if abs(fits) < 0.65:  # 1: all agree. Swing and live drummers are lower
        return []
    first = float(np.angle(fits) / (4 * np.pi))
    agree = float(np.cos(2 * np.pi * (beat - first - t * tempo / 60)).mean())  # 1: all heard it like this, -1: all half a beat off
    if snares:
        at, v = np.array(snares, float).T
        side = np.cos(2 * np.pi * (first + at * tempo / 60))
        heard = float((side * v).sum() / v.sum()) if len(at) >= 20 else 0.0
        agree = heard if abs(heard) > 0.3 else agree if abs(agree) > 0.8 else 0.0
    if abs(agree) < 0.3:
        return []
    first += 0.5 * (agree < 0)
    return [[0.0, round(first, 4)], [round(duration, 2), round(first + duration * tempo / 60, 4)]]


def clean(grid) -> Grid:
    """From a file. Anything odd counts as none."""
    try:
        out = [[float(p), float(b)] for p, b in grid]
        ok = len(out) >= 2 and all(q[0] > p[0] and 0.8 < (q[1] - p[1]) / (q[0] - p[0]) < 4 for p, q in zip(out, out[1:], strict=False))
    except (TypeError, ValueError):
        return []
    return out if ok else []


def count_from(grid: Grid, ones: list[float]) -> Grid:
    """The same grid, counted so that the known first beats of a bar are multiples of four."""
    if not grid or not ones:
        return grid
    b = np.round(np.interp(ones, *zip(*grid, strict=True))).astype(int) % 4
    by = int(np.bincount(b, minlength=4).argmax())
    return [[p, x - by] for p, x in grid]

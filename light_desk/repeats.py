"""Finds stretches of a song that come back. One of them is the chorus."""

from __future__ import annotations

import numpy as np

Span = tuple[float, float]


def features(tones: np.ndarray, gap: np.ndarray) -> np.ndarray:
    """One direction per cell: which notes sound more than usual in this song, and a little of how loud it is."""
    x = np.log1p(9 * tones)
    k = np.array([1, 2, 1], np.float32) / 4
    x = np.stack([np.convolve(np.pad(c, 1, "edge"), k, "valid") for c in x.T], 1)
    full = gap < 9  # quiet parts would set the measure for everything else
    x = (x - x[full].mean(0)) / (x[full].std(0) + 0.05) if full.sum() > 20 else x - x.mean(0)
    x /= np.linalg.norm(x, axis=1, keepdims=True) + 1e-6
    loud = (gap - gap.mean()) / (gap.std() + 1)
    x = np.concatenate([x, 0.35 * loud[:, None]], 1)
    return x / (np.linalg.norm(x, axis=1, keepdims=True) + 1e-6)


def borders(x: np.ndarray, half: int, apart: int) -> list[int]:
    """Where the sound of the next seconds, chords and all, differs most from the seconds before."""
    n = len(x)
    c = np.concatenate([np.zeros((1, x.shape[1])), x.cumsum(0)])
    new = np.zeros(n)
    for i in range(apart // 2, n - apart // 2):
        before, after = c[i] - c[max(0, i - half)], c[min(n, i + half)] - c[i]
        new[i] = 1 - before @ after / (np.linalg.norm(before) * np.linalg.norm(after) + 1e-6)
    out: list[int] = []
    for i in np.argsort(-new):
        if new[i] < max(0.12, 0.8 * float(np.median(new))):
            break
        if all(abs(i - j) >= apart for j in out):
            out.append(int(i))
    return [0, *sorted(i for i in out if apart // 2 < i < n - apart // 2), n]


def alike(s: np.ndarray, a: tuple[int, int], b: tuple[int, int], slack: int) -> float:
    """How well one stretch runs along another one, at the best offset."""
    m = min(a[1] - a[0], b[1] - b[0])
    best = -1.0
    for d in range(-slack, slack + 1):
        i, j = a[0] + max(0, -d), b[0] + max(0, d)
        k = min(m - 1, len(s) - 1 - max(i, j))
        if k > m * 0.7:
            best = max(best, float(s[i + np.arange(k), j + np.arange(k)].mean()))
    return best


def find_chorus(tones: np.ndarray, gap: np.ndarray, cell: float) -> tuple[list[Span], list[Span]]:
    """(chorus, everything else that comes back). Both empty if nothing stands out clearly."""
    n = len(tones)
    if n * cell < 60:
        return [], []
    x = features(tones, gap)
    s = x @ x.T
    cut = borders(x, round(8 / cell), round(6 / cell))
    parts = [p for p in zip(cut, cut[1:], strict=False) if gap[p[0] : p[1]].mean() < 12]  # not silence
    if len(parts) < 4:
        return [], []
    slack = round(1.5 / cell)
    m = np.array([[alike(s, a, b, slack) if a != b else 1.0 for b in parts] for a in parts])
    far = np.array([[abs(a[0] - b[0]) * cell >= 15 for b in parts] for a in parts])
    limit = max(0.45, float(np.median(s)) + 0.35)
    group = list(range(len(parts)))
    for v, i, j in sorted(((m[i, j], i, j) for i in range(len(parts)) for j in range(i) if far[i, j]), reverse=True):
        if v < limit:
            break
        gi, gj = [k for k, g in enumerate(group) if g == group[i]], [k for k, g in enumerate(group) if g == group[j]]
        if group[i] != group[j] and np.mean([m[a, b] for a in gi for b in gj]) >= limit:
            for k in gj:
                group[k] = group[i]
    found = []
    again = [min(a for (a, _), h in zip(parts, group, strict=True) if h == g) for g in set(group) if group.count(g) >= 2]
    for g in set(group):
        mine = [parts[k] for k, h in enumerate(group) if h == g]
        length = sum(b - a for a, b in mine) * cell
        if len(mine) >= 2 and length >= 16:
            quiet = float(np.concatenate([gap[a:b] for a, b in mine]).mean())
            # A chorus is loud, comes more often than a verse and carries the end of the song. It hardly ever comes first. Clear differences in loudness, some dB, win.
            found.append((-quiet + 2.5 * max(b for _, b in mine) / n + 0.5 * (len(mine) >= 3) + 0.9 * (mine[0][0] > min(again)), length, mine))
    if len(found) < 2:
        return [], []
    top = max(f[0] for f in found)
    chorus, rest = [f for f in found if f[0] >= top - 0.6], [f for f in found if f[0] < top - 0.6]
    if not rest or min(f[0] for f in chorus) - max(f[0] for f in rest) < 0.2 or sum(f[1] for f in chorus) > 0.65 * n * cell:
        return [], []  # nothing stands out, or it would be nearly the whole song
    spans = lambda fs: join([(a * cell, b * cell) for f in fs for a, b in f[2]])  # noqa: E731
    return spans(chorus), spans(rest)


def join(spans: list[Span]) -> list[Span]:
    out: list[Span] = []
    for a, b in sorted(spans):
        if out and a - out[-1][1] < 1:
            out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return out

"""説明済みの点の除去(詳細設計 §20.7.3、機能設計 §19.4.3)。

部材ごとの説明の域を部材の局所の座標で判定する。全点と全部材の総当たりはせず、範囲の点を 0.5 m(条件の
`indexGrid`)の立方体のセルで並べた索引 `GridIndex` を、部材の箱を τ だけ広げた箱で引いて絞る。τ は種類ごとの
閾値(壁・床・天井 `explainWall`、柱 `explainColumn`、配管 max(外径 × `explainPipeRatio`, `explainPipeMin`))。
1 つの点が複数の部材の域に入るときは、先に判定した部材の種類で 1 回だけ数える。
"""

from __future__ import annotations

import math
from typing import Callable

import numpy as np

from .params import CircleSection, Column, FixedMember, Pipe, RectSection, Slab, Wall

KINDS = ("wall", "floor", "ceiling", "column", "pipe")
EPS = 1e-6  # 境の比べの幅(float32 の点の丸めを吸う)
# セルの番号を 1 つの int64 に詰める: x・y は 22 ビット、z は 19 ビット(原点からの相対で x・y は約 ±1,000 km まで)
_XY_BITS, _Z_BITS = 22, 19
_XY_OFF, _Z_OFF = 1 << (_XY_BITS - 1), 1 << (_Z_BITS - 1)


def pack_cells(cells: np.ndarray) -> np.ndarray:
    c = np.asarray(cells, dtype=np.int64).reshape(-1, 3)
    return (((c[:, 0] + _XY_OFF) << (_XY_BITS + _Z_BITS)) | ((c[:, 1] + _XY_OFF) << _Z_BITS)
            | (c[:, 2] + _Z_OFF))


class GridIndex:
    """点をセルの番号で並べ、セルごとの始まりと終わりの番号を持つ索引。"""

    def __init__(self, points: np.ndarray, cell: float) -> None:
        self.cell = float(cell)
        pts = np.asarray(points)
        keys = pack_cells(np.floor(pts / self.cell)) if len(pts) else np.zeros(0, dtype=np.int64)
        self.order = np.argsort(keys, kind="stable")
        self.keys, self.start = np.unique(keys[self.order], return_index=True)
        self.end = np.append(self.start[1:], len(keys)).astype(np.int64)

    def query(self, lo: np.ndarray | tuple[float, ...], hi: np.ndarray | tuple[float, ...]) -> np.ndarray:
        """箱 [lo, hi] が覆うセルの点の番号(昇順)。"""
        a = np.floor(np.asarray(lo, dtype=np.float64) / self.cell).astype(np.int64)
        b = np.floor(np.asarray(hi, dtype=np.float64) / self.cell).astype(np.int64)
        if not len(self.keys) or (b < a).any():
            return np.zeros(0, dtype=np.int64)
        axes = [np.arange(a[k], b[k] + 1) for k in range(3)]
        grid = np.stack(np.meshgrid(*axes, indexing="ij"), axis=-1).reshape(-1, 3)
        wanted = pack_cells(grid)
        pos = np.searchsorted(self.keys, wanted)
        hit = pos < len(self.keys)
        hit[hit] = self.keys[pos[hit]] == wanted[hit]
        pos = pos[hit]
        if not len(pos):
            return np.zeros(0, dtype=np.int64)
        parts = [self.order[s:e] for s, e in zip(self.start[pos], self.end[pos])]
        return np.sort(np.concatenate(parts))


def tau_of(member: FixedMember, cond: dict[str, float], diameter: float | None = None) -> float:
    if member.kind == "column":
        return float(cond["explainColumn"])
    if member.kind == "pipe":
        assert diameter is not None
        return max(diameter * float(cond["explainPipeRatio"]), float(cond["explainPipeMin"]))
    return float(cond["explainWall"])


def wall_frame(p: Wall) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """基準線の始点・向き d・厚みの向き n(d を +90° 回したもの。w の正の側)。"""
    s = np.asarray(p.start, dtype=np.float64)
    d = (np.asarray(p.end, dtype=np.float64) - s) / p.length
    return s, d, np.array([-d[1], d[0]])


def visible_sign(p: Wall, panoramas: np.ndarray, center: np.ndarray) -> float:
    """既定値の厚みの壁の見えた面の側(+1 か −1)。基準線の中点から水平に最も近いパノラマの位置の側、無ければ
    範囲の中心の側。接触の判定(contact.py)も同じ側を使う。"""
    s, d, n = wall_frame(p)
    mid = s + d * p.length / 2
    pano = np.asarray(panoramas, dtype=np.float64).reshape(-1, 3)
    if len(pano):
        target = pano[int(np.argmin(np.linalg.norm(pano[:, :2] - mid, axis=1))), :2]
    else:
        target = np.asarray(center, dtype=np.float64)[:2]
    return 1.0 if float((target - mid) @ n) >= 0 else -1.0


def inside_polygon(xy: np.ndarray, outline: np.ndarray) -> np.ndarray:
    """偶奇の判定(辺の上は問わない)。"""
    pts = np.asarray(xy, dtype=np.float64).reshape(-1, 2)
    poly = np.asarray(outline, dtype=np.float64).reshape(-1, 2)
    out = np.zeros(len(pts), dtype=bool)
    x, y = pts[:, 0], pts[:, 1]
    for k in range(len(poly)):
        x1, y1 = poly[k]
        x2, y2 = poly[(k + 1) % len(poly)]
        if y1 == y2:
            continue
        cross = (y1 > y) != (y2 > y)
        xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
        out ^= cross & (x < xi)
    return out


def member_bounds(m: FixedMember, tau: float) -> tuple[np.ndarray, np.ndarray]:
    """部材の箱を τ だけ広げた軸にそろえた箱。"""
    p = m.params
    if isinstance(p, Wall):
        s, d, n = wall_frame(p)
        e = s + d * p.length
        half = p.thickness / 2 + tau
        corners = np.array([s + n * half, s - n * half, e + n * half, e - n * half])
        lo = np.append(corners.min(axis=0) - tau, p.bottom - tau)
        hi = np.append(corners.max(axis=0) + tau, p.top + tau)
        return lo, hi
    if isinstance(p, Slab):
        o = np.asarray(p.outline, dtype=np.float64)
        z0, z1 = (p.height - p.thickness, p.height) if m.kind == "floor" else (p.height, p.height + p.thickness)
        return np.append(o.min(axis=0) - tau, z0 - tau), np.append(o.max(axis=0) + tau, z1 + tau)
    if isinstance(p, Column):
        s = p.section
        r = math.hypot(s.width, s.depth) / 2 if isinstance(s, RectSection) else s.diameter / 2
        c = np.asarray(p.position, dtype=np.float64)
        return np.append(c - r - tau, p.bottom - tau), np.append(c + r + tau, p.top + tau)
    assert isinstance(p, Pipe)
    axis = np.asarray(p.axis, dtype=np.float64)
    r = max(p.diameters) / 2 + tau
    return axis.min(axis=0) - r, axis.max(axis=0) + r


def _wall_mask(p: Wall, pts: np.ndarray, tau: float, side: float | None) -> np.ndarray:
    s, d, n = wall_frame(p)
    rel = pts[:, :2] - s
    u = rel @ d
    w = rel @ n
    z = pts[:, 2]
    half = p.thickness / 2
    lo_w = -half - (tau if side is None or side < 0 else 0.0)
    hi_w = half + (tau if side is None or side > 0 else 0.0)
    # u は端の先 τ まで(当てはめた壁の端が隣の壁の面に届かない隅の点を説明する)
    base = (u >= -tau - EPS) & (u <= p.length + tau + EPS) & (z >= p.bottom - EPS) & (z <= p.top + EPS)
    mask = base & (w >= lo_w - EPS) & (w <= hi_w + EPS)
    core = base & (w >= -half - EPS) & (w <= half + EPS)  # 厚みの中(opening の小口)
    for o in p.openings:
        if o.kind != "opening":
            continue
        v = z - p.bottom
        inside = (u > o.u + EPS) & (u < o.u + o.width - EPS) & (v > o.v + EPS) & (v < o.v + o.height - EPS)
        mask &= ~inside | core
    return mask


def _slab_mask(kind: str, p: Slab, pts: np.ndarray, tau: float) -> np.ndarray:
    z = pts[:, 2]
    if kind == "floor":
        zr = (z >= p.height - p.thickness - EPS) & (z <= p.height + tau + EPS)
    else:
        zr = (z >= p.height - tau - EPS) & (z <= p.height + p.thickness + EPS)
    out = np.zeros(len(pts), dtype=bool)
    if zr.any():
        out[zr] = inside_polygon(pts[zr, :2], np.asarray(p.outline))
    return out


def _column_mask(p: Column, pts: np.ndarray, tau: float) -> np.ndarray:
    rel = pts[:, :2] - np.asarray(p.position, dtype=np.float64)
    z = pts[:, 2]
    zr = (z >= p.bottom - EPS) & (z <= p.top + EPS)
    s = p.section
    if isinstance(s, CircleSection):
        return zr & (np.hypot(rel[:, 0], rel[:, 1]) <= s.diameter / 2 + tau + EPS)
    c, sn = math.cos(s.angle), math.sin(s.angle)
    lx = rel[:, 0] * c + rel[:, 1] * sn
    ly = -rel[:, 0] * sn + rel[:, 1] * c
    dx = np.maximum(np.abs(lx) - s.width / 2, 0.0)
    dy = np.maximum(np.abs(ly) - s.depth / 2, 0.0)
    return zr & (np.hypot(dx, dy) <= tau + EPS)


def _pipe_mask(m: FixedMember, p: Pipe, pts: np.ndarray, cond: dict[str, float]) -> np.ndarray:
    axis = np.asarray(p.axis, dtype=np.float64)
    out = np.zeros(len(pts), dtype=bool)
    for a, b, dia in zip(axis[:-1], axis[1:], p.diameters):
        tau = tau_of(m, cond, dia)
        d = b - a
        length = float(np.linalg.norm(d))
        d /= length
        rel = pts - a
        t = rel @ d
        radial = np.linalg.norm(rel - np.outer(t, d), axis=1)
        out |= (t >= -EPS) & (t <= length + EPS) & (radial <= dia / 2 + tau + EPS)
    return out


def domain(m: FixedMember, pts: np.ndarray, cond: dict[str, float], panoramas: np.ndarray,
           center: np.ndarray) -> np.ndarray:
    """点(原点からの相対、(k, 3))が部材の説明の域に入るか。"""
    p = m.params
    if isinstance(p, Wall):
        side = visible_sign(p, panoramas, center) if m.default_thickness else None
        return _wall_mask(p, pts, tau_of(m, cond), side)
    if isinstance(p, Slab):
        return _slab_mask(m.kind, p, pts, tau_of(m, cond))
    if isinstance(p, Column):
        return _column_mask(p, pts, tau_of(m, cond))
    assert isinstance(p, Pipe)
    return _pipe_mask(m, p, pts, cond)


def remove(positions: np.ndarray, members: tuple[FixedMember, ...] | list[FixedMember], panoramas: np.ndarray,
           center: np.ndarray, cond: dict[str, float], check: Callable[[], None] = lambda: None,
           progress: Callable[[float], None] | None = None,
           index: GridIndex | None = None) -> tuple[np.ndarray, dict[str, int]]:
    """残りの点の番号(昇順)と、部材の種類ごとの外した点の数。check は部材ごとに呼ぶ。"""
    pts_all = np.asarray(positions)
    grid = index if index is not None else GridIndex(pts_all, cond["indexGrid"])
    explained = np.zeros(len(pts_all), dtype=bool)
    counts = {k: 0 for k in KINDS}
    total = len(members)
    for k, m in enumerate(members):
        check()
        if m.kind == "pipe":
            assert isinstance(m.params, Pipe)
            tau = max(tau_of(m, cond, d) for d in m.params.diameters)
        else:
            tau = tau_of(m, cond)
        lo, hi = member_bounds(m, tau)
        idx = grid.query(lo, hi)
        if len(idx):
            idx = idx[~explained[idx]]
        if len(idx):
            hit = idx[domain(m, np.asarray(pts_all[idx], dtype=np.float64), cond, panoramas, center)]
            explained[hit] = True
            counts[m.kind] += int(len(hit))
        if progress is not None:
            progress((k + 1) / total)
    return np.flatnonzero(~explained), counts

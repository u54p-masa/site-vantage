"""開口の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.5)。

壁ごとに、u(始点からの距離)と v(下端からの高さ)の `openingGrid` の格子を壁の面の点(2 面のときは両面。吸った点を
除く)で埋め、埋まっていないセルのうち、`openingPanoramaRange` 以内のパノラマ(近い順に `OPENING_PANORAMAS` まで)の
どれかへの線分(始点はセルの中心の、そのパノラマの側の面の上)が占有の格子で遮られないものを抜けのセルとする。
遮りの近くを通る線分は占有の格子の粗さで遮られたことになりやすいので、行と列のそれぞれで抜けのセルの間の
隙間を閉じ(`bridge_gaps`。埋まっていないセルに限る)てから SciPy の `ndimage.label`(4 近傍)でつなぎ、外接の矩形の幅と高さが `openingMinSize` 以上・矩形の中の抜けのセルが
`openingFillRatio` 以上のものを、壁の面([0, 長さ] × [0, 上端 − 下端])の内側に切り詰めて開口とする。重なりは
面積の大きいほうを残す。種類は、矩形を `openingBand` 広げた中で、壁の中心の面から ±(厚み/2 + `openingBand`)の点の
ラベルのうちドアと窓の多いほうが、ラベルの付いた点の `openingLabelRatio` 以上ならその種類、他は opening。
開口の ID は壁の順番と開口の順番から決めた UUIDv5(同じ入力で同じ値)。
閉じる幅は、隙間がすべて埋まっていないセルなら、隙間のセルの遮りの広がり(占有の格子の一辺 × パノラマから
始点までの距離 ÷ パノラマから遮りまでの距離。遮ったパノラマのうち最も大きい値)の最大の 2 倍 + 格子 2 つ分を、
`openingMinSize` 以上・その 2 倍以下に収めたもの。埋まったセルを含む隙間は `openingMinSize`。その幅に満たない隙間を閉じる。
"""

from __future__ import annotations

import math
import uuid
from dataclasses import replace
from typing import Callable

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

from .classify import label_shares
from .occupancy import Occupancy
from .params import Candidate, Opening, Wall

OPENING_NAMESPACE = uuid.UUID("6a1c7f0e-2b8d-5c3e-9f41-5d2a0b7e9c13")
TOL = 1e-9
DOOR, WINDOW = 6, 7
OPENING_PANORAMAS = 8


def opening_id(wall_index: int, k: int) -> str:
    return str(uuid.uuid5(OPENING_NAMESPACE, f"{wall_index}:{k}"))


def _kind(wall: Wall, frame: dict, rect: tuple[float, float, float, float], points: np.ndarray, labels: np.ndarray,
          tree: cKDTree | None, cond: dict[str, float]) -> str:
    u0, v0, u1, v1 = rect
    band = cond["openingBand"]
    s = np.array(wall.start)
    u_axis = np.asarray(frame["u"])
    n = np.asarray(frame["n"])
    center = s + u_axis * (u0 + u1) / 2
    radius = math.hypot((u1 - u0) / 2 + band, wall.thickness / 2 + band)
    if tree is None:
        return "opening"
    near = np.asarray(tree.query_ball_point(center, radius), dtype=np.int64)
    if not len(near):
        return "opening"
    p = np.asarray(points[near], dtype=np.float64)
    rel = p[:, :2] - s
    tu, tw = rel @ u_axis, rel @ n
    tv = p[:, 2] - wall.bottom
    base_w = 0.0  # 基準線(壁の中心の面)
    inside = ((tu >= u0 - band) & (tu <= u1 + band) & (tv >= v0 - band) & (tv <= v1 + band)
              & (np.abs(tw - base_w) <= wall.thickness / 2 + band))
    counts = np.bincount(np.asarray(labels[near[inside]], dtype=np.int64), minlength=8)[:8]
    shares = label_shares(counts, cond["labelMinRatio"])
    if shares is None:
        return "opening"
    door, window = float(shares[DOOR]), float(shares[WINDOW])
    best, kind = (door, "door") if door >= window else (window, "window")
    return kind if best >= cond["openingLabelRatio"] - TOL else "opening"


def _bridge_rows(hole: np.ndarray, filled: np.ndarray, spread: np.ndarray, grid: float, min_size: float) -> np.ndarray:
    out = np.zeros_like(hole)
    for r in range(hole.shape[0]):
        cols = np.nonzero(hole[r])[0]
        for a, b in zip(cols[:-1].tolist(), cols[1:].tolist()):
            if b - a < 2:
                continue
            gap = slice(a + 1, b)
            limit = min_size
            if not filled[r, gap].any():
                limit = min(2 * min_size, max(min_size, 2 * float(spread[r, gap].max()) + 2 * grid))
            if (b - a - 1) < limit / grid - 1e-9:
                out[r, gap] = ~filled[r, gap]
    return out


def bridge_gaps(hole: np.ndarray, filled: np.ndarray, spread: np.ndarray, grid: float, min_size: float) -> np.ndarray:
    """行と列のそれぞれで、抜けのセルの間の隙間を閉じた抜けの格子(閉じるのは埋まっていないセルだけ)。

    spread はセルごとの遮りの広がり(m)。隙間がすべて埋まっていないセルなら、閉じる幅は
    min(2 × min_size, max(min_size, 2 × 隙間の spread の最大 + 2 × grid))、埋まったセルを含めば min_size。幅に満たない隙間を閉じる。
    """
    rows = _bridge_rows(hole, filled, spread, grid, min_size)
    cols = _bridge_rows(hole.T, filled.T, spread.T, grid, min_size).T
    return hole | rows | cols


def fit_wall(candidate: Candidate, wall_index: int, points: np.ndarray, labels: np.ndarray, occupancy: Occupancy,
             panoramas: np.ndarray, tree: cKDTree | None, cond: dict[str, float]) -> Candidate:
    wall = candidate.params
    assert isinstance(wall, Wall)
    frame = candidate.frame or {}
    g = cond["openingGrid"]
    length, height = wall.length, wall.top - wall.bottom
    if length <= 0 or height <= 0 or not len(panoramas):
        return candidate
    s = np.array(wall.start)
    u_axis = (np.array(wall.end) - s) / length
    n = np.array([-u_axis[1], u_axis[0]])
    frame = {**frame, "u": u_axis, "n": n}
    nu, nv = max(1, int(math.ceil(length / g - 1e-9))), max(1, int(math.ceil(height / g - 1e-9)))
    p = np.asarray(points[candidate.faces], dtype=np.float64)
    rel = p[:, :2] - s
    iu = np.floor((rel @ u_axis) / g).astype(np.int64)
    iv = np.floor((p[:, 2] - wall.bottom) / g).astype(np.int64)
    ok = (iu >= 0) & (iu < nu) & (iv >= 0) & (iv < nv)
    filled = np.zeros((nv, nu), dtype=bool)
    filled[iv[ok], iu[ok]] = True
    ev, eu = np.nonzero(~filled)
    if not len(ev):
        return replace(candidate, frame=frame)
    cu, cv = (eu + 0.5) * g, (ev + 0.5) * g
    base = s[None, :] + cu[:, None] * u_axis[None, :]
    mid = np.column_stack([base, wall.bottom + cv])
    d = np.linalg.norm(mid[:, None, :] - panoramas[None, :, :], axis=2)
    order = np.argsort(d, axis=1)[:, :OPENING_PANORAMAS]
    free = np.zeros(len(ev), dtype=bool)
    spread = np.zeros(len(ev))
    for rank in range(order.shape[1]):
        k = order[:, rank]
        test = np.nonzero(~free & (d[np.arange(len(d)), k] <= cond["openingPanoramaRange"] + TOL))[0]
        if not len(test):
            continue
        pano = panoramas[k[test]]
        side = np.sign((pano[:, :2] - base[test]) @ n)
        side[side == 0] = 1
        face = base[test] + (side * wall.thickness / 2)[:, None] * n[None, :]
        start = np.column_stack([face, wall.bottom + cv[test]])
        hit = occupancy.first_hit_many(start, pano)
        blocked = np.isfinite(hit)
        free[test] = ~blocked
        reach = np.linalg.norm(pano - start, axis=1)
        widen = occupancy.voxel * reach / np.maximum(reach - hit, 1e-9)
        spread[test[blocked]] = np.maximum(spread[test[blocked]], widen[blocked])
    hole = np.zeros((nv, nu), dtype=bool)
    hole[ev[free], eu[free]] = True
    spread_grid = np.zeros((nv, nu))
    spread_grid[ev, eu] = np.where(free, 0.0, spread)
    hole = bridge_gaps(hole, filled, spread_grid, g, cond["openingMinSize"])
    groups, count = ndimage.label(hole)
    found: list[tuple[float, float, float, float]] = []
    for k, sl in enumerate(ndimage.find_objects(groups), start=1):
        if sl is None:
            continue
        rows, cols = sl
        rect_cells = hole[rows, cols]
        if rect_cells.mean() < cond["openingFillRatio"] - TOL:
            continue
        u0, u1 = cols.start * g, cols.stop * g
        v0, v1 = rows.start * g, rows.stop * g
        if u1 - u0 < cond["openingMinSize"] - TOL or v1 - v0 < cond["openingMinSize"] - TOL:
            continue
        found.append((max(0.0, u0), max(0.0, v0), min(length, u1), min(height, v1)))
    found.sort(key=lambda r: -(r[2] - r[0]) * (r[3] - r[1]))
    kept: list[tuple[float, float, float, float]] = []
    for r in found:
        if all(min(r[2], q[2]) - max(r[0], q[0]) <= TOL or min(r[3], q[3]) - max(r[1], q[1]) <= TOL for q in kept):
            kept.append(r)
    kept.sort(key=lambda r: (r[0], r[1]))
    openings = tuple(Opening(opening_id(wall_index, k), _kind(wall, frame, r, points, labels, tree, cond),
                             float(r[0]), float(r[1]), float(r[2] - r[0]), float(r[3] - r[1]))
                     for k, r in enumerate(kept))
    return replace(candidate, params=replace(wall, openings=openings), frame=frame)


def fit(walls: list[Candidate], points: np.ndarray, labels: np.ndarray, occupancy: Occupancy,
        panoramas: np.ndarray, conditions: dict[str, float], check: Callable[[], None] = lambda: None,
        ) -> list[Candidate]:
    panos = np.asarray(panoramas, dtype=np.float64).reshape(-1, 3)
    tree = cKDTree(np.asarray(points, dtype=np.float64)[:, :2]) if len(points) else None
    out = []
    for k, w in enumerate(walls):
        check()
        out.append(fit_wall(w, k, points, labels, occupancy, panos, tree, conditions))
    return out

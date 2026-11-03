"""床と天井の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.6)。

点を水平へ写して `slabGrid` の格子 → 最大の 8 近傍のつながり → 穴を埋める → 境界のセルの外周を辿って多角形 →
Douglas–Peucker で `slabSimplify` に単純化 → 自己交差なら凸包に替えて印。高さは面の塊の平面の高さ。
厚み: 床は高さが `pairDistanceMin`〜`pairDistanceMax` 下に法線が逆向きの水平の面の塊があり、穴を埋めたセルが
小さいほうの `pairOverlap` 以上重なれば測る(天井は上に)。測った相手の面は部材の使った点に入れ、別の部材にしない。
測れなければ既定の厚み `slabThickness` と既定値の印。床を面積の大きい順に先に当て、次に天井を当てる。
"""

from __future__ import annotations

from typing import Callable

import numpy as np
from scipy import ndimage

from . import geom
from .classify import Decision
from .params import Candidate, Slab
from .planes import PlaneCluster

TOL = 1e-9


def _cells(points: np.ndarray, cell: float) -> set[tuple[int, int]]:
    """水平に写した点の格子のセルの集合(穴を埋める)。"""
    ij = np.floor(np.asarray(points, dtype=np.float64)[:, :2] / cell).astype(np.int64)
    lo = ij.min(axis=0)
    local = ij - lo
    shape = local.max(axis=0) + 1
    mask = np.zeros((int(shape[0]), int(shape[1])), dtype=bool)
    mask[local[:, 0], local[:, 1]] = True
    filled = ndimage.binary_fill_holes(mask)
    xs, ys = np.nonzero(filled)
    return set(zip((xs + lo[0]).tolist(), (ys + lo[1]).tolist()))


def outline(points: np.ndarray, cell: float, simplify: float) -> tuple[np.ndarray, bool]:
    """輪郭(反時計回り)と凸包に替えたかの印。"""
    xy = np.asarray(points, dtype=np.float64)[:, :2]
    lo = xy.min(axis=0)
    ij = np.floor((xy - lo) / cell).astype(np.int64)
    shape = ij.max(axis=0) + 1
    mask = np.zeros((int(shape[1]), int(shape[0])), dtype=bool)
    mask[ij[:, 1], ij[:, 0]] = True
    labels, count = ndimage.label(mask, structure=np.ones((3, 3), dtype=bool))
    if count > 1:
        sizes = ndimage.sum(mask, labels, index=np.arange(1, count + 1))
        mask = labels == (int(np.argmax(sizes)) + 1)
    mask = ndimage.binary_fill_holes(mask)
    poly = geom.trace_boundary(mask, (float(lo[0]), float(lo[1])), cell)
    poly = geom.simplify_closed(poly, simplify)
    if len(poly) < 3 or geom.self_intersects([tuple(p) for p in poly]):
        keep = mask[np.clip(ij[:, 1], 0, mask.shape[0] - 1), np.clip(ij[:, 0], 0, mask.shape[1] - 1)]
        return geom.convex_hull(xy[keep]), True
    if geom.polygon_area(poly) < 0:
        poly = poly[::-1]
    return poly, False


def fit(decisions: list[Decision], points: np.ndarray, conditions: dict[str, float],
        check: Callable[[], None] = lambda: None) -> list[Candidate]:
    slabs = [d for d in decisions if d.kind in ("floor", "ceiling") and isinstance(d.cluster, PlaneCluster)]
    order = sorted(slabs, key=lambda d: (d.kind != "floor", -d.cluster.area))
    consumed: set[int] = set()
    cell = conditions["slabGrid"]
    cell_sets = {id(d): _cells(points[d.cluster.index], cell) for d in slabs}
    out: list[Candidate] = []
    for d in order:
        if id(d) in consumed:
            continue
        check()
        c = d.cluster
        assert isinstance(c, PlaneCluster)
        height = c.height
        sign = 1.0 if d.kind == "floor" else -1.0  # 床は下、天井は上の面を探す
        best: tuple[float, Decision] | None = None
        mine = cell_sets[id(d)]
        for other in slabs:
            if other is d or id(other) in consumed:
                continue
            o = other.cluster
            assert isinstance(o, PlaneCluster)
            gap = sign * (height - o.height)
            if not conditions["pairDistanceMin"] - TOL <= gap <= conditions["pairDistanceMax"] + TOL:
                continue
            if float(c.normal[2]) * float(o.normal[2]) >= 0:
                continue
            theirs = cell_sets[id(other)]
            overlap = len(mine & theirs) / max(1, min(len(mine), len(theirs)))
            if overlap >= conditions["pairOverlap"] - TOL and (best is None or overlap > best[0]):
                best = (overlap, other)
        used = c.index
        if best is not None:
            assert isinstance(best[1].cluster, PlaneCluster)
            thickness = abs(height - best[1].cluster.height)
            consumed.add(id(best[1]))
            used = np.concatenate([used, best[1].cluster.index])
            default = False
        else:
            thickness = conditions["slabThickness"]
            default = True
        poly, hull = outline(points[c.index], cell, conditions["slabSimplify"])
        params = Slab(tuple((float(x), float(y)) for x, y in poly), float(height), float(thickness))
        out.append(Candidate(d.kind, params, default, np.sort(used), c.index, d.label_ratio, hull,
                             {"cluster": c}))
    return out

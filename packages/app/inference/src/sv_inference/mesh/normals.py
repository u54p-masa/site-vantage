"""法線の推定と向け(詳細設計 §17.7.6、機能設計 §16.5.3)。"""

from __future__ import annotations

from typing import Callable, Literal, Sequence

import numpy as np

from .grid import GRID_EPS, local_pixel, neighborhood
from .inputs import PanoGrid

CANDIDATES = 16  # 向けの候補のパノラマ(§17.9)
RADIUS_FACTOR, MAX_NN = 3.0, 30
SEEN_MIN, SEEN_RATIO = 0.1, 0.01

Fallback = Literal["nearest"] | Sequence[float]
Fixed = tuple[np.ndarray, np.ndarray]  # (真偽の印, 法線)


def estimate_normals(points: np.ndarray, v: float, fixed: Fixed | None = None) -> np.ndarray:
    """半径 3v・最大 30 点の混合の探索で推定する。fixed の点は近傍に入れず、受けた法線を返す。"""
    import open3d as o3d

    pts = np.asarray(points, dtype=np.float64).reshape(-1, 3)
    out = np.zeros_like(pts)
    free = np.ones(len(pts), dtype=bool)
    if fixed is not None:
        flags = np.asarray(fixed[0], dtype=bool)
        free = ~flags
        out[flags] = np.asarray(fixed[1], dtype=np.float64).reshape(-1, 3)[flags]
    if free.any():
        cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(pts[free]))
        cloud.estimate_normals(o3d.geometry.KDTreeSearchParamHybrid(radius=RADIUS_FACTOR * v, max_nn=MAX_NN))
        out[free] = np.asarray(cloud.normals)
    return out


def _near_grids(grids: list[PanoGrid]) -> list[np.ndarray]:
    return [neighborhood(g.depth, g.count).near for g in grids]


def orient_normals(points: np.ndarray, normals: np.ndarray, grids: list[PanoGrid], *, fixed: Fixed | None = None,
                   fallback: Fallback, step: Callable[[float], None] | None = None) -> tuple[np.ndarray, np.ndarray]:
    """点を写した最も近いパノラマの側へ向ける。返すのは向けた法線と、点ごとに写したパノラマの位置(列の番号。無ければ −1)。

    写したかは、点の方向の画素の near が正で d ≤ near + max(0.1 m, d × 1%)。近い順に 16 枚までを順位ごとに
    全部の点へまとめて当てる。どれにも写らない点は fallback(最も近いパノラマの側か、指定した点から離れる側)。
    """
    from scipy.spatial import cKDTree

    pts = np.asarray(points, dtype=np.float64).reshape(-1, 3)
    out = np.array(normals, dtype=np.float64).reshape(-1, 3)
    n = len(pts)
    seen = np.full(n, -1, dtype=np.int64)
    locked = np.zeros(n, dtype=bool) if fixed is None else np.asarray(fixed[0], dtype=bool)
    if grids and n:
        positions = np.stack([g.position for g in grids])
        k = min(CANDIDATES, len(grids))
        _, order = cKDTree(positions).query(pts, k=k)
        order = np.asarray(order).reshape(n, k)
        nears = _near_grids(grids)
        for rank in range(k):
            todo = np.flatnonzero(seen < 0)
            if not len(todo):
                break
            cand = order[todo, rank]
            for g_index in np.unique(cand):
                idx = todo[cand == g_index]
                grid = grids[g_index]
                rel = pts[idx] - grid.position
                d = np.linalg.norm(rel, axis=1)
                h, w = grid.shape
                i, j = local_pixel(rel, w, h, grid.yaw)
                near = nears[g_index][i, j].astype(np.float64)
                ok = (near > 0) & (d <= near + np.maximum(SEEN_MIN, d * SEEN_RATIO) + GRID_EPS)
                seen[idx[ok]] = g_index
            if step is not None:
                step((rank + 1) / k)
        toward = np.where(seen[:, None] >= 0, positions[np.maximum(seen, 0)] - pts, 0.0)
    else:
        toward = np.zeros_like(pts)
    missing = seen < 0
    if missing.any():
        if isinstance(fallback, str):
            if grids:
                toward[missing] = positions[order[missing, 0]] - pts[missing]
        else:
            toward[missing] = pts[missing] - np.asarray(fallback, dtype=np.float64)
    flip = (np.einsum("ij,ij->i", out, toward) < 0) & ~locked
    out[flip] *= -1
    return out, seen

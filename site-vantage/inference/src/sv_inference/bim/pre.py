"""前処理(詳細設計 §18.7.4、機能設計 §17.5.1)。間引き・外れ値・法線・占有の格子。

- 間引き: `voxel` の床関数のボクセルの番号で安定に並べ替え、ボクセルごとに最初の点を代表にする。ラベルはボクセルの中の
  最頻(同数なら小さい番号。0 も数える)。点の型は入力のまま(float32 なら float32)。
- 外れ値: 近い `outlierNeighbors` 点との距離の平均が、全体の平均 + `outlierStd` × 標準偏差を超える点を除く(SciPy の
  `cKDTree`)。しきい値は `voxel` の `OUTLIER_FLOOR` 倍を下限にする(ボクセルの境と面の位置の重なりで面ごとの点の密度が
  2 倍ほど違い、ばらつきの小さい点群では平均 + 3 × 標準偏差が密度の低い面の点を外れ値にしてしまうため)。
- 法線: Open3D の `estimate_normals`(半径 `normalRadius`・最大 `normalMaxNeighbors` 点)。最も近いパノラマ(無ければ
  範囲の中心)への向きとの内積が負なら反転する。
- 占有の格子: 間引いた点の `occupancy` のボクセル。範囲の外接箱に張る。

取り消しは点の `CHECK_POINTS`(50 万)ごとに確かめる。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import numpy as np

from .occupancy import Occupancy

CHECK_POINTS = 500_000
OUTLIER_FLOOR = 2.0
OCCUPANCY_MARGIN = 0.5  # 占有の格子は範囲の外接箱をこれだけ広げる(箱の境の点とパノラマを格子に入れる)


@dataclass
class Prepared:
    points: np.ndarray  # (n, 3) 原点からの相対(入力の型)
    normals: np.ndarray  # (n, 3) float64
    labels: np.ndarray  # (n,) uint8
    occupancy: Occupancy
    panoramas: np.ndarray  # (k, 3) float64
    image_ids: tuple[int, ...]
    center: np.ndarray  # 範囲の中心
    source_points: int = 0
    downsampled: int = 0


Check = Callable[[], None]


def downsample(points: np.ndarray, labels: np.ndarray, voxel: float, check: Check = lambda: None,
               ) -> tuple[np.ndarray, np.ndarray]:
    """ボクセルの最初の点と最頻のラベル。"""
    n = len(points)
    if n == 0:
        return points[:0], labels[:0]
    keys = np.empty((n, 3), dtype=np.int64)
    for start in range(0, n, CHECK_POINTS):
        check()
        chunk = np.asarray(points[start:start + CHECK_POINTS], dtype=np.float64)
        keys[start:start + len(chunk)] = np.floor(chunk / voxel).astype(np.int64)
    check()
    keys -= keys.min(axis=0)
    span = keys.max(axis=0) + 1
    linear = (keys[:, 0] * span[1] + keys[:, 1]) * span[2] + keys[:, 2]
    order = np.argsort(linear, kind="stable")
    sorted_keys = linear[order]
    first = np.concatenate([[True], sorted_keys[1:] != sorted_keys[:-1]])
    starts = np.nonzero(first)[0]
    group = np.cumsum(first) - 1
    representatives = order[starts]
    # 最頻のラベル: (ボクセル, ラベル) ごとの数 → ボクセルごとに数の多い順・番号の小さい順の先頭
    lab = np.asarray(labels, dtype=np.int64)[order]
    pair = group * 256 + lab
    uniq, counts = np.unique(pair, return_counts=True)
    voxel_of, label_of = uniq // 256, uniq % 256
    pick = np.lexsort((label_of, -counts, voxel_of))
    voxel_sorted = voxel_of[pick]
    head = np.concatenate([[True], voxel_sorted[1:] != voxel_sorted[:-1]])
    mode = np.zeros(len(starts), dtype=np.uint8)
    mode[voxel_sorted[head]] = label_of[pick][head].astype(np.uint8)
    return np.asarray(points)[representatives], mode


def outlier_keep(points: np.ndarray, neighbors: int, std_ratio: float, floor: float) -> np.ndarray:
    """外れ値でない点の印。"""
    from scipy.spatial import cKDTree

    p = np.asarray(points, dtype=np.float64)
    if len(p) <= neighbors:
        return np.ones(len(p), dtype=bool)
    dist, _ = cKDTree(p).query(p, k=neighbors + 1, workers=-1)
    mean = dist[:, 1:].mean(axis=1)
    limit = max(float(mean.mean() + std_ratio * mean.std()), floor)
    return mean <= limit


def orient_normals(points: np.ndarray, normals: np.ndarray, panoramas: np.ndarray, center: np.ndarray) -> np.ndarray:
    """最も近いパノラマ(無ければ中心)の側へ法線をそろえる。"""
    p = np.asarray(points, dtype=np.float64)
    if len(panoramas):
        from scipy.spatial import cKDTree

        _, nearest = cKDTree(panoramas).query(p)
        target = panoramas[nearest]
    else:
        target = np.broadcast_to(center, p.shape)
    flip = np.einsum("ij,ij->i", normals, target - p) < 0
    out = np.array(normals, dtype=np.float64)
    out[flip] *= -1
    return out


def prepare(points: np.ndarray, labels: np.ndarray, panoramas: np.ndarray, image_ids: tuple[int, ...],
            center: np.ndarray, bounds: tuple[tuple[float, float, float], tuple[float, float, float]],
            conditions: dict[str, float], check: Check = lambda: None) -> Prepared:
    import open3d as o3d

    pts, labs = downsample(points, labels, conditions["voxel"], check)
    downsampled = len(pts)
    check()
    keep = outlier_keep(pts, int(conditions["outlierNeighbors"]), conditions["outlierStd"],
                        OUTLIER_FLOOR * conditions["voxel"])
    pts, labs = pts[keep], labs[keep]
    check()
    panos = np.asarray(panoramas, dtype=np.float64).reshape(-1, 3)
    if len(pts) >= 3:
        cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(np.asarray(pts, dtype=np.float64)))
        cloud.estimate_normals(o3d.geometry.KDTreeSearchParamHybrid(radius=conditions["normalRadius"],
                                                                    max_nn=int(conditions["normalMaxNeighbors"])))
        normals = orient_normals(pts, np.asarray(cloud.normals), panos, np.asarray(center, dtype=np.float64))
    else:
        normals = np.zeros((len(pts), 3))
    check()
    lo = np.asarray(bounds[0], dtype=np.float64) - OCCUPANCY_MARGIN
    hi = np.asarray(bounds[1], dtype=np.float64) + OCCUPANCY_MARGIN
    if len(pts):
        lo = np.minimum(lo, np.asarray(pts, dtype=np.float64).min(axis=0))
        hi = np.maximum(hi, np.asarray(pts, dtype=np.float64).max(axis=0))
    occupancy = Occupancy(pts, conditions["occupancy"], lo, hi)
    return Prepared(pts, normals, labs, occupancy, panos, tuple(image_ids), np.asarray(center, dtype=np.float64),
                    len(points), downsampled)

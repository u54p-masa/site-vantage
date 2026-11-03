"""面張りの出来の数え(詳細設計 §17.8・§17.7.12)。

確かめ `verify mesh-sample` が配布物の中で使う 2 つだけをここに置き、試験の `tests/mesh_score.py` が同じ関数を
使う(数える関数を 1 つにするため)。合否の判定の値は呼び手が持つ。
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

PLANE_TOLERANCE = 0.02  # 壁の面から ±2 cm
SIDE_COS = math.cos(math.pi / 4)  # 開口の側面: 矩形の辺から ±2 cm で、法線がその辺の軸と 45° 以内の面


def face_areas(vertices: np.ndarray, faces: np.ndarray) -> np.ndarray:
    p = np.asarray(vertices, dtype=np.float64)[np.asarray(faces, dtype=np.int64)]
    return 0.5 * np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)


def membrane_ratio(vertices: np.ndarray, faces: np.ndarray, rect: dict[str, Any]) -> float:
    """開口に残る面の面積の和 ÷ 矩形の面積。

    数えるのは、重心が矩形を壁の厚みの分だけ伸ばした角柱の中(壁の面から ±2 cm と、`depth` があれば面から
    `depth` の先の面の ±2 cm までの間)にあり、開口の側面(矩形の辺から ±2 cm で、法線がその辺の軸と 45° 以内の
    面)でない面。側面・床・まぐさの面は開口の縁の真の面で、膜は壁の内の面にも外の面にも張りうるため。
    rect は `{axis, value, ranges: {軸: (下, 上)}, depth?}`(軸の番号は文字列でもよい。`depth` は壁の厚みを
    外の向きの符号つきで。無ければ 0)。
    """
    if not len(faces):
        return 0.0
    axis = int(rect["axis"])
    ranges = {int(k): tuple(v) for k, v in rect["ranges"].items()}
    depth = float(rect.get("depth", 0.0))
    p = np.asarray(vertices, dtype=np.float64)[np.asarray(faces, dtype=np.int64)]
    centroids = p.mean(axis=1)
    cross = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    length = np.linalg.norm(cross, axis=1)
    lo, hi = sorted((rect["value"], rect["value"] + depth))
    inside = (centroids[:, axis] >= lo - PLANE_TOLERANCE) & (centroids[:, axis] <= hi + PLANE_TOLERANCE)
    side = np.zeros(len(centroids), dtype=bool)
    area = 1.0
    for k, (a, b) in ranges.items():
        inside &= (centroids[:, k] >= a) & (centroids[:, k] <= b)
        near = np.minimum(centroids[:, k] - a, b - centroids[:, k]) <= PLANE_TOLERANCE
        side |= near & (np.abs(cross[:, k]) >= SIDE_COS * length) & (length > 0)
        area *= b - a
    return float(face_areas(vertices, faces)[inside & ~side].sum() / area)


def distance_median(points: np.ndarray, vertices: np.ndarray, faces: np.ndarray) -> float:
    """点からメッシュまでの距離の中央値(`RaycastingScene.compute_distance`)。"""
    import open3d as o3d

    if not len(faces):
        return float("inf")
    scene = o3d.t.geometry.RaycastingScene()
    scene.add_triangles(o3d.core.Tensor(np.array(vertices, dtype=np.float32)),
                        o3d.core.Tensor(np.array(faces, dtype=np.uint32)))
    d = scene.compute_distance(o3d.core.Tensor(np.array(points, dtype=np.float32))).numpy()
    return float(np.median(d))

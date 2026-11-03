"""面張りの出来の数え(詳細設計 §17.8・§17.7.12)。

確かめ `verify mesh-sample` が配布物の中で使う 2 つだけをここに置き、試験の `tests/mesh_score.py` が同じ関数を
使う(数える関数を 1 つにするため)。合否の判定の値は呼び手が持つ。
"""

from __future__ import annotations

from typing import Any

import numpy as np

PLANE_TOLERANCE = 0.02  # 壁の面から ±2 cm


def face_areas(vertices: np.ndarray, faces: np.ndarray) -> np.ndarray:
    p = np.asarray(vertices, dtype=np.float64)[np.asarray(faces, dtype=np.int64)]
    return 0.5 * np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)


def membrane_ratio(vertices: np.ndarray, faces: np.ndarray, rect: dict[str, Any]) -> float:
    """重心が矩形の中(壁の面から ±2 cm)にある面の面積の和 ÷ 矩形の面積。

    rect は `{axis, value, ranges: {軸: (下, 上)}}`(軸の番号は文字列でもよい)。
    """
    if not len(faces):
        return 0.0
    axis = int(rect["axis"])
    ranges = {int(k): tuple(v) for k, v in rect["ranges"].items()}
    centroids = np.asarray(vertices, dtype=np.float64)[np.asarray(faces, dtype=np.int64)].mean(axis=1)
    inside = np.abs(centroids[:, axis] - rect["value"]) <= PLANE_TOLERANCE
    area = 1.0
    for k, (lo, hi) in ranges.items():
        inside &= (centroids[:, k] >= lo) & (centroids[:, k] <= hi)
        area *= hi - lo
    return float(face_areas(vertices, faces)[inside].sum() / area)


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

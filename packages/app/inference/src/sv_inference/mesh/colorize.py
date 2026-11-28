"""色と距離の印(詳細設計 §17.7.10、機能設計 §16.5.8)。"""

from __future__ import annotations

import numpy as np

from .schema import MeshArrays

MARK_FAR = 1


def colorize(mesh: MeshArrays, points: np.ndarray, colors: np.ndarray) -> np.ndarray:
    """頂点ごとに、色の元の点(代表の点と補う点)の最も近い点の色(u8 × 3)。"""
    from scipy.spatial import cKDTree

    pts = np.asarray(points, dtype=np.float64).reshape(-1, 3)
    if not len(mesh.vertices) or not len(pts):
        return np.zeros((len(mesh.vertices), 3), dtype=np.uint8)
    _, nearest = cKDTree(pts).query(mesh.vertices)
    return np.asarray(colors, dtype=np.uint8).reshape(-1, 3)[nearest]


def distance_marks(mesh: MeshArrays, reps: np.ndarray, threshold: float) -> tuple[np.ndarray, np.ndarray]:
    """面の重心から最も近い代表の点(補う点を除く)までの距離(float32)と、閾値を超えた面の印(u8)。"""
    from scipy.spatial import cKDTree

    pts = np.asarray(reps, dtype=np.float64).reshape(-1, 3)
    if not mesh.face_count:
        return np.zeros(0, dtype=np.float32), np.zeros(0, dtype=np.uint8)
    centroids = mesh.vertices[mesh.faces].mean(axis=1)
    distance, _ = cKDTree(pts).query(centroids)
    marks = np.where(distance > threshold, MARK_FAR, 0).astype(np.uint8)
    return distance.astype(np.float32), marks

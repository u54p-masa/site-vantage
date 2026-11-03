"""colorize.py の色と距離の印(詳細設計 §17.7.10、機能設計 §16.5.8)。"""

from __future__ import annotations

import numpy as np

from mesh_shapes import square
from sv_inference.mesh import stages


def _plane():
    return square((0.0, 0.0, 0.0), 2, 1.0, 2)  # 面 8(2 × 2 の格子)。頂点 9


def test_ut_2152_colorize_and_distance() -> None:
    """UT-2152 colorize は頂点に最も近い点の色、distance_marks は重心から最も近い代表の点までの距離で閾値を超えた面に
    印を付ける(AC-444)。"""
    mesh = _plane()
    reps = np.array([[-1.0, -1.0, 0.05], [0.0, -1.0, 0.1], [-1.0, 0.0, 0.15]])
    filled = np.array([[1.0, 1.0, 0.0]])
    colors = np.array([[255, 0, 0]] * 3 + [[0, 0, 255]], dtype=np.uint8)
    vc = stages.colorize(mesh, np.concatenate([reps, filled]), colors)
    corner = int(np.argmin(np.linalg.norm(mesh.vertices - [1.0, 1.0, 0.0], axis=1)))
    assert vc[corner].tolist() == [0, 0, 255]  # a
    distances, _ = stages.distance_marks(mesh, reps, 0.05)
    c = mesh.vertices[mesh.faces].mean(axis=1)
    far_face = int(np.argmin(np.linalg.norm(c - [1.0, 1.0, 0.0], axis=1)))
    expected = np.min(np.linalg.norm(reps - c[far_face], axis=1))  # b: 補う点を除いた代表の点まで
    assert np.isclose(distances[far_face], expected, rtol=1e-6)
    previous = mesh.face_count + 1
    for k in range(1, 21):  # c
        _, marks = stages.distance_marks(mesh, reps, k * 0.01)
        count = int((marks & 1).sum())
        assert count <= previous
        previous = count
    assert distances.dtype == np.float32


def test_ut_w1155_no_filled_points() -> None:
    """UT-W1155 色と距離の分岐(補う点なし)。"""
    mesh = _plane()
    reps = np.array([[0.0, 0.0, 0.0], [1.0, 1.0, 0.0]])
    vc = stages.colorize(mesh, reps, np.array([[1, 2, 3], [4, 5, 6]], dtype=np.uint8))
    assert vc.shape == (9, 3) and {tuple(v) for v in vc.tolist()} <= {(1, 2, 3), (4, 5, 6)}

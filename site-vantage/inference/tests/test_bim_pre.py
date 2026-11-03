"""bim/pre.py の間引き・外れ値・法線(詳細設計 §18.7.4)。"""

from __future__ import annotations

import numpy as np

from bim_room import CONDITIONS, plane_points
from sv_inference.bim import pre


def test_ut_2330_downsample() -> None:
    """UT-2330 間引きは 1 cm のボクセルの最初の点を代表にし、ラベルはボクセルの最頻(同数なら小さい番号)。"""
    a = np.array([[0.004, 0.002, 0.001], [0.001, 0.001, 0.001], [0.002, 0.003, 0.004], [0.009, 0.009, 0.009]])
    pts, lab = pre.downsample(a, np.array([1, 2, 2, 0], np.uint8), 0.01)  # a
    assert len(pts) == 1 and np.array_equal(pts[0], a[0]) and lab[0] == 2
    _, lab = pre.downsample(a[:2], np.array([3, 1], np.uint8), 0.01)  # b
    assert lab.tolist() == [1]
    c = np.array([[-0.001, 0.0, 0.0], [0.001, 0.0, 0.0]])  # c
    pts, _ = pre.downsample(c, np.array([0, 0], np.uint8), 0.01)
    assert len(pts) == 2
    pts, _ = pre.downsample(a.astype(np.float32), np.zeros(4, np.uint8), 0.01)  # d
    assert pts.dtype == np.float32


def test_ut_2331_outliers_and_normals() -> None:
    """UT-2331 外れ値を除き、法線を最も近いパノラマの側(無ければ範囲の中心の側)へ向ける。"""
    p, _ = plane_points((0, 0, 0), (1, 0, 0), 1.0, (0, 1, 0), 1.0, 0.01)
    isolated = np.array([[0.1, 0.1, 0.5], [0.3, 0.8, 0.5], [0.5, 0.5, 0.5], [0.8, 0.2, 0.5], [0.9, 0.9, 0.5]])
    points = np.vstack([p, isolated]).astype(np.float32)
    labels = np.zeros(len(points), np.uint8)
    bounds = ((0.0, 0.0, -1.0), (1.0, 1.0, 1.0))
    for panos, center, sign in (([[0.5, 0.5, 1.5]], (0.5, 0.5, 0.0), 1), ([[0.5, 0.5, -1.5]], (0.5, 0.5, 0.0), -1),
                                ([], (0.5, 0.5, -1.0), -1)):
        prep = pre.prepare(points, labels, np.array(panos).reshape(-1, 3), (1,) * len(panos), np.array(center),
                           bounds, CONDITIONS)
        assert not (np.abs(np.asarray(prep.points)[:, 2] - 0.5) < 0.1).any()
        assert len(prep.points) == len(p)
        assert (np.sign(prep.normals[:, 2]) == sign).all()


def test_ut_2331_outlier_floor() -> None:
    """UT-2331 外れ値のしきい値はボクセルの 2 倍を下限にする(密度の違う面を残す)。"""
    keep = pre.outlier_keep(np.vstack([np.zeros((20, 3)), [[5.0, 5.0, 5.0]]]), 16, 3.0, 0.02)
    assert keep[:20].all() and not keep[20]
    assert pre.outlier_keep(np.zeros((3, 3)), 16, 3.0, 0.02).all()

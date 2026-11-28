"""bim/geom.py(詳細設計 §18.7.1・§18.7.7)。"""

from __future__ import annotations

import math

import numpy as np

from sv_inference.bim import geom


def test_ut_2352_geom() -> None:
    """UT-2352 geom.py の平面の当てはめ・単純化・自己交差・境界の追跡。"""
    xs, ys = np.meshgrid(np.linspace(0, 1, 11), np.linspace(0, 1, 11))
    p = np.stack([xs.ravel(), ys.ravel(), 0.1 * xs.ravel() + 2], 1)  # a
    n, d = geom.fit_plane(p)
    expect = np.array([-0.1, 0.0, 1.0]) / math.sqrt(1.01)
    if n @ expect < 0:
        n, d = -n, -d
    assert np.allclose(n, expect, atol=1e-9) and abs(d - (-2 / math.sqrt(1.01))) < 1e-9
    assert np.allclose(geom.plane_distance(p, n, d), 0, atol=1e-9)
    side = np.linspace(0, 1, 21)  # b 正方形の辺に 1 cm の凹凸
    bump = 0.01 * (np.arange(21) % 2)
    poly = np.vstack([np.stack([side, bump], 1), np.stack([1 - bump, side], 1)[1:],
                      np.stack([side[::-1], 1 - bump], 1)[1:], np.stack([bump, side[::-1]], 1)[1:-1]])
    assert len(geom.simplify_closed(poly, 0.05)) == 4
    assert geom.self_intersects([(0, 0), (1, 1), (1, 0), (0, 1)])  # c
    assert not geom.self_intersects([(0, 0), (2, 0), (2, 1), (1, 1), (1, 2), (0, 2)])
    mask = np.zeros((5, 5), bool)  # d
    mask[1:4, 1:4] = True
    ring = geom.trace_boundary(mask, (0.0, 0.0), 0.05)
    assert abs(geom.polygon_area(ring) - 0.0225) < 1e-12
    assert np.allclose(ring.min(axis=0), [0.05, 0.05]) and np.allclose(ring.max(axis=0), [0.2, 0.2])


def test_ut_2352_branches() -> None:
    """UT-2352 斜めに接するセルは別の輪(大きいほう)、空の格子、凸包、短い多角形。"""
    mask = np.zeros((4, 4), bool)
    mask[0:2, 0:2] = True
    mask[2, 2] = True
    ring = geom.trace_boundary(mask, (1.0, 2.0), 1.0)
    assert abs(geom.polygon_area(ring) - 4.0) < 1e-12
    assert geom.trace_boundary(np.zeros((2, 2), bool), (0, 0), 1.0).shape == (0, 2)
    hull = geom.convex_hull(np.array([[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]], float))
    assert len(hull) == 4 and geom.polygon_area(hull) > 0
    tri = np.array([[0, 0], [1, 0], [0, 1]], float)
    assert len(geom.simplify_closed(tri, 0.05)) == 3 and geom.polygon_area(tri[:2]) == 0.0
    assert len(geom.remove_collinear(np.array([[0, 0], [1, 0], [2, 0], [2, 1]], float), 1e-9)) == 3
    assert np.allclose(geom._point_line(np.array([[1.0, 1.0]]), np.zeros(2), np.zeros(2)), [math.sqrt(2)])

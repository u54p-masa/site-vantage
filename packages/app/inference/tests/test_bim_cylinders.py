"""bim/cylinders.py の円柱の分割(詳細設計 §18.7.5)。"""

from __future__ import annotations

import math

import numpy as np

from bim_room import CONDITIONS, cylinder_points, plane_points
from sv_inference.bim import cylinders


def _run(parts: list[tuple[np.ndarray, np.ndarray]]) -> list[cylinders.CylinderCluster]:
    import open3d as o3d

    o3d.utility.random.seed(0)
    p = np.vstack([q for q, _ in parts])
    n = np.vstack([m for _, m in parts])
    out, _ = cylinders.extract(p, n, np.zeros(len(p), np.uint8), np.arange(len(p)), CONDITIONS,
                               np.random.default_rng(0))
    return out


def test_ut_2336_cylinders() -> None:
    """UT-2336 円柱は半径・軸・長さを当て、長さ 0.2 m・点 300・半径 5 mm〜0.5 m の下限と上限で選ぶ。"""
    rng = np.random.default_rng(0)
    a = _run([cylinder_points((0, 0, 1), (2, 0, 1), 0.05, 0.01, 0.001, rng)])  # a
    assert len(a) == 1
    c = a[0]
    assert abs(c.radius - 0.05) <= 0.001
    assert math.degrees(math.acos(min(1.0, abs(c.direction[0])))) <= 1.0
    assert abs(c.length - 2.0) <= 0.02
    assert _run([cylinder_points((0, 0, 1), (0.19, 0, 1), 0.05, 0.005, 0.001, rng)]) == []  # b
    full = cylinder_points((0, 0, 1), (1, 0, 1), 0.05, 0.01, 0.001, rng)
    pick = rng.choice(len(full[0]), 299, replace=False)
    assert _run([(full[0][pick], full[1][pick])]) == []  # c
    assert _run([cylinder_points((0, 0, 1), (2, 0, 1), 0.6, 0.02, 0.001, rng)]) == []  # d
    two = [cylinder_points((0, 0, 1), (1, 0, 1), 0.05, 0.01, 0.001, rng),
           cylinder_points((1.3, 0, 1), (2.3, 0, 1), 0.05, 0.01, 0.001, rng)]  # e
    assert len(_run(two)) == 2


def test_ut_2336_rejects_flat_and_helpers() -> None:
    """UT-2336 平らな面の帯は角の広がりで円柱にしない。決まらない組と短い点の列。"""
    flat = plane_points((0, 0, 0), (1, 0, 0), 2, (0, 1, 0), 0.3, 0.01)
    assert _run([flat]) == []
    n = np.array([0, 0, 1.0])
    assert cylinders._hypothesis(np.zeros(3), n, np.ones(3), n) is None
    assert cylinders.angular_span(np.array([[1.0, 0, 0]]), np.zeros(3), np.array([0, 0, 1.0])) == 0.0
    c = cylinders.make_cluster(np.array([[0, 0, 0], [0, 0, -1.0]]), np.zeros(2, np.uint8), np.arange(2),
                               np.zeros(3), np.array([0, 0, -1.0]), 0.1)
    assert c.direction[2] == 1.0 and np.allclose(c.ends[0], [0, 0, -1])

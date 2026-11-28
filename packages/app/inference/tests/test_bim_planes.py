"""bim/planes.py の平面の分割と、前処理・取り出しの空と境(詳細設計 §18.7.4・§18.7.5)。"""

from __future__ import annotations

import math

import numpy as np

from bim_room import CONDITIONS, cylinder_points, plane_points
from sv_inference.bim import cylinders, planes, pre


def _extract(parts: list[tuple[np.ndarray, np.ndarray]]) -> tuple[list[planes.PlaneCluster], np.ndarray, np.ndarray]:
    import open3d as o3d

    o3d.utility.random.seed(0)
    p = np.vstack([q for q, _ in parts])
    n = np.vstack([m for _, m in parts])
    clusters, rest = planes.extract(p, n, np.zeros(len(p), np.uint8), CONDITIONS)
    return clusters, rest, p


def test_ut_2334_extract() -> None:
    """UT-2334 平面の取り出しは当たった点が下限に満たなくなるまで繰り返し、小さな塊と法線の外れた点を残りへ戻す。"""
    rng = np.random.default_rng(0)
    wall_a = plane_points((0, 0, 0), (1, 0, 0), 4, (0, 0, 1), 3, 0.02, 0.002, rng)
    wall_b = plane_points((0, 3, 0), (0, -1, 0), 3, (0, 0, 1), 3, 0.02, 0.002, rng)
    wall_b = (wall_b[0], -wall_b[1])
    floor = plane_points((0.02, 0.02, 0), (1, 0, 0), 4, (0, 1, 0), 3, 0.02, 0.002, rng)
    small = plane_points((5.0, 1.0, 0), (1, 0, 0), 0.3, (0, 1, 0), 0.3, 0.02, 0.002, rng)
    tilted_p = np.column_stack([rng.uniform(1, 3, 100), rng.uniform(1, 2, 100), np.zeros(100)])
    tilt = math.radians(20)
    tilted_n = np.tile([math.sin(tilt), 0, math.cos(tilt)], (100, 1))
    clusters, rest, p = _extract([wall_a, wall_b, floor, small, (tilted_p, tilted_n)])
    assert len(clusters) == 3
    kinds = sorted((c.orientation, tuple(np.round(np.abs(c.normal)))) for c in clusters)
    assert kinds == [("horizontal", (0, 0, 1)), ("vertical", (0, 1, 0)), ("vertical", (1, 0, 0))]
    for c in clusters:
        truth = abs(c.d) if c.orientation == "vertical" and abs(c.normal[0]) > 0.5 else abs(c.d)
        assert truth < 0.002 + 1e-9  # 3 つとも原点を通る平面(距離の誤差 2 mm 以内)
        q = p[c.index]
        coords = q[:, :2] if c.orientation == "horizontal" else np.column_stack([q @ planes.horizontal_axis(c.normal),
                                                                                  q[:, 2]])
        cells = np.floor((coords - coords.min(axis=0)) / 0.05).astype(int)
        assert abs(c.area - len(np.unique(cells, axis=0)) * 0.0025) < 1e-9
    n_small = len(small[0])
    first_small = len(wall_a[0]) + len(wall_b[0]) + len(floor[0])
    assert np.isin(np.arange(first_small, first_small + n_small), rest).all()
    assert np.isin(np.arange(len(p) - 100, len(p)), rest).all()


def test_ut_2335_orientation() -> None:
    """UT-2335 向きは |n_z| ≥ cos 10° を水平、≤ sin 10° を鉛直とし、間の傾いた面は残りへ戻さずに捨てる。"""
    parts, ids = [], []
    for k, (angle, base) in enumerate(((9.9, "h"), (10.1, "h"), (9.9, "v"), (10.1, "v"), (45.0, "h"))):
        a = math.radians(angle if base == "h" else 90 - angle)
        e1 = (math.cos(a), 0, math.sin(a))
        q, n = plane_points((10.0 * k, 0, 0), e1, 2, (0, 1, 0), 2, 0.02)
        if n[0, 2] < 0:
            n = -n
        parts.append((q, n))
        ids.append(len(q))
    clusters, rest, _ = _extract(parts)
    starts = np.cumsum([0, *ids])
    found = {int(np.searchsorted(starts, c.index[0], side="right") - 1): c.orientation for c in clusters}
    assert found == {0: "horizontal", 2: "vertical"}
    for k in (1, 3, 4):
        assert not np.isin(np.arange(starts[k], starts[k + 1]), rest).any()


def test_ut_w1243_empty_and_bounds() -> None:
    """UT-W1243 前処理と取り出しの空・境の分岐。"""
    one = np.array([[0.0, 0.0, 0.0]], np.float32)  # a
    prep = pre.prepare(one, np.zeros(1, np.uint8), np.array([[0, 0, 1.0]]), (1,), np.zeros(3),
                       ((0, 0, 0), (1, 1, 1)), CONDITIONS)
    clusters, rest = planes.extract(prep.points, prep.normals, prep.labels, CONDITIONS)
    cyl, _ = cylinders.extract(prep.points, prep.normals, prep.labels, rest, CONDITIONS, np.random.default_rng(0))
    assert clusters == [] and cyl == []
    plane = plane_points((0, 0, 0), (1, 0, 0), 2, (0, 1, 0), 2, 0.02)  # b
    clusters, rest, p = _extract([plane])
    cyl, _ = cylinders.extract(p, plane[1], np.zeros(len(p), np.uint8), rest, CONDITIONS, np.random.default_rng(0))
    assert len(clusters) == 1 and cyl == []
    tube = cylinder_points((0, 0, 1), (2, 0, 1), 0.05, 0.01)  # c
    clusters, rest, p = _extract([tube])
    cyl, _ = cylinders.extract(p, tube[1], np.zeros(len(p), np.uint8), rest, CONDITIONS, np.random.default_rng(0))
    assert clusters == [] and len(cyl) == 1
    for count, expect in ((2000, 1), (1999, 0)):  # d
        q, n = plane_points((0, 0, 0), (1, 0, 0), 0.8, (0, 1, 0), 1.0, 0.02)
        q, n = q[:count], n[:count]
        clusters, rest, _ = _extract([(q, n)])
        assert len(clusters) == expect and len(rest) == count - expect * count


def test_ut_w1243_view_and_edges() -> None:
    """UT-W1243 面の塊の表の向きは遮られずに見えるパノラマの側、面の縁の点は円柱の段へ渡さない。"""
    from sv_inference.bim.occupancy import Occupancy

    inner = plane_points((0, 0, 0), (0, 1, 0), 3, (0, 0, 1), 2, 0.01)
    outer = plane_points((0.12, 0, 0), (0, 1, 0), 3, (0, 0, 1), 2, 0.01)
    p = np.vstack([inner[0], outer[0]])
    occ = Occupancy(p, 0.05, (-1, -1, -1), (4, 4, 3))
    c_in = planes.make_cluster(p, np.tile([1.0, 0, 0], (len(p), 1)), np.zeros(len(p), np.uint8),
                               np.arange(len(inner[0])), 0.05, 10)
    c_out = planes.make_cluster(p, np.tile([-1.0, 0, 0], (len(p), 1)), np.zeros(len(p), np.uint8),
                                np.arange(len(inner[0]), len(p)), 0.05, 10)
    panos = np.array([[-2.0, 1.5, 1.0], [1.5, 1.5, 1.0]])
    planes.orient_by_view(c_in, p, occ, panos)
    planes.orient_by_view(c_out, p, occ, panos)
    assert c_in.normal[0] < 0 and c_out.normal[0] > 0
    planes.orient_by_view(c_in, p, occ, np.zeros((0, 3)))  # パノラマが無ければ変えない
    assert c_in.normal[0] < 0
    edge = np.array([[0.001, 1.0, 1.0], [0.3, 1.0, 1.0]])
    q = np.vstack([p, edge])
    mark = planes.edge_points([c_in], q, np.array([len(p), len(p) + 1]), CONDITIONS)
    assert mark.tolist() == [True, False]
    assert planes.edge_points([c_in], q, np.zeros(0, np.int64), CONDITIONS).shape == (0,)
    strip = cylinder_points((0, 0, 0), (0, 0, 2), 0.2, 0.01)
    keep = np.abs(np.degrees(np.arctan2(strip[0][:, 1], strip[0][:, 0]))) <= 15
    assert planes.normal_turn(strip[0][keep], strip[1][keep], np.array([1.0, 0, 0])) > planes.PLANE_TURN_DEG
    assert planes.normal_turn(inner[0], inner[1], np.array([1.0, 0, 0])) < 1
    vertical = planes.PlaneCluster(np.zeros(1, np.int64), np.array([1.0, 0, 0]), 0.0, "vertical", 1, 1,
                                   np.array([0, 0, 2.0]), np.zeros(8))
    assert vertical.height == 2.0 and not vertical.covers(0, 0)

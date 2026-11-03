"""normals.py の推定と向け(詳細設計 §17.7.6、機能設計 §16.5.3)。"""

from __future__ import annotations

import numpy as np

from mesh_shapes import H, W, grid_of
from sv_inference.mesh import stages
from sv_inference.mesh.grid import local_pixel


def _plane(step: float = 0.02) -> np.ndarray:
    ticks = np.arange(-0.5, 0.5 + 1e-9, step)
    xx, yy = np.meshgrid(ticks, ticks, indexing="ij")
    return np.stack([xx.reshape(-1), yy.reshape(-1), np.zeros(xx.size)], axis=1)


def _angle_deg(n: np.ndarray, axis: np.ndarray) -> np.ndarray:
    return np.degrees(np.arccos(np.clip(np.abs(n @ axis), 0, 1)))


def test_ut_2133_estimate_normals() -> None:
    """UT-2133 estimate_normals は半径 3v・最大 30 点で推定し、fixed の点を近傍に入れず受けた法線を返す。"""
    plane = _plane()
    a = stages.estimate_normals(plane, 0.02)
    assert (_angle_deg(a, np.array([0.0, 0.0, 1.0])) <= 1.0).all()
    rng = np.random.default_rng(0)
    extra = np.column_stack([rng.uniform(-0.4, 0.4, 50), rng.uniform(-0.4, 0.4, 50), np.full(50, 0.01)])
    points = np.concatenate([plane, extra])
    flags = np.zeros(len(points), dtype=bool)
    flags[len(plane):] = True
    given = np.zeros((len(points), 3))
    given[len(plane):] = [1.0, 0.0, 0.0]
    b = stages.estimate_normals(points, 0.02, (flags, given))
    assert np.allclose(np.abs(b[: len(plane)]), np.abs(a), atol=1e-9)
    assert np.allclose(b[len(plane):], [1.0, 0.0, 0.0])


def _wall_points() -> np.ndarray:
    ys, zs = np.meshgrid(np.linspace(-0.3, 0.3, 7), np.linspace(0.7, 1.3, 7), indexing="ij")
    return np.column_stack([np.zeros(ys.size), ys.reshape(-1), zs.reshape(-1)])


def _seeing_grid(index: int, position: np.ndarray, points: np.ndarray, *, block: float | None = None):
    """点の方向の画素に点の距離(block を渡せば、その距離)の奥行きを置いた格子。"""
    depth = np.zeros((H, W), dtype=np.float32)
    rel = points - position
    i, j = local_pixel(rel, W, H, 0.0)
    d = np.linalg.norm(rel, axis=1) if block is None else np.full(len(points), block)
    depth[i, j] = d
    return grid_of(index, tuple(position), depth)


def _empty_grid(index: int, position: np.ndarray):
    return grid_of(index, tuple(position), np.zeros((H, W), dtype=np.float32))


def test_ut_2134_orient() -> None:
    """UT-2134 orient_normals は点を写した最も近いパノラマの側へ向け、写さないパノラマを飛ばし、どれにも写らない点は
    fallback に従う。

    試験仕様の P1 (−1, 0, 1)・P2 (2, 0, 1) では P1 のほうが近く、c の期待(最も近い P2 の側)と食い違うので、
    P1 (−2, 0, 1)・P2 (1, 0, 1) で行う(要確認として報告した)。
    """
    pts = _wall_points()
    rng = np.random.default_rng(0)
    normals = np.zeros_like(pts)
    normals[:, 0] = rng.choice([-1.0, 1.0], len(pts))
    p1, p2 = np.array([-2.0, 0, 1]), np.array([1.0, 0, 1])
    # a. P1 だけが写す(P2 の格子は空)
    out, seen = stages.orient_normals(pts, normals, [_seeing_grid(0, p1, pts), _empty_grid(1, p2)],
                                      fallback="nearest")
    assert (out[:, 0] < 0).all() and (seen == 0).all()
    # b. 最も近い P2 の格子で壁の前に遮る奥行きがあり、P1 が写す
    out, seen = stages.orient_normals(pts, normals, [_seeing_grid(0, p1, pts), _seeing_grid(1, p2, pts, block=0.5)],
                                      fallback="nearest")
    assert (out[:, 0] < 0).all() and (seen == 0).all()
    # c. どちらも写さず、最も近いパノラマ(P2)の側
    out, seen = stages.orient_normals(pts, normals, [_empty_grid(0, p1), _empty_grid(1, p2)], fallback="nearest")
    assert (out[:, 0] > 0).all() and (seen == -1).all()
    # d. 指定した点 (5, 0, 1) から離れる側
    out, seen = stages.orient_normals(pts, normals, [_empty_grid(0, p1), _empty_grid(1, p2)],
                                      fallback=(5.0, 0.0, 1.0))
    assert (out[:, 0] < 0).all() and (seen == -1).all()


def test_ut_2135_seen_tolerance() -> None:
    """UT-2135 写したかの判定は d ≤ near + max(0.1 m, d × 1%)。"""
    origin = np.zeros(3)
    for near, inside, outside in ((5.0, 5.1, 5.11), (20.0, 20.2, 20.21)):
        pts = np.array([[inside, 0.0, 0.0], [0.0, outside, 0.0]])
        depth = np.zeros((H, W), dtype=np.float32)
        i, j = local_pixel(pts, W, H, 0.0)
        depth[i, j] = near
        _, seen = stages.orient_normals(pts, np.array([[1.0, 0, 0], [0, 1.0, 0]]),
                                        [grid_of(0, (0, 0, 0), depth)], fallback="nearest")
        assert seen.tolist() == [0, -1], (near, inside, outside)
    del origin


def test_ut_2136_sixteen_candidates() -> None:
    """UT-2136 16 枚を超えるパノラマがあっても近い 16 枚だけを見る。"""
    pts = np.array([[0.0, 0.0, 1.0]])
    grids = []
    for k in range(17):
        position = np.array([-(k + 1) * 0.5, 0.0, 1.0])
        grids.append(_seeing_grid(k, position, pts) if k == 16 else _empty_grid(k, position))
    out, seen = stages.orient_normals(pts, np.array([[1.0, 0, 0]]), grids, fallback=(-100.0, 0.0, 1.0))
    assert seen.tolist() == [-1]
    assert out[0, 0] > 0  # 指定した点(−X の遠く)から離れる側


def test_ut_w1151_orient_branches() -> None:
    """UT-W1151 法線の分岐(格子 0 枚・fixed が全部・候補が 16 枚未満)。"""
    pts = _wall_points()
    normals = np.tile([1.0, 0.0, 0.0], (len(pts), 1))
    out, seen = stages.orient_normals(pts, normals, [], fallback=(5.0, 0.0, 1.0))  # a
    assert (out[:, 0] < 0).all() and (seen == -1).all()
    flags = np.ones(len(pts), dtype=bool)  # b
    given = np.tile([0.0, 0.0, 1.0], (len(pts), 1))
    assert np.array_equal(stages.estimate_normals(pts, 0.1, (flags, given)), given)
    out, _ = stages.orient_normals(pts, given, [_empty_grid(0, np.array([1.0, 0, 0]))], fixed=(flags, given),
                                   fallback="nearest")
    assert np.array_equal(out, given)
    grids = [_empty_grid(0, np.array([1.0, 0, 1])), _empty_grid(1, np.array([2.0, 0, 1])),
             _seeing_grid(2, np.array([-3.0, 0, 1]), pts)]  # c
    out, seen = stages.orient_normals(pts, normals, grids, fallback="nearest")
    assert (seen == 2).all() and (out[:, 0] < 0).all()

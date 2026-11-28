"""bim/occupancy.py の占有の格子と blocked(詳細設計 §18.7.4)。"""

from __future__ import annotations

import numpy as np
import pytest

from sv_inference.bim.occupancy import Occupancy

SEGMENTS = {"a": ((0, 0, 0), (2, 0, 0)), "b": ((0, 0, 0), (0.95, 0, 0)), "c": ((0.95, 0, 0), (2, 0, 0)),
            "d": ((0, 0, 0), (2, 2, 0))}
EXPECT = {"a": True, "b": False, "c": False, "d": True, "e": False}


def _wall(hole: bool) -> np.ndarray:
    ys, zs = np.meshgrid(np.arange(-1.5, 3.0, 0.01) + 0.005, np.arange(-1.0, 1.0, 0.01) + 0.005)
    p = np.stack([np.full(ys.size, 1.025), ys.ravel(), zs.ravel()], 1)
    if hole:  # y・z の [0, 0.05) のボクセルだけを空ける
        p = p[~((p[:, 1] >= 0) & (p[:, 1] < 0.05) & (p[:, 2] >= 0) & (p[:, 2] < 0.05))]
    return p


def _answers(dense_max: int) -> dict[str, bool]:
    lo, hi = (-0.5, -1.5, -1.0), (3.0, 3.0, 1.0)
    occ = Occupancy(_wall(False), 0.05, lo, hi, dense_max=dense_max)
    out = {k: occ.blocked(np.array(p, float), np.array(q, float)) for k, (p, q) in SEGMENTS.items()}
    holed = Occupancy(_wall(True), 0.05, lo, hi, dense_max=dense_max)
    out["e"] = holed.blocked(np.array([0, 0.025, 0.025]), np.array([2, 0.025, 0.025]))
    assert occ.dense == (dense_max >= 200_000_000)
    return out


def test_ut_2332_blocked() -> None:
    """UT-2332 blocked(p, q) は線分が通る占有のボクセルを辿り、両端から 10 cm 以内を除いて当たれば真。"""
    assert _answers(200_000_000) == EXPECT


def test_ut_2333_sparse_same() -> None:
    """UT-2333 占有の格子は 3 次元の配列と整列済みの番号の 2 つの持ち方で同じ答えを返す。"""
    assert _answers(100) == _answers(200_000_000) == EXPECT


@pytest.mark.parametrize("dense_max", [200_000_000, 100])
def test_ut_2333_edges(dense_max: int) -> None:
    """UT-2333 格子の外の点・空の束・短い線分。"""
    occ = Occupancy(np.zeros((0, 3)), 0.05, (0, 0, 0), (1, 1, 1), dense_max=dense_max)
    assert not occ.occupied(np.array([[0.5, 0.5, 0.5], [9.0, 9.0, 9.0]])).any()
    assert occ.blocked_many(np.zeros((0, 3)), np.zeros((0, 3))).shape == (0,)
    full = Occupancy(np.array([[0.5, 0.5, 0.5]]), 0.05, (0, 0, 0), (1, 1, 1), dense_max=dense_max)
    assert full.occupied(np.array([[0.51, 0.51, 0.51], [-1.0, 0, 0]])).tolist() == [True, False]
    assert not full.blocked((0.45, 0.5, 0.5), (0.6, 0.5, 0.5))  # 0.2 m 以下は辿らない


@pytest.mark.parametrize("dense_max", [200_000_000, 100])
def test_ut_8606_first_hit(dense_max: int) -> None:
    """UT-8606 first_hit_many は当たった占有のボクセルまでの始点からの距離(入りと出の中点)、当たらなければ inf を返し、blocked と同じ判定になる。"""
    lo, hi = (-0.5, -1.5, -1.0), (3.0, 3.0, 1.0)
    occ = Occupancy(_wall(False), 0.05, lo, hi, dense_max=dense_max)
    p = np.array([v[0] for v in SEGMENTS.values()], float)
    q = np.array([v[1] for v in SEGMENTS.values()], float)
    t = occ.first_hit_many(p, q)
    assert np.isfinite(t).tolist() == [EXPECT[k] for k in SEGMENTS]
    assert t[0] == pytest.approx(1.025, abs=1e-9)  # a: x 1.0〜1.05 のボクセルの中点
    assert t[3] == pytest.approx(1.025 * np.sqrt(2), abs=0.05 * np.sqrt(2))  # d: 斜め
    assert np.array_equal(np.isfinite(t), occ.blocked_many(p, q))
    assert occ.first_hit_many(np.zeros((0, 3)), np.zeros((0, 3))).shape == (0,)

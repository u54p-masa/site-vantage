"""bim/explain.py の説明済みの点の除去(詳細設計 §20.7.3、機能設計 §19.4.3)。期待値は手計算(本体の関数を通さない)。"""

from __future__ import annotations

import math

import numpy as np
import pytest

from bim_room import OBJECT_CONDITIONS
from sv_inference.bim import explain
from sv_inference.bim import params as P

COND = dict(OBJECT_CONDITIONS)
NO_PANO = np.zeros((0, 3))
CENTER = np.zeros(3)


def uid(k: int) -> str:
    return f"00000000-0000-4000-8000-{k:012d}"


def wall(default: bool = False, openings: tuple[P.Opening, ...] = ()) -> P.FixedMember:
    return P.FixedMember(uid(1), "wall", P.Wall((0.0, 0.0), (4.0, 0.0), 0.2, 0.0, 3.0, openings), default)


def kept(member: P.FixedMember, pts: list[list[float]], panoramas: np.ndarray = NO_PANO,
         center: np.ndarray = CENTER) -> list[bool]:
    remaining, _ = explain.remove(np.array(pts, dtype=np.float64), [member], panoramas, center, COND)
    out = [False] * len(pts)
    for k in remaining:
        out[k] = True
    return out


@pytest.mark.parametrize("offset", [np.zeros(3), np.array([1e6, -1e6, 0.0])])
def test_ut_2720_grid_index(offset: np.ndarray) -> None:
    """UT-2720 GridIndex は 0.5 m のセルで点を並べ、広げた箱が覆うセルの点だけを返す。"""
    xs = [-0.001, 0.0, 0.499, 0.5, 1.2]
    pts = np.array([[x, 0.1, 0.1] for x in xs]) + offset
    index = explain.GridIndex(pts, 0.5)
    lo = np.array([0.0, 0.0, 0.0]) - 0.03 + offset
    hi = np.array([0.4, 0.2, 0.2]) + 0.03 + offset
    assert sorted(index.query(lo, hi).tolist()) == [0, 1, 2]
    assert explain.GridIndex(np.zeros((0, 3)), 0.5).query(lo, hi).size == 0
    assert index.query(hi, lo).size == 0
    assert index.query(lo + 100, hi + 100).size == 0


def test_ut_2721_wall() -> None:
    """UT-2721 壁は u が端の先 τ まで・高さの中で厚みの中と見えた面の外へ τ 以内を外し、既定値の厚みの壁はパノラマの側だけを
    広げる。"""
    pts = [[2.0, 0.1 + 0.03, 1.0], [2.0, 0.1 + 0.031, 1.0], [2.0, 0.0, 1.0], [2.0, -0.1 - 0.03, 1.0],
           [-0.03, 0.0, 1.0], [4.03, 0.0, 1.0], [-0.031, 0.0, 1.0], [4.031, 0.0, 1.0], [2.0, 0.0, 3.001]]
    assert kept(wall(), pts) == [False, True, False, False, False, False, True, True, True]
    assert kept(wall(True), pts, np.array([[2.0, 3.0, 1.5]]))[:4] == [False, True, False, True]


def test_ut_2722_openings() -> None:
    """UT-2722 door・window の矩形の中は壁と同じに外し、opening の矩形の中は厚みの中(小口)だけを外す。"""
    openings = (P.Opening(uid(10), "door", 0.5, 0.0, 0.9, 2.1), P.Opening(uid(11), "opening", 2.5, 0.5, 1.0, 1.0))
    pts = [[0.9, 0.12, 1.0], [0.9, 0.0, 1.0], [3.0, 0.12, 1.0], [3.0, 0.0, 1.0], [2.5, 0.05, 1.0], [3.0, 0.1, 1.5]]
    assert kept(wall(False, openings), pts) == [False, False, True, False, False, False]


def test_ut_2723_slabs() -> None:
    """UT-2723 床と天井は輪郭の中(偶奇)で厚みの中と部屋の側へ τ を外す。"""
    outline = ((0.0, 0.0), (4.0, 0.0), (4.0, 1.0), (1.0, 1.0), (1.0, 4.0), (0.0, 4.0))
    floor = P.FixedMember(uid(2), "floor", P.Slab(outline, 0.0, 0.2), False)
    ceiling = P.FixedMember(uid(3), "ceiling", P.Slab(outline, 2.8, 0.2), False)
    assert kept(floor, [[0.5, 0.5, z] for z in (0.03, 0.031, -0.2, -0.21)]) == [False, True, False, True]
    assert kept(ceiling, [[0.5, 0.5, z] for z in (2.77, 2.769, 3.0)]) == [False, True, False]
    assert kept(floor, [[2.0, 2.0, 0.0]]) == [True]


def test_ut_2724_columns_pipes() -> None:
    """UT-2724 角柱は回した断面から τ 以内、丸柱は半径 + τ 以内、配管は区間ごとに外径の半分 + τ 以内を外す。"""
    a = math.radians(45)
    rect = P.FixedMember(uid(4), "column", P.Column((1.0, 1.0), P.RectSection(0.4, 0.4, a), 0.0, 3.0), False)
    n = np.array([math.cos(a), math.sin(a)])  # 回した断面の +x の側面の法線
    side = [list(np.array([1.0, 1.0]) + n * (0.2 + d)) + [1.0] for d in (0.03, 0.031)]
    assert kept(rect, side + [[1.05, 1.0, 1.0]]) == [False, True, False]
    circle = P.FixedMember(uid(5), "column", P.Column((0.0, 0.0), P.CircleSection(0.35), 0.0, 3.0), False)
    assert kept(circle, [[0.205, 0.0, 1.0], [0.0, 0.206, 1.0]]) == [False, True]
    pipe = P.FixedMember(uid(6), "pipe", P.Pipe(((0.0, 0.0, 2.0), (2.0, 0.0, 2.0), (2.0, 2.0, 2.0)), (0.1, 0.4)), False)
    # 外径 0.4 の τ は max(0.04, 0.01) = 0.04 なので境は軸から 0.2 + 0.04 = 0.24(仕様の 0.23 は計算の誤り。§20.7.3)
    pts = [[1.0, 0.06, 2.0], [1.0, 0.061, 2.0], [2.24, 1.0, 2.0], [2.241, 1.0, 2.0], [-0.001, 0.0, 2.0],
           [2.0, 2.001, 2.0]]
    assert kept(pipe, pts) == [False, True, False, True, True, True]


def test_ut_2725_remove_counts() -> None:
    """UT-2725 remove は残りの点の番号と部材の種類ごとの外した数を返し、両方の域に入る点は 1 回だけ数える。"""
    w = P.FixedMember(uid(1), "wall", P.Wall((0.0, -0.1), (4.0, -0.1), 0.2, 0.0, 3.0), False)
    f = P.FixedMember(uid(2), "floor", P.Slab(((0.0, 0.0), (4.0, 0.0), (4.0, 4.0), (0.0, 4.0)), 0.0, 0.2), False)
    c = P.FixedMember(uid(3), "column", P.Column((3.0, 3.0), P.RectSection(0.4, 0.4, 0.0), 0.0, 3.0), False)
    wall_pts = np.array([[x, 0.0, z] for x in np.arange(0.1, 4.0, 0.2) for z in np.arange(0.1, 3.0, 0.2)])
    floor_pts = np.array([[x, y, 0.0] for x in np.arange(0.1, 4.0, 0.2) for y in np.arange(0.1, 4.0, 0.2)])
    col_pts = np.array([[3.2, y, z] for y in np.arange(2.85, 3.2, 0.1) for z in np.arange(0.1, 3.0, 0.2)])
    corner = np.array([[2.0, 0.01, 0.01]])  # 壁と床の両方の域
    s = np.arange(-0.19, 0.2, 0.02)
    box = np.array([[1.5 + u, 2.0 + v, z] for u in s for v in s for z in (0.4,)] +
                   [[1.5 + u, 1.8, z] for u in s for z in np.arange(0.01, 0.4, 0.02)])
    pts = np.vstack([wall_pts, floor_pts, col_pts, corner, box])
    remaining, counts = explain.remove(pts, [w, f, c], NO_PANO, CENTER, COND)
    start = len(pts) - len(box)
    expected = [start + k for k, p in enumerate(box) if p[2] > 0.03 + 1e-9]
    assert remaining.tolist() == expected
    assert counts["wall"] == len(wall_pts) + 1  # 角の点は先に判定した壁で数える
    assert counts["floor"] == len(floor_pts) + (len(box) - len(expected))
    assert counts["column"] == len(col_pts) and counts["ceiling"] == counts["pipe"] == 0
    assert sum(counts.values()) == len(pts) - len(remaining)


def test_ut_w1440_explain_branches() -> None:
    """UT-W1440 explain の部材ごとの分岐(点の無いセル・見えた面の決め方・部材 0 件)。"""
    far = P.FixedMember(uid(7), "wall", P.Wall((50.0, 50.0), (54.0, 50.0), 0.2, 0.0, 3.0), False)
    pts = np.array([[1.0, 0.0, 1.0], [2.0, 0.0, 1.0]])
    remaining, counts = explain.remove(pts, [far], NO_PANO, CENTER, COND)  # a
    assert remaining.tolist() == [0, 1] and counts["wall"] == 0
    floor = P.FixedMember(uid(8), "floor", P.Slab(((0.0, 0.0), (1.0, 0.0), (1.0, 1.0)), 0.0, 0.2), False)
    assert kept(floor, [[0.8, 0.2, 0.3]]) == [True]  # 箱のセルの点が高さで全部外れる
    probe = [[2.0, 0.13, 1.0], [2.0, -0.13, 1.0]]
    assert kept(wall(True), probe, NO_PANO, np.array([2.0, -5.0, 1.0])) == [True, False]  # b
    panos = np.array([[2.0, 4.0, 1.5], [2.0, -1.0, 1.5]])
    assert kept(wall(True), probe, panos) == [True, False]  # c
    remaining, counts = explain.remove(pts, [], NO_PANO, CENTER, COND)  # d
    assert remaining.tolist() == [0, 1] and set(counts.values()) == {0}
    seen: list[float] = []
    explain.remove(pts, [wall(), far], NO_PANO, CENTER, COND, progress=seen.append)
    assert seen == [0.5, 1.0]
    assert explain.inside_polygon(np.array([[0.5, 0.5]]), np.array([[0, 0], [1, 0], [1, 0], [1, 1], [0, 1]])).all()

"""bim/contact.py の接触の判定と補う点(詳細設計 §20.7.5、機能設計 §19.4.5)。点の置き方と期待値は手で決める。"""

from __future__ import annotations

import math

import numpy as np
import pytest

from bim_room import OBJECT_CONDITIONS
from sv_inference.bim import contact
from sv_inference.bim import params as P

COND = dict(OBJECT_CONDITIONS)
NO_PANO = np.zeros((0, 3))
SQUARE = ((0.0, 0.0), (4.0, 0.0), (4.0, 4.0), (0.0, 4.0))


def uid(k: int) -> str:
    return f"00000000-0000-4000-8000-{k:012d}"


def floor(height: float = 0.0, outline: tuple[tuple[float, float], ...] = SQUARE, k: int = 1) -> P.FixedMember:
    return P.FixedMember(uid(k), "floor", P.Slab(outline, height, 0.2), False)


def faces(*members: P.FixedMember, panoramas: np.ndarray = NO_PANO) -> list[contact.Face]:
    return contact.faces_of(list(members), panoramas, np.zeros(3))


def test_ut_2730_faces() -> None:
    """UT-2730 接触の面の列は平面の面だけで、丸柱と配管の面を作らず、壁の外形から opening を除く。"""
    opening = P.Opening(uid(20), "opening", 1.0, 0.5, 0.8, 0.6)
    measured = P.FixedMember(uid(1), "wall", P.Wall((0.0, 0.0), (4.0, 0.0), 0.2, 0.0, 3.0, (opening,)), False)
    a = faces(measured)
    assert [f.name for f in a] == ["wall+", "wall-"] and a[0].holes == [(1.0, 0.5, 1.8, 1.1)]
    assert a[0].normal.tolist() == [0.0, 1.0, 0.0] and a[0].origin[1] == pytest.approx(0.1)
    assert a[1].normal.tolist() == [-0.0, -1.0, 0.0] and a[1].origin[1] == pytest.approx(-0.1)
    default = P.FixedMember(uid(2), "wall", P.Wall((0.0, 0.0), (4.0, 0.0), 0.2, 0.0, 3.0), True)
    b = faces(default, panoramas=np.array([[2.0, -3.0, 1.5]]))
    assert [f.name for f in b] == ["wall-"]
    c = faces(floor(), P.FixedMember(uid(3), "ceiling", P.Slab(SQUARE, 2.8, 0.2), False))
    assert [(f.name, f.normal[2], f.origin[2]) for f in c] == [("floor", 1.0, 0.0), ("ceiling", -1.0, 2.8)]
    rect = P.FixedMember(uid(4), "column", P.Column((1.0, 1.0), P.RectSection(0.4, 0.6, 0.0), 0.0, 3.0), False)
    d = faces(rect)
    assert [f.name for f in d] == ["column0", "column1", "column2", "column3"]
    assert [np.round(f.normal[:2], 9).tolist() for f in d] == [[1, 0], [0, 1], [-1, 0], [0, -1]]
    assert [f.rects[0][2] for f in d] == pytest.approx([0.6, 0.4, 0.6, 0.4])
    circle = P.FixedMember(uid(5), "column", P.Column((0.0, 0.0), P.CircleSection(0.3), 0.0, 3.0), False)
    pipe = P.FixedMember(uid(6), "pipe", P.Pipe(((0.0, 0.0, 1.0), (1.0, 0.0, 1.0)), (0.1,)), False)
    assert faces(circle, pipe) == []


def test_ut_2731_contact_points() -> None:
    """UT-2731 接触の点は面の法線の向きの距離が 0 < d ≤ 接触の距離で、射影が外形の中のもの。"""
    face = faces(floor())[0]
    pts = np.array([[2.0, 2.0, z] for z in (0.0, 0.001, 0.05, 0.0501, -0.01)] + [[4.01, 2.0, 0.02]])
    idx, uv = contact.contact_points(face, pts, 0.05)
    assert idx.tolist() == [1, 2] and uv.tolist() == [[2.0, 2.0], [2.0, 2.0]]


def ring(cx: float, cy: float, w: float, d: float, step: float = 0.01, z: tuple[float, ...] = (0.035, 0.045),
         gaps: list[tuple[float, float]] | None = None) -> np.ndarray:
    """w × d の箱の側面の下端の帯の点(床 z = 0 から 0.031〜0.05 の帯)。gaps は x の区間で南の辺の点を抜く。"""
    out = []
    xs = np.arange(cx - w / 2, cx + w / 2 + 1e-9, step)
    ys = np.arange(cy - d / 2, cy + d / 2 + 1e-9, step)
    for zz in z:
        for x in xs:
            if not any(lo <= x <= hi for lo, hi in gaps or []):
                out.append([x, cy - d / 2, zz])
            out.append([x, cy + d / 2, zz])
        for y in ys:
            out.append([cx - w / 2, y, zz])
            out.append([cx + w / 2, y, zz])
    return np.array(out)


def test_ut_2732_touching() -> None:
    """UT-2732 接触の点が接触の点の数以上の部材だけを接している部材にし、補う点を作る。"""
    wall = P.FixedMember(uid(2), "wall", P.Wall((0.0, -0.1), (4.0, -0.1), 0.2, 0.0, 3.0), False)
    on_floor = np.array([[1.0 + 0.01 * k, 2.0, 0.04] for k in range(50)])
    on_wall = np.array([[3.0, 0.04, 1.0 + 0.01 * k] for k in range(49)])
    sup = contact.supplement(np.vstack([on_floor, on_wall]), faces(floor(), wall), COND)
    assert sup.touching == [uid(1)]
    assert len(sup.points) and np.allclose(sup.points[:, 2], 0.0)
    assert [(m, f) for m, f, n in sup.filled] == [(uid(1), "floor")] and sup.filled[0][2] == len(sup.points)


def foot(points: np.ndarray, face: contact.Face) -> np.ndarray:
    _, uv = contact.contact_points(face, points, COND["contactDistance"])
    return contact.footprint(uv, COND["fillGrid"], face)


def test_ut_2733_footprint() -> None:
    """UT-2733 床に置いた箱の足元は周りの帯の凸包で底の全体になり、脚のある物は脚ごとに小さな領域になる。"""
    face = faces(floor())[0]
    a = foot(ring(2.0, 2.0, 1.0, 0.6), face)
    assert abs(len(a) - 1500) <= 160
    legs = np.vstack([ring(1.5 + dx, 1.5 + dy, 0.1, 0.1, step=0.005) for dx in (0, 0.5) for dy in (0, 0.5)])
    b = foot(legs, face)
    centers = (b + 0.5) * 0.02
    assert not ((np.abs(centers[:, 0] - 1.75) < 0.1) & (np.abs(centers[:, 1] - 1.75) < 0.1)).any()
    assert 4 * 16 <= len(b) <= 4 * 36
    from scipy import ndimage

    grid = np.zeros((300, 300), bool)
    grid[b[:, 0], b[:, 1]] = True
    assert ndimage.label(grid, structure=np.ones((3, 3)))[1] == 4
    two = foot(ring(2.0, 2.0, 1.0, 0.6, gaps=[(1.9, 1.93)]), face)  # c 2 セルの切れ目
    three = foot(ring(2.0, 2.0, 1.0, 0.6, gaps=[(1.9, 1.95)]), face)  # 3 セルの切れ目
    assert len(two) == len(a) and abs(len(three) - 1500) <= 160


def test_ut_2734_degenerate_footprint() -> None:
    """UT-2734 射影が 3 点未満か一直線のつながりは、閉じた後のセルをそのまま足元にする。"""
    face = faces(floor())[0]
    a = contact.footprint(np.array([[1.01, 1.01], [1.03, 1.01]]), 0.02, face)
    assert sorted(map(tuple, a.tolist())) == [(50, 50), (51, 50)]
    line = np.array([[1.0 + 0.02 * k + 0.01, 2.01] for k in range(20)])
    b = contact.footprint(line, 0.02, face)
    assert sorted(map(tuple, b.tolist())) == [(50 + k, 100) for k in range(20)]
    assert contact.footprint(np.zeros((0, 2)), 0.02, face).shape == (0, 2)


def test_ut_2735_supplement_points() -> None:
    """UT-2735 補う点は面の上でセルの中心に置き、法線は部屋の側の逆、補った点の印を付けて色を持たない。"""
    g = COND["fillGrid"]

    def check(sup: contact.Supplement, axis: int, value: float, normal: list[float]) -> None:
        assert len(sup.points) > 0
        assert np.allclose(sup.points[:, axis], value) and np.allclose(sup.normals, normal)

    a = contact.supplement(ring(2.0, 2.0, 0.4, 0.4), faces(floor()), COND)
    check(a, 2, 0.0, [0, 0, -1])
    for k in (0, 1):
        frac = a.points[:, k] / g - 0.5
        assert np.allclose(frac, np.round(frac))
    ceiling = P.FixedMember(uid(3), "ceiling", P.Slab(SQUARE, 2.8, 0.2), False)
    top = ring(2.0, 2.0, 0.4, 0.4)
    top[:, 2] = 2.8 - top[:, 2]
    check(contact.supplement(top, faces(ceiling), COND), 2, 2.8, [0, 0, 1])
    west = P.FixedMember(uid(4), "wall", P.Wall((-0.075, 0.0), (-0.075, 6.0), 0.15, 0.0, 2.8), True)
    side = ring(2.0, 1.0, 0.4, 0.5)[:, [2, 0, 1]]  # x が壁からの距離、y・z が面の上
    c = contact.supplement(side, faces(west, panoramas=np.array([[3.0, 3.0, 1.5]])), COND)
    check(c, 0, 0.0, [-1, 0, 0])
    u = c.points[:, 1] / g - 0.5
    assert np.allclose(u, np.round(u))
    a45 = math.radians(45)
    col = P.FixedMember(uid(5), "column", P.Column((5.0, 5.0), P.RectSection(0.4, 0.4, a45), 0.0, 3.0), False)
    n = np.array([math.cos(a45), math.sin(a45), 0.0])
    t = np.array([-n[1], n[0], 0.0])
    band = np.array([np.array([5.0, 5.0, 0.0]) + n * (0.2 + d) + t * s + np.array([0, 0, z])
                     for d in (0.035, 0.045) for s in np.arange(-0.15, 0.151, 0.01) for z in np.arange(1.0, 1.31, 0.01)])
    dsup = contact.supplement(band, faces(col), COND)
    assert dsup.touching == [uid(5)] and np.allclose(dsup.normals, -n)
    assert np.allclose((dsup.points - np.array([5.0, 5.0, 0.0])) @ n, 0.2)


def test_ut_w1442_contact_branches() -> None:
    """UT-W1442 contact の面ごとの分岐(接触の点 0・閾値の未満・外形の外接矩形での絞り)。"""
    floating = np.array([[2.0, 2.0, 1.0 + 0.01 * k] for k in range(100)])
    a = contact.supplement(floating, faces(floor()), COND)
    assert len(a.points) == 0 and a.touching == []
    few = np.array([[2.0 + 0.01 * k, 2.0, 0.04] for k in range(49)])
    b = contact.supplement(few, faces(floor()), COND)
    assert len(b.points) == 0 and b.touching == []
    l_shape = ((0.0, 0.0), (4.0, 0.0), (4.0, 1.0), (1.0, 1.0), (1.0, 4.0), (0.0, 4.0))
    face = faces(floor(outline=l_shape))[0]
    idx, _ = contact.contact_points(face, np.array([[2.0, 2.0, 0.04], [0.5, 0.5, 0.04]]), 0.05)
    assert idx.tolist() == [1]
    assert contact.supplement(np.zeros((0, 3)), faces(floor()), COND).touching == []
    far = contact.supplement(few + np.array([100.0, 0, 0]), faces(floor()), COND)
    assert far.touching == []
    idx, uv = contact.contact_points(face, np.array([[50.0, 50.0, 0.04]]), 0.05)
    assert idx.size == 0 and uv.shape == (0, 2)
    opening = P.Opening(uid(21), "opening", 1.0, 0.5, 1.0, 1.0)
    wall = P.FixedMember(uid(6), "wall", P.Wall((0.0, 0.0), (4.0, 0.0), 0.2, 0.0, 3.0, (opening,)), False)
    wface = faces(wall)[0]
    idx, _ = contact.contact_points(wface, np.array([[1.5, 0.14, 1.0], [3.0, 0.14, 1.0]]), 0.05)
    assert idx.tolist() == [1]  # opening の矩形の中の射影は外形の外
    col = P.FixedMember(uid(7), "column", P.Column((1.0, 1.0), P.RectSection(0.4, 0.4, 0.0), 0.0, 3.0), False)
    corner = np.array([[1.24, 0.9 + 0.01 * k, 0.5 + 0.01 * j] for k in range(20) for j in range(5)]
                      + [[0.9 + 0.01 * k, 1.24, 0.5 + 0.01 * j] for k in range(20) for j in range(5)])
    both = contact.supplement(corner, faces(col), COND)
    assert both.touching == [uid(7)] and [f for _, f, _ in both.filled] == ["column0", "column1"]

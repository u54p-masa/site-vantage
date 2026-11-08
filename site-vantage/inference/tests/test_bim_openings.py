"""bim/openings.py の開口の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.5)。"""

from __future__ import annotations

import numpy as np

from bim_room import CONDITIONS, _hit_box
from sv_inference.bim import openings
from sv_inference.bim.occupancy import Occupancy
from sv_inference.bim.params import Candidate, Wall, check_params

PANO = np.array([[3.0, 3.0, 1.5]])
WALL = Wall((0.0, -0.075), (6.0, -0.075), 0.15, 0.0, 2.8)


def _wall_points(holes: list[tuple[float, float, float, float]], fill: float = 0.0) -> np.ndarray:
    """y = 0 の面(長さ 6・高さ 2.8、1 cm)から矩形 (u, v, 幅, 高さ) を抜いた点。fill は抜いた矩形の中に残す点の割合。"""
    u, z = np.meshgrid(np.arange(0, 6, 0.01) + 0.005, np.arange(0, 2.8, 0.01) + 0.005)
    p = np.column_stack([u.ravel(), np.zeros(u.size), z.ravel()])
    keep = np.ones(len(p), bool)
    rng = np.random.default_rng(0)
    for hu, hv, hw, hh in holes:
        inside = (p[:, 0] >= hu) & (p[:, 0] < hu + hw) & (p[:, 2] >= hv) & (p[:, 2] < hv + hh)
        if fill:
            cells = np.floor(p[:, [0, 2]] / 0.05).astype(int)
            key = cells[:, 0] * 1000 + cells[:, 1]
            chosen = set(rng.choice(np.unique(key[inside]), int(fill * len(np.unique(key[inside]))), replace=False))
            inside &= ~np.isin(key, list(chosen))
        keep &= ~inside
    return p[keep]


def _fit(points: np.ndarray, faces: int, labels: np.ndarray | None = None, wall: Wall = WALL) -> Candidate:
    occ = Occupancy(points, 0.05, (-1.0, -1.0, -1.0), (7.0, 4.0, 3.5))
    cand = Candidate("wall", wall, True, np.arange(faces), np.arange(faces), None)
    lab = np.zeros(len(points), np.uint8) if labels is None else labels
    return openings.fit([cand], points, lab, occ, PANO, CONDITIONS)[0]


def test_ut_2343_holes() -> None:
    """UT-2343 開口は抜けのセルの 4 近傍のつながりで、0.3 m 以上・抜け 70% 以上、影は抜けにしない。"""
    p = _wall_points([(1.2, 0.0, 0.9, 2.1)])  # a
    got = _fit(p, len(p)).params.openings
    assert len(got) == 1
    o = got[0]
    assert abs(o.u - 1.2) <= 0.05 and abs(o.v) <= 0.05 and abs(o.width - 0.9) <= 0.05 and abs(o.height - 2.1) <= 0.05
    p = _wall_points([(2.0, 1.0, 0.25, 0.5)])  # b
    assert _fit(p, len(p)).params.openings == ()
    p = _wall_points([(2.0, 1.0, 0.6, 0.6)], fill=0.35)  # c
    assert _fit(p, len(p)).params.openings == ()
    column = np.array([[3.9, 0.9, 0.4], [4.1, 1.1, 2.0]])  # d 壁の前の柱の箱
    wall = _wall_points([])
    hit = _hit_box(wall, np.broadcast_to(PANO[0], wall.shape), (column.mean(0)[:2], (column[1] - column[0])[:2] / 2,
                                                                 column[0, 2], column[1, 2]))
    wall = wall[~hit]
    xs, zs = np.meshgrid(np.arange(3.9, 4.1, 0.01), np.arange(0.4, 2.0, 0.01))
    front = np.column_stack([xs.ravel(), np.full(xs.size, 1.1), zs.ravel()])
    p = np.vstack([wall, front])
    assert _fit(p, len(wall)).params.openings == ()
    p = _wall_points([(5.6, 0.5, 0.7, 1.0)])  # e(壁の端を越える穴。壁の中の部分は 0.4 m)
    got = _fit(p, len(p)).params.openings
    assert len(got) == 1 and got[0].u + got[0].width <= 6.0 + 1e-9
    assert check_params("wall", _fit(p, len(p)).params) is None


def _labelled_door(door: float, window: float) -> tuple[np.ndarray, int, np.ndarray]:
    p = _wall_points([(1.2, 0.0, 0.9, 2.1)])
    w, z = np.meshgrid(np.arange(-0.15, 0.0, 0.01) + 0.005, np.arange(0, 2.1, 0.01) + 0.005)
    jambs = np.vstack([np.column_stack([np.full(w.size, x), w.ravel(), z.ravel()]) for x in (1.2, 2.1)])
    rng = np.random.default_rng(0)
    labels = np.concatenate([np.zeros(len(p), np.uint8),
                             rng.choice([6, 7, 1], size=len(jambs), p=[door, window, 1 - door - window]).astype(np.uint8)])
    return np.vstack([p, jambs]), len(p), labels


def test_ut_2344_kinds() -> None:
    """UT-2344 開口の種類はドアと窓のラベルの多いほうが 30% 以上ならその種類、他は opening。"""
    for door, window, kind in ((0.31, 0.1, "door"), (0.28, 0.0, "opening"), (0.2, 0.41, "window")):
        p, faces, labels = _labelled_door(door, window)
        assert _fit(p, faces, labels).params.openings[0].kind == kind
    p = _wall_points([(1.2, 0.0, 0.9, 2.1)])  # d・e(床に接する穴でラベルなし)
    assert _fit(p, len(p)).params.openings[0].kind == "opening"


def test_ut_2345_overlap() -> None:
    """UT-2345 開口どうしが重なるときは大きいほうを残す。"""
    u, z = np.meshgrid(np.arange(0, 6, 0.01) + 0.005, np.arange(0, 2.8, 0.01) + 0.005)
    p = np.column_stack([u.ravel(), np.zeros(u.size), z.ravel()])
    big = (p[:, 0] >= 1.0) & (p[:, 0] < 2.0) & (p[:, 2] >= 1.0) & (p[:, 2] < 2.0)
    ring = (p[:, 0] >= 1.2) & (p[:, 0] < 1.8) & (p[:, 2] >= 1.2) & (p[:, 2] < 1.8)
    small = (p[:, 0] >= 1.25) & (p[:, 0] < 1.75) & (p[:, 2] >= 1.25) & (p[:, 2] < 1.75)
    keep = ~big | (ring & ~small)
    q = p[keep]
    got = _fit(q, len(q)).params
    assert len(got.openings) == 1 and abs(got.openings[0].width - 1.0) <= 0.05
    assert check_params("wall", got) is None


def test_ut_2345_no_panorama() -> None:
    """UT-2345 パノラマが無い・抜けが無いときは開口を作らない。"""
    p = _wall_points([])
    occ = Occupancy(p, 0.05, (-1, -1, -1), (7, 4, 3.5))
    cand = Candidate("wall", WALL, True, np.arange(len(p)), np.arange(len(p)), None)
    assert openings.fit_wall(cand, 0, p, np.zeros(len(p), np.uint8), occ, np.zeros((0, 3)), None,
                             CONDITIONS) is cand
    assert openings.fit([cand], p, np.zeros(len(p), np.uint8), occ, PANO, CONDITIONS)[0].params.openings == ()
    assert openings.opening_id(0, 0) == openings.opening_id(0, 0) != openings.opening_id(1, 0)
    assert openings._kind(WALL, {"u": np.array([1.0, 0]), "n": np.array([0, 1.0])}, (0, 0, 1, 1), p,
                          np.zeros(len(p), np.uint8), None, CONDITIONS) == "opening"


def _row(gap: int, filled_at: int | None = None) -> tuple[np.ndarray, np.ndarray]:
    """1 行の格子: 抜け 5 セル・隙間 gap セル・抜け 5 セル。filled_at は隙間の中の埋まったセルの位置。"""
    hole = np.zeros((1, 10 + gap), bool)
    hole[0, :5] = hole[0, 5 + gap:] = True
    filled = np.zeros_like(hole)
    if filled_at is not None:
        filled[0, 5 + filled_at] = True
    return hole, filled


def test_ut_8604_bridge_width() -> None:
    """UT-8604 抜けの間の隙間は、遮りの広がりの 2 倍 + 格子 2 つ分(下限は開口の最小の大きさ、上限はその 2 倍)に満たなければつなぐ。"""
    g, m = 0.05, CONDITIONS["openingMinSize"]
    for spread, closed in ((0.0, {5}), (0.125, {5, 6}), (1.0, {5, 6, 7, 11})):
        for gap in (5, 6, 7, 11, 12):  # 0.25・0.30・0.35・0.55・0.60 m
            hole, filled = _row(gap)
            got = openings.bridge_gaps(hole, filled, np.full(hole.shape, spread), g, m)
            seg = got[0, 5:5 + gap]
            assert bool(seg.all()) == (gap in closed) and (seg.all() or not seg.any()), (spread, gap)
    hole, filled = _row(6, filled_at=2)  # 隙間に壁の点があれば広がりを使わない(下限の規則だけ)
    got = openings.bridge_gaps(hole, filled, np.full(hole.shape, 0.125), g, m)
    assert not got[0, 5:11].any()
    hole, filled = _row(5, filled_at=2)  # 下限の規則では埋まっていないセルだけをつなぐ
    got = openings.bridge_gaps(hole, filled, np.zeros(hole.shape), g, m)
    assert got[0, 5:10].tolist() == [True, True, False, True, True]
    col, cf = _row(6)  # 列の向きも同じ
    got = openings.bridge_gaps(col.T, cf.T, np.full(col.T.shape, 0.125), g, m)
    assert got[5:11, 0].all()


def _box_points(lo: tuple[float, float], hi: tuple[float, float]) -> np.ndarray:
    """z 0〜2.8 の軸にそろえた箱の 4 つの側面の点(1 cm)。"""
    out = []
    zs = np.arange(0, 2.8, 0.01) + 0.005
    for x in (lo[0], hi[0]):
        y, z = np.meshgrid(np.arange(lo[1], hi[1] + 1e-9, 0.01), zs)
        out.append(np.column_stack([np.full(y.size, x), y.ravel(), z.ravel()]))
    for y in (lo[1], hi[1]):
        x, z = np.meshgrid(np.arange(lo[0], hi[0] + 1e-9, 0.01), zs)
        out.append(np.column_stack([x.ravel(), np.full(x.size, y), z.ravel()]))
    return np.vstack(out)


def test_ut_8605_two_shadows() -> None:
    """UT-8605 2 つのパノラマからのドアの影が格子の粗さで重なって縦の帯になっても、遮りが格子の境に乗る・ずらした入力のどちらでもドアを 1 つの開口にする。"""
    panos = np.array([[2.5, 3.0, 1.5], [5.5, 3.0, 1.5]])
    door = _wall_points([(1.2, 0.0, 0.9, 2.1)])
    for shift in (0.0, 0.013, 0.025):  # 0 は遮りの面が 5 cm の格子の境に乗る
        column = _box_points((1.8 + shift, 1.8), (2.2 + shift, 2.2))  # 合成の部屋の角柱
        beam = _box_points((3.85 + shift, 1.35), (4.15 + shift, 1.65))  # H 形鋼の柱の外接の矩形
        p = np.vstack([door, column, beam])
        occ = Occupancy(p, 0.05, (-1.0, -1.0, -1.0), (7.0, 4.0, 3.5))
        cand = Candidate("wall", WALL, True, np.arange(len(door)), np.arange(len(door)), None)
        got = openings.fit([cand], p, np.zeros(len(p), np.uint8), occ, panos, CONDITIONS)[0].params.openings
        assert len(got) == 1, shift
        o = got[0]
        assert abs(o.u - 1.2) <= 0.05 and abs(o.width - 0.9) <= 0.05 and abs(o.height - 2.1) <= 0.05, (shift, o)

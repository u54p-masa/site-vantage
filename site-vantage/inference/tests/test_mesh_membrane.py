"""membrane.py の膜の削除(詳細設計 §17.7.8、機能設計 §16.5.5)。"""

from __future__ import annotations

import numpy as np
import pytest

from mesh_shapes import H, W, centroids, directions, grid_of, merge, raycast_depth, square
from sv_inference.mesh import membrane, stages
from sv_inference.mesh.grid import local_pixel

ORIGIN = (0.0, 0.0, 0.0)


def _wall() -> object:
    return square((2.0, 0.0, 0.0), 0, 1.0, 10)  # 面 200


def _membrane(x: float = 1.0) -> object:
    return square((x, 0.0, 0.0), 0, 0.25, 5)  # 面 50


def _run(mesh, grids, rays=None, rounds=3):
    marks = np.arange(mesh.face_count, dtype=np.uint8) % 2  # 元の値(印 1 の有無)
    out, out_marks, parent, stats = stages.remove_membranes(mesh, marks, grids, rays, rounds)
    return out, out_marks, parent, stats, marks


def test_ut_2140_remove_membrane() -> None:
    """UT-2140 remove_membranes は見えた点の手前を遮る膜の面を削り、各面の元の面の番号を返す。"""
    wall = _wall()
    mesh = merge(wall, _membrane())
    g = grid_of(0, ORIGIN, raycast_depth(wall, ORIGIN))
    out, out_marks, parent, stats, marks = _run(mesh, [g])
    assert out.face_count == 200
    assert parent.tolist() == list(range(200))
    assert np.array_equal(out_marks & 1, marks[:200] & 1)


def test_ut_2141_one_panorama_blocks() -> None:
    """UT-2141 1 枚のパノラマが塞いだとした面は、他のパノラマが見えた面としても削る(AC-434)。"""
    wall, film = _wall(), _membrane()
    mesh = merge(wall, film)
    g1 = grid_of(0, ORIGIN, raycast_depth(wall, ORIGIN))
    p2 = (0.0, 0.1, 0.0)
    g2 = grid_of(1, p2, raycast_depth(mesh, p2))  # 膜の上の点を見えたとする
    out, _, parent, stats, _ = _run(mesh, [g1, g2])
    assert out.face_count == 200 and (parent < 200).all()
    assert stats.blocked == {0: 50, 1: 0}


def test_ut_2142_rounds() -> None:
    """UT-2142 膜の削除は削った後に場を作り直し、新しく塞いだ面が無くなるか回数の上限で終える。"""
    wall = _wall()
    films = [_membrane(x) for x in (0.8, 1.2, 1.6)]
    g = grid_of(0, ORIGIN, raycast_depth(wall, ORIGIN))
    out, _, parent, stats, _ = _run(merge(wall, *films), [g], rounds=3)  # a
    assert out.face_count == 200 and stats.rounds == 3
    out, _, parent, stats, _ = _run(merge(wall, *films), [g], rounds=2)  # b
    assert out.face_count == 250 and stats.rounds == 2
    assert np.allclose(centroids(out)[200:, 0], 1.6)
    out, _, _, stats, _ = _run(merge(wall, _membrane()), [g], rounds=3)  # c
    assert out.face_count == 200 and stats.rounds == 2


def _film_pixels(film) -> np.ndarray:
    """膜の方向の画素(膜へ当たる光線の画素)。"""
    return raycast_depth(film, ORIGIN) > 0


def test_ut_2143_rays() -> None:
    """UT-2143 rays を渡すと真の画素だけから、渡さないと見えた画素と決められない画素から光線を出す。"""
    wall, film = _wall(), _membrane()
    mesh = merge(wall, film)
    depth = raycast_depth(wall, ORIGIN)
    toward = _film_pixels(film)
    cols = np.nonzero(toward.any(axis=0))[0]
    middle = (cols.min() + cols.max()) // 2
    left = toward.copy()
    left[:, middle:] = False  # 列の小さい側(−Y の側)
    g = grid_of(0, ORIGIN, depth)
    out, _, parent, stats, _ = _run(mesh, [g], rays=[left])  # a
    gone = np.setdiff1d(np.arange(200, 250), parent)
    c = centroids(mesh)
    assert len(gone) and (c[gone, 1] < 0.06).all()
    assert (c[np.intersect1d(parent, np.arange(200, 250)), 1] > -0.06).all()
    out, _, parent, stats, _ = _run(mesh, [g], rays=[np.zeros((H, W), dtype=bool)])  # b
    assert out.face_count == 250 and stats.visible_pixels[0] == 0 and stats.unknown_pixels[0] == 0
    gm = grid_of(0, ORIGIN, depth, mask=left)  # c
    out, out_marks, parent, _, _ = _run(mesh, [gm])
    gone = np.setdiff1d(np.arange(200, 250), parent)
    left_kept = np.intersect1d(parent, np.arange(200, 250))
    assert len(gone) and (c[gone, 1] > -0.06).all()
    assert len(left_kept) and (c[left_kept, 1] < 0.06).all()
    suspect = out_marks[np.isin(parent, left_kept)] & membrane.MARK_SUSPECT
    assert (suspect > 0).all()


def _patch(direction_deg: float, r: float, size: float = 0.03) -> object:
    """原点から方位 direction_deg・距離 r の、原点を向いた小さな正方形(面 2)。"""
    a = np.radians(direction_deg)
    m = square((0.0, 0.0, 0.0), 0, size, 1)
    c, s = np.cos(a), np.sin(a)
    rot = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
    m.vertices = (m.vertices + [r, 0, 0]) @ rot.T
    return m


def test_ut_2144_block_tolerance() -> None:
    """UT-2144 塞いだかの幅は max(0.1 m, d × 1%) で、決められない画素でだけ当たった面に塞いだ疑いの印を付ける。"""
    d5 = [_patch(0, 4.9), _patch(10, 4.89)]
    d20 = [_patch(40, 19.8, 0.1), _patch(50, 19.79, 0.1)]
    masked = _patch(-30, 3.0)
    hidden = _patch(0, 5.5, 0.01)  # 4.9 の面の陰で、どの光線も当たらない
    mesh = merge(*d5, *d20, masked, hidden)
    dirs = directions()
    az = np.degrees(np.arctan2(dirs[..., 1], dirs[..., 0]))
    depth = np.where(np.abs(az) < 25, 5.0, 0.0)
    depth = np.where((az > 30) & (az < 60), 20.0, depth)
    depth = np.where((az > -40) & (az < -20), 5.0, depth).astype(np.float32)
    mask = (az > -40) & (az < -20)
    out, out_marks, parent, _, _ = _run(mesh, [grid_of(0, ORIGIN, depth, mask=mask)])
    assert parent.tolist() == [0, 1, 4, 5, 8, 9, 10, 11]  # 4.89・19.79 を削る
    suspect = out_marks & membrane.MARK_SUSPECT
    assert suspect.tolist() == [0, 0, 0, 0, 4, 4, 0, 0]


def test_ut_2145_stats() -> None:
    """UT-2145 膜の統計はパノラマごとの塞いだ面の数・1 回目の見えた画素と決められない画素の割合・行った回数。"""
    mesh = merge(_wall(), _membrane())
    total = H * W
    depth = np.zeros((H, W), dtype=np.float32)
    rows_depth = int(H * 0.7)
    depth[:rows_depth] = 3.0  # 上の 70% に奥行き、下の 30% は無い
    mask = np.zeros((H, W), dtype=bool)
    mask[: int(H * 0.1)] = True  # 上の 10% はマスク(決められない)
    grids = [grid_of(0, ORIGIN, depth, mask=mask), grid_of(1, (0.0, 0.1, 0.0), depth, mask=mask)]
    _, _, _, stats, _ = _run(mesh, grids)
    # 奥行きの無い最初の行は、近傍の奥行きで見えたになる(3 × 3)
    visible_rows = rows_depth + 1 - int(H * 0.1)
    assert stats.visible_pixels == {0: visible_rows * W, 1: visible_rows * W}
    assert stats.visible_ratio == pytest.approx(2 * visible_rows * W / (2 * total))
    assert stats.unknown_ratio == pytest.approx(2 * (H - visible_rows) * W / (2 * total))
    assert set(stats.blocked) == {0, 1} and stats.rounds >= 1
    js = stats.to_json()
    assert set(js) >= {"rounds", "visibleRatio", "undecidedRatio", "panoramas"}


def test_ut_w1152_branches(monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-W1152 膜の分岐(当たりなし・光線の束の境・回数の上限 1)。"""
    wall = _wall()
    behind = square((-2.0, 0.0, 0.0), 0, 0.2, 2)
    g = grid_of(0, ORIGIN, raycast_depth(wall, ORIGIN))
    only = merge(behind)
    i, j = local_pixel(np.array([[1.0, 0, 0]]), W, H, 0.0)
    rays = np.zeros((H, W), dtype=bool)
    rays[i[0] - 5:i[0] + 5, j[0] - 5:j[0] + 5] = True  # +X の方向だけ(面は −X にある)
    out, out_marks, _, _, _ = _run(only, [g], rays=[rays])  # a
    assert out.face_count == only.face_count and not (out_marks & membrane.MARK_SUSPECT).any()
    mesh = merge(wall, _membrane())
    base = _run(mesh, [g])
    assert membrane.RAY_BATCH == 262_144
    counted = H * W  # 見えた画素と決められない画素の全部から光線を出す
    for batch in (counted, counted - 1):  # b: 光線の数が束の大きさとちょうど同じ(束 1 つ)と 1 つ多い(束 2 つ)
        monkeypatch.setattr(membrane, "RAY_BATCH", batch)
        again = _run(mesh, [g])
        assert np.array_equal(again[2], base[2])
    out, _, _, stats, _ = _run(merge(wall, *[_membrane(x) for x in (0.8, 1.2)]), [g], rounds=1)  # c
    assert stats.rounds == 1 and out.face_count == 250

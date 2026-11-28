"""tests/mesh_score.py の継ぎ目と粗さの段の数え(詳細設計 §19.8、機能設計 §18.11)。"""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

import mesh_score
import tile_grid
from mesh_shapes import square

PLANE = (0, 0.5)


def _wall(x0: float, x1: float, z0: float = 0.0, z1: float = 1.0, cells: int = 20) -> dict[str, Any]:
    """y = 0 の壁の面(x ∈ [x0, x1]・z ∈ [z0, z1])。"""
    xs = np.linspace(x0, x1, cells + 1)
    zs = np.linspace(z0, z1, cells + 1)
    xx, zz = np.meshgrid(xs, zs, indexing="ij")
    verts = np.stack([xx.reshape(-1), np.zeros(xx.size), zz.reshape(-1)], axis=1)
    faces = []
    n = cells + 1
    for i in range(cells):
        for j in range(cells):
            p = i * n + j
            faces += [[p, p + n, p + n + 1], [p, p + n + 1, p + 1]]
    return {"vertices": verts, "faces": np.asarray(faces)}


def _keep_faces(mesh: dict[str, Any], keep: np.ndarray) -> dict[str, Any]:
    return {"vertices": mesh["vertices"], "faces": mesh["faces"][keep]}


def test_ut_2572_seam_gap() -> None:
    """UT-2572 seam_gap は共有の面の上の境界の辺の隙間の両向きの最大を求め、reach より遠い点を除いて数える。"""
    left = _wall(-0.5, 0.5)
    shrunk = _wall(0.5, 1.5, 0.0, 0.997)  # a: 縁を z 方向へ 3 mm 縮める
    out = mesh_score.seam_gap(left, shrunk, PLANE)
    assert abs(out["gap"] - 0.003) <= 1e-4 and out["excluded"] == 0
    right = _wall(0.5, 1.5, cells=50)  # b: 縁の z ∈ [0.4, 0.6] を取り去る(x = 0.5 に接する面を除く)
    c = right["vertices"][right["faces"]].mean(axis=1)
    notch = (c[:, 0] < 0.52) & (c[:, 2] > 0.4) & (c[:, 2] < 0.6)
    out = mesh_score.seam_gap(left, _keep_faces(right, ~notch), PLANE)
    pa = left["vertices"][(np.abs(left["vertices"][:, 0] - 0.5) < 1e-9)]
    assert len(pa) == 21
    samples = mesh_score._sample(*mesh_score.plane_edges(left, 0, 0.5), 0.001)
    far = (samples[:, 2] > 0.4 + 0.05 + 1e-9) & (samples[:, 2] < 0.6 - 0.05 - 1e-9)
    assert out["excluded"] == int(far.sum()) > 0  # 取り去った区間のうち、残りの縁から reach より遠い点
    assert 0.049 <= out["gap"] <= 0.05  # 除かない点の最大(残りの縁の端までの距離)
    assert mesh_score.seam_gap(left, _wall(0.5, 1.5), PLANE)["gap"] == pytest.approx(0.0, abs=1e-12)  # c


def test_ut_2573_overlap_outside_ratio() -> None:
    """UT-2573 seam_overlap・tile_outside_vertices・lod_ratio・lod_color_error。"""
    a = {"vertices": np.array([[0.5, 0.0, 0.0], [0.5, 0.2, 0.0], [0.5, 0.0, 0.2]]), "faces": np.array([[0, 1, 2]])}
    b = {"vertices": np.array([[0.5, 0.0, 0.0], [0.5, 0.2, 0.0], [0.5, 0.2, 0.2]]), "faces": np.array([[0, 1, 2]])}
    assert mesh_score.triangle_overlap(np.array([[0, 0], [0.2, 0], [0, 0.2]]), np.array([[0, 0], [0.2, 0], [0.2, 0.2]])) \
        == pytest.approx(0.01)
    assert mesh_score.seam_overlap({"A1": a, "B1": b}, [("A1", "B1", 0, 0.5)]) == 1  # a: 0.01 m² 重なる
    c = {"vertices": np.array([[0.5, 0.2, 0.0], [0.5, 0.0, 0.2], [0.5, 0.2, 0.2]]), "faces": np.array([[0, 1, 2]])}
    assert mesh_score.seam_overlap({"A1": a, "B1": c}, [("A1", "B1", 0, 0.5)]) == 0  # b: 辺で接するだけ
    core = tile_grid.Box((0.0, 0.0, 0.0), (1.0, 1.0, 1.0))
    mesh = {"vertices": np.array([[0.5, 0.5, 0.5], [1.00009, 0.5, 0.5], [1.0002, 0.5, 0.5], [0.5, -0.001, 0.5]]),
            "faces": np.array([[0, 1, 2], [0, 2, 3]])}
    assert mesh_score.tile_outside_vertices(mesh, core) == 2  # c
    assert mesh_score.lod_ratio({"faces": np.zeros((1000, 3))}, {"faces": np.zeros((250, 3))}) == 0.25  # d
    fine = square((0.0, 0.0, 0.0), 2, 1.0, 4)
    colors = np.arange(len(fine.vertices) * 3).reshape(-1, 3).astype(np.uint8)
    l0 = {"vertices": fine.vertices, "faces": fine.faces, "colors": colors}
    lk = {"vertices": fine.vertices[:5] + 1e-3, "colors": colors[:5]}
    assert mesh_score.lod_color_error(l0, lk) == 0
    lk["colors"] = colors[:5] + 2
    assert mesh_score.lod_color_error(l0, lk) == 2


def test_ut_w1362_seam_branches() -> None:
    """UT-W1362 mesh_score.py の継ぎ目の数えの分岐。"""
    left, right = _wall(-0.5, 0.5), _wall(0.5, 1.5)
    away = _wall(0.6, 1.5)  # 共有の面の上に境界の辺が無い
    empty = {"vertices": np.zeros((0, 3)), "faces": np.zeros((0, 3), dtype=np.int64)}
    assert mesh_score.seam_gap(empty, away, PLANE) == {"gap": 0.0, "excluded": 0, "points": 0, "edges": 0}
    one = mesh_score.seam_gap(left, away, PLANE)  # 片側だけにある
    assert one["gap"] == 0.0 and one["excluded"] == one["points"] > 0
    far = _wall(0.5, 1.5)  # 反対側の候補が cKDTree で 0 個(z をずらす)
    far["vertices"] = far["vertices"] + np.array([0.0, 0.0, 5.0])
    out = mesh_score.seam_gap(left, far, PLANE)
    assert out["gap"] == 0.0 and out["excluded"] == out["points"]
    # 4 つの芯の角の鉛直の線の上の辺: x = 0.5 と y = 0.5 の両方の面の上にある辺は、両方の面で数える
    corner_a = {"vertices": np.array([[0.5, 0.5, 0.0], [0.5, 0.5, 1.0], [0.0, 0.0, 0.5]]), "faces": np.array([[0, 1, 2]])}
    corner_b = {"vertices": np.array([[0.5, 0.5, 0.0], [0.5, 0.5, 1.0], [1.0, 1.0, 0.5]]), "faces": np.array([[0, 1, 2]])}
    for plane in ((0, 0.5), (1, 0.5)):
        out = mesh_score.seam_gap(corner_a, corner_b, plane)
        assert out["edges"] == 2 and out["gap"] == pytest.approx(0.0, abs=1e-12)
    assert mesh_score.seam_overlap({"A1": empty, "B1": right}, [("A1", "B1", 0, 0.5)]) == 0
    assert mesh_score.triangle_overlap(np.array([[0, 0], [1, 0], [0, 1]]), np.array([[5, 5], [6, 5], [5, 6]])) == 0.0
    assert mesh_score.lod_color_error({"vertices": np.zeros((3, 3)), "colors": np.zeros((3, 3))},
                                      {"vertices": np.zeros((0, 3)), "colors": np.zeros((0, 3))}) == 0


def test_ut_w1362_capping_and_ties() -> None:
    """UT-W1362 capping_faces は共有の面の上に寝た面だけを数え、面に垂直に立つ細い三角形を数えない。
    lod_color_error は単精度の丈(1e-6 m)の同点のどれかの色との差を使う。"""
    lying = {"vertices": np.array([[0.5, 0.0, 0.0], [0.5, 1.0, 0.0], [0.5, 0.0, 1.0]]), "faces": np.array([[0, 1, 2]])}
    sliver = {"vertices": np.array([[0.5, 0.0, 0.0], [0.5, 0.0, 1.0], [0.50003, 0.0, 0.5]]),
              "faces": np.array([[0, 1, 2]])}
    empty = {"vertices": np.zeros((0, 3)), "faces": np.zeros((0, 3), dtype=np.int64)}
    assert mesh_score.capping_faces(lying, 0, 0.5) == 1
    assert mesh_score.capping_faces(sliver, 0, 0.5) == 0 and len(mesh_score._on_plane_faces(sliver, 0, 0.5)) == 1
    assert mesh_score.capping_faces(empty, 0, 0.5) == 0
    fine = {"vertices": np.array([[0.0, 0.0, 0.0], [2e-7, 0.0, 0.0], [1.0, 0.0, 0.0]]),
            "colors": np.array([[10, 10, 10], [200, 200, 200], [0, 0, 0]])}
    level = {"vertices": np.array([[1.5e-7, 0.0, 0.0]]), "colors": np.array([[10, 10, 10]])}
    assert mesh_score.lod_color_error(fine, level) == 0  # 2 つ目の方が近いが、同点の 1 つ目の色と一致する
    assert mesh_score.lod_color_error(fine, level, tie=0.0) == 190

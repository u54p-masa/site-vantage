"""clip.py の切り落とし(詳細設計 §17.7.10、機能設計 §16.5.8)。"""

from __future__ import annotations

import numpy as np

from mesh_score import cut_edges
from sv_inference.mesh import stages
from sv_inference.mesh.measure import face_areas
from sv_inference.mesh.schema import BoxL, MeshArrays

BOX = BoxL((0.0, 0.0, 0.0), (1.0, 1.0, 1.0))


def _clip(vertices, faces, box=BOX):
    return stages.clip_to_box(MeshArrays(np.asarray(vertices, dtype=np.float64), np.asarray(faces)), box)


def test_ut_2150_clip_cases() -> None:
    """UT-2150 clip_to_box は箱の 6 面で三角形を切り、外を捨て、parent を返し、切り口の頂点を隣の面と共有する。"""
    out, parent = _clip([[0, 0, 0], [0.5, 0, 0], [0, 0.5, 0]], [[0, 1, 2]])  # a
    assert out.face_count == 1 and parent.tolist() == [0]
    out, parent = _clip([[2, 0, 0], [3, 0, 0], [2, 1, 0]], [[0, 1, 2]])  # b
    assert out.face_count == 0
    out, parent = _clip([[0, 0, 0], [0.5, 0.5, 0], [1.5, 0, 0]], [[0, 1, 2]])  # c: 頂点 1 つが外
    assert out.face_count == 2 and parent.tolist() == [0, 0]
    out, parent = _clip([[0, 0, 0], [1.5, 0.5, 0], [1.5, -0.5, 0]], [[0, 1, 2]])  # d: 頂点 2 つが外
    assert out.face_count == 1 and parent.tolist() == [0]
    # e: x = 1 をまたぐ辺 (1)-(2) を共有する 2 つの三角形
    out, parent = _clip([[0.5, 0, 0], [1.5, 0.5, 0], [0.5, 0.5, 0], [1.5, 0, 0]], [[0, 3, 1], [0, 1, 2]])
    on_plane = np.flatnonzero(out.vertices[:, 0] == 1.0)
    shared_edge = [v for v in on_plane if np.allclose(out.vertices[v], [1.0, 0.25, 0])]
    assert len(shared_edge) == 1
    users = [f for f in range(out.face_count) if shared_edge[0] in out.faces[f]]
    assert {int(parent[f]) for f in users} == {0, 1}
    # f: 1 つの角をまたぐ大きな三角形
    out, _ = _clip([[0.5, 0.5, 0.5], [3, 0.5, 0.5], [0.5, 3, 0.5]], [[0, 1, 2]])
    assert BOX.contains(out.vertices, 1e-4).all() and out.face_count >= 1
    centroid_on_face = np.abs(np.abs(out.vertices[out.faces].mean(axis=1)) - 1.0) < 1e-9
    assert not centroid_on_face.any()  # 切り口を閉じる面が無い


def test_ut_2151_tiny_faces() -> None:
    """UT-2151 切り落としは面積 1e-12 m² 未満の面を捨て、使われない頂点を除く。"""
    tri = np.array([[0.0, 0.0, 0.0], [1.0 + 1e-7, 0.5, 0.0], [0.0, 1.0, 0.0]])
    out, _ = _clip(tri, [[0, 1, 2]])  # a
    areas = face_areas(out.vertices, out.faces)
    assert (areas >= 1e-12).all()
    tip_width = 1.0 - 1.0 / (1.0 + 1e-7)  # x = 1 での外へ出た先の幅
    inside_area = 0.5 * (1.0 + 1e-7) - 0.5 * 1e-7 * tip_width  # 元の面積から外の先の三角形を除いた面積
    assert abs(areas.sum() - inside_area) <= 1e-9
    verts = [[0, 0, 0], [0.5, 0, 0], [0, 0.5, 0], [5, 5, 5], [6, 5, 5], [5, 6, 5]]
    out, _ = _clip(verts, [[0, 1, 2], [3, 4, 5]])  # b
    assert len(out.vertices) == 3 and (np.abs(out.vertices) < 1.0).all()


def test_ut_w1154_sign_branches() -> None:
    """UT-W1154 切り落としの s の符号の組の分岐(面の上の頂点を含む)。箱の +X の面 x = 1 だけが効く三角形で見る。"""
    def run(xs):
        verts = [[xs[0], 0.0, 0.0], [xs[1], 0.5, 0.0], [xs[2], 0.0, 0.5]]
        return _clip(verts, [[0, 1, 2]])

    assert run([0.5, 1.0, 1.0])[0].face_count == 1  # a (−, 0, 0)
    assert run([1.0, 1.0, 1.0])[0].face_count == 1  # b (0, 0, 0)
    assert run([1.5, 1.0, 1.0])[0].face_count == 0  # c (+, 0, 0)
    out, _ = run([1.5, 1.0, 0.5])  # d (+, 0, −)
    assert out.face_count == 1 and len(out.vertices) == 3
    new = [v for v in out.vertices if not any(np.allclose(v, p) for p in ([1.0, 0.5, 0.0], [0.5, 0.0, 0.5]))]
    assert len(new) == 1 and new[0][0] == 1.0
    assert run([1.5, 1.5, 1.0])[0].face_count == 0  # e (+, +, 0)


def test_clip_cut_edges_on_box() -> None:
    """切り口の辺は箱の面の上にあり、mesh_score.cut_edges が箱の面の上の辺として数える。"""
    out, _ = _clip([[0.5, 0, 0], [1.5, 0.5, 0], [0.5, 0.5, 0], [1.5, 0, 0]], [[0, 3, 1], [0, 1, 2]])
    edges = cut_edges({"vertices": out.vertices, "faces": out.faces}, BOX)
    assert edges["onBox"] >= 1

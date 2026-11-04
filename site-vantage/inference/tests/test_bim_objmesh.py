"""bim/objmesh.py の塊ごとの面張り(詳細設計 §20.7.7、機能設計 §19.4.6)。点の置き方と期待値は手で決める。"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pytest

import bim_room
from sv_inference.bim import contact, naming, objmesh, objview
from sv_inference.bim import params as P
from sv_inference.mesh import stages
from sv_inference.mesh.inputs import PanoGrid
from sv_inference.mesh.schema import MeshArrays

COND = dict(bim_room.OBJECT_CONDITIONS)
FLOOR = P.FixedMember(bim_room.member_id(0), "floor", P.Slab(((0.0, 0.0), (6.0, 0.0), (6.0, 6.0), (0.0, 6.0)), 0.0, 0.2),
                      False)
COLORS = {"top": [200, 40, 40], "+x": [40, 200, 40], "-x": [40, 40, 200], "+y": [200, 200, 40], "-y": [200, 40, 200]}
PANOS = np.array([[3.5, 3.0, 1.5], [0.5, 0.5, 1.5]])


def floor_box(size: tuple[float, float, float], spacing: float, noise: float = 0.0
              ) -> tuple[np.ndarray, np.ndarray, contact.Supplement, P.ObjBox, list[PanoGrid]]:
    """床の上の箱(中心 (2, 2))の床に接しない 5 面の点(床から τ の帯を除く)・補う点・外接箱・奥行きの格子。"""
    pts, cols = bim_room.box_points((2.0, 2.0, size[2] / 2), size, spacing, colors=COLORS)
    if noise:
        pts = pts + np.random.default_rng(0).normal(0.0, noise, pts.shape)
    keep = pts[:, 2] > COND["explainWall"]
    pts, cols = pts[keep], cols[keep]
    sup = contact.supplement(pts, contact.faces_of([FLOOR], PANOS, np.zeros(3)), COND)
    both = np.vstack([pts, sup.points])
    box = naming.min_area_box(both[:, :2], both[:, 2])
    floor_pts, _, _ = bim_room.floor_scene([((2.0, 2.0, 0.0), size)], spacing=0.02)
    env = np.vstack([pts, floor_pts])
    grids = []
    for k, pos in enumerate(PANOS):
        d, c = objview.depth_grid(env, pos, 20.0, COND["depthNear"])
        grids.append(PanoGrid(k, pos, 0.0, d, c, "cloud"))
    return pts, cols, sup, box, grids


def test_ut_2739_floor_box() -> None:
    """UT-2739 床の上の箱の面張りは閉じた形で、底の面に補完で足した面の印が付き、頂点が外接箱の中心からの相対。"""
    pts, cols, sup, box, grids = floor_box((0.4, 0.4, 0.4), 0.01)
    out = objmesh.build(pts, cols, sup.points, sup.normals, box, grids, COND, 0)
    assert 1 <= len(out.faces) <= 3000 and out.depth == 9 and out.rep_points > 0
    centroids = out.vertices[out.faces].mean(axis=1)
    bottom = -box.size[2] / 2
    low = centroids[:, 2] <= bottom + 0.01
    assert low.sum() > 0 and ((out.flags[low] & 2) > 0).mean() >= 0.9
    top = centroids[:, 2] >= box.size[2] / 2 - 0.01
    assert top.sum() > 0 and not ((out.flags[top] & 2) > 0).any()
    assert abs(out.vertices[:, 2].min() - (-0.2)) <= 0.01
    palette = {tuple(c) for c in COLORS.values()}
    assert {tuple(int(x) for x in c) for c in out.colors} <= palette
    assert out.vertices.dtype == np.float32 and out.distances.dtype == np.float32


def test_ut_2740_colors_and_filled() -> None:
    """UT-2740 頂点の色は代表の点(補う点を除く)の最も近いもの、補完で足した面は 3 頂点の最も近い点がすべて補う点の面。"""
    reps = np.array([[0.0, 0.0, 1.0], [1.0, 0.0, 1.0], [5.0, 5.0, 5.0]])
    rep_colors = np.array([[10, 0, 0], [0, 20, 0], [0, 0, 30]], np.uint8)
    supp = np.array([[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [3.0, 3.0, 0.0]])
    vertices = np.array([[0.0, 0.0, 0.05], [1.0, 0.0, 0.05], [0.0, 1.0, 0.05],  # 面 A: どれも補う点が最も近い
                         [3.0, 3.0, 0.05], [3.1, 3.0, 0.05], [5.0, 5.0, 4.9]])  # 面 B: 1 頂点だけ代表の点
    mesh = MeshArrays(vertices, np.array([[0, 1, 2], [3, 4, 5]]))
    colors, marks, distances = objmesh.finish(mesh, np.zeros(2, np.uint8), reps, rep_colors, supp, 10.0)
    assert marks.tolist() == [2, 0]
    assert colors[:3].tolist() == [[10, 0, 0], [0, 20, 0], [10, 0, 0]]
    assert distances.dtype == np.float32
    _, marks, _ = objmesh.finish(mesh, np.array([4, 1], np.uint8), reps, rep_colors, np.zeros((0, 3)), 10.0)
    assert marks.tolist() == [4, 0]  # 塞いだ疑いだけを受け、補う点が無ければビット 1 を付けない


def wavy(nx: int, ny: int) -> MeshArrays:
    """nx × ny の格子の波打つ面(面の数 2 × nx × ny)。"""
    x, y = np.meshgrid(np.linspace(-1, 1, nx + 1), np.linspace(-1, 1, ny + 1), indexing="ij")
    z = 0.1 * np.sin(3 * x) * np.cos(2 * y)
    v = np.stack([x.ravel(), y.ravel(), z.ravel()], axis=1)
    k = np.arange((nx + 1) * (ny + 1)).reshape(nx + 1, ny + 1)
    a, b, c, d = k[:-1, :-1].ravel(), k[1:, :-1].ravel(), k[1:, 1:].ravel(), k[:-1, 1:].ravel()
    return MeshArrays(v, np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)]))


def test_ut_2741_simplify() -> None:
    """UT-2741 面が 3,000 を超えれば 3,000 以下へ簡略化し、塞いだ疑いの印を最も近い元の面から写す。"""
    a = wavy(30, 50)
    assert a.face_count == 3000
    same, marks, simplified = objmesh.simplify(a, np.zeros(3000, np.uint8), 3000)
    assert same is a and not simplified and len(marks) == 3000
    b = wavy(40, 100)
    assert b.face_count == 8000
    centroids = b.vertices[b.faces].mean(axis=1)
    flags = np.where(centroids[:, 0] > 0, 4, 1).astype(np.uint8)
    out, marks, simplified = objmesh.simplify(b, flags, 3000)
    assert simplified and 0 < out.face_count <= 3000 and len(marks) == out.face_count
    new_centroids = out.vertices[out.faces].mean(axis=1)
    assert ((marks & 4) > 0).any() and (new_centroids[(marks & 4) > 0, 0] > 0).all()
    assert set(np.unique(marks).tolist()) <= {0, 4}


def test_ut_2742_clip_and_depth(monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2742 切り落としは広げた箱の 6 面で行い、元の面の番号で印を運び、深さは広げた箱の長い辺で決める。"""
    seen: dict[str, Any] = {}
    real_membrane, real_clip, real_simplify = stages.remove_membranes, stages.clip_to_box, objmesh.simplify

    def membrane(*a: Any, **k: Any) -> Any:
        out = real_membrane(*a, **k)
        seen["marks"] = out[1].copy()
        return out

    def clip(mesh: MeshArrays, box: Any) -> Any:
        out = real_clip(mesh, box)
        seen["parent"], seen["extent"] = out[1], box
        return out

    def simplify(mesh: MeshArrays, flags: np.ndarray, max_faces: int) -> Any:
        seen["clipped"] = (mesh.vertices.copy(), np.asarray(flags).copy())
        return real_simplify(mesh, flags, max_faces)

    monkeypatch.setattr(stages, "remove_membranes", membrane)
    monkeypatch.setattr(stages, "clip_to_box", clip)
    monkeypatch.setattr(objmesh, "simplify", simplify)
    pts, cols, sup, box, grids = floor_box((1.0, 0.6, 0.8), 0.01, noise=0.01)  # a
    objmesh.build(pts, cols, sup.points, sup.normals, box, grids, COND, 0)
    half = np.array(box.size) / 2 + COND["boxMargin"]
    assert seen["extent"].half == pytest.approx(tuple(half))
    vertices, flags = seen["clipped"]
    assert (np.abs(vertices) <= half + 1e-9).all()
    assert np.array_equal(flags, seen["marks"][seen["parent"]])
    for size in (0.3, 2.0):  # b 広げた箱の長い辺 0.5 m と 2.2 m
        pts, cols, sup, box, _ = floor_box((size, size, size), 0.02)
        out = objmesh.build(pts, cols, sup.points, sup.normals, box, None, COND, 0)
        longest = size + 2 * COND["boxMargin"]
        assert longest == pytest.approx(max(box.size) + 2 * COND["boxMargin"], abs=0.01)
        assert out.depth == min(12, max(9, math.ceil(math.log2(1.1 * (max(box.size) + 0.2) / 0.02))))


def test_ut_2743_normals() -> None:
    """UT-2743 法線は補う点を除いて推定し、どのパノラマにも写らない点は塊の重心から離れる向きにする。"""
    rng = np.random.default_rng(0)
    n = 12000
    d = rng.normal(size=(n, 3))
    sphere = d / np.linalg.norm(d, axis=1, keepdims=True) * 0.3
    box = naming.min_area_box(sphere[:, :2], sphere[:, 2])
    extent = objmesh.expanded(box, COND["boxMargin"])
    local = objmesh.to_local(sphere, box)
    reps, _ = objmesh.downsample(local, np.zeros((n, 3), np.uint8), extent, COND["repVoxel"])
    gx, gy = np.meshgrid(np.arange(-0.1, 0.11, 0.02), np.arange(-0.1, 0.11, 0.02))
    supp = np.stack([gx.ravel(), gy.ravel(), np.full(gx.size, -0.29)], axis=1)
    points = np.vstack([reps, supp])
    flags = np.zeros(len(points), bool)
    flags[len(reps):] = True
    fixed = np.zeros_like(points)
    fixed[len(reps):] = [0.0, 0.0, -1.0]
    normals = objmesh.orient(points, flags, fixed, [], COND["repVoxel"], reps.mean(axis=0))
    outward = np.einsum("ij,ij->i", normals[:len(reps)], reps - reps.mean(axis=0))
    assert (outward > 0).all()
    assert np.array_equal(normals[len(reps):], fixed[len(reps):])
    lo = np.asarray(extent.center) - np.asarray(extent.half)
    rep_cells = {tuple(c) for c in np.floor((reps - lo) / COND["repVoxel"]).astype(int)}
    near = local[np.abs(local[:, 2] + 0.29) < 0.01]
    shared = {tuple(c) for c in np.floor((near - lo) / COND["repVoxel"]).astype(int)}
    assert shared and shared <= rep_cells  # 補う点のあるボクセルにも代表の点が残る
    empty_reps, empty_cols = objmesh.downsample(np.zeros((0, 3)), np.zeros((0, 3), np.uint8), extent, 0.02)
    assert empty_reps.shape == (0, 3) and empty_cols.shape == (0, 3)

"""poisson.py の深さ・面張り・密度による削除(詳細設計 §17.7.7、機能設計 §16.5.4)。"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from mesh_shapes import square
from sv_inference.mesh import stages
from sv_inference.mesh.schema import BoxL

VECTORS = Path(__file__).parent / "vectors" / "mesh-depth.json"


def test_ut_2137_depth_vectors() -> None:
    """UT-2137 depth_for は mesh-depth.json の全例で TS の autoDepth と同じ値。"""
    for case in json.loads(VECTORS.read_text(encoding="utf-8"))["cases"]:
        half = case["longest"] / 2
        extent = BoxL((0.0, 0.0, 0.0), (half, half / 2, half / 3))
        assert stages.depth_for(extent, case["voxel"]) == case["depth"], case


def _sphere(step: float = 0.02) -> np.ndarray:
    n = int(4 * np.pi / step**2)
    k = np.arange(n) + 0.5
    phi = np.arccos(1 - 2 * k / n)
    theta = np.pi * (1 + 5**0.5) * k
    return np.column_stack([np.cos(theta) * np.sin(phi), np.sin(theta) * np.sin(phi), np.cos(phi)])


def test_ut_2138_poisson_sphere() -> None:
    """UT-2138 poisson は向けた法線の閉じた形から面を張り、頂点ごとの密度を返す。"""
    pts = _sphere()
    mesh, densities = stages.poisson(pts, pts.copy(), 9, 1)
    assert len(densities) == len(mesh.vertices) > 0
    assert abs(float(np.median(np.linalg.norm(mesh.vertices, axis=1))) - 1.0) <= 0.01
    assert mesh.vertices.dtype == np.float64 and mesh.faces.dtype == np.int32


def _grid_mesh() -> tuple:
    mesh = square((0.0, 0.0, 0.0), 2, 1.0, 13)  # 14 × 14 = 196 頂点
    extra = np.array([[1.1, 1.1, 0.0], [1.2, 1.1, 0.0], [1.1, 1.2, 0.0], [1.2, 1.2, 0.0]])
    verts = np.concatenate([mesh.vertices, extra])  # 200 頂点
    faces = np.concatenate([mesh.faces, [[196, 197, 199], [196, 199, 198]]])
    from sv_inference.mesh.schema import MeshArrays

    rng = np.random.default_rng(0)
    densities = rng.permutation(200).astype(np.float64)
    return MeshArrays(verts, faces), densities


def test_ut_2139_trim_density() -> None:
    """UT-2139 trim_density は q × 頂点の数(床)番目の密度を閾値にし、それより小さい頂点とその面を削る(AC-432)。"""
    mesh, dens = _grid_mesh()
    same, removed = stages.trim_density(mesh, dens, 0.0)  # a
    assert removed == 0 and same.face_count == mesh.face_count
    out, removed = stages.trim_density(mesh, dens, 1.0)  # b
    low = np.flatnonzero(dens < 2)
    assert len(low) == 2
    expected_faces = ~np.isin(mesh.faces, low).any(axis=1)
    assert out.face_count == int(expected_faces.sum()) and removed == mesh.face_count - out.face_count
    kept = {tuple(np.round(v, 9)) for v in out.vertices}
    assert not any(tuple(np.round(mesh.vertices[i], 9)) in kept for i in low)
    previous_count, previous_removed = mesh.face_count, set()  # c
    for step in range(21):
        q = step * 0.5
        out, _ = stages.trim_density(mesh, dens, q)
        remaining = {tuple(np.round(v, 9)) for v in out.vertices}
        removed_set = {tuple(np.round(v, 9)) for v in mesh.vertices} - remaining
        assert out.face_count <= previous_count
        assert previous_removed <= removed_set
        previous_count, previous_removed = out.face_count, removed_set

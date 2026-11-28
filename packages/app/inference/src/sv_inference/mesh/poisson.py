"""面張りと密度による削除(詳細設計 §17.7.7、機能設計 §16.5.4)。"""

from __future__ import annotations

import math

import numpy as np

from .schema import DEPTH_MAX, DEPTH_MIN, BoxL, MeshArrays

SCALE = 1.1
THREADS = 1  # 複数のスレッドでは Open3D 0.19 の Poisson 法が同じ入力で同じ面を返さない(§17.7.7)


def depth_for(extent: BoxL, v: float) -> int:
    """⌈log₂(1.1 × 範囲の最も長い辺 ÷ v)⌉ を 9〜12 に収めた値(`shared/mesh-box.ts` の `autoDepth` の対)。"""
    longest = 2 * max(extent.half)
    return int(min(DEPTH_MAX, max(DEPTH_MIN, math.ceil(math.log2(SCALE * longest / v)))))


def poisson(points: np.ndarray, normals: np.ndarray, depth: int) -> tuple[MeshArrays, np.ndarray]:
    """Open3D の Poisson 法(scale 1.1・linear_fit 偽・1 スレッド)。メッシュと頂点ごとの密度を返す。"""
    import open3d as o3d

    cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(np.asarray(points, dtype=np.float64)))
    cloud.normals = o3d.utility.Vector3dVector(np.asarray(normals, dtype=np.float64))
    mesh, densities = o3d.geometry.TriangleMesh.create_from_point_cloud_poisson(
        cloud, depth=depth, scale=SCALE, linear_fit=False, n_threads=THREADS)
    return MeshArrays(np.asarray(mesh.vertices), np.asarray(mesh.triangles)), np.asarray(densities, dtype=np.float64)


def compact(mesh: MeshArrays, keep_faces: np.ndarray) -> tuple[MeshArrays, np.ndarray]:
    """面を残し、使われない頂点を除く。返すのは新しいメッシュと、新しい頂点ごとの元の頂点の番号。"""
    faces = mesh.faces[keep_faces]
    used = np.zeros(len(mesh.vertices), dtype=bool)
    used[faces.reshape(-1)] = True
    remap = np.cumsum(used) - 1
    kept = np.flatnonzero(used)
    colors = None if mesh.colors is None else mesh.colors[kept]
    return MeshArrays(mesh.vertices[kept], remap[faces], colors), kept


def trim_density(mesh: MeshArrays, densities: np.ndarray, percent: float) -> tuple[MeshArrays, int]:
    """密度を昇順に並べた q × 頂点の数(床)番目の値を閾値にし、それより小さい頂点とそれを持つ面を削る。"""
    n = len(mesh.vertices)
    if percent == 0 or n == 0:
        return mesh, 0
    k = math.floor(percent * n / 100)
    threshold = np.sort(np.asarray(densities))[min(k, n - 1)]
    low = np.asarray(densities) < threshold
    keep = ~low[mesh.faces].any(axis=1)
    trimmed, _ = compact(mesh, keep)
    return trimmed, int(mesh.face_count - trimmed.face_count)

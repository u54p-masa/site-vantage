"""段の関数の試験の小さな形(平面・閉じた箱・膜)と、形から作るパノラマの格子(詳細設計 §17.11)。

格子は形のメッシュへ画素の方向の光線を当てた奥行き(出どころ `tile`)で作る。yaw は 0(L とサイトの軸が同じ)。
"""

from __future__ import annotations

import numpy as np

from sv_inference.mesh.grid import pixel_direction
from sv_inference.mesh.inputs import PanoGrid
from sv_inference.mesh.schema import MeshArrays

W, H = 2048, 1024


def square(center: tuple[float, float, float], axis: int, half: float, cells: int) -> MeshArrays:
    """軸 axis に垂直な正方形(1 辺 2 × half、cells × cells の格子を 2 つずつの三角形)。"""
    a, b = [k for k in range(3) if k != axis]
    ticks = np.linspace(-half, half, cells + 1)
    uu, vv = np.meshgrid(ticks, ticks, indexing="ij")
    verts = np.zeros((uu.size, 3))
    verts[:, axis] = center[axis]
    verts[:, a] = center[a] + uu.reshape(-1)
    verts[:, b] = center[b] + vv.reshape(-1)
    faces = []
    n = cells + 1
    for i in range(cells):
        for j in range(cells):
            p = i * n + j
            faces += [[p, p + n, p + n + 1], [p, p + n + 1, p + 1]]
    return MeshArrays(verts, np.asarray(faces))


def merge(*meshes: MeshArrays) -> MeshArrays:
    verts, faces, base = [], [], 0
    for m in meshes:
        verts.append(m.vertices)
        faces.append(m.faces + base)
        base += len(m.vertices)
    return MeshArrays(np.concatenate(verts), np.concatenate(faces))


def directions(width: int = W, height: int = H) -> np.ndarray:
    i, j = np.meshgrid(np.arange(height), np.arange(width), indexing="ij")
    return pixel_direction(i, j, width, height)


def raycast_depth(mesh: MeshArrays, position: tuple[float, float, float], width: int = W,
                  height: int = H) -> np.ndarray:
    import open3d as o3d

    scene = o3d.t.geometry.RaycastingScene()
    scene.add_triangles(o3d.core.Tensor(mesh.vertices.astype(np.float32)),
                        o3d.core.Tensor(mesh.faces.astype(np.uint32)))
    d = directions(width, height).reshape(-1, 3)
    rays = np.concatenate([np.tile(np.asarray(position, dtype=np.float64), (len(d), 1)), d], axis=1)
    t = scene.cast_rays(o3d.core.Tensor(rays.astype(np.float32)))["t_hit"].numpy()
    return np.where(np.isfinite(t), t, 0).astype(np.float32).reshape(height, width)


def grid_of(index: int, position: tuple[float, float, float], depth: np.ndarray, *, source: str = "tile",
            count: np.ndarray | None = None, mask: np.ndarray | None = None, estimate: np.ndarray | None = None,
            rgb: np.ndarray | None = None) -> PanoGrid:
    if count is None:
        count = np.where(depth > 0, 3, 0).astype(np.uint8)
    return PanoGrid(index, np.asarray(position, dtype=np.float64), 0.0, depth.astype(np.float32), count, source,
                    mask, estimate, rgb)


def centroids(mesh: MeshArrays) -> np.ndarray:
    return mesh.vertices[mesh.faces].mean(axis=1)

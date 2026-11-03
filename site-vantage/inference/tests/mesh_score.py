"""面張りの出来を数える関数(詳細設計 §17.8)。合否の判定の値は試験の側に置き、ここには持たない。

`membrane_ratio`・`distance_median` は確かめ(配布物)と同じ `sv_inference.mesh.measure` の関数を使う。
"""

from __future__ import annotations

from typing import Any

import numpy as np

from sv_inference.mesh import measure
from sv_inference.mesh.grid import pixel_direction

BOX_MARGIN = 1e-4  # 各辺の半分 + 0.1 mm
EDGE_ON_FACE = 1e-4


def membrane_ratio(mesh: Any, rect: dict[str, Any]) -> float:
    return measure.membrane_ratio(mesh["vertices"], mesh["faces"], rect)


def distance_median(points: np.ndarray, mesh: Any) -> float:
    return measure.distance_median(points, mesh["vertices"], mesh["faces"])


def _normals(vertices: np.ndarray, faces: np.ndarray) -> np.ndarray:
    p = vertices[faces]
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-300)


def backface_ratio(mesh: Any, panos: np.ndarray, width: int = 1024, height: int = 512) -> float:
    """どれかのパノラマから最初に当たる面のうち、最も近い見えたパノラマへの向きと法線の内積が負の面の割合。"""
    import open3d as o3d

    vertices = np.asarray(mesh["vertices"], dtype=np.float64)
    faces = np.asarray(mesh["faces"], dtype=np.int64)
    if not len(faces):
        return 0.0
    scene = o3d.t.geometry.RaycastingScene()
    scene.add_triangles(o3d.core.Tensor(vertices.astype(np.float32)), o3d.core.Tensor(faces.astype(np.uint32)))
    i, j = np.meshgrid(np.arange(height), np.arange(width), indexing="ij")
    directions = pixel_direction(i, j, width, height).reshape(-1, 3)
    best = np.full(len(faces), np.inf)
    owner = np.full(len(faces), -1)
    for k, pano in enumerate(np.asarray(panos, dtype=np.float64)):
        rays = np.concatenate([np.tile(pano, (len(directions), 1)), directions], axis=1).astype(np.float32)
        hit = scene.cast_rays(o3d.core.Tensor(rays))
        prim = hit["primitive_ids"].numpy().astype(np.int64)
        ok = np.isfinite(hit["t_hit"].numpy())
        seen = np.unique(prim[ok])
        dist = np.linalg.norm(vertices[faces[seen]].mean(axis=1) - pano, axis=1)
        closer = dist < best[seen]
        best[seen[closer]] = dist[closer]
        owner[seen[closer]] = k
    hit_faces = np.flatnonzero(owner >= 0)
    if not len(hit_faces):
        return 0.0
    centroids = vertices[faces[hit_faces]].mean(axis=1)
    toward = np.asarray(panos)[owner[hit_faces]] - centroids
    dots = np.einsum("ij,ij->i", _normals(vertices, faces[hit_faces]), toward)
    return float((dots < 0).sum() / len(hit_faces))


def outside_vertices(mesh: Any, box: Any) -> int:
    """箱の外(各辺の半分 + 0.1 mm)の頂点の数。"""
    vertices = np.asarray(mesh["vertices"], dtype=np.float64)
    return int((~box.contains(vertices, BOX_MARGIN)).sum())


def cut_edges(mesh: Any, box: Any) -> dict[str, Any]:
    """境界の辺(1 つの面だけが持つ辺)を、両端が同じ箱の面の上(0.1 mm 以内)にある辺と他に分ける。"""
    vertices = np.asarray(mesh["vertices"], dtype=np.float64)
    faces = np.asarray(mesh["faces"], dtype=np.int64)
    edges = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    edges = np.sort(edges, axis=1)
    uniq, counts = np.unique(edges, axis=0, return_counts=True)
    boundary = uniq[counts == 1]
    c, h = np.asarray(box.center), np.asarray(box.half)
    a, b = vertices[boundary[:, 0]] - c, vertices[boundary[:, 1]] - c
    on_box = np.zeros(len(boundary), dtype=bool)
    for axis in range(3):
        for sign in (1, -1):
            on_box |= (np.abs(a[:, axis] - sign * h[axis]) <= EDGE_ON_FACE) & \
                (np.abs(b[:, axis] - sign * h[axis]) <= EDGE_ON_FACE)
    mid = (vertices[boundary[:, 0]] + vertices[boundary[:, 1]]) / 2
    return {"onBox": int(on_box.sum()), "other": int((~on_box).sum()), "otherMidpoints": mid[~on_box]}


def filled_distance(points: np.ndarray, plane: dict[str, Any]) -> float:
    """補った点から正解の壁の面(`{axis, value}`)までの距離の中央値。"""
    pts = np.asarray(points, dtype=np.float64)
    if not len(pts):
        return float("inf")
    return float(np.median(np.abs(pts[:, int(plane["axis"])] - plane["value"])))

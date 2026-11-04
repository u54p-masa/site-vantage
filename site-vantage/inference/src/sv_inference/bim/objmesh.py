"""塊ごとの面張り(詳細設計 §20.7.7、機能設計 §19.4.6)。孫(objworker.py)の中で動く。

メッシュ化の段の関数(`mesh/stages.py`)を入れ替えの値で呼ぶ。座標は外接箱の局所(中心を原点に −yaw 回した軸)で
扱い、広げた箱(各辺 `boxMargin`)を軸にそろった `BoxL` として切り落としに使う。返す頂点は外接箱の中心からの
相対でサイトの軸へ戻した値(GLB の約束。§20.2.3)。

順: 代表の点(`repVoxel` のボクセルの点の平均。色はボクセルの最初の点の色)→ 法線の推定(補う点を入れない)と向け
(選んだパノラマ。どれにも写らない点は代表の点の重心から離れる向き)→ Poisson 法と密度による削除 → 膜の削除
(広げた箱へ向かう画素だけ光線を出す)→ 切り落とし → 簡略化(面が `maxFaces` を超えるとき)→ 色・距離の印・
補完で足した面の印。近さの探索は SciPy の `cKDTree` を代表の点と、代表と補う点の和の 2 本で持つ。
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..mesh import stages
from ..mesh.grid import local_direction, rotate_z
from ..mesh.inputs import PanoGrid
from ..mesh.schema import BoxL, MeshArrays
from .params import ObjBox

MEMBRANE_ROUNDS = 3  # メッシュ化と同じ(mesh/build.py)
MARK_FAR, MARK_FILLED, MARK_SUSPECT = 1, 2, 4


@dataclass
class MeshOut:
    vertices: np.ndarray  # (n, 3) float32、外接箱の中心からの相対(サイトの軸)
    colors: np.ndarray  # (n, 3) u8
    faces: np.ndarray  # (m, 3) int64
    flags: np.ndarray  # (m,) u8
    distances: np.ndarray  # (m,) float32
    depth: int
    simplified: bool
    membrane_removed: int
    rep_points: int


def to_local(points: np.ndarray, box: ObjBox) -> np.ndarray:
    return rotate_z(np.asarray(points, dtype=np.float64).reshape(-1, 3) - np.asarray(box.center), -box.yaw)


def expanded(box: ObjBox, margin: float) -> BoxL:
    half = tuple(s / 2 + margin for s in box.size)
    return BoxL((0.0, 0.0, 0.0), half)  # type: ignore[arg-type]


def downsample(local: np.ndarray, colors: np.ndarray, extent: BoxL, v: float) -> tuple[np.ndarray, np.ndarray]:
    """局所の座標のボクセル(広げた箱の角から v の格子)の代表の点(点の平均)と色(ボクセルの最初の点の色)。"""
    pts = np.asarray(local, dtype=np.float64).reshape(-1, 3)
    if not len(pts):
        return np.zeros((0, 3)), np.zeros((0, 3), dtype=np.uint8)
    lo = np.asarray(extent.center) - np.asarray(extent.half)
    keys = np.floor((pts - lo) / v).astype(np.int64)
    _, first, inverse = np.unique(keys, axis=0, return_index=True, return_inverse=True)
    inverse = inverse.reshape(-1)
    count = np.bincount(inverse)
    reps = np.stack([np.bincount(inverse, weights=pts[:, k]) for k in range(3)], axis=1) / count[:, None]
    return reps, np.asarray(colors, dtype=np.uint8).reshape(-1, 3)[first]


def orient(points: np.ndarray, flags: np.ndarray, fixed_normals: np.ndarray, grids: list[PanoGrid], v: float,
           centroid: np.ndarray) -> np.ndarray:
    """法線の推定(flags の点は入れず受けた法線のまま)と向け(写らない点は centroid から離れる向き)。"""
    fixed = (flags, fixed_normals)
    normals = stages.estimate_normals(points, v, fixed)
    normals, _ = stages.orient_normals(points, normals, grids, fixed=fixed, fallback=tuple(centroid))
    return normals


def ray_masks(grids: list[PanoGrid], extent: BoxL) -> list[np.ndarray]:
    """格子ごとの、広げた箱へ向かう画素の真偽(画素の中心の方向の光線と箱の交わり)。"""
    out = []
    lo = np.asarray(extent.center) - np.asarray(extent.half)
    hi = np.asarray(extent.center) + np.asarray(extent.half)
    for g in grids:
        h, w = g.shape
        i, j = np.meshgrid(np.arange(h), np.arange(w), indexing="ij")
        d = local_direction(i.ravel(), j.ravel(), w, h, g.yaw)
        with np.errstate(divide="ignore", invalid="ignore"):
            t1 = (lo - g.position) / d
            t2 = (hi - g.position) / d
        inside = (g.position >= lo) & (g.position <= hi)
        tmin = np.where(d == 0, np.where(inside, -np.inf, np.inf), np.minimum(t1, t2))
        tmax = np.where(d == 0, np.where(inside, np.inf, -np.inf), np.maximum(t1, t2))
        enter, leave = tmin.max(axis=1), tmax.min(axis=1)
        out.append(((enter <= leave) & (leave >= 0)).reshape(h, w))
    return out


def simplify(mesh: MeshArrays, flags: np.ndarray, max_faces: int) -> tuple[MeshArrays, np.ndarray, bool]:
    """面が max_faces を超えれば二次誤差の簡略化で max_faces 以下にする。塞いだ疑いの印は、簡略化した面の重心から
    最も近い元の面の重心の面から写す(他の印は後で決め直すので持たない)。"""
    import open3d as o3d
    from scipy.spatial import cKDTree

    if mesh.face_count <= max_faces:
        return mesh, np.asarray(flags, dtype=np.uint8), False
    src = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(mesh.vertices),
                                    o3d.utility.Vector3iVector(mesh.faces.astype(np.int32)))
    target = max_faces
    while True:
        out = src.simplify_quadric_decimation(target_number_of_triangles=target)
        out.remove_unreferenced_vertices()
        result = MeshArrays(np.asarray(out.vertices), np.asarray(out.triangles))
        if result.face_count <= max_faces or target <= 1:
            break
        target = max(1, target - (result.face_count - max_faces) - 1)
    old = mesh.vertices[mesh.faces].mean(axis=1)
    new = result.vertices[result.faces].mean(axis=1) if result.face_count else np.zeros((0, 3))
    copied = np.zeros(result.face_count, dtype=np.uint8)
    if result.face_count and len(old):
        _, nearest = cKDTree(old).query(new)
        copied = (np.asarray(flags, dtype=np.uint8)[nearest] & MARK_SUSPECT).astype(np.uint8)
    return result, copied, True


def finish(mesh: MeshArrays, flags: np.ndarray, reps: np.ndarray, rep_colors: np.ndarray, supp: np.ndarray,
           threshold: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """頂点の色(代表の点の最も近いもの)・距離(面の重心から代表の点)と印。補完で足した面は、3 頂点それぞれの最も近い点
    (代表の点と補う点)がどれも補う点である面。返すのは (色, 印, 距離)。"""
    from scipy.spatial import cKDTree

    colors = stages.colorize(mesh, reps, rep_colors)
    distances, far = stages.distance_marks(mesh, reps, threshold)
    marks = (np.asarray(flags, dtype=np.uint8) & MARK_SUSPECT) | far
    supp = np.asarray(supp, dtype=np.float64).reshape(-1, 3)
    if mesh.face_count and len(supp):
        both = np.concatenate([np.asarray(reps, dtype=np.float64).reshape(-1, 3), supp])
        is_supp = np.zeros(len(both), dtype=bool)
        is_supp[len(reps):] = True
        _, nearest = cKDTree(both).query(mesh.vertices)
        filled = is_supp[nearest][mesh.faces].all(axis=1)
        marks = marks | np.where(filled, MARK_FILLED, 0).astype(np.uint8)
    return colors, marks.astype(np.uint8), distances


def build(points: np.ndarray, colors: np.ndarray, supp: np.ndarray, supp_normals: np.ndarray, box: ObjBox,
          grids: list[PanoGrid] | None, cond: dict[str, float], seed: int) -> MeshOut:
    """1 つの塊の面張り。points・supp は原点からの相対、grids は原点からの相対の位置・yaw 0 の格子(無ければ膜の削除を
    しない)。"""
    import open3d as o3d

    o3d.utility.random.seed(int(seed))
    extent = expanded(box, float(cond["boxMargin"]))
    v = float(cond["repVoxel"])
    local = to_local(points, box)
    reps, rep_colors = downsample(local, colors, extent, v)
    supp_local = to_local(supp, box)
    supp_n = rotate_z(np.asarray(supp_normals, dtype=np.float64).reshape(-1, 3), -box.yaw)
    all_points = np.concatenate([reps, supp_local])
    flags = np.zeros(len(all_points), dtype=bool)
    flags[len(reps):] = True
    fixed_n = np.zeros_like(all_points)
    fixed_n[len(reps):] = supp_n
    local_grids = [PanoGrid(g.index, to_local(g.position[None, :], box)[0], g.yaw + box.yaw, g.depth, g.count,
                            g.source) for g in (grids or [])]
    centroid = reps.mean(axis=0) if len(reps) else np.zeros(3)
    normals = orient(all_points, flags, fixed_n, local_grids, v, centroid)
    depth = stages.depth_for(extent, v)
    mesh, densities = stages.poisson(all_points, normals, depth)
    mesh, _ = stages.trim_density(mesh, densities, float(cond["densityQuantile"]) * 100)
    marks = np.zeros(mesh.face_count, dtype=np.uint8)
    removed = 0
    if local_grids:
        before = mesh.face_count
        mesh, marks, _, _ = stages.remove_membranes(mesh, marks, local_grids, ray_masks(local_grids, extent),
                                                    MEMBRANE_ROUNDS)
        removed = before - mesh.face_count
    mesh, parent = stages.clip_to_box(mesh, extent)
    marks = marks[parent] if len(parent) else np.zeros(0, dtype=np.uint8)
    mesh, marks, simplified = simplify(mesh, marks, int(cond["maxFaces"]))
    vertex_colors, marks, distances = finish(mesh, marks, reps, rep_colors, supp_local, float(cond["markDistance"]))
    vertices = rotate_z(mesh.vertices, box.yaw).astype(np.float32)
    return MeshOut(vertices, vertex_colors, mesh.faces.astype(np.int64), marks, distances.astype(np.float32), depth,
                   simplified, removed, int(len(reps)))

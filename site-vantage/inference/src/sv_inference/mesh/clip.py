"""箱での切り落とし(詳細設計 §17.7.10、機能設計 §16.5.8)。

箱の 6 つの面を 1 つずつ当てる。面からの符号付きの距離 s で、全頂点が s ≤ 0 の面は残し、s ≥ 0 で 1 つでも正の
面は捨て、他は三角形を切って 1 つか 2 つの面にする。辺の上の新しい頂点は、その座標を面の値にそろえ、
(辺の両端の番号, 箱の面)で 1 つにする(隣の面と頂点を共有し、切り口に隙間を作らない)。切り口を閉じる面は足さない。
"""

from __future__ import annotations

import numpy as np

from .poisson import compact
from .schema import BoxL, MeshArrays

AREA_MIN = 1e-12


def _clip_plane(vertices: np.ndarray, faces: np.ndarray, parent: np.ndarray, axis: int, sign: float,
                value: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    s_all = sign * (vertices[:, axis] - value)
    s = s_all[faces]
    keep = (s <= 0).all(axis=1)
    drop = (s >= 0).all(axis=1) & (s > 0).any(axis=1)
    mixed = ~keep & ~drop
    if not mixed.any():
        return vertices, faces[keep], parent[keep]
    mf = faces[mixed]
    ms = s[mixed]
    # 辺 (k, k+1) が切られるか(片側が負、片側が正)
    a = mf
    b = np.roll(mf, -1, axis=1)
    sa = ms
    sb = np.roll(ms, -1, axis=1)
    crosses = ((sa < 0) & (sb > 0)) | ((sa > 0) & (sb < 0))
    lo, hi = np.minimum(a, b), np.maximum(a, b)
    keys = lo.astype(np.int64) * (len(vertices) + 1) + hi
    cross_keys = keys[crosses]
    uniq, inverse = np.unique(cross_keys, return_inverse=True)
    lo_u = uniq // (len(vertices) + 1)
    hi_u = uniq % (len(vertices) + 1)
    s_lo, s_hi = s_all[lo_u], s_all[hi_u]
    t = s_lo / (s_lo - s_hi)
    new = vertices[lo_u] + (vertices[hi_u] - vertices[lo_u]) * t[:, None]
    new[:, axis] = value
    new_ids = np.full(keys.shape, -1, dtype=np.int64)
    new_ids[crosses] = len(vertices) + inverse.reshape(-1)
    # 多角形: 頂点 k(s ≤ 0 なら)と辺 (k, k+1) の新しい頂点(切られるなら)を順に並べる
    slots = np.empty((len(mf), 6), dtype=np.int64)
    valid = np.empty((len(mf), 6), dtype=bool)
    slots[:, 0::2] = mf
    valid[:, 0::2] = ms <= 0
    slots[:, 1::2] = new_ids
    valid[:, 1::2] = crosses
    order = np.argsort(~valid, axis=1, kind="stable")
    poly = np.take_along_axis(slots, order, axis=1)
    n = valid.sum(axis=1)
    tri = poly[:, [0, 1, 2]]
    quads = n == 4
    extra = poly[quads][:, [0, 2, 3]]
    out_faces = np.concatenate([faces[keep], tri, extra])
    mparent = parent[mixed]
    out_parent = np.concatenate([parent[keep], mparent, mparent[quads]])
    return np.concatenate([vertices, new]), out_faces, out_parent


def clip_to_box(mesh: MeshArrays, box: BoxL) -> tuple[MeshArrays, np.ndarray]:
    """切った後のメッシュと、各面の元の面の番号 parent を返す(面積 1e-12 m² 未満の面と使われない頂点を除く)。"""
    vertices = mesh.vertices.copy()
    faces = mesh.faces.astype(np.int64)
    parent = np.arange(len(faces), dtype=np.int64)
    for axis in range(3):
        c, h = box.center[axis], box.half[axis]
        for sign in (1.0, -1.0):
            vertices, faces, parent = _clip_plane(vertices, faces, parent, axis, sign, c + sign * h)
    if len(faces):
        p = vertices[faces]
        area = 0.5 * np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)
        big = area >= AREA_MIN
        faces, parent = faces[big], parent[big]
    clipped, _ = compact(MeshArrays(vertices, faces), np.ones(len(faces), dtype=bool))
    return clipped, parent

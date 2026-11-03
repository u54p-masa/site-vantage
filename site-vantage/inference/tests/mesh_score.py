"""面張りの出来を数える関数(詳細設計 §17.8・§19.8)。合否の判定の値は試験の側に置き、ここには持たない。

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


# ---- タイル化メッシュの継ぎ目と粗さの段(詳細設計 §19.8) ----

SEAM_ON_PLANE = 1e-4  # 共有の面の上(0.1 mm 以内)
OVERLAP_AREA_MIN = 1e-8


def boundary_edges(faces: np.ndarray) -> np.ndarray:
    """1 つの面だけが持つ辺(頂点の番号の組)。"""
    f = np.asarray(faces, dtype=np.int64).reshape(-1, 3)
    if not len(f):
        return np.zeros((0, 2), dtype=np.int64)
    edges = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1)
    uniq, counts = np.unique(edges, axis=0, return_counts=True)
    return uniq[counts == 1]


def plane_edges(mesh: Any, axis: int, value: float) -> tuple[np.ndarray, np.ndarray]:
    """境界の辺のうち両端が面 X[axis] = value の上にあるものの両端の座標(m, 3)×2。"""
    vertices = np.asarray(mesh["vertices"], dtype=np.float64)
    edges = mesh.get("_boundary") if isinstance(mesh, dict) else None
    if edges is None:
        edges = boundary_edges(mesh["faces"])
        if isinstance(mesh, dict):
            mesh["_boundary"] = edges  # 同じメッシュを面ごとに何度も数えるので控える
    on = np.abs(vertices[:, axis] - value) <= SEAM_ON_PLANE
    keep = on[edges].all(axis=1) if len(edges) else np.zeros(0, dtype=bool)
    edges = edges[keep]
    return vertices[edges[:, 0]], vertices[edges[:, 1]]


def _sample(a: np.ndarray, b: np.ndarray, step: float) -> np.ndarray:
    """線分ごとに step 以下の間隔の点(両端を含む)。"""
    if not len(a):
        return np.zeros((0, 3))
    per = np.maximum(1, np.ceil(np.linalg.norm(b - a, axis=1) / step).astype(np.int64)) + 1
    owners = np.repeat(np.arange(len(a)), per)
    starts = np.repeat(np.cumsum(per) - per, per)
    t = ((np.arange(len(owners)) - starts) / (per[owners] - 1))[:, None]
    return a[owners] + (b - a)[owners] * t


def _point_segment(p: np.ndarray, a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ab = b - a
    denom = np.maximum(np.einsum("ij,ij->i", ab, ab), 1e-300)
    t = np.clip(np.einsum("ij,ij->i", p - a, ab) / denom, 0.0, 1.0)
    return np.linalg.norm(p - (a + ab * t[:, None]), axis=1)


def _one_way(points: np.ndarray, a: np.ndarray, b: np.ndarray, step: float, reach: float,
             candidates: int = 8) -> tuple[float, int]:
    """points の各点から反対側の線分 (a, b) までの最も近い距離の最大と、reach より遠い(除いた)点の数。

    反対側の線分を step ごとの点にして cKDTree に載せ、近い点 candidates 個の持ち主の線分を候補にして正確な距離を
    求める(最も近い線分の上には足から step / 2 以内に点があるので、候補に入る)。
    """
    from scipy.spatial import cKDTree

    if not len(points):
        return 0.0, 0
    if not len(a):
        return 0.0, len(points)
    per = np.maximum(1, np.ceil(np.linalg.norm(b - a, axis=1) / step).astype(np.int64)) + 1
    owners = np.repeat(np.arange(len(a)), per)
    samples = _sample(a, b, step)
    k = min(candidates, len(samples))
    dist, near = cKDTree(samples).query(points, k=k, distance_upper_bound=reach + step)
    dist, near = dist.reshape(len(points), k), near.reshape(len(points), k)
    found = np.isfinite(dist)
    seg = owners[np.where(found, near, 0)]
    exact = _point_segment(np.repeat(points, k, axis=0), a[seg.reshape(-1)], b[seg.reshape(-1)]).reshape(-1, k)
    best = np.where(found, exact, np.inf).min(axis=1)
    kept = best <= reach
    return (float(best[kept].max()) if kept.any() else 0.0), int((~kept).sum())


def seam_gap(a: Any, b: Any, plane: tuple[int, float], step: float = 0.001, reach: float = 0.05) -> dict[str, Any]:
    """2 つのタイルの細かい段の、共有の面 (axis, value) の上の境界の辺どうしの隙間。

    境界の辺を step ごとの点に分け、片側の点ごとに反対側の境界の線分までの最も近い距離を求める。reach より遠い点
    (反対側に面が無い所)は除いて数え、両向きの最大を `gap`、除いた点の数を `excluded` で返す。
    """
    axis, value = plane
    ea, eb = plane_edges(a, axis, value), plane_edges(b, axis, value)
    pa, pb = _sample(*ea, step), _sample(*eb, step)
    g1, x1 = _one_way(pa, *eb, step, reach)
    g2, x2 = _one_way(pb, *ea, step, reach)
    return {"gap": max(g1, g2), "excluded": x1 + x2, "points": len(pa) + len(pb), "edges": len(ea[0]) + len(eb[0])}


def _on_plane_faces(mesh: Any, axis: int, value: float) -> np.ndarray:
    """3 頂点がすべて面の上にある面の 2 次元の三角形(m, 3, 2)。"""
    vertices = np.asarray(mesh["vertices"], dtype=np.float64)
    faces = np.asarray(mesh["faces"], dtype=np.int64).reshape(-1, 3)
    on = np.abs(vertices[:, axis] - value) <= SEAM_ON_PLANE
    keep = on[faces].all(axis=1) if len(faces) else np.zeros(0, dtype=bool)
    others = [k for k in range(3) if k != axis]
    return vertices[faces[keep]][:, :, others]


def capping_faces(mesh: Any, axis: int, value: float, aligned: float = 0.999) -> int:
    """共有の面を塞ぐ面(3 頂点がすべて面の上にあり、法線が面の軸に沿う面)の数。

    切り落としが面の 0.1 mm 以内の元の頂点と切り口の頂点で作る細い三角形は、面に垂直に立つので数えない。
    """
    vertices = np.asarray(mesh["vertices"], dtype=np.float64)
    faces = np.asarray(mesh["faces"], dtype=np.int64).reshape(-1, 3)
    on = np.abs(vertices[:, axis] - value) <= SEAM_ON_PLANE
    p = vertices[faces[on[faces].all(axis=1)]] if len(faces) else np.zeros((0, 3, 3))
    if not len(p):
        return 0
    n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    norm = np.maximum(np.linalg.norm(n, axis=1), 1e-300)
    return int((np.abs(n[:, axis]) / norm > aligned).sum())


def _clip_polygon(poly: list[np.ndarray], a: np.ndarray, b: np.ndarray) -> list[np.ndarray]:
    """多角形を有向の直線 a→b の左側で切る(Sutherland–Hodgman)。"""
    def side(p: np.ndarray) -> float:
        return float((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]))

    out: list[np.ndarray] = []
    for k, p in enumerate(poly):
        q = poly[(k + 1) % len(poly)]
        sp, sq = side(p), side(q)
        if sp >= 0:
            out.append(p)
        if (sp >= 0) != (sq >= 0):
            out.append(p + (q - p) * (sp / (sp - sq)))
    return out


def _area(poly: list[np.ndarray]) -> float:
    if len(poly) < 3:
        return 0.0
    x = np.array([p[0] for p in poly])
    y = np.array([p[1] for p in poly])
    return 0.5 * abs(float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))))


def triangle_overlap(t: np.ndarray, u: np.ndarray) -> float:
    """2 次元の三角形どうしの交わりの面積(凸の切り取り)。"""
    def ccw(tri: np.ndarray) -> np.ndarray:
        cross = (tri[1, 0] - tri[0, 0]) * (tri[2, 1] - tri[0, 1]) - (tri[1, 1] - tri[0, 1]) * (tri[2, 0] - tri[0, 0])
        return tri if cross >= 0 else tri[::-1]

    poly = list(ccw(t))
    clipper = ccw(u)
    for k in range(3):
        if not poly:
            return 0.0
        poly = _clip_polygon(poly, clipper[k], clipper[(k + 1) % 3])
    return _area(poly)


def seam_overlap(meshes: dict[str, Any], planes: list[tuple[str, str, int, float]]) -> int:
    """共有の面 (タイル a, タイル b, axis, value) ごとに、両方の面の上に載る三角形の組のうち交わりの面積が
    1e-8 m² を超える組の数。"""
    count = 0
    for name_a, name_b, axis, value in planes:
        ta = _on_plane_faces(meshes[name_a], axis, value)
        tb = _on_plane_faces(meshes[name_b], axis, value)
        if not len(ta) or not len(tb):
            continue
        lo_b, hi_b = tb.min(axis=1), tb.max(axis=1)
        for t in ta:
            lo, hi = t.min(axis=0), t.max(axis=0)
            near = np.flatnonzero(np.all(lo_b <= hi, axis=1) & np.all(hi_b >= lo, axis=1))
            count += sum(1 for k in near if triangle_overlap(t, tb[k]) > OVERLAP_AREA_MIN)
    return count


def tile_outside_vertices(mesh: Any, core: Any) -> int:
    """芯の箱(`center`・`half` を持つもの)の各辺の半分 + 0.1 mm の外の頂点の数。"""
    vertices = np.asarray(mesh["vertices"], dtype=np.float64).reshape(-1, 3)
    c, h = np.asarray(core.center), np.asarray(core.half)
    return int((np.abs(vertices - c) > h + BOX_MARGIN).any(axis=1).sum())


def lod_ratio(l0: Any, lk: Any) -> float:
    """面の数の比(段 k ÷ 細かい段)。"""
    return len(lk["faces"]) / len(l0["faces"])


def lod_color_error(l0: Any, lk: Any, tie: float = 1e-6, candidates: int = 8) -> int:
    """段 k の頂点の色と、細かい段の最も近い頂点の色の差(成分ごとの絶対値)の最大。

    結果の頂点は単精度で運ばれるので、最も近い距離から tie 以内の頂点は同点とし、そのどれかの色との差の最小を使う。
    """
    from scipy.spatial import cKDTree

    if not len(lk["vertices"]):
        return 0
    fine = np.asarray(l0["vertices"], dtype=np.float64)
    k = min(candidates, len(fine))
    dist, near = cKDTree(fine).query(np.asarray(lk["vertices"], dtype=np.float64), k=k)
    dist, near = dist.reshape(-1, k), near.reshape(-1, k)
    colors = np.asarray(l0["colors"], dtype=np.int64)[near]
    diff = np.abs(np.asarray(lk["colors"], dtype=np.int64)[:, None, :] - colors).max(axis=2)
    diff = np.where(dist <= dist[:, :1] + tie, diff, np.iinfo(np.int64).max)
    return int(diff.min(axis=1).max())

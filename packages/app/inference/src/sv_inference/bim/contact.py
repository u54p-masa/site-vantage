"""接触の判定と補う点(詳細設計 §20.7.5、機能設計 §19.4.5)。

固めた部材から平面の面(壁の見えた面・床の上の面・天井の下の面・角柱の 4 つの側面)を作り、塊の点のうち面の
法線の向きの距離が 0 < d ≤ 接触の距離で射影が外形の中のものを接触の点とする。接触の点が接触の点の数以上の面に、
射影を補う点の格子のセルに落として 3 × 3 で 1 回閉じ、8 近傍でつないだつながりごとの凸包で足元を決め、足元の
セルの中心に部屋の側と逆の法線の補う点を置く。丸柱と配管の面は作らない。
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .explain import inside_polygon, visible_sign, wall_frame
from .params import Column, FixedMember, RectSection, Slab, Wall

EPS = 1e-6
CLOSING = np.ones((3, 3), dtype=bool)  # 足元の閉じ(3 × 3 を 1 回。隙間 2 セルまでを閉じる)
EIGHT = np.ones((3, 3), dtype=bool)
TOUCHING_MAX = 100


@dataclass
class Face:
    member_id: str
    name: str  # wall+・wall-・floor・ceiling・column0〜column3
    origin: np.ndarray  # 面の 2 次元の座標の原点(面の上)
    axes: np.ndarray  # (2, 3) 面の 2 軸
    normal: np.ndarray  # 部屋の側
    rects: list[tuple[float, float, float, float]] = field(default_factory=list)  # 外形の矩形 (u0, v0, u1, v1)
    holes: list[tuple[float, float, float, float]] = field(default_factory=list)  # 除く矩形
    polygon: np.ndarray | None = None  # 外形の多角形(床・天井)

    def inside(self, uv: np.ndarray) -> np.ndarray:
        uv = np.asarray(uv, dtype=np.float64).reshape(-1, 2)
        if self.polygon is not None:
            return inside_polygon(uv, self.polygon)
        u, v = uv[:, 0], uv[:, 1]
        out = np.zeros(len(uv), dtype=bool)
        for u0, v0, u1, v1 in self.rects:
            out |= (u >= u0 - EPS) & (u <= u1 + EPS) & (v >= v0 - EPS) & (v <= v1 + EPS)
        for u0, v0, u1, v1 in self.holes:
            out &= ~((u > u0 + EPS) & (u < u1 - EPS) & (v > v0 + EPS) & (v < v1 - EPS))
        return out

    def bounds(self, margin: float) -> tuple[np.ndarray, np.ndarray]:
        """外形の外接矩形を面から margin まで広げた、軸にそろえた箱。"""
        if self.polygon is not None:
            uv = self.polygon
        else:
            uv = np.array([[r[0], r[1]] for r in self.rects] + [[r[2], r[3]] for r in self.rects], dtype=np.float64)
        lo2, hi2 = uv.min(axis=0), uv.max(axis=0)
        corners = np.array([[lo2[0], lo2[1]], [lo2[0], hi2[1]], [hi2[0], lo2[1]], [hi2[0], hi2[1]]])
        p = self.origin + corners @ self.axes
        p = np.vstack([p, p + self.normal * margin])
        return p.min(axis=0) - EPS, p.max(axis=0) + EPS


def faces_of(members: tuple[FixedMember, ...] | list[FixedMember], panoramas: np.ndarray,
             center: np.ndarray) -> list[Face]:
    """固めた部材の接触の面の列(部材の順)。"""
    out: list[Face] = []
    z_axis = np.array([0.0, 0.0, 1.0])
    for m in members:
        p = m.params
        if isinstance(p, Wall):
            s, d, n = wall_frame(p)
            d3, n3 = np.append(d, 0.0), np.append(n, 0.0)
            holes = [(o.u, o.v, o.u + o.width, o.v + o.height) for o in p.openings if o.kind == "opening"]
            sides = [visible_sign(p, panoramas, center)] if m.default_thickness else [1.0, -1.0]
            for sign in sides:
                origin = np.array([*(s + n * sign * p.thickness / 2), p.bottom])
                out.append(Face(m.id, "wall+" if sign > 0 else "wall-", origin, np.stack([d3, z_axis]),
                                n3 * sign, [(0.0, 0.0, p.length, p.top - p.bottom)], holes))
        elif isinstance(p, Slab):
            up = m.kind == "floor"
            out.append(Face(m.id, "floor" if up else "ceiling", np.array([0.0, 0.0, p.height]),
                            np.array([[1.0, 0, 0], [0, 1.0, 0]]), np.array([0, 0, 1.0 if up else -1.0]),
                            polygon=np.asarray(p.outline, dtype=np.float64)))
        elif isinstance(p, Column) and isinstance(p.section, RectSection):
            sec = p.section
            c, sn = np.cos(sec.angle), np.sin(sec.angle)
            ex, ey = np.array([c, sn]), np.array([-sn, c])
            center2 = np.asarray(p.position, dtype=np.float64)
            for k, (normal, half_n, half_t) in enumerate(((ex, sec.width / 2, sec.depth / 2),
                                                          (ey, sec.depth / 2, sec.width / 2),
                                                          (-ex, sec.width / 2, sec.depth / 2),
                                                          (-ey, sec.depth / 2, sec.width / 2))):
                tangent = np.array([-normal[1], normal[0]])
                left = center2 + normal * half_n - tangent * half_t
                out.append(Face(m.id, f"column{k}", np.array([*left, p.bottom]),
                                np.stack([np.append(tangent, 0.0), z_axis]), np.append(normal, 0.0),
                                [(0.0, 0.0, 2 * half_t, p.top - p.bottom)]))
    return out


@dataclass
class Supplement:
    points: np.ndarray  # (m, 3)
    normals: np.ndarray  # (m, 3)
    touching: list[str]  # 接している部材の ID(重ならない、面の列の順、100 件まで)
    filled: list[tuple[str, str, int]]  # (部材の ID, 面の名前, 補った点の数)。補った点が正の面だけ


def contact_points(face: Face, points: np.ndarray, distance: float) -> tuple[np.ndarray, np.ndarray]:
    """面の接触の点(points の番号)と、その面の 2 次元の座標への射影。"""
    pts = np.asarray(points, dtype=np.float64).reshape(-1, 3)
    lo, hi = face.bounds(distance)
    near = np.flatnonzero(np.all((pts >= lo) & (pts <= hi), axis=1))
    if not len(near):
        return near, np.zeros((0, 2))
    rel = pts[near] - face.origin
    d = rel @ face.normal
    ok = (d > EPS) & (d <= distance + EPS)
    uv = rel[ok] @ face.axes.T
    inside = face.inside(uv)
    return near[ok][inside], uv[inside]


def footprint(uv: np.ndarray, grid: float, face: Face) -> np.ndarray:
    """射影から足元のセル(整数の (k, 2))。閉じた後に 8 近傍でつなぎ、つながりごとの射影の凸包に中心が入り外形の中の
    セル。射影が 3 点未満か一直線のつながりは閉じた後のセルをそのまま足元にする。"""
    from scipy import ndimage
    from scipy.spatial import ConvexHull, Delaunay, QhullError

    cells = np.floor(np.asarray(uv, dtype=np.float64) / grid).astype(np.int64)
    if not len(cells):
        return np.zeros((0, 2), dtype=np.int64)
    pad = 2
    lo = cells.min(axis=0) - pad
    shape = tuple(int(x) for x in cells.max(axis=0) - lo + 1 + pad)
    occupied = np.zeros(shape, dtype=bool)
    local = cells - lo
    occupied[local[:, 0], local[:, 1]] = True
    closed = ndimage.binary_closing(occupied, structure=CLOSING, iterations=1, border_value=0) | occupied
    labels, count = ndimage.label(closed, structure=EIGHT)
    owner = labels[local[:, 0], local[:, 1]]
    out: list[np.ndarray] = []
    for k in range(1, count + 1):
        mine = np.argwhere(labels == k)
        proj = np.asarray(uv)[owner == k]
        hull_cells = None
        if len(np.unique(np.round(proj, 9), axis=0)) >= 3:
            try:
                ConvexHull(proj)
                lo_k, hi_k = mine.min(axis=0), mine.max(axis=0)
                ii, jj = np.meshgrid(np.arange(lo_k[0], hi_k[0] + 1), np.arange(lo_k[1], hi_k[1] + 1), indexing="ij")
                box = np.stack([ii.ravel(), jj.ravel()], axis=1)
                centers = (box + lo + 0.5) * grid
                inside = Delaunay(proj).find_simplex(centers) >= 0
                inside &= face.inside(centers)
                hull_cells = box[inside]
            except QhullError:
                hull_cells = None
        out.append(mine if hull_cells is None else hull_cells)
    return np.unique(np.concatenate(out), axis=0) + lo


def supplement(points: np.ndarray, faces: list[Face], cond: dict[str, float]) -> Supplement:
    """塊の点(原点からの相対)の補う点・法線・接している部材・面ごとの補った点の数。"""
    pts = np.asarray(points, dtype=np.float64).reshape(-1, 3)
    distance, need, grid = float(cond["contactDistance"]), int(cond["contactPoints"]), float(cond["fillGrid"])
    if len(pts):
        c_lo, c_hi = pts.min(axis=0) - distance, pts.max(axis=0) + distance
    out_p: list[np.ndarray] = []
    out_n: list[np.ndarray] = []
    touching: list[str] = []
    filled: list[tuple[str, str, int]] = []
    for face in faces:
        if not len(pts):
            break
        f_lo, f_hi = face.bounds(distance)
        if (f_hi < c_lo).any() or (f_lo > c_hi).any():
            continue
        idx, uv = contact_points(face, pts, distance)
        if len(idx) < need:
            continue
        if face.member_id not in touching and len(touching) < TOUCHING_MAX:
            touching.append(face.member_id)
        cells = footprint(uv, grid, face)  # 接触の点があれば少なくともその射影のセルを含む
        centers = (cells + 0.5) * grid
        out_p.append(face.origin + centers @ face.axes)
        out_n.append(np.tile(-face.normal, (len(cells), 1)))
        filled.append((face.member_id, face.name, int(len(cells))))
    if out_p:
        return Supplement(np.concatenate(out_p), np.concatenate(out_n), touching, filled)
    return Supplement(np.zeros((0, 3)), np.zeros((0, 3)), touching, filled)

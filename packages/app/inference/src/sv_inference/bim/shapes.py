"""部材から三角形を作る(詳細設計 §18.7.10。`bim-shapes.ts` の `memberMesh` の対)。

頂点は origin からの相対の float32、三角形は外向き(外から見て反時計回り)。数は種類ごとに次で決まる。

- 箱: 頂点 8(下の 4 隅を上から見て反時計回り、上の 4 隅)・三角形 12。
- 壁: [0, 長さ] × [0, 上端 − 下端] を開口の u と v の境で切った格子の矩形のうち、中心が開口の外の矩形ごとに厚みの箱
  (箱 × 8 頂点・× 12 三角形)。
- 床・天井: 輪郭(反時計回りにそろえる)を厚みだけ押し出す。頂点 2n(下の輪、上の輪)、三角形 4n − 4(上と下の面は
  耳の切り取りで n − 2 ずつ、側面 2n)。床は高さから下、天井は上。
- 柱: 矩形は `angle` で回した箱、円は 32 分割の円柱(頂点 64、三角形 124: 上下の面は頂点 0 からの扇で 30 ずつ、側面 64)。
- 配管: 区間ごとに外径の 32 分割の円柱(区間 × 64 頂点・× 124 三角形)。円柱(丸柱を含む)の輪の基準の向きは e1 = r × 軸の向き
  (r は軸の向きの z の成分の絶対値が 0.9 未満なら +z、他は +x)、e2 = 軸の向き × e1、角は e1 から 2πk/32。
"""

from __future__ import annotations

import math

import numpy as np

from .params import CircleSection, Column, Params, Pipe, RectSection, Slab, Wall

SEGMENTS = 32
TOL = 1e-9


def _box(corners: np.ndarray, z0: float, z1: float) -> tuple[np.ndarray, np.ndarray]:
    """水平の 4 隅(反時計回り)を z0〜z1 に押し出した箱。"""
    v = np.vstack([np.column_stack([corners, np.full(4, z0)]), np.column_stack([corners, np.full(4, z1)])])
    tri = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7)]
    for i in range(4):
        j = (i + 1) % 4
        tri += [(i, j, j + 4), (i, j + 4, i + 4)]
    return v, np.asarray(tri, dtype=np.int64)


def _prism(ring: np.ndarray, z0: float, z1: float, caps: list[tuple[int, int, int]]) -> tuple[np.ndarray, np.ndarray]:
    n = len(ring)
    v = np.vstack([np.column_stack([ring, np.full(n, z0)]), np.column_stack([ring, np.full(n, z1)])])
    tri = [(a, c, b) for a, b, c in caps] + [(a + n, b + n, c + n) for a, b, c in caps]
    for i in range(n):
        j = (i + 1) % n
        tri += [(i, j, j + n), (i, j + n, i + n)]
    return v, np.asarray(tri, dtype=np.int64)


def ear_clip(poly: np.ndarray) -> list[tuple[int, int, int]]:
    """反時計回りの単純な多角形の耳の切り取り(n − 2 の三角形)。"""
    idx = list(range(len(poly)))
    out: list[tuple[int, int, int]] = []

    def cross(a: int, b: int, c: int) -> float:
        p, q, r = poly[a], poly[b], poly[c]
        return float((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))

    def inside(p: np.ndarray, a: int, b: int, c: int) -> bool:
        def side(u: int, w: int) -> float:
            return float((poly[w][0] - poly[u][0]) * (p[1] - poly[u][1]) - (poly[w][1] - poly[u][1]) * (p[0] - poly[u][0]))
        return side(a, b) >= -TOL and side(b, c) >= -TOL and side(c, a) >= -TOL

    guard = 0
    while len(idx) > 3 and guard < 10 * len(poly) ** 2:
        guard += 1
        n = len(idx)
        for k in range(n):
            a, b, c = idx[k - 1], idx[k], idx[(k + 1) % n]
            if cross(a, b, c) <= TOL:
                continue
            if any(inside(poly[m], a, b, c) for m in idx if m not in (a, b, c)):
                continue
            out.append((a, b, c))
            del idx[k]
            break
        else:
            a, b, c = idx[-1], idx[0], idx[1]  # 退化(共線)の耳を切る
            out.append((a, b, c))
            del idx[0]
    out.append((idx[0], idx[1], idx[2]))
    return out


def _ring(center: np.ndarray, radius: float, e1: np.ndarray, e2: np.ndarray) -> np.ndarray:
    theta = np.arange(SEGMENTS) * (2 * math.pi / SEGMENTS)
    return center[None, :] + radius * (np.cos(theta)[:, None] * e1[None, :] + np.sin(theta)[:, None] * e2[None, :])


def _fan() -> list[tuple[int, int, int]]:
    return [(0, k, k + 1) for k in range(1, SEGMENTS - 1)]


def _cylinder(a: np.ndarray, b: np.ndarray, radius: float, e1: np.ndarray, e2: np.ndarray,
              ) -> tuple[np.ndarray, np.ndarray]:
    n = SEGMENTS
    v = np.vstack([_ring(a, radius, e1, e2), _ring(b, radius, e1, e2)])
    caps = _fan()
    tri = [(x, z, y) for x, y, z in caps] + [(x + n, y + n, z + n) for x, y, z in caps]
    for i in range(n):
        j = (i + 1) % n
        tri += [(i, j, j + n), (i, j + n, i + n)]
    return v, np.asarray(tri, dtype=np.int64)


def segment_basis(d: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    ref = np.array([0.0, 0.0, 1.0]) if abs(d[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    e1 = np.cross(ref, d)
    e1 /= np.linalg.norm(e1)
    return e1, np.cross(d, e1)


def _merge(parts: list[tuple[np.ndarray, np.ndarray]]) -> tuple[np.ndarray, np.ndarray]:
    vs, ts, offset = [], [], 0
    for v, t in parts:
        vs.append(v)
        ts.append(t + offset)
        offset += len(v)
    return np.vstack(vs), np.vstack(ts)


def wall_cells(wall: Wall) -> list[tuple[float, float, float, float]]:
    """開口を除いた格子の矩形 (u0, v0, u1, v1)。"""
    length, height = wall.length, wall.top - wall.bottom
    us = sorted({0.0, length, *[o.u for o in wall.openings], *[o.u + o.width for o in wall.openings]})
    vs = sorted({0.0, height, *[o.v for o in wall.openings], *[o.v + o.height for o in wall.openings]})
    us = [u for k, u in enumerate(us) if k == 0 or u - us[k - 1] > TOL]
    vs = [v for k, v in enumerate(vs) if k == 0 or v - vs[k - 1] > TOL]
    out = []
    for u0, u1 in zip(us, us[1:]):
        for v0, v1 in zip(vs, vs[1:]):
            cu, cv = (u0 + u1) / 2, (v0 + v1) / 2
            if any(o.u <= cu <= o.u + o.width and o.v <= cv <= o.v + o.height for o in wall.openings):
                continue
            out.append((u0, v0, u1, v1))
    return out


def member_mesh64(kind: str, params: Params, origin: np.ndarray | tuple[float, float, float],
                  ) -> tuple[np.ndarray, np.ndarray]:
    """倍精度の頂点(origin からの相対)と三角形。"""
    o = np.asarray(origin, dtype=np.float64)
    if isinstance(params, Wall):
        s = np.array(params.start) - o[:2]
        d = (np.array(params.end) - np.array(params.start)) / params.length
        n = np.array([-d[1], d[0]]) * params.thickness / 2
        parts = []
        for u0, v0, u1, v1 in wall_cells(params):
            a, b = s + d * u0, s + d * u1
            corners = np.array([a - n, b - n, b + n, a + n])
            parts.append(_box(corners, params.bottom + v0 - o[2], params.bottom + v1 - o[2]))
        return _merge(parts)
    if isinstance(params, Slab):
        ring = np.asarray(params.outline, dtype=np.float64) - o[:2]
        if _area(ring) < 0:
            ring = ring[::-1]
        z = params.height - o[2]
        z0, z1 = (z - params.thickness, z) if kind == "floor" else (z, z + params.thickness)
        return _prism(ring, z0, z1, ear_clip(ring))
    if isinstance(params, Column):
        c = np.array(params.position) - o[:2]
        z0, z1 = params.bottom - o[2], params.top - o[2]
        if isinstance(params.section, RectSection):
            ca, sa = math.cos(params.section.angle), math.sin(params.section.angle)
            hw, hd = params.section.width / 2, params.section.depth / 2
            local = np.array([(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)])
            corners = c + local @ np.array([[ca, sa], [-sa, ca]])
            return _box(corners, z0, z1)
        assert isinstance(params.section, CircleSection)
        r = params.section.diameter / 2
        e1, e2 = segment_basis(np.array([0.0, 0.0, 1.0]))
        return _cylinder(np.array([c[0], c[1], z0]), np.array([c[0], c[1], z1]), r, e1, e2)
    assert isinstance(params, Pipe)
    axis = np.asarray(params.axis, dtype=np.float64) - o
    parts = []
    for k in range(len(axis) - 1):
        d = axis[k + 1] - axis[k]
        d /= np.linalg.norm(d)
        e1, e2 = segment_basis(d)
        parts.append(_cylinder(axis[k], axis[k + 1], params.diameters[k] / 2, e1, e2))
    return _merge(parts)


def _area(ring: np.ndarray) -> float:
    x, y = ring[:, 0] - ring[0, 0], ring[:, 1] - ring[0, 1]
    return float((x * np.roll(y, -1) - np.roll(x, -1) * y).sum() / 2)


def member_mesh(kind: str, params: Params, origin: np.ndarray | tuple[float, float, float],
                ) -> tuple[np.ndarray, np.ndarray]:
    """float32 の頂点(origin からの相対)と uint32 の三角形。"""
    v, t = member_mesh64(kind, params, origin)
    return v.astype(np.float32), t.astype(np.uint32)


def volume(vertices: np.ndarray, triangles: np.ndarray) -> float:
    """閉じた外向きの三角形の体積(符号付きの四面体の和)。"""
    v = np.asarray(vertices, dtype=np.float64)
    a, b, c = v[triangles[:, 0]], v[triangles[:, 1]], v[triangles[:, 2]]
    return float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6)

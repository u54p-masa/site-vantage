"""幾何の純関数(詳細設計 §18.7.1・§18.7.7)。平面の当てはめ(SVD)、面からの距離、多角形の単純化と自己交差、
格子の境界の追跡、凸包。"""

from __future__ import annotations

import numpy as np

from .params import self_intersects

__all__ = ["fit_plane", "plane_distance", "simplify_closed", "self_intersects", "trace_boundary", "convex_hull",
           "polygon_area", "remove_collinear"]


def fit_plane(points: np.ndarray) -> tuple[np.ndarray, float]:
    """最小二乗の平面 n·p + d = 0(n は単位。向きは SVD のまま)。"""
    p = np.asarray(points, dtype=np.float64)
    c = p.mean(axis=0)
    _, _, vt = np.linalg.svd(p - c, full_matrices=False)
    n = vt[-1]
    n = n / np.linalg.norm(n)
    return n, float(-n @ c)


def plane_distance(points: np.ndarray, normal: np.ndarray, d: float) -> np.ndarray:
    """符号付きの距離。"""
    return np.asarray(points, dtype=np.float64) @ np.asarray(normal, dtype=np.float64) + d


def polygon_area(poly: np.ndarray) -> float:
    """符号付きの面積(反時計回りが正)。"""
    p = np.asarray(poly, dtype=np.float64)
    if len(p) < 3:
        return 0.0
    q = p - p[0]
    x, y = q[:, 0], q[:, 1]
    return float((x * np.roll(y, -1) - np.roll(x, -1) * y).sum() / 2)


def _point_line(p: np.ndarray, a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """点の列から線分 a-b の直線への距離(a = b なら a への距離)。"""
    ab = b - a
    length = float(np.hypot(*ab))
    if length == 0.0:
        return np.hypot(*(p - a).T)
    return np.abs(ab[0] * (p[:, 1] - a[1]) - ab[1] * (p[:, 0] - a[0])) / length


def _dp(points: np.ndarray, tolerance: float) -> list[int]:
    """開いた折れ線の Douglas–Peucker で残す番号(両端を含む)。"""
    keep = [0, len(points) - 1]
    stack = [(0, len(points) - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        d = _point_line(points[i + 1:j], points[i], points[j])
        k = int(np.argmax(d))
        if d[k] > tolerance:
            m = i + 1 + k
            keep.append(m)
            stack += [(i, m), (m, j)]
    return sorted(set(keep))


def remove_collinear(poly: np.ndarray, tolerance: float) -> np.ndarray:
    """隣の 2 頂点を結ぶ直線から tolerance 以内の頂点を除く(3 頂点は残す)。"""
    p = [np.asarray(v, dtype=np.float64) for v in poly]
    changed = True
    while changed and len(p) > 3:
        changed = False
        for i in range(len(p)):
            a, b, c = p[i - 1], p[i], p[(i + 1) % len(p)]
            if float(_point_line(b[None, :], a, c)[0]) <= tolerance:
                del p[i]
                changed = True
                break
    return np.asarray(p)


def simplify_closed(poly: np.ndarray, tolerance: float) -> np.ndarray:
    """閉じた多角形の Douglas–Peucker(最初の頂点と最も遠い頂点で 2 つに分けて当てる)。"""
    p = np.asarray(poly, dtype=np.float64)
    if len(p) <= 3:
        return p
    far = int(np.argmax(np.hypot(*(p - p[0]).T)))
    first = p[: far + 1]
    second = np.vstack([p[far:], p[:1]])
    keep_a = _dp(first, tolerance)
    keep_b = _dp(second, tolerance)
    out = [first[i] for i in keep_a] + [second[i] for i in keep_b[1:-1]]
    return remove_collinear(np.asarray(out), tolerance)


def trace_boundary(mask: np.ndarray, origin: tuple[float, float], cell: float) -> np.ndarray:
    """真偽の格子(行 = y、列 = x)の埋まったセルの外周を、セルの角の座標の反時計回りの閉じた列にする。

    辺は埋まったセルを左に見る向きに並べ、角で道が 2 つあれば左へ曲がる(斜めに接するセルは別の輪になる)。
    輪が複数あれば囲む面積の最も大きい輪を返す。同じ向きに続く角は除く。
    """
    m = np.asarray(mask, dtype=bool)
    ny, nx = m.shape
    padded = np.zeros((ny + 2, nx + 2), dtype=bool)
    padded[1:-1, 1:-1] = m
    edges: dict[tuple[int, int], list[tuple[int, int]]] = {}

    def add(a: tuple[int, int], b: tuple[int, int]) -> None:
        edges.setdefault(a, []).append(b)

    ys, xs = np.nonzero(m)
    for y, x in zip(ys.tolist(), xs.tolist()):
        py, px = y + 1, x + 1
        if not padded[py - 1, px]:  # 下
            add((x, y), (x + 1, y))
        if not padded[py, px + 1]:  # 右
            add((x + 1, y), (x + 1, y + 1))
        if not padded[py + 1, px]:  # 上
            add((x + 1, y + 1), (x, y + 1))
        if not padded[py, px - 1]:  # 左
            add((x, y + 1), (x, y))
    loops: list[list[tuple[int, int]]] = []
    while edges:
        start = next(iter(edges))
        loop = [start]
        prev = start
        cur = edges[start].pop(0)
        if not edges[start]:
            del edges[start]
        while cur != start:
            loop.append(cur)
            options = edges[cur]
            if len(options) > 1:
                dx, dy = cur[0] - prev[0], cur[1] - prev[1]
                left = (cur[0] - dy, cur[1] + dx)
                nxt = left if left in options else options[0]
            else:
                nxt = options[0]
            options.remove(nxt)
            if not options:
                del edges[cur]
            prev, cur = cur, nxt
        loops.append(loop)
    if not loops:
        return np.zeros((0, 2))
    best = max(loops, key=lambda lp: polygon_area(np.asarray(lp, dtype=np.float64)))
    pts = np.asarray(best, dtype=np.float64)
    # 同じ向きに続く角を除く
    keep = []
    n = len(pts)
    for i in range(n):
        a, b, c = pts[i - 1], pts[i], pts[(i + 1) % n]
        if (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) != 0:
            keep.append(b)
    out = np.asarray(keep) * cell
    out[:, 0] += origin[0]
    out[:, 1] += origin[1]
    return out


def convex_hull(points: np.ndarray) -> np.ndarray:
    """2 次元の凸包の頂点(反時計回り)。"""
    from scipy.spatial import ConvexHull

    p = np.asarray(points, dtype=np.float64)
    hull = ConvexHull(p - p.mean(axis=0))
    return p[hull.vertices]

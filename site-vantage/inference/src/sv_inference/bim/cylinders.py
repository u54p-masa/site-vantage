"""円柱の分割(詳細設計 §18.7.5、機能設計 §17.5.2)。

平面にならなかった点に、法線の付いた 2 点から軸(2 つの法線の外積)を、軸に直交する面へ写した 2 本の法線の直線の
交点から中心と半径を決める RANSAC を当てる。半径が `cylinderRadiusMin`〜`cylinderRadiusMax` の候補の当たりを、
軸からの距離が半径から `cylinderDistance` 以内で、法線が軸から外へ向く向きと `NORMAL_DEG` 以内の点として数える
(凹の角や平らな面の帯を円柱にしないため)。最も多い候補を SciPy の `least_squares` で当て直して当たりを数え直し(`REFINE_ROUNDS` 回。当て直しには半径から
`cylinderDistance` の 2 倍以内の当たりを使う)、
半径からの距離が `cylinderDistance` 以内の点(法線を問わない。見えの縁の法線の外れた点も同じ円柱に入れる)を束から外して
`cluster_dbscan`(eps `regionDistance`)で塊に分け、軸の向きの長さが `cylinderMinLength` 以上・点が
`cylinderMinPoints` 以上・軸の周りの角の広がりが `SPAN_DEG` 以上の塊を円柱の塊とする(塊ごとに当て直す)。
反復は 1 回の取り出しで `cylinderIterations` まで、100 反復ごとに取り消しを確かめる。当たった点は束から外す。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

import numpy as np

NORMAL_DEG = 30.0  # 当たりの法線と軸から外へ向く向きの角の上限
SPAN_DEG = 90.0  # 円柱の塊の軸の周りの角の広がりの下限
PAIR_NEIGHBORS = 40  # 2 点目を選ぶ近い点の数
PAIR_MIN_DEG = 5.0  # 2 点の法線の角の下限(軸が決まらない組を捨てる)
SCORE_SAMPLE = 20_000  # 候補の数えに使う点の上限
EXTRACTIONS_MAX = 64
REFINE_ROUNDS = 3


@dataclass
class CylinderCluster:
    index: np.ndarray
    point: np.ndarray  # 軸の上の点(当たった点の軸の向きの範囲の中点)
    direction: np.ndarray  # 単位
    radius: float
    length: float
    labels: np.ndarray  # (8,)

    @property
    def ends(self) -> tuple[np.ndarray, np.ndarray]:
        half = self.direction * self.length / 2
        return self.point - half, self.point + half


def _basis(axis: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    ref = np.array([0.0, 0.0, 1.0]) if abs(axis[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    e1 = np.cross(axis, ref)
    e1 /= np.linalg.norm(e1)
    return e1, np.cross(axis, e1)


def _radial(points: np.ndarray, point: np.ndarray, axis: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """軸からの距離と、軸から外へ向く単位の向き。"""
    v = points - point
    r = v - np.outer(v @ axis, axis)
    dist = np.linalg.norm(r, axis=1)
    return dist, r / np.maximum(dist, 1e-12)[:, None]


def _inliers(points: np.ndarray, normals: np.ndarray, point: np.ndarray, axis: np.ndarray, radius: float,
             distance: float, cos_normal: float) -> np.ndarray:
    dist, out = _radial(points, point, axis)
    return (np.abs(dist - radius) <= distance) & (np.einsum("ij,ij->i", normals, out) >= cos_normal)


def _hypothesis(p1: np.ndarray, n1: np.ndarray, p2: np.ndarray, n2: np.ndarray,
                ) -> tuple[np.ndarray, np.ndarray, float] | None:
    axis = np.cross(n1, n2)
    s = np.linalg.norm(axis)
    if s < math.sin(math.radians(PAIR_MIN_DEG)):
        return None
    axis /= s
    e1, e2 = _basis(axis)
    a = np.array([p1 @ e1, p1 @ e2])
    b = np.array([p2 @ e1, p2 @ e2])
    na = np.array([n1 @ e1, n1 @ e2])
    nb = np.array([n2 @ e1, n2 @ e2])
    m = np.array([na, -nb]).T
    if abs(np.linalg.det(m)) < 1e-9:
        return None
    t = np.linalg.solve(m, b - a)
    c2 = a + t[0] * na
    r = float((np.linalg.norm(a - c2) + np.linalg.norm(b - c2)) / 2)
    center = c2[0] * e1 + c2[1] * e2 + (p1 @ axis) * axis
    return center, axis, r


def refine(points: np.ndarray, point: np.ndarray, axis: np.ndarray, radius: float,
           ) -> tuple[np.ndarray, np.ndarray, float]:
    """軸の点・向き・半径を least_squares で当て直す(軸の点は軸に直交する 2 つの向きにだけ動かす)。"""
    from scipy.optimize import least_squares

    e1, e2 = _basis(axis)
    base = point

    def unpack(x: np.ndarray) -> tuple[np.ndarray, np.ndarray, float]:
        a = axis + x[2] * e1 + x[3] * e2
        a = a / np.linalg.norm(a)
        return base + x[0] * e1 + x[1] * e2, a, float(x[4])

    def residual(x: np.ndarray) -> np.ndarray:
        c, a, r = unpack(x)
        dist, _ = _radial(points, c, a)
        return dist - r

    sol = least_squares(residual, np.array([0.0, 0.0, 0.0, 0.0, radius]), method="lm" if len(points) >= 5 else "trf")
    c, a, r = unpack(sol.x)
    return c, a, abs(r)


def angular_span(points: np.ndarray, point: np.ndarray, axis: np.ndarray) -> float:
    """軸の周りの点の角の広がり(度)。360° から角の並びの最も大きい隙間を引いたもの。"""
    e1, e2 = _basis(axis)
    v = points - point
    angles = np.sort(np.degrees(np.arctan2(v @ e2, v @ e1)))
    if len(angles) < 2:
        return 0.0
    gaps = np.diff(np.concatenate([angles, [angles[0] + 360.0]]))
    return float(360.0 - gaps.max())


def make_cluster(points: np.ndarray, labels: np.ndarray, index: np.ndarray, point: np.ndarray, axis: np.ndarray,
                 radius: float) -> CylinderCluster:
    p = np.asarray(points[index], dtype=np.float64)
    t = (p - point) @ axis
    mid = point + axis * (t.min() + t.max()) / 2
    counts = np.bincount(np.asarray(labels[index], dtype=np.int64), minlength=8)[:8]
    major = int(np.argmax(np.abs(axis[::-1])))  # z・y・x の順で最も大きい成分を正にする
    if axis[::-1][major] < 0:
        axis = -axis
    return CylinderCluster(np.asarray(index, dtype=np.int64), mid, axis, float(radius), float(t.max() - t.min()),
                           counts)


def extract(points: np.ndarray, normals: np.ndarray, labels: np.ndarray, pool: np.ndarray,
            conditions: dict[str, float], rng: np.random.Generator, check: Callable[[], None] = lambda: None,
            progress: Callable[[float], None] = lambda r: None) -> tuple[list[CylinderCluster], np.ndarray]:
    """円柱の塊の列と、どれにもならなかった点の番号。"""
    import open3d as o3d
    from scipy.spatial import cKDTree

    xyz = np.asarray(points, dtype=np.float64)
    pool = np.asarray(pool, dtype=np.int64)
    total = max(1, len(pool))
    out: list[CylinderCluster] = []
    rest: list[np.ndarray] = []
    min_points = int(conditions["cylinderMinPoints"])
    distance = conditions["cylinderDistance"]
    rmin, rmax = conditions["cylinderRadiusMin"], conditions["cylinderRadiusMax"]
    cos_normal = math.cos(math.radians(NORMAL_DEG))
    iterations = int(conditions["cylinderIterations"])
    for _ in range(EXTRACTIONS_MAX):
        if len(pool) < max(min_points, 2):
            break
        check()
        p, n = xyz[pool], normals[pool]
        tree = cKDTree(p)
        k = min(PAIR_NEIGHBORS, len(pool))
        sample = rng.choice(len(pool), size=min(SCORE_SAMPLE, len(pool)), replace=False)
        sp, sn = p[sample], n[sample]
        best: tuple[int, tuple[np.ndarray, np.ndarray, float]] | None = None
        for it in range(iterations):
            if it % 100 == 0:
                check()
            i = int(rng.integers(len(pool)))
            _, near = tree.query(p[i], k=k)
            j = int(np.atleast_1d(near)[int(rng.integers(len(np.atleast_1d(near))))])
            if j == i:
                continue
            h = _hypothesis(p[i], n[i], p[j], n[j])
            if h is None or not rmin <= h[2] <= rmax:
                continue
            score = int(_inliers(sp, sn, h[0], h[1], h[2], distance, cos_normal).sum())
            if best is None or score > best[0]:
                best = (score, h)
        if best is None:
            break
        center, axis, radius = best[1]
        mask = _inliers(p, n, center, axis, radius, distance, cos_normal)
        if mask.sum() < min_points:
            break
        for _ in range(REFINE_ROUNDS):
            # 当て直しは幅 2 倍の帯の点で行う(片側だけの帯に閉じた当て直しで軸が傾いたまま止まるのを避ける)
            wide = _inliers(p, n, center, axis, radius, 2 * distance, cos_normal)
            center, axis, radius = refine(p[wide], center, axis, radius)
            mask = _inliers(p, n, center, axis, radius, distance, cos_normal)
            if mask.sum() < min_points:
                break
        # 束から外すのは半径からの距離だけで当たる点(法線の外れた見えの縁の点も同じ円柱に入れる)
        dist, _ = _radial(p, center, axis)
        band = np.abs(dist - radius) <= distance
        inliers = pool[band]
        pool = pool[~band]
        if mask.sum() < min_points or not rmin <= radius <= rmax:
            rest.append(inliers)
            progress(1.0 - len(pool) / total)
            continue
        sub = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(xyz[inliers]))
        groups = np.asarray(sub.cluster_dbscan(eps=conditions["regionDistance"], min_points=1))
        for g in range(int(groups.max()) + 1 if len(groups) else 0):
            index = inliers[groups == g]
            gp = xyz[index]
            if len(index) < min_points:
                rest.append(index)
                continue
            c, a, r = refine(gp, center, axis, radius)
            t = (gp - c) @ a
            if t.max() - t.min() < conditions["cylinderMinLength"] or not rmin <= r <= rmax \
                    or angular_span(gp, c, a) < SPAN_DEG:
                rest.append(index)
                continue
            out.append(make_cluster(xyz, labels, index, c, a, r))
        progress(1.0 - len(pool) / total)
    rest.append(pool)
    return out, np.sort(np.concatenate(rest)) if rest else np.zeros(0, dtype=np.int64)

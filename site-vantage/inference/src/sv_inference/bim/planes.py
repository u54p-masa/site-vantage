"""平面の分割(詳細設計 §18.7.5、機能設計 §17.5.2)。

残りの点の束に Open3D の `segment_plane`(距離 `planeDistance`・3 点)を `planeIterations` 回まで当て、当たった点が
`planeMinPoints` に満たなくなるまで繰り返す。反復は 100 回ずつに分けて当て(当たりの最も多い平面を採る)、その間に
取り消しを確かめる。当たった点は束から外し、法線が平面と `regionNormalDeg` 以内の点を Open3D の `cluster_dbscan`
(eps `regionDistance`、最小 1 点)で塊に分ける。塊の面積は平面の上の `regionDistance` の格子の点のあるセルの数 ×
セルの面積とし、`regionMinArea` 未満の塊と法線の外れた点は残りの点(円柱の段の入力)へ戻す。塊の平面は SVD で
当て直し、|n_z| ≥ cos `orientationDeg` を水平、≤ sin `orientationDeg` を鉛直、間の傾いた面は捨てる。

- 表の向き: 塊の法線は、塊の見本(`SIDE_SAMPLES` 点まで)から面の表と裏のそれぞれの側のパノラマへの線分のうち、占有の
  格子で遮られない(両端から `SIDE_MARGIN` を除く)ものの多い側へ向ける(同数なら点の法線の平均の側)。点の法線は最も近い
  パノラマの側へそろえてあり、壁を両側から見たとき近い側のパノラマへ向いてしまうため。
- 曲面の帯: 塊の平面の中の 2 つの主軸のそれぞれで、点の法線の平面の法線からの傾きを位置の一次式で当て、塊の広がりの
  中で法線が回る角(傾き × 広がり)の大きいほうが `PLANE_TURN_DEG` を超える塊は、円柱の接する面の帯として残りの点へ戻す
  (面の縁の点の曲がりは塊の幅に比べて狭く、この角を超えない)。
- 面の縁の点: `edge_points` は、残りの点のうち、ある塊の点から `regionDistance` 以内で、その塊の平面から `planeDistance`
  以内の点(法線が稜線で曲がった縁の点)に印を付ける。fit.py は印の点を円柱の段へ渡さない(凸の稜線を細い円柱にしないため)。
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable, Literal

import numpy as np

from .geom import fit_plane

RANSAC_BATCH = 100
PLANE_TURN_DEG = 15.0
SIDE_SAMPLES = 200
SIDE_MARGIN = 0.075  # 表の向きの判定の線分の両端の除き(占有の格子の一辺の 1.5 倍。厚み 10 cm の壁の裏の面に当てるため)
Orientation = Literal["horizontal", "vertical"]


@dataclass
class PlaneCluster:
    index: np.ndarray  # 前処理の点の番号
    normal: np.ndarray  # 単位。鉛直の面は水平の成分だけにはしない(当て直しは walls.py)
    d: float
    orientation: Orientation
    area: float
    width: float  # 水平の幅(鉛直の面は面の上の水平の向きの広がり、水平の面は外接矩形の長いほうの辺)
    centroid: np.ndarray
    labels: np.ndarray  # (8,) ラベルの種類の番号ごとの点の数
    footprint: tuple[np.ndarray, tuple[float, float], float] | None = None  # 水平の面: 穴を埋めたセル・原点・一辺
    extra: dict[str, object] = field(default_factory=dict)

    @property
    def height(self) -> float:
        """水平の面の高さ(重心での平面の z)。"""
        n = self.normal
        if abs(n[2]) < 1e-9:
            return float(self.centroid[2])
        return float(-(n[0] * self.centroid[0] + n[1] * self.centroid[1] + self.d) / n[2])

    def covers(self, x: float, y: float) -> bool:
        """水平の面の穴を埋めたセルが (x, y) を含むか。"""
        if self.footprint is None:
            return False
        mask, (ox, oy), cell = self.footprint
        i, j = int(math.floor((y - oy) / cell)), int(math.floor((x - ox) / cell))
        return 0 <= i < mask.shape[0] and 0 <= j < mask.shape[1] and bool(mask[i, j])


def horizontal_axis(normal: np.ndarray) -> np.ndarray:
    """鉛直の面の上の水平の向き(法線の水平の成分を +90° 回したもの)。"""
    h = np.array([normal[0], normal[1]], dtype=np.float64)
    h /= max(np.linalg.norm(h), 1e-12)
    return np.array([-h[1], h[0], 0.0])


def make_cluster(points: np.ndarray, normals: np.ndarray, labels: np.ndarray, index: np.ndarray, cell: float,
                 orientation_deg: float) -> PlaneCluster | None:
    """点の番号の束から面の塊を作る(傾いた面は None)。法線は点の法線の平均の側へ向ける。"""
    p = np.asarray(points[index], dtype=np.float64)
    n, d = fit_plane(p)
    if n @ normals[index].mean(axis=0) < 0:
        n, d = -n, -d
    nz = abs(n[2])
    tol = math.radians(orientation_deg)
    if nz >= math.cos(tol) - 1e-12:
        orientation: Orientation = "horizontal"
    elif nz <= math.sin(tol) + 1e-12:
        orientation = "vertical"
    else:
        return None
    counts = np.bincount(np.asarray(labels[index], dtype=np.int64), minlength=8)[:8]
    centroid = p.mean(axis=0)
    footprint = None
    if orientation == "vertical":
        u_axis = horizontal_axis(n)
        u = p @ u_axis
        coords = np.stack([u, p[:, 2]], axis=1)
        width = float(u.max() - u.min())
    else:
        coords = p[:, :2]
        span = coords.max(axis=0) - coords.min(axis=0)
        width = float(span.max())
    cells = np.floor((coords - coords.min(axis=0)) / cell).astype(np.int64)
    area = float(len(np.unique(cells, axis=0))) * cell * cell
    if orientation == "horizontal":
        from scipy import ndimage

        lo = coords.min(axis=0)
        shape = cells.max(axis=0) + 1
        mask = np.zeros((int(shape[1]), int(shape[0])), dtype=bool)
        mask[cells[:, 1], cells[:, 0]] = True
        footprint = (ndimage.binary_fill_holes(mask), (float(lo[0]), float(lo[1])), cell)
    return PlaneCluster(np.asarray(index, dtype=np.int64), n, float(d), orientation, area, width, centroid, counts,
                        footprint)


def _segment(cloud: object, conditions: dict[str, float], check: Callable[[], None]) -> tuple[np.ndarray, np.ndarray]:
    best_model = np.zeros(4)
    best: np.ndarray = np.zeros(0, dtype=np.int64)
    total = int(conditions["planeIterations"])
    done = 0
    while done < total:
        check()
        batch = min(RANSAC_BATCH, total - done)
        model, inliers = cloud.segment_plane(conditions["planeDistance"], 3, batch)  # type: ignore[attr-defined]
        if len(inliers) > len(best):
            best_model, best = np.asarray(model), np.asarray(inliers, dtype=np.int64)
        done += batch
    return best_model, best


def normal_turn(points: np.ndarray, normals: np.ndarray, normal: np.ndarray) -> float:
    """平面の中の 2 つの主軸の向きで、法線が塊の広がりの中で回る角(度)の大きいほう。"""
    p = np.asarray(points, dtype=np.float64)
    c = p - p.mean(axis=0)
    _, _, vt = np.linalg.svd(c, full_matrices=False)
    out = 0.0
    nrm = np.asarray(normals, dtype=np.float64)
    sign = np.sign(nrm @ normal)
    sign[sign == 0] = 1
    nrm = nrm * sign[:, None]
    for axis in vt[:2]:
        t = c @ axis
        span = float(t.max() - t.min())
        if span <= 0:
            continue
        phi = np.degrees(np.arctan2(nrm @ axis, nrm @ normal))
        tc = t - t.mean()
        slope = float((tc * (phi - phi.mean())).sum() / max((tc * tc).sum(), 1e-12))
        out = max(out, abs(slope) * span)
    return out


def orient_by_view(cluster: PlaneCluster, points: np.ndarray, occupancy: object, panoramas: np.ndarray) -> None:
    """塊の法線を、遮られずに見えるパノラマの多い側へ向ける(表の向き)。"""
    if not len(panoramas):
        return
    index = cluster.index
    pick = index[np.unique(np.round(np.linspace(0, len(index) - 1, min(len(index), SIDE_SAMPLES))).astype(np.int64))]
    p = np.asarray(points[pick], dtype=np.float64)
    votes = 0
    for pano in np.asarray(panoramas, dtype=np.float64):
        side = np.sign((pano - p) @ cluster.normal)
        free = ~occupancy.blocked_many(p, np.broadcast_to(pano, p.shape), SIDE_MARGIN)  # type: ignore[attr-defined]
        votes += int((side * free).sum())
    if votes < 0:
        cluster.normal = -cluster.normal
        cluster.d = -cluster.d


def edge_points(clusters: list[PlaneCluster], points: np.ndarray, rest: np.ndarray,
                conditions: dict[str, float]) -> np.ndarray:
    """残りの点のうち面の縁の点の印。"""
    from scipy.spatial import cKDTree

    xyz = np.asarray(points, dtype=np.float64)
    mark = np.zeros(len(rest), dtype=bool)
    if not len(rest):
        return mark
    q = xyz[rest]
    for c in clusters:
        near = np.abs(q @ c.normal + c.d) <= conditions["planeDistance"] + 1e-12
        if not near.any():
            continue
        tree = cKDTree(xyz[c.index])
        dist, _ = tree.query(q[near], k=1, distance_upper_bound=conditions["regionDistance"])
        hit = np.zeros(len(q), dtype=bool)
        hit[np.nonzero(near)[0]] = np.isfinite(dist)
        mark |= hit
    return mark


def extract(points: np.ndarray, normals: np.ndarray, labels: np.ndarray, conditions: dict[str, float],
            check: Callable[[], None] = lambda: None, progress: Callable[[float], None] = lambda r: None,
            occupancy: object | None = None, panoramas: np.ndarray | None = None,
            ) -> tuple[list[PlaneCluster], np.ndarray]:
    """面の塊の列と、残りの点の番号(円柱の段の入力)。"""
    import open3d as o3d

    n_all = len(points)
    pool = np.arange(n_all, dtype=np.int64)
    rest: list[np.ndarray] = []
    clusters: list[PlaneCluster] = []
    min_points = int(conditions["planeMinPoints"])
    cos_normal = math.cos(math.radians(conditions["regionNormalDeg"]))
    cell = conditions["regionDistance"]
    xyz = np.asarray(points, dtype=np.float64)
    while len(pool) >= max(min_points, 3):
        cloud = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(xyz[pool]))
        model, local = _segment(cloud, conditions, check)
        if len(local) < min_points:
            break
        inliers = pool[local]
        keep = np.ones(len(pool), dtype=bool)
        keep[local] = False
        pool = pool[keep]
        plane_n = model[:3] / max(np.linalg.norm(model[:3]), 1e-12)
        good_mask = np.abs(normals[inliers] @ plane_n) >= cos_normal
        rest.append(inliers[~good_mask])
        good = inliers[good_mask]
        if len(good):
            sub = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(xyz[good]))
            check()
            groups = np.asarray(sub.cluster_dbscan(eps=conditions["regionDistance"], min_points=1))
            for g in range(int(groups.max()) + 1 if len(groups) else 0):
                index = good[groups == g]
                if len(index) < 3:
                    rest.append(index)
                    continue
                if normal_turn(xyz[index], normals[index], plane_n) > PLANE_TURN_DEG:
                    rest.append(index)  # 曲面の帯(傾いていても円柱の段へ渡す)
                    continue
                cluster = make_cluster(xyz, normals, labels, index, cell, conditions["orientationDeg"])
                if cluster is None:
                    continue  # 傾いた面は捨てる
                if cluster.area < conditions["regionMinArea"] - 1e-12:
                    rest.append(index)
                    continue
                clusters.append(cluster)
        progress(1.0 - len(pool) / max(1, n_all))
    rest.append(pool)
    remaining = np.sort(np.concatenate(rest))
    if occupancy is not None and panoramas is not None:
        for c in clusters:
            check()
            orient_by_view(c, xyz, occupancy, panoramas)
    return clusters, remaining

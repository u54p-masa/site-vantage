"""名前の候補・確度・根拠と、外接箱 `min_area_box`(詳細設計 §20.7.8、機能設計 §19.4.7・§19.5.2)。純関数。

値は呼び手が渡す(閾値は要求の `conditions` の `nameRatio`)。確度の式の係数と点の量の分母は機能設計 §19.4.7 の値。
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from .params import ObjBox

REP_FULL = 2000  # 点の量が 1 になる代表の点の数
EPS = 1e-9
SIZE_MIN = 1e-4  # 外接箱の辺の下限(1 点・一直線の塊でも 3 辺を正にする)
MARK_FILLED = 2


def _hull_angles(rel: np.ndarray) -> np.ndarray:
    """水平の凸包の辺の向き(凸包が作れなければ 0 だけ)。"""
    from scipy.spatial import ConvexHull, QhullError

    unique = np.unique(np.round(rel, 12), axis=0)
    if len(unique) < 3:
        if len(unique) == 2:
            d = unique[1] - unique[0]
            return np.array([math.atan2(d[1], d[0])])
        return np.zeros(1)
    try:
        hull = ConvexHull(unique)
    except QhullError:
        d = unique.max(axis=0) - unique.min(axis=0)
        far = unique[np.argmax(unique @ d)] - unique[np.argmin(unique @ d)]
        return np.array([math.atan2(far[1], far[0])])
    pts = unique[hull.vertices]
    edges = np.roll(pts, -1, axis=0) - pts
    return np.arctan2(edges[:, 1], edges[:, 0])


def min_area_box(points_xy: np.ndarray, z: np.ndarray) -> ObjBox:
    """点(塊の点と補う点)の水平の凸包の辺ごとに、その辺に沿った矩形の面積を求めて最小のものを採る。

    角は 0 以上 π/2 未満に収め、収めるために 90° 回したときは x と y の辺を入れ替える。高さは z の最小と最大。
    遠い座標でも答えが変わらないよう、点の平均からの相対で求める。"""
    xy = np.asarray(points_xy, dtype=np.float64).reshape(-1, 2)
    zz = np.asarray(z, dtype=np.float64).reshape(-1)
    mean = xy.mean(axis=0)
    rel = xy - mean
    best: tuple[float, float, np.ndarray, np.ndarray] | None = None
    for angle in _hull_angles(rel):
        c, s = math.cos(angle), math.sin(angle)
        u = rel @ np.array([c, s])
        v = rel @ np.array([-s, c])
        lo, hi = np.array([u.min(), v.min()]), np.array([u.max(), v.max()])
        area = float((hi[0] - lo[0]) * (hi[1] - lo[1]))
        if best is None or area < best[0] - EPS:
            best = (area, float(angle), lo, hi)
    assert best is not None
    _, angle, lo, hi = best
    size = hi - lo
    mid = (lo + hi) / 2
    c, s = math.cos(angle), math.sin(angle)
    center = mean + mid[0] * np.array([c, s]) + mid[1] * np.array([-s, c])
    yaw = angle % math.pi
    if yaw >= math.pi / 2 - 1e-12:
        yaw -= math.pi / 2
        size = size[::-1]
    if yaw < 1e-12 or yaw >= math.pi / 2 - 1e-12:
        yaw = 0.0
    zlo, zhi = float(zz.min()), float(zz.max())
    return ObjBox((float(center[0]), float(center[1]), (zlo + zhi) / 2),
                  (max(float(size[0]), SIZE_MIN), max(float(size[1]), SIZE_MIN), max(zhi - zlo, SIZE_MIN)), yaw)


def name_candidate(labels: np.ndarray, known: set[int] | frozenset[int], threshold: float) -> dict[str, Any] | None:
    """塊の点のラベルの番号の割合(0 を除き、分母は塊の点の数)の最大が閾値以上なら `{no, ratio}`。同じ割合は番号の小さいほう。
    要求のラベルの表にない番号は数えない(表が空なら候補なし)。"""
    lab = np.asarray(labels, dtype=np.uint8).reshape(-1)
    if not len(lab) or not known:
        return None
    counts = np.bincount(lab, minlength=256).astype(np.int64)
    mask = np.zeros(256, dtype=bool)
    mask[list(known)] = True
    counts[~mask] = 0
    no = int(np.argmax(counts))
    ratio = float(counts[no]) / len(lab)
    if counts[no] == 0 or ratio < threshold - EPS:
        return None
    return {"no": no, "ratio": ratio}


def filled_ratio(vertices: np.ndarray, faces: np.ndarray, flags: np.ndarray) -> float:
    """補完で足した面(印のビット 1)の面積の和 ÷ 全体の面積(面が無ければ 0)。"""
    f = np.asarray(faces, dtype=np.int64).reshape(-1, 3)
    if not len(f):
        return 0.0
    p = np.asarray(vertices, dtype=np.float64)[f]
    area = 0.5 * np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)
    total = float(area.sum())
    if total <= 0:
        return 0.0
    return float(area[(np.asarray(flags, dtype=np.uint8) & MARK_FILLED) > 0].sum()) / total


def confidence(rep_points: int, filled: float, label_ratio: float | None) -> float:
    """機能設計 §19.4.7 の式(名前の候補の有無で 2 つ)。"""
    amount = min(1.0, rep_points / REP_FULL)
    if label_ratio is None:
        value = 0.5 * amount + 0.5 * (1 - filled)
    else:
        value = 0.4 * amount + 0.4 * (1 - filled) + 0.2 * label_ratio
    return float(min(1.0, max(0.0, value)))


def describe(labels: np.ndarray, known: set[int] | frozenset[int], threshold: float, rep_points: int,
             vertices: np.ndarray, faces: np.ndarray, flags: np.ndarray) -> tuple[dict[str, Any] | None, float, float]:
    """名前の候補・補った面の割合・確度。"""
    candidate = name_candidate(labels, known, threshold)
    filled = filled_ratio(vertices, faces, flags)
    ratio = None if candidate is None else float(candidate["ratio"])
    return candidate, filled, confidence(rep_points, filled, ratio)

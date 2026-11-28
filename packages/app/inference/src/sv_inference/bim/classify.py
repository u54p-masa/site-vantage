"""種類の決定(詳細設計 §18.7.6、機能設計 §17.5.3)。塊ごとに種類とラベルの一致の割合を返す純関数。

ラベルの割合の分母はラベルの番号が 0 でない点の数で、ラベルの付いた点が塊の `labelMinRatio` に満たなければ
「ラベルなし」(一致の割合は None)として幾何だけで決める。種類は次の表を上から当てる。

- 水平の面: 重心から水平の距離で最も近いパノラマ(無ければ範囲の中心)の高さより低ければ床、高ければ天井。床か天井の
  ラベルが `labelMajority` 以上ならその種類。
- 鉛直の面: 幅が `prismFaceWidth` を超えれば壁(柱のラベルが `labelMajority` 以上なら角柱の面の候補)、以下は角柱の
  面の候補(ラベルで種類を変えない)。角柱の面の候補の一致の割合は columns.py・walls.py が決める。
- 円柱: 軸が鉛直から `columnAxisDeg` 以内・半径 `columnRadiusMin` 以上・長さが軸の真下と真上の床と天井の塊の間の
  `columnHeightRatio` 以上か `columnMinLength` 以上なら丸柱(配管のラベルが過半なら配管)。他は半径が
  `pipeRadiusMax` 以下なら配管(柱のラベルが過半で軸と長さの条件を満たせば丸柱)、超えれば部材にしない。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Union

import numpy as np

from .cylinders import CylinderCluster
from .planes import PlaneCluster

LABEL_INDEX = {"wall": 1, "floor": 2, "ceiling": 3, "column": 4, "pipe": 5, "door": 6, "window": 7}
TOL = 1e-9

Cluster = Union[PlaneCluster, CylinderCluster]


@dataclass
class Decision:
    kind: str  # floor・ceiling・wall・prism(角柱の面の候補)・column(丸柱)・pipe
    cluster: Cluster
    label_ratio: float | None


def label_shares(counts: np.ndarray, min_ratio: float) -> np.ndarray | None:
    """種類ごとの割合(分母はラベルの付いた点の数)。ラベルなしなら None。"""
    counts = np.asarray(counts, dtype=np.float64)
    total, labeled = float(counts.sum()), float(counts[1:].sum())
    if total <= 0 or labeled <= 0 or labeled < min_ratio * total - TOL:
        return None
    return counts / labeled


def ratio_of(counts: np.ndarray, kind: str, min_ratio: float) -> float | None:
    shares = label_shares(counts, min_ratio)
    return None if shares is None else float(shares[LABEL_INDEX[kind]])


def _horizontal(cluster: PlaneCluster, panoramas: np.ndarray, center_z: float, cond: dict[str, float]) -> Decision:
    if len(panoramas):
        d = np.hypot(panoramas[:, 0] - cluster.centroid[0], panoramas[:, 1] - cluster.centroid[1])
        ref = float(panoramas[int(np.argmin(d)), 2])
    else:
        ref = center_z
    kind = "floor" if cluster.height < ref else "ceiling"
    shares = label_shares(cluster.labels, cond["labelMinRatio"])
    if shares is not None:
        if shares[2] >= cond["labelMajority"] - TOL:
            kind = "floor"
        elif shares[3] >= cond["labelMajority"] - TOL:
            kind = "ceiling"
    return Decision(kind, cluster, None if shares is None else float(shares[LABEL_INDEX[kind]]))


def _vertical(cluster: PlaneCluster, cond: dict[str, float]) -> Decision:
    shares = label_shares(cluster.labels, cond["labelMinRatio"])
    if cluster.width > cond["prismFaceWidth"] + TOL:
        if shares is not None and shares[4] >= cond["labelMajority"] - TOL:
            return Decision("prism", cluster, None)
        return Decision("wall", cluster, None if shares is None else float(shares[1]))
    return Decision("prism", cluster, None)


def _span_at(x: float, y: float, z: float, slabs: list[Decision]) -> float | None:
    """軸の真下の床と真上の天井の塊の高さの差(どちらかが無ければ None)。"""
    below = [d.cluster.height for d in slabs if d.kind == "floor" and isinstance(d.cluster, PlaneCluster)
             and d.cluster.covers(x, y) and d.cluster.height <= z]
    above = [d.cluster.height for d in slabs if d.kind == "ceiling" and isinstance(d.cluster, PlaneCluster)
             and d.cluster.covers(x, y) and d.cluster.height >= z]
    if not below or not above:
        return None
    return min(above) - max(below)


def _cylinder(cluster: CylinderCluster, slabs: list[Decision], cond: dict[str, float]) -> Decision | None:
    tilt = math.degrees(math.acos(min(1.0, abs(float(cluster.direction[2])))))
    axis_ok = tilt <= cond["columnAxisDeg"] + TOL
    span = _span_at(float(cluster.point[0]), float(cluster.point[1]), float(cluster.point[2]), slabs)
    long_ok = cluster.length >= cond["columnMinLength"] - TOL or (
        span is not None and cluster.length >= cond["columnHeightRatio"] * span - TOL)
    shares = label_shares(cluster.labels, cond["labelMinRatio"])
    major = cond["labelMajority"] - TOL
    if axis_ok and long_ok and cluster.radius >= cond["columnRadiusMin"] - TOL:
        kind = "pipe" if shares is not None and shares[5] >= major else "column"
    elif cluster.radius <= cond["pipeRadiusMax"] + TOL:
        kind = "column" if shares is not None and shares[4] >= major and axis_ok and long_ok else "pipe"
    else:
        return None
    return Decision(kind, cluster, None if shares is None else float(shares[LABEL_INDEX[kind]]))


def decide(planes: list[PlaneCluster], cylinders: list[CylinderCluster], panoramas: np.ndarray, center_z: float,
           conditions: dict[str, float]) -> tuple[list[Decision], int]:
    """種類の決まった塊の列と、部材にしない塊の数。"""
    panos = np.asarray(panoramas, dtype=np.float64).reshape(-1, 3)
    slabs = [_horizontal(p, panos, center_z, conditions) for p in planes if p.orientation == "horizontal"]
    out: list[Decision] = list(slabs)
    out += [_vertical(p, conditions) for p in planes if p.orientation == "vertical"]
    unused = 0
    for c in cylinders:
        d = _cylinder(c, slabs, conditions)
        if d is None:
            unused += 1
        else:
            out.append(d)
    return out, unused

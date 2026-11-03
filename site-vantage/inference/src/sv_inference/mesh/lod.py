"""粗さの段(詳細設計 §19.7.2、機能設計 §18.4.2)。

細かい段(頂点の色を持つ)を比ごとに Open3D の quadric decimation で減らし、芯の外へ出た頂点を芯の面へ寄せ、
頂点の色を細かい段の最も近い頂点の色に付け直す。粗さの段はどれも細かい段から作る(1 つ目から 2 つ目を作らない)。
減らしの口 `simplify` は Open3D の `simplify_quadric_decimation` をそのまま呼ぶ薄い包みで、縁を保つ重み
`boundary_weight` を受けない版では、芯の面の上の頂点を持つ面を減らしの対象から外す差し替えに入る。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Callable

import numpy as np

from .poisson import compact
from .schema import BoxL, MeshArrays

BOUNDARY_WEIGHT = 1.0  # 縁を保つ重み(測って決める。それまでは Open3D の既定値。§19.9)
TOLERANCE = 0.1  # 面の数の許容(目標の ±10%)
SNAP_MARGIN = 1e-4  # 芯の各辺の半分 + 0.1 mm
AREA_MIN = 1e-12


@dataclass
class LodStats:
    snapped: int = 0
    retargeted: int = 0
    out_of_tolerance: int = 0

    def to_json(self) -> dict[str, int]:
        return {"snapped": self.snapped, "retargeted": self.retargeted, "outOfTolerance": self.out_of_tolerance}


def simplify(vertices: np.ndarray, faces: np.ndarray, target: int, **options: Any) -> tuple[np.ndarray, np.ndarray]:
    """Open3D の quadric decimation。options はそのまま渡す(受けない版では TypeError になる)。"""
    import open3d as o3d

    mesh = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(np.asarray(vertices, dtype=np.float64)),
                                     o3d.utility.Vector3iVector(np.asarray(faces, dtype=np.int32)))
    out = mesh.simplify_quadric_decimation(int(target), **options)
    return np.asarray(out.vertices), np.asarray(out.triangles)


def target_of(faces: int, ratio: float) -> int:
    """面の数 × 比の四捨五入(偶数への丸めにしない)で 1 以上。"""
    return max(1, math.floor(faces * ratio + 0.5))


def _within(count: int, target: int) -> bool:
    return abs(count - target) <= TOLERANCE * target


def _on_core(vertices: np.ndarray, box: BoxL) -> np.ndarray:
    """頂点が芯のどれかの面の上(0.1 mm 以内)か。"""
    d = np.abs(np.abs(vertices - np.asarray(box.center)) - np.asarray(box.half))
    return (d <= SNAP_MARGIN).any(axis=1)


class _Reducer:
    """1 回の decimate_lod の減らし。縁を保つ重みを受けない版と分かったら、以後は差し替えで減らす。"""

    def __init__(self, mesh: MeshArrays, box: BoxL) -> None:
        self.mesh = mesh
        self.box = box
        self.fixed = False

    def __call__(self, target: int) -> MeshArrays:
        if not self.fixed:
            try:
                v, f = simplify(self.mesh.vertices, self.mesh.faces, target, boundary_weight=BOUNDARY_WEIGHT)
                return MeshArrays(v, f)
            except TypeError:
                self.fixed = True
        return self._fixed(target)

    def _fixed(self, target: int) -> MeshArrays:
        """芯の面の上の頂点を持つ面をそのまま残し、残りの面だけを減らして並べる。"""
        mesh = self.mesh
        band = _on_core(mesh.vertices, self.box)[mesh.faces].any(axis=1)
        kept, _ = compact(MeshArrays(mesh.vertices, mesh.faces), band)
        inner, _ = compact(MeshArrays(mesh.vertices, mesh.faces), ~band)
        if not inner.face_count:
            return kept
        v, f = simplify(inner.vertices, inner.faces, max(1, target - kept.face_count))
        return MeshArrays(np.concatenate([kept.vertices, v]), np.concatenate([kept.faces, f + len(kept.vertices)]))


def snap_to_core(mesh: MeshArrays, box: BoxL) -> tuple[MeshArrays, int]:
    """芯の各辺の半分 + 0.1 mm の外の頂点を外れた軸ごとに芯の面の値へ寄せ、面積 1e-12 m² 未満の面と使われない
    頂点を除く。寄せた頂点の数を返す。"""
    c, h = np.asarray(box.center), np.asarray(box.half)
    v = mesh.vertices.copy()
    low, high = v < c - h - SNAP_MARGIN, v > c + h + SNAP_MARGIN
    snapped = int((low | high).any(axis=1).sum())
    v = np.where(low, c - h, v)
    v = np.where(high, c + h, v)
    faces = mesh.faces
    keep = np.zeros(len(faces), dtype=bool)
    if len(faces):
        p = v[faces]
        area = 0.5 * np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)
        keep = area >= AREA_MIN
    out, _ = compact(MeshArrays(v, faces), keep)
    return out, snapped


def recolor(level: MeshArrays, fine: MeshArrays, threads: int) -> np.ndarray:
    """各頂点に細かい段の最も近い頂点の色(u8 × 3)。"""
    from scipy.spatial import cKDTree

    if not len(level.vertices):
        return np.zeros((0, 3), dtype=np.uint8)
    assert fine.colors is not None
    _, nearest = cKDTree(fine.vertices).query(level.vertices, workers=max(1, threads))
    return np.asarray(fine.colors, dtype=np.uint8).reshape(-1, 3)[nearest]


def decimate_lod(mesh: MeshArrays, box: BoxL, ratios: list[float] | tuple[float, ...], threads: int,
                 step: Callable[[float], None] | None = None) -> tuple[list[MeshArrays], LodStats]:
    """比ごとの粗さの段(頂点の色を持つ MeshArrays)と統計。step(ratio) は段の間で呼ばれ、呼び手が取り消しを確かめる。"""
    stats = LodStats()
    levels: list[MeshArrays] = []
    if mesh.colors is None:
        raise ValueError("fine level without colors")
    reduce = _Reducer(mesh, box)
    for k, ratio in enumerate(ratios):
        if k and step is not None:
            step(k / len(ratios))
        if not mesh.face_count:
            levels.append(MeshArrays(np.zeros((0, 3)), np.zeros((0, 3)), np.zeros((0, 3), dtype=np.uint8)))
            continue
        target = target_of(mesh.face_count, ratio)
        level = reduce(target)
        if not _within(level.face_count, target):
            if level.face_count:
                stats.retargeted += 1
                level = reduce(max(1, math.floor(target * target / level.face_count + 0.5)))
            if not _within(level.face_count, target):
                stats.out_of_tolerance += 1
        level, snapped = snap_to_core(level, box)
        stats.snapped += snapped
        level.colors = recolor(level, mesh, threads)
        levels.append(level)
    if step is not None:
        step(1.0)
    return levels, stats

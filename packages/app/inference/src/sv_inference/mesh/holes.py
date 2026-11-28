"""穴の補完(詳細設計 §17.7.9、機能設計 §16.5.7)。

見えた画素の点群の奥行き d と深度推定の奥行き e から d ≈ a × e + b を Huber の重みの最小二乗で求め、穴の画素の
補正した奥行き e' の点を補う点にする。補う点は写真の色とパノラマへ向く法線を持ち、ボクセルで間引く。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable

import numpy as np

from .grid import GRID_EPS, classify, local_direction
from .inputs import PanoGrid
from .membrane import cast, scene_of
from .schema import BoxL, MeshArrays, PanoUse, VoxelSpec

HUBER_K = 1.345
SCALE_FLOOR = 0.001  # 残差の尺度の下限 1 mm
MAD_FACTOR = 1.4826
IRLS_ROUNDS = 3
PAIRS_MIN = 5000
A_MIN, A_MAX = 0.5, 2.0
RESIDUAL_MAX = 0.1
CLOUD_GAP = 0.1
MESH_GAP_MIN, MESH_GAP_RATIO = 0.1, 0.02
QUANTUM = 10_000  # 0.1 mm


@dataclass
class ScaleFit:
    a: float
    b: float
    pairs: int
    residual: float  # 残差の絶対値の中央値

    @property
    def ok(self) -> bool:
        return self.pairs >= PAIRS_MIN and A_MIN <= self.a <= A_MAX and self.residual <= RESIDUAL_MAX


@dataclass
class FillResult:
    positions: np.ndarray  # (m, 3) float64
    colors: np.ndarray  # (m, 3) u8
    normals: np.ndarray  # (m, 3)
    sources: np.ndarray  # (m,) 元のパノラマ(格子の index)
    uses: dict[int, PanoUse] = field(default_factory=dict)

    @property
    def count(self) -> int:
        return int(len(self.positions))


def _weighted_line(d: np.ndarray, e: np.ndarray, w: np.ndarray) -> tuple[float, float]:
    sw = w.sum()
    me, md = (w * e).sum() / sw, (w * d).sum() / sw
    var = (w * (e - me) ** 2).sum()
    a = (w * (e - me) * (d - md)).sum() / var if var > 0 else 1.0
    return float(a), float(md - a * me)


def fit_scale(d: np.ndarray, e: np.ndarray) -> ScaleFit:
    """最小二乗で始め、Huber の重みの最小二乗を 3 回(尺度は 1.4826 × 残差の絶対値の中央値、下限 1 mm)。"""
    d = np.asarray(d, dtype=np.float64)
    e = np.asarray(e, dtype=np.float64)
    if len(d) < 2:
        return ScaleFit(0.0, 0.0, len(d), np.inf)
    a, b = _weighted_line(d, e, np.ones_like(d))
    for _ in range(IRLS_ROUNDS):
        r = np.abs(d - (a * e + b))
        s = max(MAD_FACTOR * float(np.median(r)), SCALE_FLOOR)
        k = HUBER_K * s
        w = np.where(r <= k, 1.0, k / np.maximum(r, 1e-300))
        a, b = _weighted_line(d, e, w)
    residual = float(np.median(np.abs(d - (a * e + b))))
    return ScaleFit(a, b, len(d), residual)


def hole_mask(eprime: np.ndarray, cloud: np.ndarray, hit_t: np.ndarray, mask: np.ndarray | None,
              inside: np.ndarray) -> np.ndarray:
    """穴の画素: マスクの外で、e' の点が範囲の中、点群の奥行きが無いか e' + 0.1 m 以上奥、メッシュの当たりが
    無いか e' + max(0.1 m, e' × 2%) より奥。"""
    holes = inside & (eprime > 0)
    if mask is not None:
        holes &= ~np.asarray(mask, dtype=bool)
    holes &= (cloud <= 0) | (cloud >= eprime + CLOUD_GAP - GRID_EPS)
    holes &= ~np.isfinite(hit_t) | (hit_t > eprime + np.maximum(MESH_GAP_MIN, eprime * MESH_GAP_RATIO) + GRID_EPS)
    return holes


def quantize(x: np.ndarray) -> np.ndarray:
    """0.1 mm の整数へ、0 から遠い側への四捨五入(符号 × ⌊abs(x) + 0.5⌋。§17.10)。"""
    scaled = np.asarray(x, dtype=np.float64) * QUANTUM
    return (np.sign(scaled) * np.floor(np.abs(scaled) + 0.5)).astype(np.int64)


def voxel_keys(points: np.ndarray, voxel: VoxelSpec) -> np.ndarray:
    """ボクセルの番号 ⌊(q − 原点の q) ÷ (v × 10,000)⌋(n, 3)。"""
    step = int(quantize(np.array([voxel.size]))[0])
    origin = quantize(np.asarray(voxel.origin))
    return np.floor_divide(quantize(points) - origin, step)


def scale_pairs(grid: PanoGrid) -> tuple[np.ndarray, np.ndarray]:
    """尺度と偏りの組 (d, e): 見えた画素でマスクの外かつ推定が正の画素(d は見えた画素の距離)。"""
    assert grid.estimate is not None
    cls = classify(grid)
    estimate = np.asarray(grid.estimate, dtype=np.float64)
    pick = cls.visible & (estimate > 0)  # マスクの画素は分類で決められないになる
    return cls.d[pick].astype(np.float64), estimate[pick]


def key_codes(keys: np.ndarray) -> np.ndarray:
    """3 軸の番号を 21 ビットずつ詰めた 1 つの整数(比べと並べ替えのための鍵)。"""
    k = np.asarray(keys, dtype=np.int64).reshape(-1, 3) + (1 << 20)
    return (k[:, 0] << 42) | (k[:, 1] << 21) | k[:, 2]


def _pano_candidates(grid: PanoGrid, mesh_scene: object, empty: bool, extent: BoxL,
                     ) -> tuple[PanoUse, np.ndarray, np.ndarray, np.ndarray]:
    if grid.estimate is None or grid.rgb is None:
        return PanoUse("notPlanned"), np.zeros((0, 3)), np.zeros((0, 3), np.uint8), np.zeros((0, 3))
    estimate = np.asarray(grid.estimate, dtype=np.float64)
    fit = fit_scale(*scale_pairs(grid))
    if not fit.ok:
        return PanoUse("skipped", "scaleMismatch"), np.zeros((0, 3)), np.zeros((0, 3), np.uint8), np.zeros((0, 3))
    eprime = np.where(estimate > 0, fit.a * estimate + fit.b, 0.0)
    i, j = np.nonzero(eprime > 0)
    h, w = grid.shape
    directions = local_direction(i, j, w, h, grid.yaw)
    points = grid.position + directions * eprime[i, j, None]
    inside = extent.contains(points)
    t, _ = cast(mesh_scene, grid.position.astype(np.float32), directions.astype(np.float32), empty)
    cloud = np.asarray(grid.depth, dtype=np.float64)[i, j]
    holes = hole_mask(eprime[i, j], cloud, t.astype(np.float64), None if grid.mask is None else grid.mask[i, j],
                      inside)
    pts = points[holes]
    colors = np.asarray(grid.rgb)[i[holes], j[holes]]
    normals = grid.position - pts
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
    return PanoUse("used"), pts, colors, normals


def fill_holes(mesh: MeshArrays, points: np.ndarray, grids: list[PanoGrid], extent: BoxL, voxel: VoxelSpec, *,
               step: Callable[[float], None] | None = None) -> FillResult:
    """補う点(位置・色・法線・元のパノラマ)と、パノラマごとの使い方を返す。"""
    scene = scene_of(mesh)
    empty = mesh.face_count == 0
    uses: dict[int, PanoUse] = {}
    parts: list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = []
    for k, grid in enumerate(grids):
        use, pts, colors, normals = _pano_candidates(grid, scene, empty, extent)
        uses[grid.index] = use
        if len(pts):
            parts.append((pts, colors, normals, np.full(len(pts), grid.index, dtype=np.int64)))
        if step is not None:
            step((k + 1) / len(grids))
    if not parts:
        return FillResult(np.zeros((0, 3)), np.zeros((0, 3), np.uint8), np.zeros((0, 3)), np.zeros(0, np.int64), uses)
    pts = np.concatenate([p[0] for p in parts])
    colors = np.concatenate([p[1] for p in parts]).astype(np.float64)
    normals = np.concatenate([p[2] for p in parts])
    sources = np.concatenate([p[3] for p in parts])
    keys = key_codes(voxel_keys(pts, voxel))
    occupied = key_codes(voxel_keys(np.asarray(points, dtype=np.float64).reshape(-1, 3), voxel))
    free = ~np.isin(keys, occupied)
    pts, colors, normals, sources, keys = pts[free], colors[free], normals[free], sources[free], keys[free]
    if not len(pts):
        return FillResult(np.zeros((0, 3)), np.zeros((0, 3), np.uint8), np.zeros((0, 3)), np.zeros(0, np.int64), uses)
    uniq, first, inverse = np.unique(keys, return_index=True, return_inverse=True)
    inverse = inverse.reshape(-1)
    counts = np.bincount(inverse).astype(np.float64)[:, None]
    sum_pos = np.zeros((len(uniq), 3))
    sum_col = np.zeros((len(uniq), 3))
    np.add.at(sum_pos, inverse, pts)
    np.add.at(sum_col, inverse, colors)
    order = np.argsort(first, kind="stable")  # 最初に現れた画素の順
    mean_pos = (sum_pos / counts)[order]
    mean_col = np.floor(sum_col / counts + 0.5).clip(0, 255).astype(np.uint8)[order]
    src = sources[first][order]
    pano_pos = {g.index: g.position for g in grids}
    out_normals = np.stack([pano_pos[int(s)] for s in src]) - mean_pos
    out_normals /= np.maximum(np.linalg.norm(out_normals, axis=1, keepdims=True), 1e-12)
    del normals
    return FillResult(mean_pos, mean_col, out_normals, src, uses)

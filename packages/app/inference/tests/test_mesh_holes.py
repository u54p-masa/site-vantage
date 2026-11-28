"""holes.py の尺度と偏り・穴の画素・補う点(詳細設計 §17.7.9、機能設計 §16.5.7)。"""

from __future__ import annotations

import numpy as np
import pytest

from mesh_shapes import H, W, grid_of
from sv_inference.mesh import holes, stages
from sv_inference.mesh.grid import local_direction
from sv_inference.mesh.schema import BoxL, MeshArrays, VoxelSpec

ORIGIN = (0.0, 0.0, 0.0)
EMPTY = MeshArrays(np.zeros((0, 3)), np.zeros((0, 3)))
BIG = BoxL((0.0, 0.0, 0.0), (50.0, 50.0, 50.0))
VOXEL = VoxelSpec(0.02, (0.0, 0.0, 0.0))


def _line(n: int, a: float, b: float, noise: float, seed: int = 0) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    e = rng.uniform(1.0, 8.0, n)
    return a * e + b + rng.normal(0.0, noise, n), e


def _pair_grid(rows: int, a: float, b: float, *, mask_rows: int = 0, zero_rows: int = 0) -> object:
    """行ごとに少しずつ深くなる奥行きと、d = a × e + b に合う推定の格子(見えた画素の d は上の行の奥行き)。"""
    depth = np.zeros((H, W), dtype=np.float32)
    estimate = np.zeros((H, W), dtype=np.float32)
    top = 100
    for r in range(rows + 1):
        depth[top + r] = 2.0 + 0.01 * r
    for r in range(1, rows + 1):
        d = 2.0 + 0.01 * (r - 1)  # near は上の行
        estimate[top + r] = (d - b) / a
    mask = np.zeros((H, W), dtype=bool)
    mask[top + 1: top + 1 + mask_rows] = True
    estimate[top + 1 + mask_rows: top + 1 + mask_rows + zero_rows] = 0
    return grid_of(0, ORIGIN, depth, estimate=estimate, rgb=np.zeros((H, W, 3), dtype=np.uint8), mask=mask)


def test_ut_2146_huber() -> None:
    """UT-2146 尺度と偏りは Huber の重みの最小二乗 3 回で外れ値に強く求める。"""
    d, e = _line(20_000, 1.1, 0.2, 0.01)
    rng = np.random.default_rng(1)
    outliers = rng.choice(len(d), 2000, replace=False)
    d[outliers] += 2.0
    fit = holes.fit_scale(d, e)
    assert abs(fit.a - 1.1) <= 0.01 and abs(fit.b - 0.2) <= 0.02
    g = _pair_grid(20, 1.0, 0.0, mask_rows=3, zero_rows=2)
    pd, pe = holes.scale_pairs(g)
    assert len(pd) == (20 - 5) * W  # マスクの画素と推定 0 の画素を組に入れない
    assert (pe > 0).all()


def test_ut_2147_scale_mismatch() -> None:
    """UT-2147 組の数・a の範囲・残差の中央値を満たさないパノラマは scaleMismatch。"""
    assert not holes.fit_scale(*_line(4999, 1.0, 0.0, 0.0)).ok  # a
    assert holes.fit_scale(*_line(5000, 1.0, 0.0, 0.0)).ok  # b
    assert not holes.fit_scale(*_line(6000, 0.49, 0.0, 0.0)).ok  # c
    assert not holes.fit_scale(*_line(6000, 2.01, 0.0, 0.0)).ok
    assert holes.fit_scale(*_line(6000, 0.5, 0.0, 0.0)).ok  # d
    assert holes.fit_scale(*_line(6000, 2.0, 0.0, 0.0)).ok
    noisy = holes.fit_scale(*_line(6000, 1.0, 0.0, 0.163))  # e: 残差の中央値が約 0.11 m
    assert 0.1 < noisy.residual < 0.12 and not noisy.ok
    g = _pair_grid(2, 1.0, 0.0)  # 組 2 × 2,048 = 4,096 < 5,000
    g.estimate[600, 100] = 3.0  # 穴になりうる画素
    fill = stages.fill_holes(EMPTY, np.zeros((0, 3)), [g], BIG, VOXEL)
    assert fill.count == 0 and fill.uses[0].state == "skipped" and fill.uses[0].reason == "scaleMismatch"


def test_ut_2148_hole_pixels() -> None:
    """UT-2148 穴の画素は補正した e' が範囲の中で、点群の奥行きが無いか 0.1 m 以上奥、メッシュの当たりが無いか
    e' + max(0.1 m, e' × 2%) より奥。"""
    inf = np.inf

    def hole(cloud: float, hit: float, mask: bool = False, inside: bool = True) -> bool:
        return bool(holes.hole_mask(np.array([4.0]), np.array([np.float32(cloud)], dtype=np.float64),
                                    np.array([np.float32(hit)], dtype=np.float64), np.array([mask]),
                                    np.array([inside]))[0])

    assert hole(0.0, inf)  # a
    assert hole(4.1, inf) and not hole(4.09, inf)  # b
    assert hole(0.0, 4.11) and not hole(0.0, 4.1)  # c
    assert not hole(0.0, inf, mask=True)  # d
    assert not hole(0.0, inf, inside=False)  # e


def test_ut_2149_fill_points() -> None:
    """UT-2149 補う点は写真の色とパノラマへ向く法線を付け、代表の点のあるボクセルの点を捨て、同じボクセルの点を平均する。"""
    g = _pair_grid(4, 1.0, 0.0)  # a = 1、b = 0
    same = next(j for j in range(1000, 1100) if (holes.voxel_keys(np.stack(
        [local_direction(600, k, W, H, 0.0) * 3.0 for k in (j, j + 1)]), VOXEL)[0] == holes.voxel_keys(
        (local_direction(600, j + 1, W, H, 0.0) * 3.0)[None], VOXEL)[0]).all())
    pixels = [(600, 300), (600, same), (600, same + 1), (700, 1500)]
    e_values = [3.0, 3.0, 3.0, 2.0]
    colors = [(5, 5, 5), (10, 0, 0), (20, 0, 0), (30, 0, 0)]
    for (i, j), e, c in zip(pixels, e_values, colors):
        g.estimate[i, j] = e
        g.rgb[i, j] = c
    pts = np.stack([local_direction(i, j, W, H, 0.0) * e for (i, j), e in zip(pixels, e_values)])
    keys = holes.voxel_keys(pts, VOXEL)
    assert (keys[1] == keys[2]).all() and not (keys[0] == keys[1]).all() and not (keys[3] == keys[1]).all()
    reps = np.array([pts[0] + 0.001])  # a の点のボクセルに代表の点
    assert (holes.voxel_keys(reps, VOXEL) == keys[0]).all()
    fill = stages.fill_holes(EMPTY, reps, [g], BIG, VOXEL)
    assert fill.uses[0].state == "used"
    found = {tuple(np.round(p, 9)): k for k, p in enumerate(fill.positions)}
    mean_b = tuple(np.round((pts[1] + pts[2]) / 2, 9))
    assert mean_b in found and tuple(np.round(pts[3], 9)) in found
    hole_rows = list(range(fill.count))
    assert fill.count == 2  # a は捨て、b は 1 点、c は 1 点
    kb = found[mean_b]
    assert fill.colors[kb].tolist() == [15, 0, 0]
    assert fill.colors[found[tuple(np.round(pts[3], 9))]].tolist() == [30, 0, 0]
    for k in hole_rows:
        toward = -fill.positions[k] / np.linalg.norm(fill.positions[k])
        assert np.allclose(fill.normals[k], toward, atol=1e-9) and fill.sources[k] == 0


def test_ut_w1153_branches() -> None:
    """UT-W1153 穴の補完の分岐(推定のある格子 0 枚・穴の画素 0・Huber の尺度の下限)。"""
    plain = grid_of(0, ORIGIN, np.full((H, W), 3.0, dtype=np.float32))
    fill = stages.fill_holes(EMPTY, np.zeros((0, 3)), [plain], BIG, VOXEL)  # a
    assert fill.count == 0 and fill.uses[0].state == "notPlanned"
    g = _pair_grid(4, 1.0, 0.0)  # b: 推定のある画素は全部点群の奥行きと同じ所(穴でない)
    g.depth[:] = np.where(g.estimate > 0, g.estimate, g.depth)
    fill = stages.fill_holes(EMPTY, np.zeros((0, 3)), [g], BIG, VOXEL)
    assert fill.count == 0 and fill.uses[0].state == "used"
    e = np.linspace(1.0, 6.0, 5000)  # c
    fit = holes.fit_scale(1.1 * e + 0.2, e)
    assert fit.a == pytest.approx(1.1, abs=1e-9) and fit.b == pytest.approx(0.2, abs=1e-9)
    assert fit.residual <= 1e-9 and fit.ok

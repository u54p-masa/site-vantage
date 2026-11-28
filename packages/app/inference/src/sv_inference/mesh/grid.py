"""格子の画素 ↔ 方向の式、3 × 3 の近傍、画素の分類(詳細設計 §17.7.5、機能設計 §16.4.3・§16.5.5)。

`shared/mesh-grid.ts` の対。格子はサイトの軸にそろえ、L の方向へは見出しの yaw で −yaw 回す。
格子の値は単精度なので、格子の値との比べには `GRID_EPS` の幅を許す(閾値の上の値が丸めで外れないため)。
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from typing import TYPE_CHECKING

import numpy as np

if TYPE_CHECKING:
    from .inputs import PanoGrid

GRID_EPS = 1e-5
RAY_MIN = 0.5  # d < 0.5 m の画素は光線を出さない
SPREAD_MIN, SPREAD_RATIO = 0.3, 0.05  # far − near の幅
COUNT3_MIN = 3


def rotate_z(vectors: np.ndarray, angle: float) -> np.ndarray:
    """鉛直の軸の周りに angle 回す(+X から +Y への向きが正)。"""
    c, s = np.cos(angle), np.sin(angle)
    v = np.asarray(vectors, dtype=np.float64)
    out = np.empty(v.shape, dtype=np.float64)
    out[..., 0] = c * v[..., 0] - s * v[..., 1]
    out[..., 1] = s * v[..., 0] + c * v[..., 1]
    out[..., 2] = v[..., 2]
    return out


def pixel_direction(i: np.ndarray | int, j: np.ndarray | int, width: int, height: int) -> np.ndarray:
    """画素 (行 i, 列 j) の中心のサイトの軸の単位の方向。"""
    az = (np.asarray(j, dtype=np.float64) + 0.5) / width * 2 * np.pi - np.pi
    el = np.pi / 2 - (np.asarray(i, dtype=np.float64) + 0.5) / height * np.pi
    ce = np.cos(el)
    return np.stack([ce * np.cos(az), ce * np.sin(az), np.sin(el)], axis=-1)


def direction_pixel(directions: np.ndarray, width: int, height: int) -> tuple[np.ndarray, np.ndarray]:
    """サイトの軸の方向(長さは問わない)→ 画素 (i, j)。床を取り、列は輪、行は 0〜height − 1 に収める。"""
    d = np.asarray(directions, dtype=np.float64)
    az = np.arctan2(d[..., 1], d[..., 0])
    el = np.arctan2(d[..., 2], np.hypot(d[..., 0], d[..., 1]))
    j = np.floor((az + np.pi) / (2 * np.pi) * width).astype(np.int64) % width
    i = np.clip(np.floor((np.pi / 2 - el) / np.pi * height).astype(np.int64), 0, height - 1)
    return i, j


def local_direction(i: np.ndarray | int, j: np.ndarray | int, width: int, height: int, yaw: float) -> np.ndarray:
    """画素の方向を L で(格子の方向を −yaw 回す)。"""
    return rotate_z(pixel_direction(i, j, width, height), -yaw)


def local_pixel(directions: np.ndarray, width: int, height: int, yaw: float) -> tuple[np.ndarray, np.ndarray]:
    """L の方向 → 格子の画素(yaw 回してサイトの軸へ戻す)。"""
    return direction_pixel(rotate_z(directions, yaw), width, height)


def wrap_pixel(i: int, j: int, width: int, height: int) -> tuple[int, int]:
    """格子の外の画素を中へ引く(`wrapEquirectPixel` と同じ)。上下の端の外は経度を半周ずらして折り返す。"""
    if i < 0:
        i, j = -1 - i, j + width // 2
    elif i >= height:
        i, j = 2 * height - 1 - i, j + width // 2
    return i, j % width


def neighbor_cells(i: int, j: int, width: int, height: int) -> list[tuple[int, int]]:
    """3 × 3 の近傍(行のずれ −1〜1、列のずれ −1〜1 の順)。"""
    return [wrap_pixel(i + di, j + dj, width, height) for di in (-1, 0, 1) for dj in (-1, 0, 1)]


@lru_cache(maxsize=4)
def _neighbor_index(width: int, height: int) -> np.ndarray:
    """近傍 9 つの平らな番号(9, height × width)。"""
    rows = np.arange(height)[:, None]
    cols = np.arange(width)[None, :]
    out = np.empty((9, height, width), dtype=np.int64)
    k = 0
    for di in (-1, 0, 1):
        r = rows + di
        shift = np.where((r < 0) | (r >= height), width // 2, 0)
        r = np.where(r < 0, -1 - r, np.where(r >= height, 2 * height - 1 - r, r))
        for dj in (-1, 0, 1):
            c = (cols + dj + shift) % width
            out[k] = r * width + c
            k += 1
    out.setflags(write=False)
    return out


@dataclass
class Neighborhood:
    near: np.ndarray  # 近傍の正の奥行きの最小(無ければ 0)
    far: np.ndarray  # 最大(無ければ 0)
    count3: np.ndarray  # 点の数の和


def neighborhood(depth: np.ndarray, count: np.ndarray | None) -> Neighborhood:
    height, width = depth.shape
    index = _neighbor_index(width, height)
    flat = np.asarray(depth, dtype=np.float32).reshape(-1)
    values = flat[index]
    positive = values > 0
    near = np.where(positive, values, np.inf).min(axis=0)
    far = np.where(positive, values, -np.inf).max(axis=0)
    near = np.where(np.isfinite(near), near, 0).astype(np.float32)
    far = np.where(np.isfinite(far), far, 0).astype(np.float32)
    if count is None:
        count3 = np.zeros((height, width), dtype=np.int32)
    else:
        count3 = np.asarray(count, dtype=np.int32).reshape(-1)[index].sum(axis=0)
    return Neighborhood(near, far, count3)


@dataclass
class Classified:
    visible: np.ndarray  # 見えた画素
    unknown: np.ndarray  # 決められない画素
    d: np.ndarray  # 見えた画素の距離(near)
    rays: np.ndarray  # 光線を出す見えた画素(d ≥ 0.5 m)


def classify_arrays(depth: np.ndarray, count: np.ndarray | None, source: str, mask: np.ndarray | None) -> Classified:
    """機能設計 §16.5.5 の順に分類する。"""
    nb = neighborhood(depth, count)
    unknown = nb.near <= 0
    if source == "cloud":
        unknown |= nb.count3 < COUNT3_MIN
    spread = np.maximum(SPREAD_MIN, nb.near * SPREAD_RATIO)
    unknown |= (nb.far - nb.near) > spread + GRID_EPS
    if mask is not None:
        unknown |= np.asarray(mask, dtype=bool)
    visible = ~unknown
    d = np.where(visible, nb.near, 0).astype(np.float32)
    return Classified(visible, unknown, d, visible & (d >= RAY_MIN - GRID_EPS))


def classify(grid: "PanoGrid") -> Classified:
    return classify_arrays(grid.depth, grid.count, grid.source, grid.mask)

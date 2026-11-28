"""試験の側の格子(詳細設計 §19.8・§19.2.1。`shared/tile-grid.ts` の対で、製品のコードではない)。

範囲の局所の座標 R は、サイト座標から範囲の底面の中心 c を引き、鉛直の軸の周りに −yaw 回したもの(Z が鉛直、m)。
格子は底面の角 (−W/2, −D/2) から s で区切り、列 i の芯は X ∈ [−W/2 + i·s, min(−W/2 + (i+1)·s, W/2))、最後の列と
行だけ上の端を含む。式と演算の順は `vectors/tile-grid.json` の `comment` に書いたものと同じにする(TS と同じ倍精度の
値を出すため)。
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

EXPAND_Z = 1.0  # 広げた範囲の上下
QUANTUM = 10_000  # 出力の原点の丸め(0.1 mm)


@dataclass(frozen=True)
class Box:
    min: tuple[float, float, float]
    max: tuple[float, float, float]

    @property
    def center(self) -> tuple[float, float, float]:
        return tuple((a + b) / 2 for a, b in zip(self.min, self.max))  # type: ignore[return-value]

    @property
    def half(self) -> tuple[float, float, float]:
        return tuple((b - a) / 2 for a, b in zip(self.min, self.max))  # type: ignore[return-value]

    def contains(self, points: np.ndarray) -> np.ndarray:
        p = np.asarray(points, dtype=np.float64)
        return np.all((p >= np.asarray(self.min)) & (p <= np.asarray(self.max)), axis=-1)


@dataclass(frozen=True)
class Tile:
    name: str
    col: int
    row: int
    core: Box
    expanded: Box


@dataclass(frozen=True)
class Grid:
    size: tuple[float, float, float]  # W・D・H
    tile_size: float
    overlap: float
    cols: int
    rows: int
    tiles: tuple[Tile, ...]  # 行優先(行 0 の列 0, 1, …)

    def tile(self, name: str) -> Tile:
        for t in self.tiles:
            if t.name == name:
                return t
        raise KeyError(name)

    def at(self, col: int, row: int) -> Tile:
        return self.tiles[row * self.cols + col]


def col_name(col: int) -> str:
    """列の番号(0 から)→ 0 を持たない 26 進(0 → A、25 → Z、26 → AA)。"""
    out = ""
    n = col + 1
    while n > 0:
        n, r = divmod(n - 1, 26)
        out = chr(ord("A") + r) + out
    return out


def tile_name(col: int, row: int) -> str:
    return f"{col_name(col)}{row + 1}"


def parse_tile_name(name: str) -> tuple[int, int] | None:
    """大文字の列と 1 以上の行だけを受ける。"""
    k = 0
    while k < len(name) and "A" <= name[k] <= "Z":
        k += 1
    letters, digits = name[:k], name[k:]
    if not letters or not digits or not digits.isascii() or not digits.isdigit() or digits[0] == "0":
        return None
    col = 0
    for ch in letters:
        col = col * 26 + (ord(ch) - ord("A") + 1)
    return col - 1, int(digits) - 1


def _edges(extent: float, s: float, count: int, k: int) -> tuple[float, float]:
    lo = -extent / 2 + k * s
    hi = min(-extent / 2 + (k + 1) * s, extent / 2)
    return lo, hi


def make_grid(size: tuple[float, float, float], tile_size: float, overlap: float) -> Grid:
    w, d, h = (float(v) for v in size)
    cols, rows = math.ceil(w / tile_size), math.ceil(d / tile_size)
    tiles = []
    for row in range(rows):
        y0, y1 = _edges(d, tile_size, rows, row)
        for col in range(cols):
            x0, x1 = _edges(w, tile_size, cols, col)
            core = Box((x0, y0, 0.0), (x1, y1, h))
            expanded = Box((x0 - overlap, y0 - overlap, -EXPAND_Z), (x1 + overlap, y1 + overlap, h + EXPAND_Z))
            tiles.append(Tile(tile_name(col, row), col, row, core, expanded))
    return Grid((w, d, h), float(tile_size), float(overlap), cols, rows, tuple(tiles))


def serpentine(cols: int, rows: int) -> list[str]:
    """行 1 は列の小さい順、行 2 は大きい順、と交互にした名前の列。"""
    out = []
    for row in range(rows):
        order = range(cols) if row % 2 == 0 else range(cols - 1, -1, -1)
        out += [tile_name(col, row) for col in order]
    return out


def tile_at(grid: Grid, x: float, y: float) -> str:
    """R の点が属する芯の名前(⌊(x + W/2) ÷ s⌋ を列の数 − 1 で頭打ち。境の上の点は大きい側)。"""
    w, d, _ = grid.size
    col = min(math.floor((x + w / 2) / grid.tile_size), grid.cols - 1)
    row = min(math.floor((y + d / 2) / grid.tile_size), grid.rows - 1)
    return tile_name(col, row)


def quantize(value: float) -> int:
    """0.1 mm の整数へ、0 から遠い側への四捨五入(`mesh-voxel.ts` の quantize と同じ)。"""
    scaled = value * QUANTUM
    return int(math.copysign(math.floor(abs(scaled) + 0.5), scaled)) if scaled else 0


def output_origin_q(tile: Tile) -> tuple[int, int, int]:
    """出力の原点 o_t(芯の中心を 0.1 mm の格子へ丸めた R の点)を 0.1 mm の整数で。"""
    return tuple(quantize(c) for c in tile.core.center)  # type: ignore[return-value]


def output_origin(tile: Tile) -> np.ndarray:
    return np.asarray(output_origin_q(tile), dtype=np.float64) / QUANTUM


def site_to_r(points: np.ndarray, center: np.ndarray | tuple[float, ...], yaw: float) -> np.ndarray:
    """R = Rz(−yaw)·(p − c)。"""
    p = np.asarray(points, dtype=np.float64) - np.asarray(center, dtype=np.float64)
    c, s = math.cos(-yaw), math.sin(-yaw)
    out = np.empty(p.shape, dtype=np.float64)
    out[..., 0] = c * p[..., 0] - s * p[..., 1]
    out[..., 1] = s * p[..., 0] + c * p[..., 1]
    out[..., 2] = p[..., 2]
    return out


def r_to_site(points: np.ndarray, center: np.ndarray | tuple[float, ...], yaw: float) -> np.ndarray:
    p = np.asarray(points, dtype=np.float64)
    c, s = math.cos(yaw), math.sin(yaw)
    out = np.empty(p.shape, dtype=np.float64)
    out[..., 0] = c * p[..., 0] - s * p[..., 1]
    out[..., 1] = s * p[..., 0] + c * p[..., 1]
    out[..., 2] = p[..., 2]
    return out + np.asarray(center, dtype=np.float64)

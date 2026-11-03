"""入力のファイルの塊を配列として見る(詳細設計 §17.7.1・§17.3.4)。

塊は `np.memmap` で見て写さない。格子は `PanoGrid`(奥行き・点の数・出どころ・マスク・推定・色)にまとめる。
マスクは 1 ビットの格子(行優先・上位ビットが先)で、ここで真偽の格子に開く。
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .schema import GRID_HEIGHT, GRID_WIDTH, MeshHeader


@dataclass
class PanoGrid:
    index: int
    position: np.ndarray  # L、float64 × 3
    yaw: float
    depth: np.ndarray  # (H, W) float32、m、無い画素は 0
    count: np.ndarray | None  # (H, W) u8(点群から作ったとき)
    source: str  # tile・cloud
    mask: np.ndarray | None = None  # (H, W) bool
    estimate: np.ndarray | None = None  # (H, W) float32、m
    rgb: np.ndarray | None = None  # (H, W, 3) u8

    @property
    def shape(self) -> tuple[int, int]:
        return (int(self.depth.shape[0]), int(self.depth.shape[1]))


@dataclass
class MeshInputs:
    positions: np.ndarray  # (n, 3) float32(memmap の見え)
    colors: np.ndarray  # (n, 3) u8
    grids: list[PanoGrid]


def unpack_mask(bits: np.ndarray, height: int = GRID_HEIGHT, width: int = GRID_WIDTH) -> np.ndarray:
    return np.unpackbits(np.asarray(bits, dtype=np.uint8), bitorder="big")[: height * width].reshape(height, width) \
        .astype(bool)


def load(header: MeshHeader, path: Path) -> MeshInputs:
    data = np.memmap(path, dtype=np.uint8, mode="r", shape=(header.total_bytes,))

    def view(name: str, dtype: type, shape: tuple[int, ...]) -> np.ndarray:
        ref = header.blob(name)
        assert ref is not None
        size = int(np.prod(shape)) * np.dtype(dtype).itemsize
        return data[ref.offset:ref.offset + size].view(dtype).reshape(shape)

    n = header.point_count
    positions = view("positions", np.float32, (n, 3))
    colors = view("colors", np.uint8, (n * 3,)).reshape(n, 3)
    grids: list[PanoGrid] = []
    hw = (GRID_HEIGHT, GRID_WIDTH)
    for pano in header.panoramas:
        if pano.depth_source is None:
            continue
        k = pano.index
        grid = PanoGrid(k, np.asarray(pano.position, dtype=np.float64), header.yaw,
                        view(f"depth-{k}", np.float32, hw), view(f"count-{k}", np.uint8, hw), pano.depth_source)
        if pano.mask:
            grid.mask = unpack_mask(view(f"mask-{k}", np.uint8, (GRID_WIDTH * GRID_HEIGHT // 8,)))
        if pano.estimate:
            grid.estimate = view(f"estimate-{k}", np.float32, hw)
            grid.rgb = view(f"rgb-{k}", np.uint8, (*hw, 3))
        grids.append(grid)
    return MeshInputs(positions, colors, grids)

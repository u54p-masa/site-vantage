"""膜の判定に使うパノラマの選びと、点群の奥行きの格子の作りと使い回し(詳細設計 §20.7.6、機能設計 §19.4.6)。

- 選び `select`: 塊の外接箱から `membraneRange` 以内のパノラマを候補にし、代表の点から等間隔に `visibilitySamples`
  点までを見本として、占有の格子(`occupancy.py`)で見本からパノラマへの線分が遮られない割合を求める。割合が
  `visibleRatio` 以上のものを、割合の高い順・外接箱からの距離の近い順に `membranePanoramas` 枚まで返す。
- 奥行き `DepthGrids`: パノラマごとに、範囲の全点(説明済みの点を含む)から 2,048 × 1,024 の格子に、画素ごとの
  最も近い距離(float32、無い画素は 0)と点の数(u8、255 で頭打ち)を作る。メッシュ化の `DepthGridBuilder`
  (`mesh-depth.ts`)と同じ作り方で、パノラマの位置から `depthNear` 未満と上限の距離を超える点を使わない。上限の
  距離は呼び手が渡す(範囲の箱の最も遠い角まで)。画素の式は `mesh/grid.py`。最初に使う時に作業の置き場へ
  `np.memmap` で書き(パノラマごとに 1 つのファイル。距離の後に点の数)、実行の終わりまで使い回す。
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Callable

import numpy as np

from ..mesh.grid import direction_pixel
from ..mesh.inputs import PanoGrid
from ..mesh.schema import GRID_HEIGHT, GRID_WIDTH
from .occupancy import Occupancy
from .params import ObjBox

EPS = 1e-9
COUNT_MAX = 255
CHUNK = 4_000_000


def box_distance(box: ObjBox, positions: np.ndarray) -> np.ndarray:
    """点から回した直方体までの距離(中は 0)。"""
    p = np.asarray(positions, dtype=np.float64).reshape(-1, 3) - np.asarray(box.center)
    c, s = math.cos(box.yaw), math.sin(box.yaw)
    local = np.stack([p[:, 0] * c + p[:, 1] * s, -p[:, 0] * s + p[:, 1] * c, p[:, 2]], axis=1)
    outside = np.maximum(np.abs(local) - np.asarray(box.size) / 2, 0.0)
    return np.linalg.norm(outside, axis=1)


def samples(reps: np.ndarray, limit: int) -> np.ndarray:
    """等間隔に limit 点まで(少なければ全部)。"""
    n = len(reps)
    if n <= limit:
        return np.asarray(reps)
    return np.asarray(reps)[(np.arange(limit) * n) // limit]


def select(reps: np.ndarray, box: ObjBox, panoramas: np.ndarray, occupancy: Occupancy | None,
           cond: dict[str, float]) -> list[int]:
    """膜の判定に使うパノラマの番号(並べた順)。"""
    pano = np.asarray(panoramas, dtype=np.float64).reshape(-1, 3)
    if not len(pano) or not len(reps) or occupancy is None:
        return []
    dist = box_distance(box, pano)
    cand = np.flatnonzero(dist <= cond["membraneRange"] + EPS)
    if not len(cand):
        return []
    sample = samples(np.asarray(reps, dtype=np.float64), int(cond["visibilitySamples"]))
    scored: list[tuple[float, float, int]] = []
    for k in cand:
        target = np.broadcast_to(pano[k], sample.shape)
        blocked = occupancy.blocked_many(sample, target, cond["occupancySkip"])
        ratio = 1.0 - float(blocked.mean())
        if ratio >= cond["visibleRatio"] - EPS:
            scored.append((-ratio, float(dist[k]), int(k)))
    scored.sort()
    return [k for _, _, k in scored[:int(cond["membranePanoramas"])]]


def depth_grid(points: np.ndarray, position: np.ndarray | tuple[float, ...], radius: float, near: float,
               out_depth: np.ndarray | None = None, out_count: np.ndarray | None = None
               ) -> tuple[np.ndarray, np.ndarray]:
    """点(原点からの相対)の奥行きの格子 (1024, 2048) の距離(float32)と点の数(u8)。"""
    depth = np.zeros(GRID_HEIGHT * GRID_WIDTH, dtype=np.float32) if out_depth is None else out_depth.reshape(-1)
    count = np.zeros(GRID_HEIGHT * GRID_WIDTH, dtype=np.uint8) if out_count is None else out_count.reshape(-1)
    best = np.full(GRID_HEIGHT * GRID_WIDTH, np.inf)
    counts = np.zeros(GRID_HEIGHT * GRID_WIDTH, dtype=np.int64)
    pos = np.asarray(position, dtype=np.float64)
    pts = np.asarray(points)
    for start in range(0, len(pts), CHUNK):
        rel = np.asarray(pts[start:start + CHUNK], dtype=np.float64) - pos
        d = np.sqrt(np.einsum("ij,ij->i", rel, rel))
        keep = (d >= near) & (d <= radius)
        if not keep.any():
            continue
        i, j = direction_pixel(rel[keep], GRID_WIDTH, GRID_HEIGHT)
        flat = i * GRID_WIDTH + j
        np.minimum.at(best, flat, d[keep])
        counts += np.bincount(flat, minlength=GRID_HEIGHT * GRID_WIDTH)
    depth[:] = np.where(np.isfinite(best), best, 0).astype(np.float32)
    count[:] = np.minimum(counts, COUNT_MAX).astype(np.uint8)
    return depth.reshape(GRID_HEIGHT, GRID_WIDTH), count.reshape(GRID_HEIGHT, GRID_WIDTH)


def far_corner(position: np.ndarray, lo: np.ndarray, hi: np.ndarray) -> float:
    """パノラマの位置から箱の最も遠い角までの距離(上限の距離)。"""
    p = np.asarray(position, dtype=np.float64)
    far = np.maximum(np.abs(np.asarray(lo, dtype=np.float64) - p), np.abs(np.asarray(hi, dtype=np.float64) - p))
    return float(np.linalg.norm(far))


class DepthGrids:
    """パノラマごとの奥行きの格子を、最初に使う時に作業の置き場へ書いて使い回す。"""

    def __init__(self, points: np.ndarray, panoramas: np.ndarray, lo: np.ndarray, hi: np.ndarray, near: float,
                 work: Path, check: Callable[[], None] = lambda: None) -> None:
        self.points = points
        self.panoramas = np.asarray(panoramas, dtype=np.float64).reshape(-1, 3)
        self.lo, self.hi = np.asarray(lo, dtype=np.float64), np.asarray(hi, dtype=np.float64)
        self.near = float(near)
        self.work = work
        self.check = check
        self.built: dict[int, Path] = {}

    def path(self, k: int) -> Path:
        """パノラマ k の格子のファイル(無ければ作る)。距離 float32 × 1024 × 2048 の後に点の数 u8 × 1024 × 2048。"""
        if k not in self.built:
            self.check()
            self.work.mkdir(parents=True, exist_ok=True)
            target = self.work / f"depth-{k}.bin"
            pixels = GRID_HEIGHT * GRID_WIDTH
            data = np.memmap(target, dtype=np.uint8, mode="w+", shape=(pixels * 5,))
            depth = data[:pixels * 4].view(np.float32)
            count = data[pixels * 4:]
            depth_grid(self.points, self.panoramas[k], far_corner(self.panoramas[k], self.lo, self.hi), self.near,
                       depth, count)
            data.flush()
            del data, depth, count
            self.built[k] = target
        return self.built[k]


def load_grid(path: Path, index: int, position: np.ndarray, yaw: float = 0.0) -> PanoGrid:
    """格子のファイルを見る `PanoGrid`(出どころ cloud)。position と yaw は呼び手の座標の約束(§17.7.5)。"""
    pixels = GRID_HEIGHT * GRID_WIDTH
    data = np.memmap(path, dtype=np.uint8, mode="r", shape=(pixels * 5,))
    depth = data[:pixels * 4].view(np.float32).reshape(GRID_HEIGHT, GRID_WIDTH)
    count = data[pixels * 4:].reshape(GRID_HEIGHT, GRID_WIDTH)
    return PanoGrid(index, np.asarray(position, dtype=np.float64), yaw, depth, count, "cloud")

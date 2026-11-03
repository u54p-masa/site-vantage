"""占有の格子と、線分が遮られるかの判定(詳細設計 §18.7.4)。

格子は範囲の外接箱に張った一辺 `voxel` の 3 次元の真偽の配列で持つ。格子の数が `dense_max`(2 億)を超えるときは、
占有のボクセルの番号の整列済みの配列と二分探索で持つ(答えは同じ)。`blocked_many` は線分ごとに通るボクセルを
3 次元の DDA で辿り(線分の束をまとめて 1 歩ずつ進める)、両端から `margin` 以内に入り口か出口があるボクセルを除いて、
占有のボクセルに当たれば真。
"""

from __future__ import annotations

import numpy as np

DENSE_MAX = 200_000_000
MARGIN = 0.1


class Occupancy:
    def __init__(self, points: np.ndarray, voxel: float, lo: tuple[float, float, float] | np.ndarray,
                 hi: tuple[float, float, float] | np.ndarray, *, dense_max: int = DENSE_MAX) -> None:
        self.voxel = float(voxel)
        self.lo = np.asarray(lo, dtype=np.float64)
        hi_ = np.asarray(hi, dtype=np.float64)
        self.shape = tuple(int(v) for v in np.maximum(1, np.ceil((hi_ - self.lo) / self.voxel) + 1))
        idx = self._index(np.asarray(points, dtype=np.float64))
        inside = self._inside(idx)
        linear = self._linear(idx[inside])
        cells = int(np.prod(np.asarray(self.shape, dtype=np.int64)))
        self.dense = cells <= dense_max
        if self.dense:
            self._grid = np.zeros(cells, dtype=bool)
            self._grid[linear] = True
            self._keys = np.zeros(0, dtype=np.int64)
        else:
            self._grid = np.zeros(0, dtype=bool)
            self._keys = np.unique(linear)

    def _index(self, points: np.ndarray) -> np.ndarray:
        return np.floor((points - self.lo) / self.voxel).astype(np.int64)

    def _inside(self, idx: np.ndarray) -> np.ndarray:
        shape = np.asarray(self.shape, dtype=np.int64)
        return np.all((idx >= 0) & (idx < shape), axis=-1)

    def _linear(self, idx: np.ndarray) -> np.ndarray:
        _, ny, nz = self.shape
        return (idx[..., 0] * ny + idx[..., 1]) * nz + idx[..., 2]

    def occupied_index(self, idx: np.ndarray) -> np.ndarray:
        """ボクセルの番号 (m, 3) の占有(格子の外は偽)。"""
        idx = np.asarray(idx, dtype=np.int64).reshape(-1, 3)
        out = np.zeros(len(idx), dtype=bool)
        inside = self._inside(idx)
        if not inside.any():
            return out
        linear = self._linear(idx[inside])
        if self.dense:
            out[inside] = self._grid[linear]
        else:
            pos = np.searchsorted(self._keys, linear)
            pos = np.minimum(pos, max(0, len(self._keys) - 1))
            out[inside] = (self._keys[pos] == linear) if len(self._keys) else False
        return out

    def occupied(self, points: np.ndarray) -> np.ndarray:
        return self.occupied_index(self._index(np.asarray(points, dtype=np.float64).reshape(-1, 3)))

    def blocked(self, p: np.ndarray | tuple[float, float, float], q: np.ndarray | tuple[float, float, float],
                margin: float = MARGIN) -> bool:
        return bool(self.blocked_many(np.asarray(p, dtype=np.float64)[None, :],
                                      np.asarray(q, dtype=np.float64)[None, :], margin)[0])

    def blocked_many(self, p: np.ndarray, q: np.ndarray, margin: float = MARGIN) -> np.ndarray:
        """線分 p→q の束(各 (m, 3))が遮られるか。"""
        p = np.asarray(p, dtype=np.float64).reshape(-1, 3)
        q = np.asarray(q, dtype=np.float64).reshape(-1, 3)
        m = len(p)
        out = np.zeros(m, dtype=bool)
        if m == 0:
            return out
        d = q - p
        length = np.linalg.norm(d, axis=1)
        safe = np.where(length > 0, length, 1.0)
        direction = d / safe[:, None]
        v = (p - self.lo) / self.voxel
        idx = np.floor(v).astype(np.int64)
        step = np.sign(direction).astype(np.int64)
        with np.errstate(divide="ignore", invalid="ignore"):
            inv = np.where(direction != 0, 1.0 / np.abs(direction), np.inf)
            boundary = np.where(step > 0, idx + 1 - v, v - idx)
            t_max = np.where(step != 0, boundary * self.voxel * inv, np.inf)
        t_delta = self.voxel * inv
        enter = np.zeros(m)
        active = np.nonzero(length > 2 * margin)[0]
        while len(active):
            ti = t_max[active]
            axis = np.argmin(ti, axis=1)
            exit_ = ti[np.arange(len(active)), axis]
            e = enter[active]
            count = (e >= margin) & (exit_ <= length[active] - margin)
            if count.any():
                sel = active[count]
                out[sel[self.occupied_index(idx[sel])]] = True
            # 1 歩進める
            rows = active
            idx[rows, axis] += step[rows, axis]
            t_max[rows, axis] += t_delta[rows, axis]
            enter[rows] = exit_
            keep = (~out[rows]) & (exit_ < length[rows] - margin)
            active = rows[keep]
        return out

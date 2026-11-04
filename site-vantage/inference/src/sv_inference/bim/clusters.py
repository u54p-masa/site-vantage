"""塊の分割(詳細設計 §20.7.4、機能設計 §19.4.4)。

残りの点を原点からのボクセル(条件の `voxel`)に落とし、ボクセルの番号を 1 つの int64 に詰めて並べ、26 近傍の
半分(13 個)のずらしを `np.searchsorted` で引いて辺を作り、`scipy.sparse.csgraph.connected_components` で
連結成分にする(密な 3 次元の配列を作らない)。捨てる塊・大きすぎる塊・並び・上限は条件の値で決める。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable

import numpy as np

_BITS = 21
_OFF = 1 << (_BITS - 1)
_MASK = (1 << _BITS) - 1
CHUNK = 1_000_000  # 取り消しを確かめるボクセルの数
EPS = 1e-6
# 26 近傍のうち向きの半分(辞書順で正のずらし)
OFFSETS = [(dx, dy, dz) for dx in (-1, 0, 1) for dy in (-1, 0, 1) for dz in (-1, 0, 1)
           if (dx, dy, dz) > (0, 0, 0)]


def pack(cells: np.ndarray) -> np.ndarray:
    c = np.asarray(cells, dtype=np.int64).reshape(-1, 3) + _OFF
    return (c[:, 0] << (2 * _BITS)) | (c[:, 1] << _BITS) | c[:, 2]


def _shift(dx: int, dy: int, dz: int) -> int:
    return (dx << (2 * _BITS)) + (dy << _BITS) + dz


@dataclass
class ClusterStats:
    clusters: int = 0  # 捨てる前の連結成分の数
    discarded_clusters: int = 0
    discarded_points: int = 0
    too_large: int = 0
    over_limit: int = 0


@dataclass
class Clusters:
    items: list[np.ndarray] = field(default_factory=list)  # 塊ごとの点の番号(位置の配列の番号、昇順)
    stats: ClusterStats = field(default_factory=ClusterStats)


def split(positions: np.ndarray, remaining: np.ndarray, cond: dict[str, float],
          check: Callable[[], None] = lambda: None, progress: Callable[[float], None] | None = None) -> Clusters:
    """残りの点(positions の番号 remaining)を塊に分ける。並びは点の数の多い順、同じなら最も小さいボクセルの番号の順。"""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    out = Clusters()
    idx = np.asarray(remaining, dtype=np.int64)
    if not len(idx):
        return out
    pts = np.asarray(positions)[idx]
    v = float(cond["voxel"])
    keys = pack(np.floor(np.asarray(pts, dtype=np.float64) / v))
    voxels, inverse = np.unique(keys, return_inverse=True)
    inverse = inverse.reshape(-1)
    n = len(voxels)
    rows: list[np.ndarray] = []
    cols: list[np.ndarray] = []
    steps = len(OFFSETS) * max(1, -(-n // CHUNK))
    done = 0
    for off in OFFSETS:
        delta = _shift(*off)
        for start in range(0, n, CHUNK):
            check()
            part = voxels[start:start + CHUNK] + delta
            pos = np.searchsorted(voxels, part)
            ok = pos < n
            ok[ok] = voxels[pos[ok]] == part[ok]
            rows.append(np.flatnonzero(ok) + start)
            cols.append(pos[ok])
            done += 1
            if progress is not None:
                progress(done / steps)
    r = np.concatenate(rows)
    c = np.concatenate(cols)
    graph = coo_matrix((np.ones(len(r), dtype=np.int8), (r, c)), shape=(n, n))
    count, comp_of_voxel = connected_components(graph, directed=False)
    check()
    comp = comp_of_voxel[inverse]
    sizes = np.bincount(comp, minlength=count)
    # 最も小さいボクセルの番号(voxels は昇順なので最初に出る番号)
    _, first = np.unique(comp_of_voxel, return_index=True)
    min_key = voxels[first]
    st = out.stats
    st.clusters = int(count)
    small = sizes < int(cond["minClusterPoints"])
    st.discarded_clusters = int(small.sum())
    st.discarded_points = int(sizes[small].sum())
    order_pts = np.argsort(comp, kind="stable")
    bounds = np.concatenate([[0], np.cumsum(sizes)])
    candidates = np.flatnonzero(~small)
    candidates = candidates[np.lexsort((min_key[candidates], -sizes[candidates]))]
    rep = float(cond["repVoxel"])
    for k in candidates:
        check()
        members = order_pts[bounds[k]:bounds[k + 1]]
        p = np.asarray(pts[members], dtype=np.float64)
        extent = p.max(axis=0) - p.min(axis=0)
        if extent.max() > cond["tooLargeEdge"] + EPS \
                or len(np.unique(pack(np.floor(p / rep)))) > int(cond["tooLargePoints"]):
            st.too_large += 1
            continue
        if len(out.items) >= int(cond["maxObjects"]):
            st.over_limit += 1
            continue
        out.items.append(idx[np.sort(members)])
    return out

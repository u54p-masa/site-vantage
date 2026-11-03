"""ジョブの置き場の `input.bin` を塊の表で点と種類として見る(詳細設計 §18.7.2)。

塊は `np.memmap` で見て写さない(点を float64 にしない)。置き場の外へ書かない。
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

from .schema import FitHeader


def load(header: FitHeader, path: Path) -> tuple[np.ndarray, np.ndarray]:
    """float32 の (n, 3) の位置(原点からの相対)と uint8 の (n,) の種類の番号(詰めを除く)。"""
    n = header.point_count
    data = np.memmap(path, dtype=np.uint8, mode="r", shape=(header.total_bytes,))
    positions_ref, kinds_ref = header.blob("positions"), header.blob("kinds")
    assert positions_ref is not None and kinds_ref is not None
    positions = data[positions_ref.offset:positions_ref.offset + n * 12].view("<f4").reshape(n, 3)
    kinds = data[kinds_ref.offset:kinds_ref.offset + n]
    return positions, kinds

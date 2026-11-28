"""ジョブの置き場の `input.bin` を塊の表で点と種類(`bimFit`)、点と色とラベルの番号と対象の GLB(`bimObjects` の形 2)
として見る(詳細設計 §18.7.2・§20.7.1)。

塊は `np.memmap` で見て写さない(点を float64 にしない)。置き場の外へ書かない。
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

from .schema import FitHeader, ObjectsHeader


def load(header: FitHeader, path: Path) -> tuple[np.ndarray, np.ndarray]:
    """float32 の (n, 3) の位置(原点からの相対)と uint8 の (n,) の種類の番号(詰めを除く)。"""
    n = header.point_count
    data = np.memmap(path, dtype=np.uint8, mode="r", shape=(header.total_bytes,))
    positions_ref, kinds_ref = header.blob("positions"), header.blob("kinds")
    assert positions_ref is not None and kinds_ref is not None
    positions = data[positions_ref.offset:positions_ref.offset + n * 12].view("<f4").reshape(n, 3)
    kinds = data[kinds_ref.offset:kinds_ref.offset + n]
    return positions, kinds


def load_objects(header: ObjectsHeader, path: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict[str, bytes]]:
    """形 2(§20.3.4): float32 の (n, 3) の位置・uint8 の (n, 3) の色・uint8 の (n,) のラベルの番号(詰めを除く)と、
    対象の GLB の塊の名前 → バイト列(詰めを含む。GLB の長さは GLB の見出しが持つ)。"""
    n = header.point_count
    data = np.memmap(path, dtype=np.uint8, mode="r", shape=(header.total_bytes,))
    refs = {name: header.blob(name) for name in ("positions", "colors", "labels")}
    assert all(r is not None for r in refs.values())
    p, c, lab = refs["positions"], refs["colors"], refs["labels"]
    positions = data[p.offset:p.offset + n * 12].view("<f4").reshape(n, 3)  # type: ignore[union-attr]
    colors = data[c.offset:c.offset + n * 3].reshape(n, 3)  # type: ignore[union-attr]
    labels = data[lab.offset:lab.offset + n]  # type: ignore[union-attr]
    glbs = {b.name: bytes(data[b.offset:b.offset + b.length]) for b in header.blobs if b.name.startswith("glb-")}
    return positions, colors, labels, glbs

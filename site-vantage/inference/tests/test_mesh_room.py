"""mesh_room.py の間引き(詳細設計 §17.8・§17.10・§17.5.3)。"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

import mesh_room

VECTORS = Path(__file__).parent / "vectors" / "mesh-voxel.json"


def test_ut_2163_voxel_vectors() -> None:
    """UT-2163 mesh_room.voxelize は mesh-voxel.json の全例で TS と同じ番号と角からの差を返し、0.1 mm の丸めは 0 から
    遠い側への四捨五入。"""
    for case in json.loads(VECTORS.read_text(encoding="utf-8"))["cases"]:  # a
        q, k, off = mesh_room.voxel_index(np.array([case["point"]], dtype=np.float64), case["voxel"],
                                          np.asarray(case["origin"], dtype=np.float64))
        assert q[0].tolist() == case["q"] and k[0].tolist() == case["index"] and off[0].tolist() == case["offset"], \
            case["note"]
    # b: x × 10,000 がちょうど ±0.5・±2.5 の x(±1.5 にちょうどなる倍精度の x は無い)
    exact = [(5e-05, 1), (-5e-05, -1), (0.00025, 3), (-0.00025, -3)]
    for x, expected in exact:
        assert x * 10_000 in (0.5, -0.5, 2.5, -2.5)
        q, _, _ = mesh_room.voxel_index(np.array([[x, 0.0, 0.0]]), 0.02, (0.0, 0.0, 0.0))
        assert q[0, 0] == expected and q[0, 0] != round(x * 10_000)
    assert all(x * 10_000 not in (1.5, -1.5) for x in (0.00015, -0.00015))  # ±1.5 はちょうどにならない


def test_voxelize_order_independent() -> None:
    """代表の点は点の順に依らない(整数の和)。番号の (x, y, z) の符号付きの辞書順に並ぶ。"""
    rng = np.random.default_rng(0)
    pts = rng.uniform(-0.1, 0.1, (500, 3))
    colors = rng.integers(0, 255, (500, 3)).astype(np.uint8)
    a, ca = mesh_room.voxelize(pts, colors, 0.02)
    order = rng.permutation(500)
    b, cb = mesh_room.voxelize(pts[order], colors[order], 0.02)
    assert np.array_equal(a, b) and np.array_equal(ca, cb)
    _, k, _ = mesh_room.voxel_index(a.astype(np.float64), 0.02, (0, 0, 0))
    keys = [tuple(x) for x in k.tolist()]
    assert keys == sorted(keys)

"""mesh/inputs.py の入力の見え(詳細設計 §17.7.1・§17.3.4)。"""

from __future__ import annotations

from pathlib import Path

import numpy as np

import mesh_inputs
from sv_inference.mesh import inputs, schema


def _base_memmap(array: np.ndarray) -> bool:
    base = array
    while base is not None:
        if isinstance(base, np.memmap):
            return True
        base = base.base  # type: ignore[assignment]
    return False


def test_ut_2171_load(tmp_path: Path) -> None:
    """UT-2171 inputs.load は入力のファイルの塊を np.memmap で見て写さず、格子を PanoGrid にまとめる。"""
    h = mesh_inputs.header()
    data = mesh_inputs.body(h)
    path = tmp_path / "input.bin"
    path.write_bytes(data)
    loaded = inputs.load(schema.parse_header(h), path)
    assert _base_memmap(loaded.positions) and _base_memmap(loaded.grids[0].depth)
    assert not loaded.positions.flags["OWNDATA"]
    expected = np.frombuffer(data[:120], dtype="<f4").reshape(10, 3)
    assert np.array_equal(loaded.positions, expected)
    g0, g1 = loaded.grids
    assert g0.source == "cloud" and g1.source == "tile" and g0.yaw == 0.25
    assert (g0.depth == 3.0).all() and g0.depth.shape == (1024, 2048) and g0.count is not None
    assert g0.estimate is not None and (g0.estimate == 3.0).all() and g0.rgb is not None
    assert g0.rgb.shape == (1024, 2048, 3)
    assert g0.mask is not None and g0.mask[0, 0] and g0.mask[0, 7] and not g0.mask[0, 1]
    assert g1.estimate is None and g1.rgb is None and g1.mask is None
    assert np.array_equal(g0.position, [0.5, 0.0, 0.0])

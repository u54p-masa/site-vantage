"""grid.py の画素 ↔ 方向・近傍・分類(詳細設計 §17.7.5・§17.2.1)。"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

from sv_inference.mesh import grid

VECTORS = Path(__file__).parent / "vectors" / "mesh-grid.json"
W, H = 2048, 1024


def _vectors() -> dict:
    return json.loads(VECTORS.read_text(encoding="utf-8"))


def _cell_grid(depth: list[float], count: list[int], source: str, mask: bool) -> grid.Classified:
    """中央 (500, 1000) の 3 × 3 に値を置いた格子を分類する。"""
    d = np.zeros((H, W), dtype=np.float32)
    c = np.zeros((H, W), dtype=np.uint8)
    m = np.zeros((H, W), dtype=bool)
    d[499:502, 999:1002] = np.asarray(depth, dtype=np.float32).reshape(3, 3)
    c[499:502, 999:1002] = np.asarray(count, dtype=np.uint8).reshape(3, 3)
    m[500, 1000] = mask
    return grid.classify_arrays(d, c, source, m)


def _at(cls: grid.Classified) -> tuple[str, float, bool]:
    kind = "visible" if cls.visible[500, 1000] else "unknown"
    return kind, float(cls.d[500, 1000]), bool(cls.rays[500, 1000])


def test_ut_2130_vectors() -> None:
    """UT-2130 grid.py の画素 ↔ 方向・近傍は mesh-grid.json の全例で TS と同じ答えを返す。"""
    v = _vectors()
    for case in v["pixelToDirection"]:
        got = grid.pixel_direction(case["i"], case["j"], v["width"], v["height"])
        assert np.allclose(got, case["direction"], atol=1e-9, rtol=0)
    for case in v["directionToPixel"]:
        i, j = grid.direction_pixel(np.asarray(case["direction"], dtype=np.float64), v["width"], v["height"])
        assert (int(i), int(j)) == (case["i"], case["j"])
    for case in v["neighbors"]:
        assert grid.neighbor_cells(case["i"], case["j"], v["width"], v["height"]) == \
            [tuple(c) for c in case["cells"]]
    for case in v["classify"]:
        kind, d, rays = _at(_cell_grid(case["depth"], case["count"], case["source"], case["mask"]))
        assert kind == case["class"], case["note"]
        assert math.isclose(d, case["d"], abs_tol=1e-6), case["note"]
        assert rays == case["rays"], case["note"]


def test_ut_2131_yaw() -> None:
    """UT-2131 L での方向は格子の方向を見出しの yaw で −yaw 回したもの。"""
    yaw = math.pi / 2
    a = grid.local_direction(512, 1024, W, H, yaw)
    assert np.allclose(a, [0, -1, 0], atol=2e-3)
    i, j = grid.local_pixel(np.array([1.0, 0.0, 0.0]), W, H, yaw)
    assert int(j) == 1536


def test_ut_2132_classify() -> None:
    """UT-2132 画素の分類は near 無し・点群の格子の count3 < 3・far − near の幅・マスクで「決められない」、他は「見えた」。"""
    one = [0, 0, 0, 0, 4, 0, 0, 0, 0]
    assert _at(_cell_grid([0] * 9, [0] * 9, "cloud", False))[0] == "unknown"  # a
    assert _at(_cell_grid(one, [0, 0, 0, 0, 2, 0, 0, 0, 0], "cloud", False))[0] == "unknown"  # b
    assert _at(_cell_grid(one, [0, 0, 0, 0, 3, 0, 0, 0, 0], "cloud", False))[0] == "visible"
    assert _at(_cell_grid(one, [0] * 9, "tile", False))[0] == "visible"  # c
    near4 = [4.0] * 9
    assert _at(_cell_grid(near4[:4] + [4.30] + near4[5:], [1] * 9, "cloud", False))[0] == "visible"  # d
    assert _at(_cell_grid(near4[:4] + [4.31] + near4[5:], [1] * 9, "cloud", False))[0] == "unknown"
    near10 = [10.0] * 9
    assert _at(_cell_grid(near10[:4] + [10.50] + near10[5:], [1] * 9, "cloud", False))[0] == "visible"  # e
    assert _at(_cell_grid(near10[:4] + [10.51] + near10[5:], [1] * 9, "cloud", False))[0] == "unknown"
    assert _at(_cell_grid(near4, [1] * 9, "cloud", True))[0] == "unknown"  # f
    kind, d, rays = _at(_cell_grid([0.49] * 9, [1] * 9, "cloud", False))  # g
    assert kind == "visible" and not rays
    kind, d, rays = _at(_cell_grid([4.2, 4, 4, 4, 4.1, 4, 4, 4, 4], [1] * 9, "cloud", False))
    assert kind == "visible" and math.isclose(d, 4.0) and rays  # 見えた画素の d は near


def test_ut_w1150_classify_order() -> None:
    """UT-W1150 grid.py の分類の分岐の順(複数の条件が同時に当たる画素)。"""
    assert _at(_cell_grid([4.0] * 9, [0, 0, 0, 0, 1, 0, 0, 0, 0], "cloud", True))[0] == "unknown"  # a
    assert _at(_cell_grid([0] * 9, [0] * 9, "tile", True))[0] == "unknown"  # b
    assert _at(_cell_grid([3, 3, 3, 3, 5, 3, 3, 3, 3], [0] * 9, "tile", False))[0] == "unknown"  # c


def test_neighborhood_wraps_rows_and_columns() -> None:
    """近傍の上下の端は経度を半周ずらし、横は輪(neighborhood の配列の版が neighbor_cells と同じ)。"""
    depth = np.zeros((H, W), dtype=np.float32)
    depth[0, 1024 + 5] = 7.0  # (−1, 5) の折り返し先
    nb = grid.neighborhood(depth, None)
    assert nb.near[0, 5] == np.float32(7.0)
    depth = np.zeros((H, W), dtype=np.float32)
    depth[300, 2047] = 3.0
    assert grid.neighborhood(depth, None).near[300, 0] == np.float32(3.0)

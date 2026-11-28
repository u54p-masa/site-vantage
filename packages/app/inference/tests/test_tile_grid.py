"""試験の側の格子 tests/tile_grid.py と、TS と共有する vectors/tile-grid.json(詳細設計 §19.8・§19.2.1)。"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

import tile_grid

VECTORS = Path(__file__).parent / "vectors" / "tile-grid.json"
SECTIONS = ("grids", "names", "serpentine", "tileAt", "outputOrigin", "rotated")


def _close(a: list[float] | tuple[float, ...], b: list[float], tol: float = 1e-9) -> bool:
    return max(abs(x - y) for x, y in zip(a, b)) <= tol


def test_ut_2571_vectors() -> None:
    """UT-2571 tests/tile_grid.py が tile-grid.json の全部の例を vitest と同じ値で満たす(区分の例が 0 件なら失敗)。"""
    data = json.loads(VECTORS.read_text(encoding="utf-8"))
    for section in SECTIONS:
        assert data.get(section), section
    for case in data["grids"]:
        g = tile_grid.make_grid(tuple(case["size"]), case["tileSize"], case["overlap"])
        assert (g.cols, g.rows) == (case["cols"], case["rows"]), case["note"]
        assert len(g.tiles) == len(case["tiles"])
        for tile, want in zip(g.tiles, case["tiles"]):
            assert (tile.name, tile.col, tile.row) == (want["name"], want["col"], want["row"]), case["note"]
            for box, key in ((tile.core, "core"), (tile.expanded, "expanded")):
                assert _close(box.min, want[key]["min"]) and _close(box.max, want[key]["max"]), case["note"]
    for case in data["names"]:
        assert tile_grid.tile_name(case["col"], case["row"]) == case["name"]
        assert tile_grid.parse_tile_name(case["name"]) == (case["col"], case["row"])
    for case in data["serpentine"]:
        assert tile_grid.serpentine(case["cols"], case["rows"]) == case["order"]
    for case in data["tileAt"]:
        g = tile_grid.make_grid(tuple(case["size"]), case["tileSize"], 1.0)
        assert tile_grid.tile_at(g, *case["point"]) == case["name"], case["note"]
    for case in data["outputOrigin"]:
        g = tile_grid.make_grid(tuple(case["size"]), case["tileSize"], 1.0)
        assert list(tile_grid.output_origin_q(g.tile(case["tile"]))) == case["q"], case["note"]
    for case in data["rotated"]:
        r = tile_grid.site_to_r(np.asarray(case["site"]), case["center"], case["yaw"])
        assert _close(r.tolist(), case["r"]), case["note"]
        back = tile_grid.r_to_site(r, case["center"], case["yaw"])
        assert _close(back.tolist(), case["site"]), case["note"]


def test_parse_tile_name_rejects() -> None:
    """parseTileName の対: 小文字・行 0・行なし・列なし・符号・小数・空・空白を拒む。"""
    for name in ("b3", "B0", "B", "3", "B-1", "B1.5", "", "A 1", "B٣"):
        assert tile_grid.parse_tile_name(name) is None, name

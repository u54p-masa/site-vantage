"""bim/slabs.py の床と天井の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.6)。"""

from __future__ import annotations

import numpy as np
import pytest

from bim_room import CONDITIONS
from sv_inference.bim import geom, slabs
from sv_inference.bim.classify import Decision
from sv_inference.bim.params import check_params
from sv_inference.bim.planes import make_cluster


def _grid(x0: float, x1: float, y0: float, y1: float, z: float, step: float = 0.02) -> np.ndarray:
    xs, ys = np.meshgrid(np.arange(x0, x1, step) + step / 2, np.arange(y0, y1, step) + step / 2)
    return np.column_stack([xs.ravel(), ys.ravel(), np.full(xs.size, z)])


def _decisions(parts: list[tuple[np.ndarray, float, str]]) -> tuple[list[Decision], np.ndarray]:
    pts = np.vstack([p for p, _, _ in parts])
    normals = np.vstack([np.tile([0, 0, nz], (len(p), 1)) for p, nz, _ in parts])
    out, start = [], 0
    for p, _, kind in parts:
        c = make_cluster(pts, normals, np.zeros(len(pts), np.uint8), np.arange(start, start + len(p)), 0.05, 10)
        out.append(Decision(kind, c, None))
        start += len(p)
    return out, pts


def test_ut_2346_outline() -> None:
    """UT-2346 床と天井の輪郭は最大のつながりの外周を 5 cm で単純化し、穴を埋め、自己交差は凸包と印。"""
    p = _grid(0, 8, 0, 6, 0)
    hole = (p[:, 0] > 3) & (p[:, 0] < 4) & (p[:, 1] > 2) & (p[:, 1] < 3)
    dec, pts = _decisions([(p[~hole], 1.0, "floor")])  # a
    a = slabs.fit(dec, pts, CONDITIONS)[0]
    ring = np.asarray(a.params.outline)
    assert len(ring) == 4 and np.abs(ring.min(axis=0)).max() <= 0.05 and np.abs(ring.max(axis=0) - [8, 6]).max() <= 0.05
    dec, pts = _decisions([(np.vstack([p, _grid(9, 11, 0, 2, 0)]), 1.0, "floor")])  # b
    b = np.asarray(slabs.fit(dec, pts, CONDITIONS)[0].params.outline)
    assert b[:, 0].max() <= 8.05
    l_shape = np.vstack([_grid(0, 4, 0, 2, 0), _grid(0, 2, 2, 4, 0)])  # c
    dec, pts = _decisions([(l_shape, 1.0, "floor")])
    c = slabs.fit(dec, pts, CONDITIONS)[0]
    assert len(c.params.outline) == 6 and not c.hull_outline
    for found in (a, c):
        assert check_params("floor", found.params) is None


def test_ut_2346_hull(monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2346 単純化の後の多角形が自己交差なら凸包に替えて hullOutline の印。"""
    monkeypatch.setattr(geom, "simplify_closed", lambda poly, tol: np.array([[0, 0], [8, 6], [8, 0], [0, 6]], float))
    dec, pts = _decisions([(_grid(0, 8, 0, 6, 0, 0.05), 1.0, "floor")])
    d = slabs.fit(dec, pts, CONDITIONS)[0]
    assert d.hull_outline and check_params("floor", d.params) is None


def test_ut_2347_thickness() -> None:
    """UT-2347 床の厚みは 3〜60 cm 下の逆向きの面が 50% 以上重なれば測り、天井は上、無ければ既定値と印。"""
    top = _grid(0, 4, 0, 4, 0.0)
    dec, pts = _decisions([(top, 1.0, "floor"), (_grid(0, 4, 0, 4, -0.2), -1.0, "ceiling")])  # a
    out = slabs.fit(dec, pts, CONDITIONS)
    assert len(out) == 1 and abs(out[0].params.thickness - 0.2) < 1e-6 and not out[0].default_thickness
    for under in (_grid(0, 4, 0, 4, -0.61), _grid(2.1, 6.1, 0, 4, -0.2)):  # b・c(同じ大きさで重なり 50% 未満)
        dec, pts = _decisions([(top, 1.0, "floor"), (under, -1.0, "ceiling")])
        floor = [c for c in slabs.fit(dec, pts, CONDITIONS) if c.kind == "floor"][0]
        assert floor.default_thickness and floor.params.thickness == 0.2
    dec, pts = _decisions([(top, 1.0, "floor")])  # d
    assert slabs.fit(dec, pts, CONDITIONS)[0].default_thickness
    dec, pts = _decisions([(_grid(0, 4, 0, 4, 2.8), -1.0, "ceiling"), (_grid(0, 4, 0, 4, 3.0), 1.0, "floor")])
    ceiling = [c for c in slabs.fit(dec, pts, CONDITIONS) if c.kind == "ceiling"]
    floors = [c for c in slabs.fit(dec, pts, CONDITIONS) if c.kind == "floor"]
    assert (ceiling == [] and abs(floors[0].params.thickness - 0.2) < 1e-6) or \
        abs(ceiling[0].params.thickness - 0.2) < 1e-6
    only_ceiling = _decisions([(_grid(0, 4, 0, 4, 2.8), -1.0, "ceiling"), (_grid(0, 4, 0, 4, 3.0), 1.0, "ceiling")])
    got = slabs.fit(only_ceiling[0], only_ceiling[1], CONDITIONS)
    assert any(not c.default_thickness and abs(c.params.thickness - 0.2) < 1e-6 for c in got)

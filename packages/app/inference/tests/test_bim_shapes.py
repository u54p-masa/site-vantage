"""bim/shapes.py の部材の形(詳細設計 §18.7.10)。"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from sv_inference.bim import params as P
from sv_inference.bim import shapes

VECTORS = Path(__file__).parent / "vectors" / "bim-shapes.json"


def _close(a: float, b: float) -> bool:
    return abs(a - b) <= 1e-6 * max(1.0, abs(b))


def test_ut_2390_vectors() -> None:
    """UT-2390 bim-shapes.json の全部の部材で shapes.py の頂点の数・三角形の数・外接箱・体積が期待と一致する。"""
    cases = json.loads(VECTORS.read_text(encoding="utf-8"))["cases"]
    kinds = set()
    for case in cases:
        member = case["member"]
        kinds.add(member["kind"])
        v, t = shapes.member_mesh(member["kind"], P.params_from_json(member["kind"], member["params"]), (0, 0, 0))
        e = case["expect"]
        assert (len(v), len(t)) == (e["vertices"], e["triangles"]), case["name"]
        assert all(_close(x, y) for x, y in zip(v.min(axis=0), e["bbox"]["min"])), case["name"]
        assert all(_close(x, y) for x, y in zip(v.max(axis=0), e["bbox"]["max"])), case["name"]
        assert _close(shapes.volume(v, t), e["volume"]), case["name"]
        assert v.dtype == np.float32 and t.dtype == np.uint32
    assert kinds == {"wall", "floor", "ceiling", "column", "pipe"}


def test_ut_2390_branches() -> None:
    """UT-2390 耳の切り取りの退化(共線の頂点)と、原点からの相対。"""
    poly = np.array([[0, 0], [1, 0], [2, 0], [2, 1], [0, 1]], float)
    assert len(shapes.ear_clip(poly)) == 3
    wall = P.Wall((100.0, 200.0), (104.0, 200.0), 0.2, 0.0, 3.0)
    v, _ = shapes.member_mesh("wall", wall, (100.0, 200.0, 0.0))
    assert np.allclose(v.min(axis=0), [0, -0.1, 0]) and np.allclose(v.max(axis=0), [4, 0.1, 3])

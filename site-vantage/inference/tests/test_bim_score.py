"""tests/bim_score.py の数え方と同じ部材の判定(詳細設計 §18.8)。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np

import bim_score

VECTORS = Path(__file__).parent / "vectors" / "bim-match.json"


def wall(s: list[float], e: list[float], openings: list[dict[str, Any]] | None = None, name: str = "w") -> dict[str, Any]:
    return {"name": name, "kind": "wall", "params": {"start": s, "end": e, "thickness": 0.15, "bottom": 0.0, "top": 2.8,
                                                     "openings": openings or []},
            "defaultThickness": True, "evidence": {"rmsMm": 1.0, "confidence": 0.5}}


def opening(u: float, w: float, kind: str = "door") -> dict[str, Any]:
    return {"id": "00000000-0000-4000-8000-000000000001", "kind": kind, "u": u, "v": 0.0, "width": w, "height": 2.0}


def test_ut_2359_score() -> None:
    """UT-2359 score_members は same_member の真の対を誤差の費用で 1 対 1 に組み、合否を持たない。"""
    hbeam = {"name": "hBeam", "kind": "column", "scored": False, "hBeam": {},
             "params": {"position": [4.0, 1.5], "section": {"shape": "rect", "width": 0.3, "depth": 0.3, "angle": 0.0},
                        "bottom": 0.0, "top": 2.8}}
    truth = [wall([0, 0], [6, 0], [opening(1.0, 1.0)], "s"), wall([0, 3], [6, 3], name="n"), hbeam]
    # 0.5 と 0.49 の重なりの開口(小さいほうの面積で割る)
    m_both = wall([0, 1.48], [6, 1.48])  # 両方の真に同じ部材(距離 1.48 は使えないので位置で作る)
    members = [wall([0, 0.01], [6, 0.02], [opening(1.5, 1.0)]), wall([0, 3.05], [6, 3.05], [opening(1.51, 1.0)]),
               wall([0, 9], [6, 9])]
    del m_both
    prism = {"kind": "column", "params": {"position": [4.0, 1.5], "section": {"shape": "rect", "width": 0.31,
                                                                              "depth": 0.3, "angle": 0.0},
                                          "bottom": 0.0, "top": 2.8}, "defaultThickness": False,
             "evidence": {"rmsMm": 1.0, "confidence": 0.5}}
    short = wall([3.85, 1.35], [3.85, 1.65])
    members += [prism, short]
    hb = 2
    sources = [np.zeros(10, int), np.ones(10, int), np.zeros(5, int), np.full(10, hb), np.full(10, hb)]
    got = bim_score.score_members(truth, members, used_sources=sources)
    assert sorted((t, m) for t, m, _ in got["pairs"]["wall"]) == [(0, 0), (1, 1)]
    assert sorted(got["false"]["wall"]) == [2, 4] and got["missed"]["wall"] == []
    d = np.array([6.0, 0.01]) / np.hypot(6.0, 0.01)  # 手計算: 真の両端 (0,0)・(6,0) から直線への距離
    hand = [abs(d[0] * (q[1] - 0.01) - d[1] * q[0]) for q in ([0, 0], [6, 0])]
    assert abs(got["wallErrors"][0] - max(hand)) < 1e-12
    assert len(got["openings"]) == 1 and got["openings"][0]["wall"] == [0, 0]
    assert got["missed"]["column"] == [] and got["false"]["column"] == []
    assert got["hBeam"]["members"] == [3, 4] and got["hBeam"]["prism"] == 3 and not got["hBeam"]["residual"]
    assert not any(k in got for k in ("pass", "ok", "passed"))
    half = bim_score.score_members(truth, members, used_sources=[np.zeros(4, int), np.zeros(1, int), np.zeros(1, int),
                                                                np.array([hb, 0]), np.zeros(1, int)])
    assert half["hBeam"]["members"] == [] and not half["hBeam"]["residual"]
    none = bim_score.score_members(truth, members, used_sources=[np.zeros(1, int)] * 5)
    assert none["hBeam"]["members"] == [] and none["hBeam"]["residual"]
    short_only = bim_score.score_members(truth, [short], used_sources=[np.full(3, hb)])
    assert short_only["hBeam"]["members"] == [0] and short_only["hBeam"]["prism"] is None
    assert bim_score.score_members(truth, [])["hBeam"] is None


def test_ut_2360_vectors() -> None:
    """UT-2360 bim-match.json の全部の対で same_member が期待と一致する(Python の側)。"""
    pairs = json.loads(VECTORS.read_text(encoding="utf-8"))["pairs"]
    kinds = set()
    for p in pairs:
        assert bim_score.same_member(p["a"], p["b"]) is p["same"], p["name"]
        assert bim_score.same_member(p["b"], p["a"]) is p["same"], p["name"]
        kinds.add(p["a"]["kind"])
    assert kinds == {"wall", "floor", "ceiling", "column", "pipe"}
    assert {p["same"] for p in pairs} == {True, False}
    assert not bim_score.same_member({"kind": "wall"}, {"kind": "wall"})
    assert not bim_score.same_member({"kind": "object", "params": {}}, {"kind": "object", "params": {}})

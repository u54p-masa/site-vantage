"""bim/pipes.py の配管の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.8)。"""

from __future__ import annotations

import numpy as np

from bim_room import CONDITIONS
from sv_inference.bim import pipes
from sv_inference.bim.classify import Decision
from sv_inference.bim.cylinders import CylinderCluster


def seg(a: tuple[float, float, float], b: tuple[float, float, float], diameter: float = 0.1,
        points: int = 100) -> Decision:
    pa, pb = np.asarray(a, float), np.asarray(b, float)
    d = pb - pa
    length = float(np.linalg.norm(d))
    return Decision("pipe", CylinderCluster(np.arange(points), (pa + pb) / 2, d / length, diameter / 2, length,
                                            np.zeros(8)), None)


def _fit(decisions: list[Decision]) -> list[list[tuple[float, float, float]]]:
    out = pipes.fit(decisions, np.zeros(1000, np.uint8), CONDITIONS)
    return [[tuple(np.round(v, 3)) for v in c.params.axis] for c in out]


def test_ut_2349_merge_and_polyline() -> None:
    """UT-2349 配管は同じ直線の区間をまとめ、端の近い区間を折れ線にし、3 本以上が会う点はまとめない。"""
    merged = pipes.fit([seg((0, 0, 0), (1, 0, 0), 0.1, 100), seg((1.5, 0, 0), (2.5, 0, 0), 0.104, 300)],
                       np.zeros(1000, np.uint8), CONDITIONS)  # a
    assert len(merged) == 1 and abs(merged[0].params.diameters[0] - 0.103) < 1e-9
    assert len(_fit([seg((0, 0, 0), (1, 0, 0)), seg((1.51, 0, 0), (2.5, 0, 0))])) == 2
    b = _fit([seg((0, 0, 0), (2, 0, 0)), seg((2.15, 0.15, 0), (2.15, 2, 0))])
    assert len(b) == 1 and len(b[0]) == 3 and b[0][1] == (2.15, 0.0, 0.0)
    assert len(_fit([seg((0, 0, 0), (2, 0, 0)), seg((2.21, 0.21, 0), (2.21, 2, 0))])) == 2  # c
    d = _fit([seg((0.1, 0, 0), (2, 0, 0)), seg((0, 0.1, 0), (0, 2, 0)), seg((0, 0, 0.1), (0, 0, 2))])
    assert len(d) == 3


def test_ut_w1241_degrees() -> None:
    """UT-W1241 配管のまとめのグラフの次数ごとの分岐。"""
    assert [len(p) for p in _fit([seg((0, 0, 0), (2, 0, 0))])] == [2]  # a
    assert [len(p) for p in _fit([seg((0, 0, 0), (2, 0, 0)), seg((2.1, 0.1, 0), (2.1, 2, 0))])] == [3]  # b
    z = _fit([seg((0, 0, 0), (2, 0, 0)), seg((2.1, 0.1, 0), (2.1, 2, 0)), seg((2.2, 2.1, 0), (4, 2.1, 0))])  # c
    assert [len(p) for p in z] == [4]
    three = _fit([seg((0.1, 0, 0), (2, 0, 0)), seg((0, 0.1, 0), (0, 2, 0)), seg((0, 0, 0.1), (0, 0, 2))])
    assert [len(p) for p in three] == [2, 2, 2]  # d 次数 3 の点(3 本が会う)は折れ線にしない
    assert pipes._closest(pipes.Segment(np.zeros(3), np.array([1.0, 0, 0]), 0.1, 1, np.zeros(1)),
                          pipes.Segment(np.zeros(3) + [0, 1, 0], np.array([1.0, 1, 0]), 0.1, 1, np.zeros(1))) is None
    ring = _fit([seg((0, 0, 0), (2, 0, 0)), seg((2.1, 0.1, 0), (2.1, 2, 0)), seg((2.0, 2.1, 0), (0.1, 2.1, 0)),
                 seg((0.0, 2.0, 0), (0.0, 0.1, 0))])
    assert sum(len(p) - 1 for p in ring) == 4  # 輪はどこかで切る

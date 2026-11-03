"""bim/classify.py の種類の決定(詳細設計 §18.7.6、機能設計 §17.5.3)。"""

from __future__ import annotations

import math

import numpy as np

from bim_room import CONDITIONS
from sv_inference.bim import classify
from sv_inference.bim.cylinders import CylinderCluster
from sv_inference.bim.planes import PlaneCluster


def counts(total: int, **kinds: int) -> np.ndarray:
    out = np.zeros(8, np.int64)
    for name, n in kinds.items():
        out[classify.LABEL_INDEX[name]] = n
    out[0] = total - out.sum()
    return out


def horizontal(z: float, xy: tuple[float, float], labels: np.ndarray, normal_z: float = 1.0,
               cover: tuple[float, float, float, float] | None = None) -> PlaneCluster:
    footprint = None
    if cover is not None:
        x0, y0, x1, y1 = cover
        footprint = (np.ones((int(round((y1 - y0) / 0.05)), int(round((x1 - x0) / 0.05))), bool), (x0, y0), 0.05)
    return PlaneCluster(np.zeros(1, np.int64), np.array([0, 0, normal_z]), -z * normal_z, "horizontal", 4.0, 2.0,
                        np.array([xy[0], xy[1], z]), labels, footprint)


def vertical(width: float, labels: np.ndarray) -> PlaneCluster:
    return PlaneCluster(np.zeros(1, np.int64), np.array([1.0, 0, 0]), 0.0, "vertical", width * 2, width,
                        np.array([0, 0, 1.0]), labels)


def cylinder(direction: tuple[float, float, float], radius: float, length: float, labels: np.ndarray,
             point: tuple[float, float, float] = (0.0, 0.0, 1.1)) -> CylinderCluster:
    d = np.asarray(direction, float)
    return CylinderCluster(np.zeros(1, np.int64), np.asarray(point, float), d / np.linalg.norm(d), radius, length,
                           labels)


def _one(planes: list[PlaneCluster], cyl: list[CylinderCluster] | None = None, panos: list | None = None,
         center_z: float = 1.4) -> list[classify.Decision]:
    out, _ = classify.decide(planes, cyl or [], np.array(panos if panos is not None else []).reshape(-1, 3),
                             center_z, CONDITIONS)
    return out


PANOS = [[0, 0, 1.5], [10, 0, 3.0]]


def test_ut_2338_horizontal() -> None:
    """UT-2338 水平の面は最も近いパノラマより低ければ床・高ければ天井で、ラベル 50% 以上ならその種類。"""
    none = counts(100)
    a = _one([horizontal(0.0, (1, 0), none)], panos=PANOS)[0]
    assert (a.kind, a.label_ratio) == ("floor", None)
    assert _one([horizontal(2.5, (9, 0), none)], panos=PANOS)[0].kind == "floor"
    c = _one([horizontal(0.0, (1, 0), counts(100, ceiling=60, floor=40))], panos=PANOS)[0]
    assert (c.kind, c.label_ratio) == ("ceiling", 0.6)
    d = _one([horizontal(0.0, (1, 0), counts(100, ceiling=9))], panos=PANOS)[0]
    assert (d.kind, d.label_ratio) == ("floor", None)
    assert _one([horizontal(2.8, (1, 0), none)], center_z=1.4)[0].kind == "ceiling"


def test_ut_2339_vertical() -> None:
    """UT-2339 鉛直の面は幅 1.2 m で壁と角柱の面の候補に分け、幅 1.2 m 以下の面はラベルで種類を変えない。"""
    none = counts(100)
    assert _one([vertical(1.21, none)])[0].kind == "wall"
    assert _one([vertical(1.21, counts(100, column=50))])[0].kind == "prism"
    for labels in (none, counts(100, wall=50), counts(100, door=100), counts(100, wall=100)):
        assert _one([vertical(1.2, labels)])[0].kind == "prism"
    wall = _one([vertical(1.5, counts(100, wall=80, column=20))])[0]
    assert (wall.kind, wall.label_ratio) == ("wall", 0.8)


def test_ut_2340_cylinders() -> None:
    """UT-2340 円柱は鉛直 5° 以内・半径 0.1 m 以上・長さが床から天井の 80% か 2 m 以上で丸柱、他は半径 0.3 m 以下の配管。"""
    none = counts(100)
    slabs = [horizontal(0.0, (0, 0), none, 1.0, (-1, -1, 1, 1)), horizontal(2.2, (0, 0), none, -1.0, (-1, -1, 1, 1))]
    panos = [[3, 3, 1.5]]

    def kind(c: CylinderCluster, with_slabs: bool = True) -> str | None:
        out = _one(slabs if with_slabs else [], [c], panos=panos)
        found = [d for d in out if isinstance(d.cluster, CylinderCluster)]
        return found[0].kind if found else None

    up = (0, 0, 1)
    assert kind(cylinder(up, 0.175, 1.76, none)) == "column"  # a
    assert kind(cylinder(up, 0.175, 1.75, none)) == "pipe"  # b
    assert kind(cylinder(up, 0.175, 2.0, none, (5, 5, 1.1))) == "column"  # c
    assert kind(cylinder(up, 0.175, 1.99, none, (5, 5, 1.1))) == "pipe"
    tilt = math.radians(5.1)
    assert kind(cylinder((math.sin(tilt), 0, math.cos(tilt)), 0.175, 1.76, none)) == "pipe"  # d
    assert kind(cylinder(up, 0.099, 1.76, none)) == "pipe"  # e
    assert kind(cylinder((1, 0, 0), 0.05, 1.0, none)) == "pipe"  # f
    assert kind(cylinder((1, 0, 0), 0.31, 1.0, none)) is None  # g
    assert kind(cylinder(up, 0.175, 1.76, counts(100, pipe=60))) == "pipe"  # h
    assert kind(cylinder((1, 0, 0), 0.05, 1.0, counts(100, column=60))) == "pipe"  # i
    assert kind(cylinder(up, 0.05, 2.5, counts(100, column=60))) == "column"  # 柱のラベルで軸と長さを満たす細い円柱
    _, unused = classify.decide([], [cylinder((1, 0, 0), 0.31, 1.0, none)], np.zeros((0, 3)), 1.4, CONDITIONS)
    assert unused == 1


def test_ut_w1240_branches() -> None:
    """UT-W1240 decide の表の行ごとの分岐とラベルの割合の境(10%・50%)。"""
    a10 = _one([horizontal(0.0, (1, 0), counts(1000, ceiling=100))], panos=PANOS)[0]
    a999 = _one([horizontal(0.0, (1, 0), counts(10000, ceiling=999))], panos=PANOS)[0]
    assert (a10.kind, a999.kind, a999.label_ratio) == ("ceiling", "floor", None)
    b50 = _one([horizontal(2.0, (1, 0), counts(10000, floor=5000, wall=5000))], panos=PANOS)[0]
    b4999 = _one([horizontal(2.0, (1, 0), counts(10000, floor=4999, wall=5001))], panos=PANOS)[0]
    assert (b50.kind, b4999.kind) == ("floor", "ceiling")
    c = _one([], [cylinder((0, 0, 1), 0.175, 2.0, counts(100))])
    assert c[0].kind == "column"
    assert _one([], []) == []
    assert classify.label_shares(np.zeros(8), 0.1) is None

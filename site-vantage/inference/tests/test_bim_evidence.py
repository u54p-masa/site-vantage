"""bim/evidence.py の確度と根拠(詳細設計 §18.7.8、機能設計 §17.5.9)。"""

from __future__ import annotations

import numpy as np

from bim_room import CONDITIONS
from sv_inference.bim import evidence
from sv_inference.bim.occupancy import Occupancy
from sv_inference.bim.params import Candidate, CircleSection, Column, Pipe, RectSection, Slab, Wall

WALL = Wall((0.0, 0.0), (1.0, 0.0), 0.15, 0.0, 1.0)


def _wall_points() -> np.ndarray:
    """面 y = 0.075 の 5 cm のセル 400 のうち 300 に点、面からの距離は ±6 mm。"""
    cells = [(i, j) for i in range(20) for j in range(20)][:300]
    out = []
    for k, (i, j) in enumerate(cells):
        sign = 1 if k % 2 else -1
        out.append([i * 0.05 + 0.025, 0.075 + sign * 0.006, j * 0.05 + 0.025])
    return np.array(out)


def test_ut_2350_measure() -> None:
    """UT-2350 根拠の残差・被覆・ラベルの一致と確度の 2 つの式。"""
    p = _wall_points()
    occ = Occupancy(p, 0.05, (-1, -1, -1), (2, 2, 2))
    for ratio, conf in ((0.9, 0.64), (None, 0.575)):
        for default in (True, False):
            c = Candidate("wall", WALL, default, np.arange(len(p)), np.arange(len(p)), ratio)
            m = evidence.measure([c], p, occ, np.zeros((0, 3)), (), CONDITIONS)[0]
            e = m.evidence
            assert abs(e.rms_mm - 6.0) < 1e-6 and abs(e.p95_mm - 6.0) < 1e-6 and abs(e.coverage - 0.75) < 1e-12
            assert abs(e.confidence - conf) < 1e-9 and e.points == len(p) and e.label_ratio == ratio
            assert m.default_thickness is default


def test_ut_2351_panoramas(monkeypatch: object) -> None:
    """UT-2351 証拠のパノラマは見本 200 点まで・15 m 以内・見える割合 50% 以上を、割合の高い順・距離の近い順に 5 枚まで。"""
    p = _wall_points()
    occ = Occupancy(np.zeros((0, 3)), 0.05, (-1, -1, -1), (2, 2, 2))
    panos = [[0.5, 0.075 + d, 0.5] for d in (2, 4, 6, 8, 10, 12, 14)] + [[0.5, 15.175, 0.5], [0.5, 3.075, 0.5],
                                                                       [0.5, 5.075, 0.5]]
    blocked_ratio = {7: 0.0, 8: 0.5, 9: 0.51}
    calls: dict[int, int] = {}
    real = occ.blocked_many

    def counting(start: np.ndarray, end: np.ndarray, margin: float = 0.1) -> np.ndarray:
        k = int(np.argmin(np.linalg.norm(np.asarray(panos) - end[0], axis=1)))
        calls[k] = calls.get(k, 0) + len(start)
        out = real(start, end, margin)
        out[: int(round(blocked_ratio.get(k, 0.0) * len(out)))] = True
        return out

    occ.blocked_many = counting  # type: ignore[method-assign]
    many = np.vstack([p, p + [0, 0, 0]])
    c = Candidate("wall", WALL, True, np.arange(len(many)), np.arange(len(many)), None)
    e = evidence.measure([c], many, occ, np.asarray(panos, float), tuple(range(10)), CONDITIONS)[0].evidence
    assert len(e.panoramas) == 5
    order = [(-x.visible_ratio, x.distance) for x in e.panoramas]
    assert order == sorted(order)
    ids = [x.image_id for x in e.panoramas]
    assert 7 not in ids and 9 not in ids
    assert all(v <= 200 for v in calls.values())


def test_ut_2351_shapes() -> None:
    """UT-2351 残差と被覆の面(床・丸柱・角柱・配管)と、点の無い部材。"""
    occ = Occupancy(np.zeros((0, 3)), 0.05, (-1, -1, -1), (2, 2, 2))
    xs, ys = np.meshgrid(np.arange(0, 1, 0.05) + 0.025, np.arange(0, 1, 0.05) + 0.025)
    floor = np.column_stack([xs.ravel(), ys.ravel(), np.full(xs.size, 0.003)])
    theta = np.linspace(0, 2 * np.pi, 64, endpoint=False)
    circle = np.column_stack([0.2 * np.cos(theta), 0.2 * np.sin(theta), np.full(64, 1.0)])
    square = np.array([[0.2, 0.0, 1.0], [0.0, 0.2, 1.0], [-0.2, 0.0, 1.0], [0.0, -0.2, 1.0], [0.25, 0.0, 1.0],
                       [0.1, 0.1, 1.0]])
    pipe = np.column_stack([np.linspace(0, 1, 50), 0.05 * np.cos(theta[:50]), 2 + 0.05 * np.sin(theta[:50])])
    cases = [
        ("floor", Slab(((0, 0), (1, 0), (1, 1), (0, 1)), 0.0, 0.2), floor, 3.0),
        ("ceiling", Slab(((0, 0), (1, 0), (1, 1), (0, 1)), 0.0, 0.2), floor, 3.0),
        ("column", Column((0, 0), CircleSection(0.4), 0.0, 2.0), circle, 0.0),
        ("column", Column((0, 0), RectSection(0.4, 0.4, 0.0), 0.0, 2.0), square, None),
        ("pipe", Pipe(((0, 0, 2), (1, 0, 2)), (0.1,)), pipe, 0.0),
    ]
    for kind, params, pts, rms in cases:
        c = Candidate(kind, params, False, np.arange(len(pts)), np.arange(len(pts)), None)
        e = evidence.measure([c], pts, occ, np.array([[0.5, 0.5, 1.0]]), (1,), CONDITIONS)[0].evidence
        if rms is not None:
            assert abs(e.rms_mm - rms) < 1e-6
        assert 0 < e.coverage <= 1 and e.panoramas[0].image_id == 1
    empty = Candidate("wall", WALL, True, np.zeros(0, int), np.zeros(0, int), None)
    e = evidence.measure([empty], np.zeros((0, 3)), occ, np.zeros((0, 3)), (), CONDITIONS)[0].evidence
    assert e.coverage == 0.0 and e.rms_mm == 0.0 and e.panoramas == ()

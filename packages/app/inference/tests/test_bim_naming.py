"""bim/naming.py の外接箱・名前の候補・確度と根拠(詳細設計 §20.7.8、機能設計 §19.4.7・§19.5.2)。期待値は手計算。"""

from __future__ import annotations

import math

import numpy as np
import pytest

from sv_inference.bim import naming


def _rect(w: float, d: float, angle_deg: float, step: float = 0.05, center: tuple[float, float] = (0.0, 0.0)
          ) -> np.ndarray:
    """w × d の矩形(角と縁を含む)の点を angle 回して center に置く。"""
    u = np.linspace(-w / 2, w / 2, int(round(w / step)) + 1)
    v = np.linspace(-d / 2, d / 2, int(round(d / step)) + 1)
    uu, vv = np.meshgrid(u, v)
    a = math.radians(angle_deg)
    x = uu.ravel() * math.cos(a) - vv.ravel() * math.sin(a)
    y = uu.ravel() * math.sin(a) + vv.ravel() * math.cos(a)
    return np.stack([x + center[0], y + center[1]], axis=1)


@pytest.mark.parametrize("offset", [(0.0, 0.0), (1e6, -1e6)])
def test_ut_2746_min_area_box(offset: tuple[float, float]) -> None:
    """UT-2746 min_area_box は水平の凸包の辺ごとの矩形の最小を採り、角を 0 以上 90° 未満に収める(遠い座標でも同じ)。"""
    a = naming.min_area_box(_rect(0.5, 0.5, 30, center=offset), np.zeros(121))
    assert a.yaw == pytest.approx(math.radians(30), abs=1e-6)
    assert a.size[:2] == pytest.approx((0.5, 0.5), abs=1e-6)
    pts = _rect(1.0, 0.6, 120, center=offset)
    b = naming.min_area_box(pts, np.zeros(len(pts)))
    assert b.yaw == pytest.approx(math.radians(30), abs=1e-6) and b.size[:2] == pytest.approx((0.6, 1.0), abs=1e-6)
    pts = _rect(1.0, 0.6, 0, center=offset)
    z = np.linspace(0.1, 0.9, len(pts))
    c = naming.min_area_box(pts, z)
    assert c.yaw == pytest.approx(0.0, abs=1e-6) and c.size == pytest.approx((1.0, 0.6, 0.8), abs=1e-6)
    assert c.center[2] == pytest.approx(0.5, abs=1e-6)
    assert c.center[:2] == pytest.approx(offset, abs=1e-6)
    for box in (a, b, c):
        assert 0 <= box.yaw < math.pi / 2


def test_ut_2747_name_candidate() -> None:
    """UT-2747 名前の候補は 0 を除いたラベルの割合の最大が閾値以上のときで、同じ割合は番号の小さいほう。"""
    known = {2, 3, 5}
    a = np.array([3] * 500 + [0] * 500, np.uint8)
    assert naming.name_candidate(a, known, 0.5) == {"no": 3, "ratio": 0.5}
    b = np.array([3] * 499 + [0] * 501, np.uint8)
    assert naming.name_candidate(b, known, 0.5) is None
    c = np.array([5] * 500 + [2] * 500, np.uint8)
    assert naming.name_candidate(c, known, 0.5) == {"no": 2, "ratio": 0.5}
    assert naming.name_candidate(np.zeros(1000, np.uint8), known, 0.5) is None
    assert naming.name_candidate(np.array([7] * 1000, np.uint8), known, 0.5) is None  # 表に無い番号は数えない


def test_ut_2748_confidence_and_evidence() -> None:
    """UT-2748 確度は名前の候補の有無で 2 つの式、点の量は min(1, 代表の点 ÷ 2,000)、補った面の割合は面積の比。"""
    assert naming.confidence(1000, 0.25, 0.6) == pytest.approx(0.4 * 0.5 + 0.4 * 0.75 + 0.2 * 0.6)
    assert naming.confidence(4000, 0.0, None) == pytest.approx(1.0)
    vertices = np.array([[0, 0, 0], [2, 0, 0], [0, 3, 0], [0, 0, 1], [2, 0, 1]], dtype=np.float64)
    faces = np.array([[0, 1, 2], [0, 1, 3]])  # 面積 3 と 1
    flags = np.array([2, 0], np.uint8)
    assert naming.filled_ratio(vertices, faces, flags) == pytest.approx(0.75)
    labels = np.array([4] * 600 + [0] * 400, np.uint8)
    candidate, filled, conf = naming.describe(labels, {4}, 0.5, 1000, vertices, faces, flags)
    assert candidate == {"no": 4, "ratio": 0.6} and filled == pytest.approx(0.75)
    assert conf == pytest.approx(0.4 * 0.5 + 0.4 * 0.25 + 0.2 * 0.6)
    assert naming.filled_ratio(vertices, np.zeros((0, 3), int), np.zeros(0, np.uint8)) == 0.0
    assert naming.filled_ratio(np.zeros((3, 3)), np.array([[0, 1, 2]]), np.array([2], np.uint8)) == 0.0


def test_ut_w1444_naming_branches() -> None:
    """UT-W1444 補う点が塊の外にあるとき・補う点が無いとき・ラベルの表が空のときの分岐と、退化した点の外接箱。"""
    pts = _rect(1.0, 0.6, 0)
    supp = pts[pts[:, 1] <= -0.3 + 1e-9].copy()
    supp[:, 1] -= 0.02  # 塊の点の水平の範囲より 2 cm 外
    with_supp = naming.min_area_box(np.vstack([pts, supp]), np.zeros(len(pts) + len(supp)))  # a
    without = naming.min_area_box(pts, np.zeros(len(pts)))  # b
    assert with_supp.size[1] == pytest.approx(0.62, abs=1e-6) and without.size[1] == pytest.approx(0.6, abs=1e-6)
    assert with_supp.center[1] == pytest.approx(-0.01, abs=1e-6)
    labels = np.array([1] * 1000, np.uint8)
    candidate, _, conf = naming.describe(labels, frozenset(), 0.5, 1000, np.zeros((3, 3)), np.array([[0, 1, 2]]),
                                         np.zeros(1, np.uint8))  # c
    assert candidate is None and conf == pytest.approx(0.5 * 0.5 + 0.5 * 1.0)
    assert naming.name_candidate(np.zeros(0, np.uint8), {1}, 0.5) is None
    one = naming.min_area_box(np.array([[1.0, 2.0]]), np.array([3.0]))
    assert one.size == pytest.approx((naming.SIZE_MIN,) * 3) and one.center == pytest.approx((1.0, 2.0, 3.0))
    line = naming.min_area_box(np.array([[0.0, 0.0], [1.0, 1.0]]), np.array([0.0, 1.0]))
    assert line.size[0] == pytest.approx(math.sqrt(2)) and line.yaw == pytest.approx(math.pi / 4)
    flat = naming.min_area_box(np.array([[0.0, 0.0], [1.0, 0.0], [2.0, 0.0]]), np.zeros(3))
    assert flat.size[0] == pytest.approx(2.0) and flat.yaw == 0.0

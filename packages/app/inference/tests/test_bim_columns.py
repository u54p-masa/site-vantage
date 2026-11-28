"""bim/columns.py の柱の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.7)。"""

from __future__ import annotations

import math

import numpy as np

from bim_room import CONDITIONS, cylinder_points
from sv_inference.bim import columns, cylinders
from sv_inference.bim.classify import Decision
from sv_inference.bim.params import Candidate, RectSection, Slab
from sv_inference.bim.planes import make_cluster

SLABS = [Candidate("floor", Slab(((0, 0), (9, 0), (9, 9)), 0.0, 0.2), True, np.zeros(0, int), np.zeros(0, int), None),
         Candidate("ceiling", Slab(((0, 0), (9, 0), (9, 9)), 2.8, 0.2), True, np.zeros(0, int), np.zeros(0, int), None)]
ANGLE = math.radians(30)
CENTER = np.array([2.0, 2.0])


def _frame(angle: float) -> tuple[np.ndarray, np.ndarray]:
    a = np.array([math.cos(angle), math.sin(angle)])
    return a, np.array([-a[1], a[0]])


def _face(along: np.ndarray, normal: np.ndarray, middle: np.ndarray, width: float, rows: int = 140,
          t0: float = -0.5, t1: float = 0.5) -> tuple[np.ndarray, np.ndarray]:
    """中心 middle・向き along・幅 width の鉛直の面(t0〜t1 の範囲だけ)。"""
    ts = np.linspace(t0 * width, t1 * width, max(2, int(round((t1 - t0) * width / 0.01)) + 1))
    zs = np.linspace(0.0, 2.8, rows)
    tt, zz = np.meshgrid(ts, zs)
    xy = middle[None, :] + tt.ravel()[:, None] * along[None, :]
    return np.column_stack([xy, zz.ravel()]), np.tile([normal[0], normal[1], 0.0], (xy.shape[0], 1))


def _prism_faces(sides: list[str], w: float = 0.4, d: float = 0.6, angle: float = ANGLE,
                 center: np.ndarray = CENTER) -> list[tuple[np.ndarray, np.ndarray]]:
    a, b = _frame(angle)
    table = {"+a": (b, a, center + a * w / 2, d), "-a": (b, -a, center - a * w / 2, d),
             "+b": (a, b, center + b * d / 2, w), "-b": (a, -b, center - b * d / 2, w)}
    return [_face(*table[s][:3], table[s][3]) for s in sides]


def _fit(parts: list[tuple[np.ndarray, np.ndarray]], round_column: bool = False,
         ) -> tuple[list[Candidate], list[Decision], np.ndarray]:
    pts = np.vstack([p for p, _ in parts])
    normals = np.vstack([n for _, n in parts])
    labels = np.zeros(len(pts), np.uint8)
    decisions, start = [], 0
    for p, _ in parts:
        index = np.arange(start, start + len(p))
        start += len(p)
        if round_column:
            out, _ = cylinders.extract(pts, normals, labels, index, CONDITIONS, np.random.default_rng(0))
            decisions += [Decision("column", c, None) for c in out]
        else:
            decisions.append(Decision("prism", make_cluster(pts, normals, labels, index, 0.05, 10), None))
    out, returned = columns.fit(decisions, pts, labels, SLABS, CONDITIONS)
    return out, returned, pts


def _rect_ok(c: Candidate, w: float, d: float, angle: float, center: np.ndarray, tol: float) -> bool:
    s = c.params.section
    assert isinstance(s, RectSection)
    turn = (s.angle - angle) % (math.pi / 2)
    turn = min(turn, math.pi / 2 - turn)
    dims = (s.width, s.depth) if abs(((s.angle - angle) % math.pi) - math.pi / 2) > math.pi / 4 else (s.depth, s.width)
    return (np.linalg.norm(np.array(c.params.position) - center) <= tol and abs(dims[0] - w) <= tol
            and abs(dims[1] - d) <= tol and math.degrees(turn) <= 1.0)


def test_ut_2348_prisms() -> None:
    """UT-2348 角柱は直交か平行の 2〜4 面から断面を作り、外接の矩形の中の面を吸い、平行 2 面と 1 面と吸われない面は壁へ戻す。"""
    out, returned, _ = _fit(_prism_faces(["+a", "-a", "+b", "-b"]))  # a
    assert len(out) == 1 and returned == [] and _rect_ok(out[0], 0.4, 0.6, ANGLE, CENTER, 0.01)
    assert (out[0].params.bottom, out[0].params.top) == (0.0, 2.8)
    out, returned, _ = _fit(_prism_faces(["+a", "+b"]))  # b
    assert len(out) == 1 and returned == []
    s = out[0].params.section
    assert sorted([round(s.width, 2), round(s.depth, 2)]) == [0.4, 0.6]
    for sides in (["+a", "-a"], ["+b"]):  # c・d
        out, returned, _ = _fit(_prism_faces(sides))
        assert out == [] and len(returned) == len(sides)


def test_ut_2348_round() -> None:
    """UT-2348 e 丸柱は円柱の塊の径(誤差 2 mm)で、下端と上端を床と天井にそろえる。"""
    p, n = cylinder_points((5, 5, 0.05), (5, 5, 2.75), 0.175, 0.01, 0.001, np.random.default_rng(0))
    out, _, _ = _fit([(p, n)], round_column=True)
    assert len(out) == 1
    c = out[0].params
    assert abs(c.section.diameter - 0.35) <= 0.002 and (c.bottom, c.top) == (0.0, 2.8)


def test_ut_2348_absorb() -> None:
    """UT-2348 f〜i 外接の矩形を 5 cm 広げた中に点の 90% 以上が入る面だけを吸い、断面を変えない。"""
    a, b = _frame(ANGLE)
    base = _prism_faces(["+a", "-a", "+b", "-b"])
    plain, _, _ = _fit(base)
    inner = _face(b, -a, CENTER + a * 0.05, 0.3)  # f
    out, returned, _ = _fit(base + [inner])
    assert returned == [] and out[0].params == plain[0].params and len(out[0].used) == len(plain[0].used) + len(inner[0])
    outside = _face(b, -a, CENTER + a * (0.2 + 0.05 + 0.01 + 0.0), 0.3)  # g 広げた境から外へ 1 cm
    out, returned, _ = _fit(base + [outside])
    assert len(returned) == 1 and out[0].params == plain[0].params
    width = 0.5
    mid = CENTER - b * (0.3 + 0.05 - 0.89 * width) + b * (width / 2)  # h 点の 89% が広げた矩形に入る
    partial = _face(b, -a, mid - b * 0.0 + a * 0.05, width)
    out, returned, _ = _fit(base + [partial])
    assert len(returned) == 1
    near = _prism_faces(["+a", "-b"], 0.4, 0.4, 0.0, np.array([0.65, -0.25]))  # i(隣り合う 2 面の角柱)
    four = _prism_faces(["+a", "-a", "+b", "-b"], 0.4, 0.4, 0.0, np.array([0.2, 0.2]))
    shared = _face(np.array([0.0, 1.0]), np.array([-1.0, 0.0]), np.array([0.425, -0.025]), 0.04)
    out, returned, pts = _fit(four + near + [shared])
    assert len(out) == 2 and returned == []
    start = sum(len(p) for p, _ in four + near)
    owners = [c for c in out if np.isin(np.arange(start, len(pts)), c.used).all()]
    assert len(owners) == 1 and len(owners[0].frame["prism"].group) == 4


def test_ut_2348_snap() -> None:
    """UT-2348 そろえは snapDistance 以内の最も近い高さだけ。"""
    assert columns.snap(0.05, [0.0, 0.3], 0.1) == 0.0 and columns.snap(0.5, [0.0], 0.1) == 0.5


def _box_faces(center: tuple[float, float], w: float, d: float, z0: float, z1: float) -> list[tuple[np.ndarray, np.ndarray]]:
    """軸にそろえた箱(x の幅 w・y の奥行き d・高さ z0〜z1)の 4 つの側面の点(1 cm)と外向きの法線。"""
    out = []
    zs = np.arange(z0, z1, 0.01) + 0.005
    cx, cy = center
    for sx in (1.0, -1.0):
        y, z = np.meshgrid(np.arange(cy - d / 2, cy + d / 2, 0.01) + 0.005, zs)
        pts = np.column_stack([np.full(y.size, cx + sx * w / 2), y.ravel(), z.ravel()])
        out.append((pts, np.tile([sx, 0.0, 0.0], (len(pts), 1))))
    for sy in (1.0, -1.0):
        x, z = np.meshgrid(np.arange(cx - w / 2, cx + w / 2, 0.01) + 0.005, zs)
        pts = np.column_stack([x.ravel(), np.full(x.size, cy + sy * d / 2), z.ravel()])
        out.append((pts, np.tile([0.0, sy, 0.0], (len(pts), 1))))
    return out


def test_ut_8607_height_overlap() -> None:
    """UT-8607 高さの範囲が長いほうの 50% 以上重ならない面どうしは 1 つの角柱に組まない(床に置いた低い箱と、隣の全高の柱)。"""
    column = _box_faces((4.0, 1.5), 0.3, 0.3, 0.0, 2.8)  # 合成の部屋の H 形鋼の柱の外接の矩形
    box = _box_faces((4.0, 0.9), 1.0, 0.6, 0.0, 0.8)  # 箱つきの部屋の箱 A(箱の -y と柱の +y が平行で 1.05 m)
    out, returned, _ = _fit(column + box)
    assert returned == []
    got = sorted(((round(c.params.position[0], 2), round(c.params.position[1], 2), round(c.params.top, 2)) for c in out))
    assert got == [(4.0, 0.9, 0.8), (4.0, 1.5, 2.8)]
    for c in out:
        s = c.params.section
        dims = sorted([round(s.width, 2), round(s.depth, 2)])
        assert dims == ([0.6, 1.0] if c.params.top < 1 else [0.3, 0.3])
    tall = _box_faces((4.0, 0.9), 1.0, 0.6, 0.0, 1.6)  # 高さの重なりが長いほうの 50% 以上(1.6 / 2.8)なら従来どおり組む
    out, _, _ = _fit(column + tall)
    assert len(out) == 1

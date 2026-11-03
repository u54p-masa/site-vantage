"""bim/walls.py の壁の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.4)。"""

from __future__ import annotations

import math

import numpy as np

from bim_room import CONDITIONS
from sv_inference.bim import columns, walls
from sv_inference.bim.classify import Decision
from sv_inference.bim.params import Candidate, Slab
from sv_inference.bim.planes import make_cluster

SLABS = [Candidate("floor", Slab(((0, 0), (9, 0), (9, 9)), 0.0, 0.2), True, np.zeros(0, int), np.zeros(0, int), None),
         Candidate("ceiling", Slab(((0, 0), (9, 0), (9, 9)), 2.8, 0.2), True, np.zeros(0, int), np.zeros(0, int), None)]


class Scene:
    """面の点を足していき、塊と決定を作る。"""

    def __init__(self) -> None:
        self.points: list[np.ndarray] = []
        self.normals: list[np.ndarray] = []
        self.labels: list[np.ndarray] = []
        self.rng = np.random.default_rng(0)

    def face(self, x0: float, x1: float, offset: float, normal: tuple[float, float], z0: float = 0.0, z1: float = 2.8,
             angle_deg: float = 0.0, tilt_deg: float = 0.0, label: dict[int, float] | None = None,
             spacing: float = 0.02) -> np.ndarray:
        """法線 (0, ±1) の面(y = offset、x0〜x1)を angle_deg だけ z の周りに回し、tilt_deg だけ倒した点。"""
        cols, rows = int(round((x1 - x0) / spacing)) + 1, int(round((z1 - z0) / spacing))
        n_u = cols * rows
        u = np.repeat(np.linspace(x0, x1, cols), rows)  # 両端を含む(切れ目は面の端から端)
        z = self.rng.uniform(z0, z1, n_u)
        y = np.full(n_u, offset) + z * math.tan(math.radians(tilt_deg))
        a = math.radians(angle_deg)
        p = np.column_stack([u * math.cos(a) - y * math.sin(a), u * math.sin(a) + y * math.cos(a), z])
        n = np.tile([-normal[1] * math.sin(a), normal[1] * math.cos(a), 0.0], (n_u, 1))
        lab = np.zeros(n_u, np.uint8)
        if label:
            kinds = self.rng.choice(list(label), size=n_u, p=list(label.values()))
            lab = kinds.astype(np.uint8)
        start = sum(len(q) for q in self.points)
        self.points.append(p)
        self.normals.append(n)
        self.labels.append(lab)
        return np.arange(start, start + n_u)

    def arrays(self) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        return np.vstack(self.points), np.vstack(self.normals), np.concatenate(self.labels)

    def fit(self, groups: list[np.ndarray], returned: list[np.ndarray] | None = None) -> list[Candidate]:
        p, n, lab = self.arrays()

        def decision(index: np.ndarray, kind: str) -> Decision:
            c = make_cluster(p, n, lab, index, 0.05, 10)
            assert c is not None
            return Decision(kind, c, None)

        return walls.fit([decision(g, "wall") for g in groups], [decision(g, "prism") for g in returned or []],
                         p, n, lab, SLABS, CONDITIONS)


def _lengths(found: list[Candidate]) -> list[float]:
    return sorted(round(c.params.length, 1) for c in found)  # type: ignore[union-attr]


def test_ut_2341_single_face() -> None:
    """UT-2341 壁 1 面は当て直した平面と u の区間(0.5 m 以下の切れ目を埋める)で、既定の厚みと既定値の印を付ける。"""
    s = Scene()
    a = np.concatenate([s.face(0, 3, 0, (0, 1)), s.face(3.5, 6, 0, (0, 1))])
    found = s.fit([a])
    assert _lengths(found) == [6.0]
    w = found[0].params
    assert found[0].default_thickness and w.thickness == 0.15 and abs(w.start[1] + 0.075) < 0.002
    s = Scene()
    b = np.concatenate([s.face(0, 3, 0, (0, 1)), s.face(3.6, 5, 0, (0, 1))])
    assert _lengths(s.fit([b])) == [1.4, 3.0]
    s = Scene()
    c = s.fit([s.face(0, 4, 0, (0, 1), 0.05, 2.75)])[0].params
    assert (c.bottom, c.top) == (0.0, 2.8)
    s = Scene()
    idx = s.face(0, 4, 0, (0, 1), 0.12, 2.68)
    d = s.fit([idx])[0].params
    z = s.arrays()[0][idx, 2]
    assert abs(d.bottom - np.percentile(z, 1)) < 1e-9 and abs(d.top - np.percentile(z, 99)) < 1e-9
    s = Scene()
    e = s.fit([s.face(0, 4, 0, (0, 1), tilt_deg=2.0)])[0]
    n = e.frame["n"]
    assert abs(n[1]) > 0.9999 and abs(e.params.start[1] - e.params.end[1]) < 1e-3


def test_ut_2342_pairs() -> None:
    """UT-2342 2 面の組は逆向き 5° 以内・距離 3〜60 cm・短いほうの 50% 以上の重なりで、厚みを測り基準線を中央に置く。"""
    s = Scene()
    found = s.fit([s.face(0, 4, 0, (0, -1)), s.face(0, 4, 0.12, (0, 1))])  # a
    assert len(found) == 1 and not found[0].default_thickness
    assert abs(found[0].params.thickness - 0.12) <= 0.002 and abs(found[0].params.start[1] - 0.06) <= 0.002
    for offset in (0.029, 0.61):  # b
        s = Scene()
        assert all(c.default_thickness for c in s.fit([s.face(0, 4, 0, (0, -1)), s.face(0, 4, offset, (0, 1))]))
    s = Scene()  # c
    assert all(c.default_thickness for c in s.fit([s.face(0, 4, 0, (0, -1)), s.face(2.1, 6, 0.12, (0, 1))]))
    for angle, paired in ((4.9, True), (5.1, False)):  # d
        s = Scene()
        found = s.fit([s.face(0, 4, 0, (0, -1)), s.face(0, 4, 0.12, (0, 1), angle_deg=angle)])
        assert (len(found) == 1) == paired
    s = Scene()  # e
    found = s.fit([s.face(0, 4, 0, (0, -1)), s.face(0, 4, 0.12, (0, 1)), s.face(0, 2, 0.2, (0, 1))])
    measured = [c for c in found if not c.default_thickness]
    assert len(measured) == 1 and abs(measured[0].params.thickness - 0.12) < 0.003 and len(found) == 2


def test_ut_w1242_branches() -> None:
    """UT-W1242 壁の組の条件の 1 つだけが外れる分岐と、角柱からの戻しを壁で受ける分岐。"""
    for second in ((0, 4, 0.12, (0, 1), 0.0, 2.8, 6.0), (0, 4, 0.7, (0, 1)), (3.0, 7, 0.12, (0, 1))):  # a
        s = Scene()
        args = second[:4]
        kw = {"angle_deg": second[6]} if len(second) > 6 else {}
        assert all(c.default_thickness for c in s.fit([s.face(0, 4, 0, (0, -1)), s.face(*args, **kw)]))
    s = Scene()  # b
    found = s.fit([s.face(0, 4, 0, (0, -1)), s.face(0, 4, 0.3, (0, -1))])
    assert len(found) == 2 and all(c.default_thickness for c in found)
    s = Scene()  # c・d
    face = s.face(0, 1.0, 0, (0, 1), label={1: 0.8, 4: 0.2})
    p, n, lab = s.arrays()
    cluster = make_cluster(p, n, lab, face, 0.05, 10)
    out, returned = columns.fit([Decision("prism", cluster, None)], p, lab, SLABS, CONDITIONS)
    assert out == [] and len(returned) == 1
    found = walls.fit([], returned, p, n, lab, SLABS, CONDITIONS)
    assert len(found) == 1 and found[0].default_thickness
    assert abs(found[0].label_ratio - 0.8) < 0.02


def test_ut_w1242_absorb() -> None:
    """UT-W1242 壁の箱の中の小さな面(開口の側面)と水平の面(開口の上と下の縁)を壁に吸う。"""
    s = Scene()
    wall = s.face(0, 4, 0, (0, 1))
    reveal = s.face(-0.15, 0.0, 1.2, (1, 0))  # 回して x = 1.2 の面にする
    p, n, lab = s.arrays()
    rot = p[reveal].copy()
    p[reveal] = np.column_stack([np.full(len(rot), 1.2), rot[:, 0], rot[:, 2]])
    n[reveal] = [1.0, 0, 0]
    dec = [Decision("wall", make_cluster(p, n, lab, wall, 0.05, 10), None)]
    ret = [Decision("prism", make_cluster(p, n, lab, reveal, 0.05, 10), None)]
    found = walls.fit(dec, ret, p, n, lab, SLABS, CONDITIONS)
    assert len(found) == 1 and len(found[0].used) == len(p)
    sill = Candidate("floor", Slab(((1, -0.1), (2, -0.1), (2, -0.05)), 0.9, 0.2), True, np.arange(3), np.arange(3),
                     None)
    q = np.vstack([p, [[1.2, -0.08, 0.9], [1.5, -0.08, 0.9], [1.8, -0.07, 0.9]]])
    sill = Candidate("floor", sill.params, True, np.arange(len(p), len(q)), np.arange(len(p), len(q)), None)
    kept_walls, kept = walls.absorb_slabs(found, [sill, SLABS[0]], q, CONDITIONS)
    assert kept == [SLABS[0]] and len(kept_walls[0].used) == len(q)

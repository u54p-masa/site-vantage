"""柱の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.7)。

- 丸柱: 円柱の塊の軸の水平の位置・径(半径 × 2)・当たった点の高さの範囲(床と天井の部材の高さから `snapDistance`
  以内ならそろえる)。
- 角柱: 角柱の面の候補を、直交(`prismAngleDeg` 以内)で線分の間が `prismAbsorbMargin` の 2 倍以内のもの、または
  平行で外向きの法線が互いに外を向き(間に中身がある向き)、面の距離が `prismFaceWidth` 以内で水平の広がりが重なるもの
  でつなぎ(どちらも高さの範囲が長いほうの `PRISM_HEIGHT_OVERLAP` 以上重なる面に限る。床に置いた低い箱の面と隣の
  全高の柱の面を 1 つの角柱にしない)、つながりごとに最も幅の広い面の法線を軸 a、それに直交する向きを軸 b とする。4 つの向き(±a・±b)ごとに
  最も外の面を選んで組(2〜4 面)とし、a と b の両方の向きの面が無い組(平行な 2 面・1 面)は角柱にしない。断面は組の
  点の a・b の外接の矩形、向きは最も幅の広い面の法線の水平の角(−π/2 より大きく π/2 以下)。
- 吸い: 組めた角柱を組の面の多い順に当て、外接の矩形を `prismAbsorbMargin` 広げた中に点の `prismAbsorbRatio` 以上が
  入る他の候補の面を、その角柱の使った点に吸う(1 つの面は 1 つの角柱にだけ)。断面は変えない。
- 吸われず組めなかった面は壁へ戻す(戻した面は walls.py が壁のラベルの一致の割合を求め直す)。
"""

from __future__ import annotations

import math
from typing import Callable

import numpy as np

from .classify import Decision, ratio_of
from .cylinders import CylinderCluster
from .params import Candidate, CircleSection, Column, RectSection
from .planes import PlaneCluster

TOL = 1e-9
# 角柱の面をつなぐ高さの範囲の重なり(長いほうの面の高さに対する割合。機能設計 §17.5.7)
PRISM_HEIGHT_OVERLAP = 0.5


def snap(value: float, heights: list[float], distance: float) -> float:
    """distance 以内の最も近い高さにそろえる。"""
    near = [h for h in heights if abs(h - value) <= distance + TOL]
    return min(near, key=lambda h: abs(h - value)) if near else value


def slab_heights(slabs: list[Candidate]) -> tuple[list[float], list[float]]:
    floors = [s.params.height for s in slabs if s.kind == "floor"]  # type: ignore[union-attr]
    ceilings = [s.params.height for s in slabs if s.kind == "ceiling"]  # type: ignore[union-attr]
    return floors, ceilings


class Face:
    """角柱の面の候補の水平の線分(面の法線 n、面の上の水平の向き u、法線の向きの位置 s、u の範囲)。"""

    def __init__(self, decision: Decision, points: np.ndarray) -> None:
        c = decision.cluster
        assert isinstance(c, PlaneCluster)
        self.decision = decision
        self.cluster = c
        p = np.asarray(points[c.index], dtype=np.float64)
        n = np.array([c.normal[0], c.normal[1]])
        self.n = n / max(np.linalg.norm(n), 1e-12)
        self.u = np.array([-self.n[1], self.n[0]])
        self.xy = p[:, :2]
        self.z = p[:, 2]
        self.z0, self.z1 = float(self.z.min()), float(self.z.max())
        self.s = float((self.xy @ self.n).mean())
        tu = self.xy @ self.u
        self.u0, self.u1 = float(tu.min()), float(tu.max())
        self.width = self.u1 - self.u0

    def segment(self) -> tuple[np.ndarray, np.ndarray]:
        return self.s * self.n + self.u0 * self.u, self.s * self.n + self.u1 * self.u


def _segment_distance(a: Face, b: Face) -> float:
    from .params import segments_touch

    a0, a1 = a.segment()
    b0, b1 = b.segment()
    if segments_touch(tuple(a0), tuple(a1), tuple(b0), tuple(b1)):
        return 0.0

    def point_seg(p: np.ndarray, q0: np.ndarray, q1: np.ndarray) -> float:
        d = q1 - q0
        t = 0.0 if not d.any() else float(np.clip((p - q0) @ d / (d @ d), 0, 1))
        return float(np.linalg.norm(p - (q0 + t * d)))

    return min(point_seg(a0, b0, b1), point_seg(a1, b0, b1), point_seg(b0, a0, a1), point_seg(b1, a0, a1))


def _linked(a: Face, b: Face, cond: dict[str, float]) -> bool:
    longer = max(a.z1 - a.z0, b.z1 - b.z0)
    if min(a.z1, b.z1) - max(a.z0, b.z0) < PRISM_HEIGHT_OVERLAP * longer - TOL:
        return False
    cos = abs(float(a.n @ b.n))
    tol = math.radians(cond["prismAngleDeg"])
    if cos <= math.sin(tol) + TOL:  # 直交
        return _segment_distance(a, b) <= 2 * cond["prismAbsorbMargin"] + TOL
    if cos >= math.cos(tol) - TOL:  # 平行
        if float(a.n @ b.n) < 0:
            # 外向きの法線が互いに外を向く: a の法線の向きで a が b より前にある(間に中身がある)
            gap = a.s - float((b.xy @ a.n).mean())
            if not 0 < gap <= cond["prismFaceWidth"] + TOL:
                return False
            tb = b.xy @ a.u
            return min(a.u1, float(tb.max())) - max(a.u0, float(tb.min())) > 0
        return _segment_distance(a, b) <= 2 * cond["prismAbsorbMargin"] + TOL
    return False


def _components(faces: list[Face], cond: dict[str, float]) -> list[list[int]]:
    parent = list(range(len(faces)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i in range(len(faces)):
        for j in range(i + 1, len(faces)):
            if _linked(faces[i], faces[j], cond):
                parent[find(i)] = find(j)
    groups: dict[int, list[int]] = {}
    for i in range(len(faces)):
        groups.setdefault(find(i), []).append(i)
    return [sorted(g, key=lambda k: -faces[k].width) for g in groups.values()]


class Prism:
    def __init__(self, faces: list[Face], group: list[int], a: np.ndarray) -> None:
        self.group = group
        self.a = a
        self.b = np.array([-a[1], a[0]])
        xy = np.vstack([faces[k].xy for k in group])
        ta, tb = xy @ self.a, xy @ self.b
        self.rect = (float(ta.min()), float(ta.max()), float(tb.min()), float(tb.max()))
        self.absorbed: list[int] = []

    def inside_ratio(self, face: Face, margin: float) -> float:
        a0, a1, b0, b1 = self.rect
        ta, tb = face.xy @ self.a, face.xy @ self.b
        inside = (ta >= a0 - margin) & (ta <= a1 + margin) & (tb >= b0 - margin) & (tb <= b1 + margin)
        return float(inside.mean())


def _prism_group(faces: list[Face], component: list[int], cond: dict[str, float]) -> Prism | None:
    seed = faces[component[0]]
    a = seed.n
    b = np.array([-a[1], a[0]])
    tol = math.cos(math.radians(cond["prismAngleDeg"])) - TOL
    extremes: dict[str, tuple[float, int]] = {}
    for k in component:
        f = faces[k]
        for name, axis in (("+a", a), ("-a", -a), ("+b", b), ("-b", -b)):
            if float(f.n @ axis) >= tol:
                pos = float((f.xy @ axis).mean())
                if name not in extremes or pos > extremes[name][0]:
                    extremes[name] = (pos, k)
    group = sorted({k for _, k in extremes.values()}, key=lambda k: -faces[k].width)
    has_a = any(name in extremes for name in ("+a", "-a"))
    has_b = any(name in extremes for name in ("+b", "-b"))
    if not has_a or not has_b:
        return None
    return Prism(faces, group, a)


def fit(decisions: list[Decision], points: np.ndarray, labels: np.ndarray, slabs: list[Candidate],
        conditions: dict[str, float], check: Callable[[], None] = lambda: None,
        ) -> tuple[list[Candidate], list[Decision]]:
    """柱の部材の列と、壁へ戻す面の決定の列。"""
    floors, ceilings = slab_heights(slabs)
    snap_d = conditions["snapDistance"]
    out: list[Candidate] = []
    for d in decisions:
        if d.kind != "column" or not isinstance(d.cluster, CylinderCluster):
            continue
        check()
        c = d.cluster
        z = np.asarray(points[c.index], dtype=np.float64)[:, 2]
        params = Column((float(c.point[0]), float(c.point[1])), CircleSection(2 * c.radius),
                        snap(float(z.min()), floors, snap_d), snap(float(z.max()), ceilings, snap_d))
        out.append(Candidate("column", params, False, c.index, c.index, d.label_ratio, frame={"cluster": c}))
    candidates = [d for d in decisions if d.kind == "prism" and isinstance(d.cluster, PlaneCluster)]
    faces = [Face(d, points) for d in candidates]
    prisms: list[Prism] = []
    taken: set[int] = set()
    for component in _components(faces, conditions):
        check()
        prism = _prism_group(faces, component, conditions)
        if prism is not None:
            prisms.append(prism)
            taken |= set(prism.group)
    prisms.sort(key=lambda p: -len(p.group))
    margin, ratio = conditions["prismAbsorbMargin"], conditions["prismAbsorbRatio"]
    for k, face in enumerate(faces):
        if k in taken:
            continue
        for prism in prisms:
            if prism.inside_ratio(face, margin) >= ratio - TOL:
                prism.absorbed.append(k)
                taken.add(k)
                break
    for prism in prisms:
        check()
        a0, a1, b0, b1 = prism.rect
        center = prism.a * (a0 + a1) / 2 + prism.b * (b0 + b1) / 2
        angle = math.atan2(prism.a[1], prism.a[0])
        if angle > math.pi / 2:
            angle -= math.pi
        elif angle <= -math.pi / 2:
            angle += math.pi
        group_index = np.concatenate([faces[k].cluster.index for k in prism.group])
        used = np.sort(np.concatenate([group_index, *[faces[k].cluster.index for k in prism.absorbed]]))
        z = np.asarray(points[group_index], dtype=np.float64)[:, 2]
        params = Column((float(center[0]), float(center[1])), RectSection(a1 - a0, b1 - b0, angle),
                        snap(float(z.min()), floors, snap_d), snap(float(z.max()), ceilings, snap_d))
        counts = np.bincount(np.asarray(labels[used], dtype=np.int64), minlength=8)[:8]
        out.append(Candidate("column", params, False, used, np.sort(group_index),
                             ratio_of(counts, "column", conditions["labelMinRatio"]),
                             frame={"prism": prism, "faces": [faces[k].cluster for k in prism.group]}))
    returned = [faces[k].decision for k in range(len(faces)) if k not in taken]
    return out, returned

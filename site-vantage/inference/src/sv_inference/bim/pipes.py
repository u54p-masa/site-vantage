"""配管の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.8)。

1. 区間: 配管にした円柱の塊ごとに、軸の両端(当たった点の軸の向きの範囲)と外径(半径 × 2)。
2. まとめ: 軸の向きが `pipeMergeDeg` 以内で、一方の両端から他方の軸の直線への距離が外径の大きいほうの半分以内、
   軸の向きの切れ目が `pipeMergeGap` 以内の区間を 1 つにまとめる(つながりで閉じる)。まとめた区間の向きは点の数の
   重みの平均、両端は全部の端を写した範囲、外径は点の数の重みの平均。
3. 折れ線: 向きの違う 2 つの区間の軸の直線の最も近い 2 点の距離が両者の外径の大きいほう以内で、それぞれの最も近い
   端から外径の `pipeCornerFactor` 倍以内にあるとき、その端どうしをつなぐ。1 つの端に 2 つ以上のつなぎ(3 本以上が
   会う点)があれば、その端のつなぎを全部捨てる。つないだ区間の列を、2 点の中点を折れ点とする折れ線にする。
   区間を頂点とするグラフの次数で、0 は 1 区間の配管、1・2 は折れ線の端と中、3 以上は無い(捨てたため)。
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable

import numpy as np

from .classify import Decision, ratio_of
from .cylinders import CylinderCluster
from .params import Candidate, Pipe

TOL = 1e-9


@dataclass
class Segment:
    a: np.ndarray
    b: np.ndarray
    diameter: float
    points: int
    index: np.ndarray
    links: dict[int, tuple[int, int, np.ndarray]] = field(default_factory=dict)  # 端(0・1)→(相手, 相手の端, 折れ点)

    @property
    def direction(self) -> np.ndarray:
        d = self.b - self.a
        return d / max(np.linalg.norm(d), 1e-12)

    @property
    def length(self) -> float:
        return float(np.linalg.norm(self.b - self.a))

    def end(self, k: int) -> np.ndarray:
        return self.a if k == 0 else self.b


def _line_distance(p: np.ndarray, o: np.ndarray, d: np.ndarray) -> float:
    v = p - o
    return float(np.linalg.norm(v - (v @ d) * d))


def _mergeable(s: Segment, t: Segment, cond: dict[str, float]) -> bool:
    if abs(float(s.direction @ t.direction)) < math.cos(math.radians(cond["pipeMergeDeg"])) - TOL:
        return False
    limit = max(s.diameter, t.diameter) / 2 + TOL
    d = s.direction
    if max(_line_distance(t.a, s.a, d), _line_distance(t.b, s.a, d)) > limit:
        return False
    ta = sorted([(t.a - s.a) @ d, (t.b - s.a) @ d])
    gap = max(ta[0] - s.length, -ta[1], 0.0)
    return gap <= cond["pipeMergeGap"] + TOL


def _merge(group: list[Segment]) -> Segment:
    weights = np.array([g.points for g in group], dtype=np.float64)
    ref = group[int(np.argmax([g.length for g in group]))].direction
    dirs = np.array([g.direction if g.direction @ ref >= 0 else -g.direction for g in group])
    d = (dirs * weights[:, None]).sum(axis=0)
    d /= np.linalg.norm(d)
    centers = np.array([(g.a + g.b) / 2 for g in group])
    o = (centers * weights[:, None]).sum(axis=0) / weights.sum()
    ts = [float((e - o) @ d) for g in group for e in (g.a, g.b)]
    diameter = float((np.array([g.diameter for g in group]) * weights).sum() / weights.sum())
    return Segment(o + d * min(ts), o + d * max(ts), diameter, int(weights.sum()),
                   np.concatenate([g.index for g in group]))


def _closest(s: Segment, t: Segment) -> tuple[np.ndarray, np.ndarray] | None:
    """2 本の軸の直線の最も近い 2 点。"""
    d1, d2 = s.direction, t.direction
    r = s.a - t.a
    a, b, c = d1 @ d1, d1 @ d2, d2 @ d2
    e, f = d1 @ r, d2 @ r
    den = a * c - b * b
    if den < 1e-12:
        return None
    sc = (b * f - c * e) / den
    tc = (a * f - b * e) / den
    return s.a + sc * d1, t.a + tc * d2


def _nearest_end(s: Segment, p: np.ndarray) -> tuple[int, float]:
    da, db = float(np.linalg.norm(p - s.a)), float(np.linalg.norm(p - s.b))
    return (0, da) if da <= db else (1, db)


def segments_from(decisions: list[Decision]) -> list[Segment]:
    out = []
    for d in decisions:
        if d.kind != "pipe" or not isinstance(d.cluster, CylinderCluster):
            continue
        a, b = d.cluster.ends
        out.append(Segment(a, b, 2 * d.cluster.radius, len(d.cluster.index), d.cluster.index))
    return out


def merge_collinear(segments: list[Segment], cond: dict[str, float]) -> list[Segment]:
    parent = list(range(len(segments)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i in range(len(segments)):
        for j in range(i + 1, len(segments)):
            if _mergeable(segments[i], segments[j], cond) or _mergeable(segments[j], segments[i], cond):
                parent[find(i)] = find(j)
    groups: dict[int, list[Segment]] = {}
    for i, s in enumerate(segments):
        groups.setdefault(find(i), []).append(s)
    return [g[0] if len(g) == 1 else _merge(g) for g in groups.values()]


def chains(segments: list[Segment], cond: dict[str, float]) -> list[list[tuple[int, bool]]]:
    """折れ線の区間の並び(区間の番号と、a→b の向きで使うか)。"""
    links: dict[tuple[int, int], list[tuple[int, int, np.ndarray]]] = {}
    factor = cond["pipeCornerFactor"]
    for i in range(len(segments)):
        for j in range(i + 1, len(segments)):
            s, t = segments[i], segments[j]
            if abs(float(s.direction @ t.direction)) >= math.cos(math.radians(cond["pipeMergeDeg"])) - TOL:
                continue
            closest = _closest(s, t)
            if closest is None:
                continue
            p, q = closest
            if float(np.linalg.norm(p - q)) > max(s.diameter, t.diameter) + TOL:
                continue
            ei, di = _nearest_end(s, p)
            ej, dj = _nearest_end(t, q)
            if di > factor * s.diameter + TOL or dj > factor * t.diameter + TOL:
                continue
            corner = (p + q) / 2
            links.setdefault((i, ei), []).append((j, ej, corner))
            links.setdefault((j, ej), []).append((i, ei, corner))
    for key, items in links.items():
        if len(items) == 1:
            j, ej, corner = items[0]
            if len(links.get((j, ej), [])) == 1:
                segments[key[0]].links[key[1]] = (j, ej, corner)
    seen: set[int] = set()
    out: list[list[tuple[int, bool]]] = []
    for i in range(len(segments)):
        if i in seen:
            continue
        # 鎖の端へ戻る
        cur, end = i, 0
        visited = {i}
        while end in segments[cur].links:
            j, ej, _ = segments[cur].links[end]
            if j in visited:
                break
            visited.add(j)
            cur, end = j, 1 - ej
        # cur の end の側が自由な端。そこから反対へ辿る
        chain: list[tuple[int, bool]] = []
        k, start_end = cur, end
        while True:
            seen.add(k)
            chain.append((k, start_end == 0))
            far = 1 - start_end
            link = segments[k].links.get(far)
            if link is None or link[0] in seen:
                break
            k, start_end = link[0], link[1]
        out.append(chain)
    return out


def polyline(segments: list[Segment], chain: list[tuple[int, bool]]) -> tuple[list[np.ndarray], list[float]]:
    vertices: list[np.ndarray] = []
    diameters: list[float] = []
    for pos, (k, forward) in enumerate(chain):
        s = segments[k]
        first, last = (s.a, s.b) if forward else (s.b, s.a)
        far_end = 1 if forward else 0
        if pos == 0:
            vertices.append(first)
        link = s.links.get(far_end)
        if pos + 1 < len(chain) and link is not None:
            vertices.append(link[2])
        else:
            vertices.append(last)
        diameters.append(s.diameter)
    return vertices, diameters


def fit(decisions: list[Decision], labels: np.ndarray, conditions: dict[str, float],
        check: Callable[[], None] = lambda: None) -> list[Candidate]:
    check()
    segments = merge_collinear(segments_from(decisions), conditions)
    out: list[Candidate] = []
    for chain in chains(segments, conditions):
        check()
        vertices, diameters = polyline(segments, chain)
        used = np.sort(np.concatenate([segments[k].index for k, _ in chain]))
        counts = np.bincount(np.asarray(labels[used], dtype=np.int64), minlength=8)[:8]
        params = Pipe(tuple((float(v[0]), float(v[1]), float(v[2])) for v in vertices), tuple(diameters))
        out.append(Candidate("pipe", params, False, used, used, ratio_of(counts, "pipe", conditions["labelMinRatio"]),
                             frame={"segments": [segments[k] for k, _ in chain]}))
    return out

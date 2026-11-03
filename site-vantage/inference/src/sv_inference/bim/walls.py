"""壁の当てはめ(詳細設計 §18.7.7、機能設計 §17.5.4)。

1. 面ごとに SVD で平面を当て直し、法線を水平に直す(面の塊の表の向きの側へ向ける。planes.py)。
2. 点を面の上の水平の座標 u へ写し、`wallGrid` の格子で点のある区間をつなぐ(点の間の切れ目が `wallGapFill` 以下なら
   埋める)。最も長い区間を壁の片とし、他の区間は同じ手順で別の片にする。
3. 高さ: 下端と上端は点の高さの `heightPercentile` と 100 − `heightPercentile` パーセンタイル。床・天井の部材の高さから
   `snapDistance` 以内ならその高さにそろえる。
4. 厚み: 法線が逆向きに `pairAngleDeg` 以内で平行、面の距離が `pairDistanceMin`〜`pairDistanceMax` で、2 面の後ろ側が
   向き合い(間に中身がある向き)、u の区間が短いほうの `pairOverlap` 以上重なる片の組を総当たりで探し、重なりの大きい順に
   1 対 1 で組む。組めた 2 面の距離を厚み、中央を基準線にする。組めなければ `wallThickness` と既定値の印で、見えた面から
   法線の逆へ厚みの半分だけ下げた位置を基準線にする。始点と終点は u の区間の両端(u の向きは法線を +90° 回した向き)。
5. 吸い: 短い壁から順に、点の `prismAbsorbRatio` 以上が長い壁の箱(基準線の矩形を `prismAbsorbMargin` 広げ、下端〜上端を
   同じだけ広げたもの)に入るものを、その壁の使った点に吸って壁にしない(開口の側面・壁の厚みの中の小さな面)。
6. ラベルの一致の割合は使った点の壁のラベルで求める(角柱から戻した面も壁として求め直す)。
7. 壁の中の水平の面: `absorb_slabs` は、点の `prismAbsorbRatio` 以上が壁の箱に入る床・天井の部材(開口の上と下の縁)を
   その壁の使った点に吸って床・天井にしない(fit.py が walls.fit の後に呼ぶ)。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

import numpy as np

from .classify import Decision, ratio_of
from .columns import slab_heights, snap
from .geom import fit_plane
from .params import Candidate, Wall
from .planes import PlaneCluster

TOL = 1e-9


@dataclass
class Piece:
    index: np.ndarray  # 面の点の番号
    n: np.ndarray  # 水平の単位の法線(2 次元)
    u_axis: np.ndarray
    s: float  # 法線の向きの面の位置
    u0: float
    u1: float
    bottom: float
    top: float

    @property
    def length(self) -> float:
        return self.u1 - self.u0


def _orient(points: np.ndarray, side: np.ndarray, index: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """当て直した平面の水平の法線(面の塊の表の向き side の側)と、面の上の水平の向き。"""
    p = np.asarray(points[index], dtype=np.float64)
    n3, _ = fit_plane(p)
    n = np.array([n3[0], n3[1]])
    n /= max(np.linalg.norm(n), 1e-12)
    if n @ np.asarray(side, dtype=np.float64)[:2] < 0:
        n = -n
    return n, np.array([-n[1], n[0]])


def _runs(u: np.ndarray, grid: float, gap_fill: float) -> list[np.ndarray]:
    """u の点のある区間(切れ目が gap_fill 以下ならつなぐ)ごとの点の番号の列。長い順。"""
    order = np.argsort(u, kind="stable")
    su = u[order]
    bins = np.floor((su - su[0]) / grid).astype(np.int64)
    breaks = np.nonzero(np.diff(bins) > 1)[0]
    starts = np.concatenate([[0], breaks + 1])
    ends = np.concatenate([breaks + 1, [len(su)]])
    runs: list[list[int]] = []
    for s, e in zip(starts.tolist(), ends.tolist()):
        if runs and su[s] - su[runs[-1][1] - 1] <= gap_fill + TOL:
            runs[-1][1] = e
        else:
            runs.append([s, e])
    out = [order[s:e] for s, e in runs]
    return sorted(out, key=lambda idx: -(u[idx].max() - u[idx].min()))


def pieces_of(points: np.ndarray, side: np.ndarray, index: np.ndarray, cond: dict[str, float],
              floors: list[float], ceilings: list[float], depth: int = 0) -> list[Piece]:
    """1 つの面の点から壁の片の列。side は面の塊の表の向き(法線)。"""
    index = np.asarray(index, dtype=np.int64)
    if len(index) < 3:
        return []
    n, u_axis = _orient(points, side, index)
    p = np.asarray(points[index], dtype=np.float64)
    u = p[:, :2] @ u_axis
    runs = _runs(u, cond["wallGrid"], cond["wallGapFill"])
    out: list[Piece] = []
    first = index[runs[0]]
    fp = np.asarray(points[first], dtype=np.float64)
    if len(runs) > 1 and depth < 8:
        n, u_axis = _orient(points, side, first)
    fu = fp[:, :2] @ u_axis
    hp = cond["heightPercentile"]
    bottom = snap(float(np.percentile(fp[:, 2], hp)), floors, cond["snapDistance"])
    top = snap(float(np.percentile(fp[:, 2], 100 - hp)), ceilings, cond["snapDistance"])
    out.append(Piece(first, n, u_axis, float((fp[:, :2] @ n).mean()), float(fu.min()), float(fu.max()), bottom, top))
    for run in runs[1:]:
        out += pieces_of(points, side, index[run], cond, floors, ceilings, depth + 1)
    return out


def _pair_score(a: Piece, b: Piece, cond: dict[str, float]) -> tuple[float, float] | None:
    """組めるなら (重なり, 厚み)。"""
    if float(a.n @ b.n) > -math.cos(math.radians(cond["pairAngleDeg"])) + TOL:
        return None
    b_points_s = -b.s  # b の面の a の法線の向きの位置(b の法線は −a.n に近い)
    gap = a.s - b_points_s
    if not cond["pairDistanceMin"] - TOL <= gap <= cond["pairDistanceMax"] + TOL:
        return None
    # b の u の区間を a の u の軸へ写す
    ends = [(b.s * b.n + t * b.u_axis) @ a.u_axis for t in (b.u0, b.u1)]
    overlap = min(a.u1, max(ends)) - max(a.u0, min(ends))
    if overlap < cond["pairOverlap"] * min(a.length, b.length) - TOL:
        return None
    return overlap, gap


def _wall_box_ratio(wall: Wall, xyz: np.ndarray, margin: float) -> float:
    s = np.array(wall.start)
    e = np.array(wall.end)
    length = max(wall.length, 1e-12)
    u = (e - s) / length
    n = np.array([-u[1], u[0]])
    rel = xyz[:, :2] - s
    tu, tn = rel @ u, rel @ n
    inside = ((tu >= -margin) & (tu <= length + margin) & (np.abs(tn) <= wall.thickness / 2 + margin)
              & (xyz[:, 2] >= wall.bottom - margin) & (xyz[:, 2] <= wall.top + margin))
    return float(inside.mean()) if len(xyz) else 0.0


def fit(decisions: list[Decision], returned: list[Decision], points: np.ndarray, normals: np.ndarray,
        labels: np.ndarray, slabs: list[Candidate], conditions: dict[str, float],
        check: Callable[[], None] = lambda: None) -> list[Candidate]:
    floors, ceilings = slab_heights(slabs)
    faces = [d for d in decisions if d.kind == "wall" and isinstance(d.cluster, PlaneCluster)] + list(returned)
    pieces: list[Piece] = []
    for d in faces:
        check()
        assert isinstance(d.cluster, PlaneCluster)
        pieces += pieces_of(points, d.cluster.normal, d.cluster.index, conditions, floors, ceilings)
    pairs: list[tuple[float, int, int, float]] = []
    for i in range(len(pieces)):
        for j in range(i + 1, len(pieces)):
            score = _pair_score(pieces[i], pieces[j], conditions)
            if score is not None:
                pairs.append((score[0], i, j, score[1]))
    pairs.sort(key=lambda t: (-t[0], t[1], t[2]))
    partner: dict[int, tuple[int, float]] = {}
    for _, i, j, gap in pairs:
        if i in partner or j in partner:
            continue
        partner[i] = (j, gap)
        partner[j] = (i, -1.0)
    walls: list[tuple[Wall, np.ndarray, bool, dict[str, object]]] = []
    for i, a in enumerate(pieces):
        check()
        if i in partner and partner[i][1] < 0:
            continue  # 組の相手の側で作る
        if i in partner:
            j, thickness = partner[i]
            b = pieces[j]
            ends = [(b.s * b.n + t * b.u_axis) @ a.u_axis for t in (b.u0, b.u1)]
            u0, u1 = min(a.u0, *ends), max(a.u1, *ends)
            base = a.s - thickness / 2
            bottom, top = min(a.bottom, b.bottom), max(a.top, b.top)
            index = np.concatenate([a.index, b.index])
            default = False
            frame = {"n": a.n, "u": a.u_axis, "faces": [a.s, -b.s], "pieces": [a, b]}
        else:
            thickness = conditions["wallThickness"]
            base = a.s - thickness / 2
            u0, u1, bottom, top = a.u0, a.u1, a.bottom, a.top
            index = a.index
            default = True
            frame = {"n": a.n, "u": a.u_axis, "faces": [a.s], "pieces": [a]}
        start = base * a.n + u0 * a.u_axis
        end = base * a.n + u1 * a.u_axis
        wall = Wall((float(start[0]), float(start[1])), (float(end[0]), float(end[1])), float(thickness),
                    float(bottom), float(top), ())
        walls.append((wall, np.sort(index), default, frame))
    # 吸い: 短い壁から、長い壁の箱に入るものを吸う
    order = sorted(range(len(walls)), key=lambda k: -walls[k][0].length)
    absorbed: dict[int, list[np.ndarray]] = {k: [] for k in order}
    gone: set[int] = set()
    margin, ratio = conditions["prismAbsorbMargin"], conditions["prismAbsorbRatio"]
    xyz = np.asarray(points, dtype=np.float64)
    for pos in range(len(order) - 1, -1, -1):
        k = order[pos]
        for host in order[:pos]:
            if host in gone:
                continue
            if _wall_box_ratio(walls[host][0], xyz[walls[k][1]], margin) >= ratio - TOL:
                absorbed[host] += [walls[k][1], *absorbed[k]]
                gone.add(k)
                break
    out: list[Candidate] = []
    for k in order:
        if k in gone:
            continue
        wall, index, default, frame = walls[k]
        used = np.sort(np.concatenate([index, *absorbed[k]]))
        counts = np.bincount(np.asarray(labels[used], dtype=np.int64), minlength=8)[:8]
        out.append(Candidate("wall", wall, default, used, index,
                             ratio_of(counts, "wall", conditions["labelMinRatio"]), frame=frame))
    return out


def absorb_slabs(wall_list: list[Candidate], slab_list: list[Candidate], points: np.ndarray,
                 conditions: dict[str, float]) -> tuple[list[Candidate], list[Candidate]]:
    """壁の箱の中の床・天井の部材を壁に吸う。(壁, 残った床・天井)。"""
    from dataclasses import replace

    xyz = np.asarray(points, dtype=np.float64)
    margin, ratio = conditions["prismAbsorbMargin"], conditions["prismAbsorbRatio"]
    extra: dict[int, list[np.ndarray]] = {k: [] for k in range(len(wall_list))}
    kept: list[Candidate] = []
    for slab in slab_list:
        host = next((k for k, w in enumerate(wall_list) if isinstance(w.params, Wall)
                     and _wall_box_ratio(w.params, xyz[slab.faces], margin) >= ratio - TOL), None)
        if host is None:
            kept.append(slab)
        else:
            extra[host].append(slab.used)
    out = [w if not extra[k] else replace(w, used=np.sort(np.concatenate([w.used, *extra[k]])))
           for k, w in enumerate(wall_list)]
    return out, kept

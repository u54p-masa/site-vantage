"""確度と根拠(詳細設計 §18.7.8、機能設計 §17.5.9)。

- 残差: 部材の面の点(吸った面の点を除く)の、部材の面(壁・床・天井・角柱は平面、丸柱と配管は円柱)からの距離の
  RMS と 95 パーセンタイル(mm)。
- 被覆: 見える面(壁は 2 面のうち点のある面から開口を除いたもの、床は上面、天井は下面、柱と配管は側面)に 5 cm
  (壁と柱と配管は `wallGrid`、床と天井は `slabGrid`)の格子を張り、面の点の写ったセルの割合。
- 証拠のパノラマ: 点の写ったセル(無ければ全部のセル)の中心から等間隔に `evidenceSamples` 点までを見本にし、見本への
  最短の距離が `evidenceRange` 以内のパノラマごとに、見本からパノラマへの線分が遮られない割合を求める。
  `evidenceVisibleRatio` 以上のものを、割合の高い順・距離の近い順に `evidencePanoramas` 枚まで残す。
- 確度: 0.4 × 被覆 + 0.4 × (1 − min(1, RMS ÷ `residualScaleMm`)) + 0.2 × ラベルの一致の割合。一致の割合が None なら
  0.5 × 被覆 + 0.5 × (1 − min(1, RMS ÷ `residualScaleMm`))。既定の厚みと凸包の印で確度を変えない。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

import numpy as np

from .occupancy import Occupancy
from .params import Candidate, CircleSection, Column, Evidence, EvidencePanorama, FittedMember, Pipe, Slab, Wall

TOL = 1e-9


@dataclass
class Surface:
    """残差(面の点ごとの距離)、格子のセルの数、点の写ったセルと全部のセルの中心(3 次元)。"""

    distances: np.ndarray
    cells: int
    covered: np.ndarray  # (k, 3)
    all_cells: np.ndarray  # (m, 3)


def confidence(coverage: float, rms_mm: float, label_ratio: float | None, scale_mm: float) -> float:
    fit = 1.0 - min(1.0, rms_mm / scale_mm)
    if label_ratio is None:
        return 0.5 * coverage + 0.5 * fit
    return 0.4 * coverage + 0.4 * fit + 0.2 * label_ratio


def _grid(s: np.ndarray, t: np.ndarray, size_s: float, size_t: float, g: float,
          exclude: Callable[[np.ndarray, np.ndarray], np.ndarray] | None = None,
          ) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """面の上の座標 (s, t) の格子: 全部のセルの中心 (cs, ct)、点の写ったセルの印。"""
    ns, nt = max(1, int(math.ceil(size_s / g - 1e-9))), max(1, int(math.ceil(size_t / g - 1e-9)))
    cs, ct = np.meshgrid((np.arange(ns) + 0.5) * g, (np.arange(nt) + 0.5) * g, indexing="ij")
    cs, ct = cs.ravel(), ct.ravel()
    hit = np.zeros(ns * nt, dtype=bool)
    i, j = np.floor(s / g).astype(np.int64), np.floor(t / g).astype(np.int64)
    ok = (i >= 0) & (i < ns) & (j >= 0) & (j < nt)
    hit[i[ok] * nt + j[ok]] = True
    keep = np.ones(len(cs), dtype=bool) if exclude is None else ~exclude(cs, ct)
    return cs[keep], ct[keep], hit[keep]


def _wall(params: Wall, p: np.ndarray, g: float) -> Surface:
    s0 = np.array(params.start)
    length = max(params.length, 1e-12)
    u = (np.array(params.end) - s0) / length
    n = np.array([-u[1], u[0]])
    rel = p[:, :2] - s0
    tu, tw = rel @ u, rel @ n
    half = params.thickness / 2
    dist = np.minimum(np.abs(tw - half), np.abs(tw + half))
    height = params.top - params.bottom

    def in_opening(cs: np.ndarray, ct: np.ndarray) -> np.ndarray:
        out = np.zeros(len(cs), dtype=bool)
        for o in params.openings:
            out |= (cs >= o.u) & (cs <= o.u + o.width) & (ct >= o.v) & (ct <= o.v + o.height)
        return out

    cells, covered, everything = 0, [], []
    for sign in (1.0, -1.0):
        on = np.abs(tw - sign * half) <= np.abs(tw + sign * half)
        if not on.any():
            continue
        cs, ct, hit = _grid(tu[on], p[on, 2] - params.bottom, length, height, g, in_opening)
        xy = s0[None, :] + cs[:, None] * u[None, :] + (sign * half) * n[None, :]
        pts = np.column_stack([xy, params.bottom + ct])
        cells += len(cs)
        covered.append(pts[hit])
        everything.append(pts)
    return Surface(dist, cells, np.vstack(covered) if covered else np.zeros((0, 3)),
                   np.vstack(everything) if everything else np.zeros((0, 3)))


def _inside_polygon(x: np.ndarray, y: np.ndarray, poly: np.ndarray) -> np.ndarray:
    inside = np.zeros(len(x), dtype=bool)
    n = len(poly)
    for k in range(n):
        ax, ay = poly[k]
        bx, by = poly[(k + 1) % n]
        cross = (ay > y) != (by > y)
        with np.errstate(divide="ignore", invalid="ignore"):
            xs = ax + (y - ay) * (bx - ax) / (by - ay)
        inside ^= cross & (x < xs)
    return inside


def _slab(params: Slab, kind: str, p: np.ndarray, g: float) -> Surface:
    poly = np.asarray(params.outline, dtype=np.float64)
    lo = poly.min(axis=0)
    size = poly.max(axis=0) - lo
    z = params.height
    dist = np.abs(p[:, 2] - z)

    def outside(cs: np.ndarray, ct: np.ndarray) -> np.ndarray:
        return ~_inside_polygon(lo[0] + cs, lo[1] + ct, poly)

    cs, ct, hit = _grid(p[:, 0] - lo[0], p[:, 1] - lo[1], float(size[0]), float(size[1]), g, outside)
    pts = np.column_stack([lo[0] + cs, lo[1] + ct, np.full(len(cs), z)])
    return Surface(dist, len(cs), pts[hit], pts)


def _rect_local(params: Column, xy: np.ndarray) -> tuple[np.ndarray, np.ndarray, float, float, np.ndarray, np.ndarray]:
    s = params.section
    assert not isinstance(s, CircleSection)
    a = np.array([math.cos(s.angle), math.sin(s.angle)])
    b = np.array([-a[1], a[0]])
    rel = xy - np.array(params.position)
    return rel @ a, rel @ b, s.width / 2, s.depth / 2, a, b


def _column(params: Column, p: np.ndarray, g: float) -> Surface:
    height = params.top - params.bottom
    if isinstance(params.section, CircleSection):
        r = params.section.diameter / 2
        rel = p[:, :2] - np.array(params.position)
        dist = np.abs(np.hypot(rel[:, 0], rel[:, 1]) - r)
        angle = np.mod(np.arctan2(rel[:, 1], rel[:, 0]), 2 * math.pi)
        cs, ct, hit = _grid(angle * r, p[:, 2] - params.bottom, 2 * math.pi * r, height, g)
        theta = cs / r
        pts = np.column_stack([params.position[0] + r * np.cos(theta), params.position[1] + r * np.sin(theta),
                               params.bottom + ct])
        return Surface(dist, len(cs), pts[hit], pts)
    x, y, hw, hd, a, b = _rect_local(params, p[:, :2])
    ox, oy = np.abs(x) - hw, np.abs(y) - hd
    outside = np.hypot(np.maximum(ox, 0), np.maximum(oy, 0))
    dist = np.where((ox <= 0) & (oy <= 0), np.minimum(-ox, -oy), outside)
    # 周を (−hw, −hd) から反時計回りに辿る座標
    w, d = 2 * hw, 2 * hd
    perim = 2 * (w + d)
    side_x = np.abs(ox) <= np.abs(oy)  # x の面(a の向きの面)に近い
    sp = np.where(side_x & (x >= 0), w + (y + hd),
                  np.where(~side_x & (y >= 0), w + d + (hw - x),
                           np.where(side_x & (x < 0), 2 * w + d + (hd - y), x + hw)))
    cs, ct, hit = _grid(sp, p[:, 2] - params.bottom, perim, height, g)
    local = np.zeros((len(cs), 2))
    for k, c in enumerate(cs):
        if c < w:
            local[k] = (c - hw, -hd)
        elif c < w + d:
            local[k] = (hw, c - w - hd)
        elif c < 2 * w + d:
            local[k] = (hw - (c - w - d), hd)
        else:
            local[k] = (-hw, hd - (c - 2 * w - d))
    xy = np.array(params.position)[None, :] + local[:, :1] * a[None, :] + local[:, 1:] * b[None, :]
    pts = np.column_stack([xy, params.bottom + ct])
    return Surface(dist, len(cs), pts[hit], pts)


def _basis(axis: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    ref = np.array([0.0, 0.0, 1.0]) if abs(axis[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    e1 = np.cross(axis, ref)
    e1 /= np.linalg.norm(e1)
    return e1, np.cross(axis, e1)


def _pipe(params: Pipe, p: np.ndarray, g: float) -> Surface:
    axis = np.asarray(params.axis, dtype=np.float64)
    best = np.full(len(p), np.inf)
    owner = np.zeros(len(p), dtype=np.int64)
    for k in range(len(axis) - 1):
        a, b = axis[k], axis[k + 1]
        d = (b - a) / np.linalg.norm(b - a)
        v = p - a
        t = np.clip(v @ d, 0, np.linalg.norm(b - a))
        radial = np.linalg.norm(v - np.outer(t, d), axis=1)
        dist = np.abs(radial - params.diameters[k] / 2)
        better = dist < best
        best[better], owner[better] = dist[better], k
    cells, covered, everything = 0, [], []
    for k in range(len(axis) - 1):
        a, b = axis[k], axis[k + 1]
        length = float(np.linalg.norm(b - a))
        d = (b - a) / length
        e1, e2 = _basis(d)
        r = params.diameters[k] / 2
        q = p[owner == k] - a
        angle = np.mod(np.arctan2(q @ e2, q @ e1), 2 * math.pi)
        cs, ct, hit = _grid(angle * r, q @ d, 2 * math.pi * r, length, g)
        theta = cs / r
        pts = a[None, :] + ct[:, None] * d[None, :] + r * (np.cos(theta)[:, None] * e1 + np.sin(theta)[:, None] * e2)
        cells += len(cs)
        covered.append(pts[hit])
        everything.append(pts)
    return Surface(best, cells, np.vstack(covered), np.vstack(everything))


def surface(candidate: Candidate, points: np.ndarray, conditions: dict[str, float]) -> Surface:
    p = np.asarray(points[candidate.faces], dtype=np.float64)
    params = candidate.params
    if isinstance(params, Wall):
        return _wall(params, p, conditions["wallGrid"])
    if isinstance(params, Slab):
        return _slab(params, candidate.kind, p, conditions["slabGrid"])
    if isinstance(params, Column):
        return _column(params, p, conditions["wallGrid"])
    assert isinstance(params, Pipe)
    return _pipe(params, p, conditions["wallGrid"])


def panoramas_of(samples: np.ndarray, panoramas: np.ndarray, image_ids: tuple[int, ...], occupancy: Occupancy,
                 conditions: dict[str, float]) -> tuple[EvidencePanorama, ...]:
    count = int(conditions["evidenceSamples"])
    if not len(samples) or not len(panoramas):
        return ()
    pick = np.unique(np.round(np.linspace(0, len(samples) - 1, min(len(samples), count))).astype(np.int64))
    s = samples[pick]
    found: list[EvidencePanorama] = []
    for k, pano in enumerate(np.asarray(panoramas, dtype=np.float64)):
        distance = float(np.linalg.norm(s - pano, axis=1).min())
        if distance > conditions["evidenceRange"] + TOL:
            continue
        blocked = occupancy.blocked_many(s, np.broadcast_to(pano, s.shape))
        ratio = float(1.0 - blocked.mean())
        if ratio >= conditions["evidenceVisibleRatio"] - TOL:
            found.append(EvidencePanorama(int(image_ids[k]), ratio, distance))
    found.sort(key=lambda e: (-e.visible_ratio, e.distance))
    return tuple(found[: int(conditions["evidencePanoramas"])])


def measure(candidates: list[Candidate], points: np.ndarray, occupancy: Occupancy, panoramas: np.ndarray,
            image_ids: tuple[int, ...], conditions: dict[str, float], check: Callable[[], None] = lambda: None,
            progress: Callable[[float], None] = lambda r: None) -> list[FittedMember]:
    out: list[FittedMember] = []
    for k, c in enumerate(candidates):
        check()
        surf = surface(c, points, conditions)
        dist_mm = surf.distances * 1000.0
        rms = float(np.sqrt(np.mean(dist_mm ** 2))) if len(dist_mm) else 0.0
        p95 = float(np.percentile(dist_mm, 95)) if len(dist_mm) else 0.0
        coverage = float(len(surf.covered) / surf.cells) if surf.cells else 0.0
        samples = surf.covered if len(surf.covered) else surf.all_cells
        panos = panoramas_of(samples, panoramas, image_ids, occupancy, conditions)
        conf = confidence(coverage, rms, c.label_ratio, conditions["residualScaleMm"])
        out.append(FittedMember(c.kind, c.params, c.default_thickness,
                                Evidence(conf, int(len(c.used)), rms, p95, coverage, c.label_ratio, c.hull_outline,
                                         panos)))
        progress((k + 1) / max(1, len(candidates)))
    return out

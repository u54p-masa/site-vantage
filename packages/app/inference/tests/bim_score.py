"""合成の部屋の数え方(詳細設計 §18.8、機能設計 §17.14.2)。

`same_member` は `shared/bim-match.ts` の `sameMember` の対(同じ部材の条件は機能設計 §17.10.3)、`member_box` は
`memberBox` の対、`polygon_overlap_area` は `polygonOverlapArea` の対。ずれは試験ベクトル `vectors/bim-match.json` で
見つける。`score_members` は真の要素と当てはめた部材を種類ごとに 1 対 1 に組み、見逃し・偽陽性・誤差と記録だけ取る値を
返す。合否の判定(目標の値)は持たない。
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

EPS = 1e-9
DEG = math.pi / 180
SAME = {"angleDeg": 5, "wallDistanceMin": 0.1, "overlapRatio": 0.5, "slabHeight": 0.05, "columnDistance": 0.1,
        "pipeDistanceMin": 0.02}
OVERLAP_MIN_CELL, OVERLAP_MAX_CELLS = 0.02, 250_000
KINDS = ("wall", "floor", "ceiling", "column", "pipe")


# ---- 部材の箱 ----

def _box_of(pts: list[list[float]] | list[tuple[float, ...]], z0: float, z1: float, pad: float = 0.0,
            ) -> tuple[list[float], list[float]]:
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return [min(xs) - pad, min(ys) - pad, z0], [max(xs) + pad, max(ys) + pad, z1]


def wall_corners(p: dict[str, Any]) -> list[tuple[float, float]]:
    dx, dy = p["end"][0] - p["start"][0], p["end"][1] - p["start"][1]
    length = math.hypot(dx, dy) or 1.0
    nx, ny = -dy / length * p["thickness"] / 2, dx / length * p["thickness"] / 2
    s, e = p["start"], p["end"]
    return [(s[0] + nx, s[1] + ny), (e[0] + nx, e[1] + ny), (e[0] - nx, e[1] - ny), (s[0] - nx, s[1] - ny)]


def column_corners(p: dict[str, Any]) -> list[tuple[float, float]]:
    cx, cy = p["position"]
    sec = p["section"]
    if sec["shape"] == "circle":
        r = sec["diameter"] / 2
        return [(cx - r, cy - r), (cx + r, cy - r), (cx + r, cy + r), (cx - r, cy + r)]
    c, s = math.cos(sec["angle"]), math.sin(sec["angle"])
    out = []
    for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        x, y = a * sec["width"] / 2, b * sec["depth"] / 2
        out.append((cx + x * c - y * s, cy + x * s + y * c))
    return out


def member_box(kind: str, p: dict[str, Any]) -> tuple[list[float], list[float]]:
    if kind == "wall":
        return _box_of(wall_corners(p), p["bottom"], p["top"])
    if kind == "floor":
        return _box_of(p["outline"], p["height"] - p["thickness"], p["height"])
    if kind == "ceiling":
        return _box_of(p["outline"], p["height"], p["height"] + p["thickness"])
    if kind == "column":
        return _box_of(column_corners(p), p["bottom"], p["top"])
    r = max(p["diameters"]) / 2
    zs = [a[2] for a in p["axis"]]
    return _box_of(p["axis"], min(zs) - r, max(zs) + r, r)


def box_center(kind: str, p: dict[str, Any]) -> np.ndarray:
    lo, hi = member_box(kind, p)
    return (np.asarray(lo) + np.asarray(hi)) / 2


# ---- 同じ部材 ----

def _compare_segments(a0: np.ndarray, a1: np.ndarray, b0: np.ndarray, b1: np.ndarray,
                      ) -> tuple[float, float, float, float]:
    da, db = a1 - a0, b1 - b0
    la, lb = float(np.linalg.norm(da)), float(np.linalg.norm(db))
    cos = min(1.0, abs(float(da @ db)) / (la * lb))
    angle = math.acos(cos)

    def line_distance(p: np.ndarray, o: np.ndarray, d: np.ndarray, length: float) -> float:
        v = p - o
        t = float(v @ d) / (length * length)
        return float(np.linalg.norm(v - d * t))

    distance = (line_distance((b0 + b1) / 2, a0, da, la) + line_distance((a0 + a1) / 2, b0, db, lb)) / 2

    def projected(o: np.ndarray, d: np.ndarray, length: float, p: np.ndarray, q: np.ndarray) -> float:
        t0, t1 = float((p - o) @ d) / length, float((q - o) @ d) / length
        return max(0.0, min(length, max(t0, t1)) - max(0.0, min(t0, t1)))

    overlap = min(projected(a0, da, la, b0, b1), projected(b0, db, lb, a0, a1))
    return angle, distance, overlap, min(la, lb)


def _lift(p: list[float] | tuple[float, ...]) -> np.ndarray:
    return np.array([p[0], p[1], 0.0], dtype=np.float64)


def signed_area(outline: list[list[float]]) -> float:
    if len(outline) < 3:
        return 0.0
    ox, oy = outline[0]
    s = 0.0
    for i in range(len(outline)):
        ax, ay = outline[i]
        bx, by = outline[(i + 1) % len(outline)]
        s += (ax - ox) * (by - oy) - (bx - ox) * (ay - oy)
    return s / 2


def _crossings(poly: list[list[float]], ox: float, oy: float, y: float) -> list[float]:
    xs = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        ay, by = a[1] - oy, b[1] - oy
        if (ay > y) != (by > y):
            xs.append(a[0] - ox + (y - ay) / (by - ay) * (b[0] - a[0]))
    return sorted(xs)


def _centers_in(lo: float, hi: float, dx: float, nx: int) -> int:
    first = max(0, math.ceil(lo / dx - 0.5))
    last = min(nx - 1, math.ceil(hi / dx - 0.5) - 1)
    return max(0, last - first + 1)


def polygon_overlap_area(a: list[list[float]], b: list[list[float]]) -> float:
    (ax0, ay0, _), (ax1, ay1, _) = _box_of(a, 0, 0)
    (bx0, by0, _), (bx1, by1, _) = _box_of(b, 0, 0)
    x0, y0, x1, y1 = max(ax0, bx0), max(ay0, by0), min(ax1, bx1), min(ay1, by1)
    w, h = x1 - x0, y1 - y0
    if not w > EPS or not h > EPS:
        return 0.0
    cell = max(OVERLAP_MIN_CELL, math.sqrt(w * h / OVERLAP_MAX_CELLS))
    nx, ny = max(1, round(w / cell)), max(1, round(h / cell))
    dx, dy = w / nx, h / ny
    cells = 0
    for j in range(ny):
        y = (j + 0.5) * dy
        xa, xb = _crossings(a, x0, y0, y), _crossings(b, x0, y0, y)
        i = k = 0
        while i + 1 < len(xa) and k + 1 < len(xb):
            lo, hi = max(xa[i], xb[k]), min(xa[i + 1], xb[k + 1])
            if hi > lo:
                cells += _centers_in(lo, hi, dx, nx)
            if xa[i + 1] < xb[k + 1]:
                i += 2
            else:
                k += 2
    return cells * dx * dy


def _same_wall(a: dict[str, Any], b: dict[str, Any]) -> bool:
    angle, distance, overlap, shorter = _compare_segments(_lift(a["start"]), _lift(a["end"]), _lift(b["start"]),
                                                          _lift(b["end"]))
    limit = max(max(a["thickness"], b["thickness"]) / 2, SAME["wallDistanceMin"])
    return angle <= SAME["angleDeg"] * DEG + EPS and distance <= limit + EPS \
        and overlap >= SAME["overlapRatio"] * shorter - EPS


def _same_slab(a: dict[str, Any], b: dict[str, Any]) -> bool:
    if abs(a["height"] - b["height"]) > SAME["slabHeight"] + EPS:
        return False
    smaller = min(abs(signed_area(a["outline"])), abs(signed_area(b["outline"])))
    return polygon_overlap_area(a["outline"], b["outline"]) >= SAME["overlapRatio"] * smaller - 1e-6


def _same_column(a: dict[str, Any], b: dict[str, Any]) -> bool:
    if a["section"]["shape"] != b["section"]["shape"]:
        return False
    return math.hypot(a["position"][0] - b["position"][0], a["position"][1] - b["position"][1]) \
        <= SAME["columnDistance"] + EPS


def _same_pipe(a: dict[str, Any], b: dict[str, Any]) -> bool:
    ax, bx = np.asarray(a["axis"], dtype=np.float64), np.asarray(b["axis"], dtype=np.float64)
    for i in range(len(ax) - 1):
        for j in range(len(bx) - 1):
            angle, distance, overlap, shorter = _compare_segments(ax[i], ax[i + 1], bx[j], bx[j + 1])
            limit = max(a["diameters"][i], b["diameters"][j], SAME["pipeDistanceMin"])
            if angle <= SAME["angleDeg"] * DEG + EPS and distance <= limit + EPS \
                    and overlap >= SAME["overlapRatio"] * shorter - EPS:
                return True
    return False


def same_member(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """`{kind, params}` の 2 つが同じ部材か(引数の順に依らない)。"""
    if a.get("kind") != b.get("kind") or "params" not in a or "params" not in b:
        return False
    kind = a["kind"]
    if kind == "wall":
        return _same_wall(a["params"], b["params"])
    if kind in ("floor", "ceiling"):
        return _same_slab(a["params"], b["params"])
    if kind == "column":
        return _same_column(a["params"], b["params"])
    if kind == "pipe":
        return _same_pipe(a["params"], b["params"])
    return False


# ---- 数え方 ----

def wall_error(truth: dict[str, Any], member: dict[str, Any]) -> float:
    """真の基準線の両端から、当てはめた基準線を延ばした直線への距離の大きいほう。"""
    s, e = np.asarray(member["start"], dtype=np.float64), np.asarray(member["end"], dtype=np.float64)
    d = (e - s) / np.linalg.norm(e - s)
    n = np.array([-d[1], d[0]])
    return max(abs(float((np.asarray(p, dtype=np.float64) - s) @ n)) for p in (truth["start"], truth["end"]))


def _cost(kind: str, truth: dict[str, Any], member: dict[str, Any]) -> float:
    if kind == "wall":
        return wall_error(truth["params"], member["params"])
    return float(np.linalg.norm(box_center(kind, truth["params"]) - box_center(kind, member["params"])))


def _assign(truths: list[int], members: list[int], cost: Any) -> list[tuple[int, int, float]]:
    from scipy.optimize import linear_sum_assignment

    if not truths or not members:
        return []
    big = 1e12
    table = np.full((len(truths), len(members)), big)
    for i, t in enumerate(truths):
        for j, m in enumerate(members):
            c = cost(t, m)
            if c is not None:
                table[i, j] = c
    rows, cols = linear_sum_assignment(table)
    return [(truths[r], members[c], float(table[r, c])) for r, c in zip(rows, cols) if table[r, c] < big]


def _opening_rect(wall: dict[str, Any], o: dict[str, Any], frame: dict[str, Any]) -> tuple[float, float, float, float]:
    """壁 wall の開口 o を、真の壁 frame の基準線の向きの座標と絶対の高さの矩形にする。"""
    s, e = np.asarray(wall["start"], dtype=np.float64), np.asarray(wall["end"], dtype=np.float64)
    d = (e - s) / np.linalg.norm(e - s)
    fs, fe = np.asarray(frame["start"], dtype=np.float64), np.asarray(frame["end"], dtype=np.float64)
    fd = (fe - fs) / np.linalg.norm(fe - fs)
    a, b = [float((s + d * u - fs) @ fd) for u in (o["u"], o["u"] + o["width"])]
    return min(a, b), wall["bottom"] + o["v"], max(a, b), wall["bottom"] + o["v"] + o["height"]


def _rect_overlap(a: tuple[float, ...], b: tuple[float, ...]) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    area = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return w * h / area if area > 0 else 0.0


def score_members(truth: list[dict[str, Any]], members: list[dict[str, Any]], *,
                  used_sources: list[np.ndarray] | None = None, stats: dict[str, Any] | None = None,
                  ) -> dict[str, Any]:
    """真の要素(定義のファイルの elements)と当てはめた部材(結果の members の形)を数える。

    used_sources は部材ごとの使った点の出どころ(真の要素の番号の列)。H 形鋼の柱の判定に使い、無ければ判定しない。
    """
    pairs: dict[str, list[tuple[int, int, float]]] = {}
    missed: dict[str, list[int]] = {}
    false: dict[str, list[int]] = {}
    hbeams = [i for i, t in enumerate(truth) if "hBeam" in t]
    for kind in KINDS:
        ts = [i for i, t in enumerate(truth) if t["kind"] == kind and t.get("scored", True)]
        ms = [j for j, m in enumerate(members) if m["kind"] == kind]
        got = _assign(ts, ms, lambda t, m, k=kind: _cost(k, truth[t], members[m])
                      if same_member(truth[t], members[m]) else None)
        pairs[kind] = got
        missed[kind] = [t for t in ts if t not in {p[0] for p in got}]
        rest = [m for m in ms if m not in {p[1] for p in got}]
        if kind == "column":  # H 形鋼の柱と同じ部材にあたる角柱は偽陽性にしない
            rest = [m for m in rest if not any(same_member(truth[h], members[m]) for h in hbeams)]
        false[kind] = rest
    openings = []
    for t, m, _ in pairs.get("wall", []):
        tw, mw = truth[t]["params"], members[m]["params"]
        trects = [_opening_rect(tw, o, tw) for o in tw["openings"]]
        mrects = [_opening_rect(mw, o, tw) for o in mw["openings"]]
        got = _assign(list(range(len(trects))), list(range(len(mrects))),
                      lambda a, b: (1 - _rect_overlap(trects[a], mrects[b]))
                      if _rect_overlap(trects[a], mrects[b]) >= 0.5 else None)
        for a, b, _ in got:
            openings.append({"wall": [t, m], "opening": [a, b], "truthKind": tw["openings"][a]["kind"],
                             "memberKind": mw["openings"][b]["kind"], "truthRect": trects[a], "memberRect": mrects[b]})
    wall_errors = [wall_error(truth[t]["params"], members[m]["params"]) for t, m, _ in pairs.get("wall", [])]
    diameter_errors = []
    for t, m, _ in pairs.get("pipe", []):
        tp, mp = truth[t]["params"], members[m]["params"]
        tax = np.asarray(tp["axis"], dtype=np.float64)
        mids = (tax[:-1] + tax[1:]) / 2
        ax = np.asarray(mp["axis"], dtype=np.float64)
        for k, dia in enumerate(mp["diameters"]):
            mid = (ax[k] + ax[k + 1]) / 2
            j = int(np.argmin(np.linalg.norm(mids - mid, axis=1)))
            diameter_errors.append(float(dia - tp["diameters"][j]))
    recorded = {
        "walls": [{"truth": truth[t]["name"], "thickness": members[m]["params"]["thickness"],
                   "defaultThickness": members[m]["defaultThickness"]} for t, m, _ in pairs.get("wall", [])],
        "columns": [{"truth": truth[t]["name"], "position": members[m]["params"]["position"],
                     "section": members[m]["params"]["section"]} for t, m, _ in pairs.get("column", [])],
        "openings": [{"truth": o["truthRect"], "member": o["memberRect"]} for o in openings],
        "slabs": [{"kind": members[m]["kind"], "height": members[m]["params"]["height"]}
                  for k in ("floor", "ceiling") for _, m, _ in pairs.get(k, [])],
        "evidence": [{"kind": m["kind"], "rmsMm": m["evidence"]["rmsMm"], "confidence": m["evidence"]["confidence"]}
                     for m in members],
        "durationMs": None if stats is None else stats.get("durationMs"),
    }
    hbeam = None
    if used_sources is not None and hbeams:
        h = hbeams[0]
        majority = [j for j, src in enumerate(used_sources) if len(src) and (np.asarray(src) == h).sum() * 2 > len(src)]
        rect = {"kind": "column", "params": truth[h]["params"]}
        sec = truth[h]["params"]["section"]
        prism = None
        for j in majority:
            m = members[j]
            if m["kind"] != "column" or m["params"]["section"]["shape"] != "rect" or not same_member(rect, m):
                continue
            ms = m["params"]["section"]
            dims = sorted([ms["width"], ms["depth"]])
            if all(abs(x - y) <= 0.02 + EPS for x, y in zip(dims, sorted([sec["width"], sec["depth"]]))):
                prism = j
        residual = not any(len(src) and (np.asarray(src) == h).any() for src in used_sources)
        recorded["hBeam"] = {"members": majority, "prism": prism, "residual": residual,
                             "section": None if prism is None else members[prism]["params"]["section"],
                             "position": None if prism is None else members[prism]["params"]["position"]}
        hbeam = recorded["hBeam"]
    return {"pairs": pairs, "missed": missed, "false": false, "openings": openings, "wallErrors": wall_errors,
            "pipeDiameterErrors": diameter_errors, "recorded": recorded, "hBeam": hbeam}

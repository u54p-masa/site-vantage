"""部材の当てはめの合成の部屋(詳細設計 §18.8、機能設計 §17.14.1)。

定義のファイル `fixtures/bim-room.json` から、見える面の点とラベルを作る `generate_room`、`bimFit` のジョブの置き場を
書く `write_job`、E2E のための書き出し `dump`(コマンド行 `python -m tests.bim_room dump <出力> [--spacing <m>] [--objects]`)と読み直し `load_dump`。

- 面: 壁の内側の面(東の壁は外側の面も)、開口の側面(壁の厚みの縁)、床の上面、天井の下面、柱と配管の側面、H 形鋼の
  柱のフランジ 2 枚とウェブ 1 枚の箱の外面に、間隔の格子で点を置く。ドアと窓の矩形の中の壁の点は置かない。
- 見え: 点ごとに、2 つのパノラマのどちらかから、面の表から見え(法線との内積が正)、線分が他の要素の形(柱・配管の
  円柱と角柱の箱、H 形鋼の柱の 3 つの箱)に解析的に遮られないものだけを残す。開口の側面は、線分が壁の内側の面を
  開口の矩形の中で横切ることも求める。東の壁の外側の面は見えの判定をしない(廊下から見えた形)。
- 箱の足し分(詳細設計 §20.8): `boxes`(`fixtures/bim-room-objects.json`)を渡すと、箱の接する面を除く面に面ごとの色の
  点を置き、箱の下の床と箱の裏の壁の点を作らず、箱を他の要素と箱の面の見えを遮るものに加え、見えを足し分の `panoramas` を
  足したパノラマで判定する(`objects_panoramas`)。`object_labels` が
  真なら定義の `labels` の箱の点にラベルの番号を付けた列を返す(部材の種類のラベルとは別の列)。
- 揺らしと雑音: 面の上で間隔の半分まで一様にずらし(格子とボクセルの境の重なりで面ごとの点の密度が偏り、外れ値の除きが
  一部の面を消すのを避ける)、面の法線の向きに `default_rng(seed)` の正規分布を足す。ラベル: 出どころの要素の種類(H 形鋼の柱は定義の
  `labelKind`)、開口の側面と開口の縁から 5 cm の壁の点は door・window。定義の割合の点を同じ乱数で別の種類へ替える。
"""

from __future__ import annotations

import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

FIXTURE = Path(__file__).parent / "fixtures" / "bim-room.json"
OBJECTS_FIXTURE = Path(__file__).parent / "fixtures" / "bim-room-objects.json"
LABELS = {"wall": 1, "floor": 2, "ceiling": 3, "column": 4, "pipe": 5, "door": 6, "window": 7}
LABEL_KINDS = ["wall", "floor", "ceiling", "column", "pipe", "door", "window"]
EDGE_BAND = 0.05
CHUNK = 1_000_000
# main の BIM_FIT_DEFAULTS(shared/bim-api.ts)と設定の既定の厚み(詳細設計 §18.9)
CONDITIONS: dict[str, float] = {
    "seed": 0, "voxel": 0.01, "outlierNeighbors": 16, "outlierStd": 3, "normalRadius": 0.05,
    "normalMaxNeighbors": 30, "occupancy": 0.05, "planeDistance": 0.01, "planeIterations": 1000,
    "planeMinPoints": 2000, "regionDistance": 0.05, "regionNormalDeg": 15, "regionMinArea": 0.1,
    "orientationDeg": 10, "cylinderDistance": 0.005, "cylinderRadiusMin": 0.005, "cylinderRadiusMax": 0.5,
    "cylinderMinLength": 0.2, "cylinderMinPoints": 300, "cylinderIterations": 2000, "prismFaceWidth": 1.2,
    "labelMinRatio": 0.1, "labelMajority": 0.5, "columnAxisDeg": 5, "columnRadiusMin": 0.1, "columnHeightRatio": 0.8,
    "columnMinLength": 2.0, "pipeRadiusMax": 0.3, "wallGrid": 0.05, "wallGapFill": 0.5, "heightPercentile": 1,
    "snapDistance": 0.1, "pairAngleDeg": 5, "pairDistanceMin": 0.03, "pairDistanceMax": 0.6, "pairOverlap": 0.5,
    "openingGrid": 0.05, "openingPanoramaRange": 15, "openingMinSize": 0.3, "openingFillRatio": 0.7,
    "openingLabelRatio": 0.3, "openingBand": 0.05, "slabGrid": 0.05, "slabSimplify": 0.05, "prismAngleDeg": 5,
    "prismAbsorbMargin": 0.05, "prismAbsorbRatio": 0.9, "pipeMergeDeg": 2, "pipeMergeGap": 0.5,
    "pipeCornerFactor": 2, "evidenceSamples": 200, "evidenceRange": 15, "evidenceVisibleRatio": 0.5,
    "evidencePanoramas": 5, "residualScaleMm": 10, "wallThickness": 0.15, "slabThickness": 0.2,
}


# main の BIM_OBJECTS_DEFAULTS と BIM_OBJECTS_CONSTANTS(詳細設計 §20.9)
OBJECT_CONDITIONS: dict[str, float] = {
    "explainWall": 0.03, "explainColumn": 0.03, "explainPipeRatio": 0.1, "explainPipeMin": 0.01, "voxel": 0.05,
    "minClusterPoints": 500, "contactDistance": 0.05, "contactPoints": 50, "fillGrid": 0.02, "nameRatio": 0.5,
    "seed": 0, "indexGrid": 0.5, "boxMargin": 0.1, "tooLargeEdge": 20, "tooLargePoints": 2_000_000, "maxObjects": 200,
    "repVoxel": 0.02, "densityQuantile": 0.01, "markDistance": 0.05, "maxFaces": 3000, "membraneRange": 15,
    "visibilitySamples": 200, "visibleRatio": 0.2, "membranePanoramas": 8, "occupancyCell": 0.05,
    "occupancySkip": 0.1, "depthNear": 0.5, "clusterTimeout": 300,
}


def load_spec(path: Path = FIXTURE) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def load_boxes(path: Path = OBJECTS_FIXTURE) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


@dataclass
class Room:
    points: np.ndarray  # (n, 3) float64 サイト座標
    labels: np.ndarray  # (n,) uint8
    source: np.ndarray  # (n,) int16 真の要素の番号
    truth: list[dict[str, Any]]  # 定義の要素(params は origin からの相対)
    normals: np.ndarray  # (n, 3) 面の法線(試験の確かめ用)
    reveal: np.ndarray  # (n,) bool 開口の側面の点
    object_labels: np.ndarray | None = None  # (n,) uint8 箱の足し分のラベルの番号(object_labels が真のとき)
    colors: np.ndarray | None = None  # (n, 3) uint8(箱の足し分を渡したとき)
    face: np.ndarray | None = None  # (n,) int16 箱の面の番号(箱 b の面 f は 6b + f、箱でない点は −1)


# ---- 面の点 ----

def _rect(o: np.ndarray, e1: np.ndarray, l1: float, e2: np.ndarray, l2: float, h: float) -> tuple[np.ndarray, np.ndarray]:
    """o + s·e1 + t·e2(s ∈ [0, l1]、t ∈ [0, l2])の格子の点と (s, t)。"""
    s = (np.arange(max(1, int(round(l1 / h)))) + 0.5) * (l1 / max(1, int(round(l1 / h))))
    t = (np.arange(max(1, int(round(l2 / h)))) + 0.5) * (l2 / max(1, int(round(l2 / h))))
    ss, tt = np.meshgrid(s, t, indexing="ij")
    st = np.stack([ss.ravel(), tt.ravel()], axis=1)
    return o + st[:, :1] * e1 + st[:, 1:] * e2, st


def _cylinder(a: np.ndarray, b: np.ndarray, r: float, h: float) -> tuple[np.ndarray, np.ndarray]:
    d = b - a
    length = float(np.linalg.norm(d))
    d = d / length
    ref = np.array([0.0, 0.0, 1.0]) if abs(d[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    e1 = np.cross(d, ref)
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(d, e1)
    na = max(8, int(round(2 * math.pi * r / h)))
    nl = max(1, int(round(length / h)))
    theta = (np.arange(na) + 0.5) * (2 * math.pi / na)
    t = (np.arange(nl) + 0.5) * (length / nl)
    tt, th = np.meshgrid(t, theta, indexing="ij")
    tt, th = tt.ravel(), th.ravel()
    normal = np.cos(th)[:, None] * e1 + np.sin(th)[:, None] * e2
    return a + tt[:, None] * d + r * normal, normal


def _box_faces(center: np.ndarray, half: np.ndarray, z0: float, z1: float, h: float,
               ) -> list[tuple[np.ndarray, np.ndarray]]:
    """軸にそろえた箱(水平の半分の辺)の 4 つの側面の点と法線。"""
    out = []
    cx, cy = center
    hx, hy = half
    for sign in (1.0, -1.0):
        p, _ = _rect(np.array([cx + sign * hx, cy - hy, z0]), np.array([0, 1.0, 0]), 2 * hy,
                     np.array([0, 0, 1.0]), z1 - z0, h)
        out.append((p, np.tile([sign, 0.0, 0.0], (len(p), 1))))
        p, _ = _rect(np.array([cx - hx, cy + sign * hy, z0]), np.array([1.0, 0, 0]), 2 * hx,
                     np.array([0, 0, 1.0]), z1 - z0, h)
        out.append((p, np.tile([0.0, sign, 0.0], (len(p), 1))))
    return out


def _inside_other(points: np.ndarray, boxes: list[tuple[np.ndarray, np.ndarray]], own: int) -> np.ndarray:
    """他の箱の中か境(H 形鋼の柱のウェブとフランジの接する面の点)。"""
    out = np.zeros(len(points), dtype=bool)
    for k, (c, half) in enumerate(boxes):
        if k != own:
            out |= np.all(np.abs(points[:, :2] - c) <= half + 1e-9, axis=1)
    return out


def _axis(name: str) -> np.ndarray:
    return {"+x": np.array([1.0, 0, 0]), "-x": np.array([-1.0, 0, 0]), "+y": np.array([0, 1.0, 0]),
            "-y": np.array([0, -1.0, 0])}[name]


@dataclass
class _Patch:
    points: np.ndarray
    normals: np.ndarray
    label: np.ndarray
    element: int
    visibility: bool = True
    own_box: int | None = None  # H 形鋼の柱: 点の乗る箱の番号(他の箱では遮る)
    reveal_of: tuple[np.ndarray, np.ndarray, np.ndarray, dict[str, float], np.ndarray] | None = None


def _wall_patches(k: int, element: dict[str, Any], h: float) -> list[_Patch]:
    p = element["params"]
    s, e = np.array(p["start"], dtype=np.float64), np.array(p["end"], dtype=np.float64)
    length = float(np.linalg.norm(e - s))
    u = np.append((e - s) / length, 0.0)
    inner = _axis(element["inner"])
    t = p["thickness"]
    z0, z1 = p["bottom"], p["top"]
    face_o = np.append(s, z0) + inner * t / 2
    pts, st = _rect(face_o, u, length, np.array([0, 0, 1.0]), z1 - z0, h)
    keep = np.ones(len(pts), dtype=bool)
    label = np.full(len(pts), LABELS["wall"], dtype=np.uint8)
    patches: list[_Patch] = []
    for o in p["openings"]:
        inside = (st[:, 0] >= o["u"]) & (st[:, 0] <= o["u"] + o["width"]) & (st[:, 1] >= o["v"]) \
            & (st[:, 1] <= o["v"] + o["height"])
        keep &= ~inside
        near = (st[:, 0] >= o["u"] - EDGE_BAND) & (st[:, 0] <= o["u"] + o["width"] + EDGE_BAND) \
            & (st[:, 1] >= o["v"] - EDGE_BAND) & (st[:, 1] <= o["v"] + o["height"] + EDGE_BAND)
        label[near & ~inside] = LABELS[o["kind"]]
        lab = LABELS[o["kind"]]
        o_rect = {"u0": o["u"], "u1": o["u"] + o["width"], "v0": o["v"], "v1": o["v"] + o["height"]}
        back = face_o - inner * t
        for uu, n in ((o["u"], u), (o["u"] + o["width"], -u)):  # 側の縁
            q, _ = _rect(back + u * uu + np.array([0, 0, o["v"]]), inner, t, np.array([0, 0, 1.0]), o["height"], h)
            patches.append(_Patch(q, np.tile(n, (len(q), 1)), np.full(len(q), lab, np.uint8), k,
                                  reveal_of=(face_o, u, inner, o_rect, np.array([z0]))))
        for vv, n in ((o["v"] + o["height"], np.array([0, 0, -1.0])), (o["v"], np.array([0, 0, 1.0]))):  # 上と下の縁
            if vv <= 0 or vv >= z1 - z0:
                continue
            q, _ = _rect(back + u * o["u"] + np.array([0, 0, vv]), u, o["width"], inner, t, h)
            patches.append(_Patch(q, np.tile(n, (len(q), 1)), np.full(len(q), lab, np.uint8), k,
                                  reveal_of=(face_o, u, inner, o_rect, np.array([z0]))))
    patches.insert(0, _Patch(pts[keep], np.tile(inner, (int(keep.sum()), 1)), label[keep], k))
    if element.get("outerFace"):
        q, _ = _rect(face_o - inner * t, u, length, np.array([0, 0, 1.0]), z1 - z0, h)
        patches.append(_Patch(q, np.tile(-inner, (len(q), 1)), np.full(len(q), LABELS["wall"], np.uint8), k,
                              visibility=False))
    return patches


def _hbeam_boxes(element: dict[str, Any]) -> list[tuple[np.ndarray, np.ndarray]]:
    """H 形鋼の柱の 3 つの箱(中心と水平の半分の辺)。フランジの面が x に直交する形。"""
    hb = element["hBeam"]
    cx, cy = element["params"]["position"]
    d, w, tw, tf = hb["depth"], hb["width"], hb["web"], hb["flange"]
    if hb.get("flangeNormal", "x") != "x":
        raise ValueError("flangeNormal")
    return [(np.array([cx - d / 2 + tf / 2, cy]), np.array([tf / 2, w / 2])),
            (np.array([cx + d / 2 - tf / 2, cy]), np.array([tf / 2, w / 2])),
            (np.array([cx, cy]), np.array([d / 2 - tf, tw / 2]))]


def _occluders(spec: dict[str, Any]) -> list[tuple[int, int, str, Any]]:
    """(要素の番号, 要素の中の箱の番号, 形, 値)。box は (中心, 半分の辺, z0, z1)、cyl は (始点, 終点, 半径)。"""
    out: list[tuple[int, int, str, Any]] = []
    for k, el in enumerate(spec["elements"]):
        p = el["params"]
        if el["kind"] == "column":
            if "hBeam" in el:
                for b, (c, half) in enumerate(_hbeam_boxes(el)):
                    out.append((k, b, "box", (c, half, p["bottom"], p["top"])))
            elif p["section"]["shape"] == "rect":
                s = p["section"]
                out.append((k, 0, "box", (np.array(p["position"]), np.array([s["width"] / 2, s["depth"] / 2]),
                                       p["bottom"], p["top"])))
            else:
                r = p["section"]["diameter"] / 2
                out.append((k, 0, "cyl", (np.array([*p["position"], p["bottom"]]), np.array([*p["position"], p["top"]]),
                                       r)))
        elif el["kind"] == "pipe":
            axis = np.asarray(p["axis"], dtype=np.float64)
            for j, (a, b, dia) in enumerate(zip(axis[:-1], axis[1:], p["diameters"])):
                out.append((k, j, "cyl", (a, b, dia / 2)))
    return out


BOX_FACES = ("top", "bottom", "+x", "-x", "+y", "-y")


def box_frame(box: dict[str, Any]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """箱の中心(3 次元)・局所の x・y 軸(サイトの軸)。"""
    yaw = math.radians(box["yaw"])
    ex = np.array([math.cos(yaw), math.sin(yaw), 0.0])
    ey = np.array([-math.sin(yaw), math.cos(yaw), 0.0])
    center = np.array([*box["center"], box["bottom"] + box["size"][2] / 2])
    return center, ex, ey


def inside_box(points: np.ndarray, box: dict[str, Any], margin: float = 0.0) -> np.ndarray:
    center, ex, ey = box_frame(box)
    rel = np.asarray(points, dtype=np.float64) - center
    local = np.stack([rel @ ex, rel @ ey, rel[:, 2]], axis=1)
    return np.all(np.abs(local) <= np.asarray(box["size"]) / 2 + margin, axis=1)


def _box_patches(k: int, b: int, box: dict[str, Any], h: float) -> list[tuple[np.ndarray, np.ndarray, int]]:
    """箱の接しない面の点・法線・面の番号。"""
    center, ex, ey = box_frame(box)
    ez = np.array([0.0, 0.0, 1.0])
    sx, sy, sz = box["size"]
    faces = {"top": (center + ez * sz / 2, ex, sx, ey, sy, ez), "bottom": (center - ez * sz / 2, ex, sx, ey, sy, -ez),
             "+x": (center + ex * sx / 2, ey, sy, ez, sz, ex), "-x": (center - ex * sx / 2, ey, sy, ez, sz, -ex),
             "+y": (center + ey * sy / 2, ex, sx, ez, sz, ey), "-y": (center - ey * sy / 2, ex, sx, ez, sz, -ey)}
    out = []
    for f, name in enumerate(BOX_FACES):
        if name in box["contact"]:
            continue
        mid, e1, l1, e2, l2, n = faces[name]
        q, _ = _rect(mid - e1 * l1 / 2 - e2 * l2 / 2, e1, l1, e2, l2, h)
        out.append((q, np.tile(n, (len(q), 1)), 6 * b + f))
    return out


def _hit_obox(p: np.ndarray, q: np.ndarray, box: dict[str, Any]) -> np.ndarray:
    center, ex, ey = box_frame(box)
    rot = np.stack([ex, ey, np.array([0.0, 0.0, 1.0])])
    half = np.asarray(box["size"], dtype=np.float64) / 2
    lp, lq = (p - center) @ rot.T, (q - center) @ rot.T
    return _hit_box(lp, lq, (np.zeros(2), half[:2], -half[2], half[2]))


def _hit_box(p: np.ndarray, q: np.ndarray, box: tuple[np.ndarray, np.ndarray, float, float]) -> np.ndarray:
    c, half, z0, z1 = box
    lo = np.array([c[0] - half[0], c[1] - half[1], z0])
    hi = np.array([c[0] + half[0], c[1] + half[1], z1])
    d = q - p
    with np.errstate(divide="ignore", invalid="ignore"):
        t1 = (lo - p) / d
        t2 = (hi - p) / d
    tmin = np.where(d == 0, np.where((p >= lo) & (p <= hi), -np.inf, np.inf), np.minimum(t1, t2))
    tmax = np.where(d == 0, np.where((p >= lo) & (p <= hi), np.inf, -np.inf), np.maximum(t1, t2))
    enter, leave = tmin.max(axis=1), tmax.min(axis=1)
    return (enter < leave) & (leave > 1e-7) & (enter < 1 - 1e-7)


def _hit_cylinder(p: np.ndarray, q: np.ndarray, cyl: tuple[np.ndarray, np.ndarray, float]) -> np.ndarray:
    a, b, r = cyl
    axis = b - a
    length = float(np.linalg.norm(axis))
    axis = axis / length
    d = q - p
    w = p - a
    dp = d - np.outer(d @ axis, axis)
    wp = w - np.outer(w @ axis, axis)
    A = np.einsum("ij,ij->i", dp, dp)
    B = 2 * np.einsum("ij,ij->i", dp, wp)
    C = np.einsum("ij,ij->i", wp, wp) - r * r
    disc = B * B - 4 * A * C
    ok = (disc > 0) & (A > 1e-15)
    sq = np.sqrt(np.where(ok, disc, 0.0))
    with np.errstate(divide="ignore", invalid="ignore"):
        ta = (-B - sq) / (2 * A)
        tb = (-B + sq) / (2 * A)
    hit = np.zeros(len(p), dtype=bool)
    for t in (ta, tb):
        axial = (w + d * t[:, None]) @ axis
        hit |= ok & (t > 1e-7) & (t < 1 - 1e-7) & (axial >= 0) & (axial <= length)
    return hit


def _visible(patch: _Patch, panoramas: np.ndarray, occluders: list[tuple[int, int, str, Any]]) -> np.ndarray:
    """面の表から見え、他の要素の形に遮られない(H 形鋼の柱は点の乗る箱だけを除き、他の 2 つの箱で遮る)。"""
    out = np.zeros(len(patch.points), dtype=bool)
    for start in range(0, len(patch.points), CHUNK):
        p = patch.points[start:start + CHUNK]
        n = patch.normals[start:start + CHUNK]
        seen = np.zeros(len(p), dtype=bool)
        for pano in panoramas:
            q = np.broadcast_to(pano, p.shape)
            ok = np.einsum("ij,ij->i", n, q - p) > 0
            if patch.reveal_of is not None:
                face_o, u, inner, rect, _ = patch.reveal_of
                denom = (q - p) @ inner
                with np.errstate(divide="ignore", invalid="ignore"):
                    t = ((face_o - p) @ inner) / denom
                x = p + (q - p) * t[:, None]
                cu = (x - face_o) @ u
                cv = x[:, 2] - face_o[2]
                ok &= (t > 0) & (cu >= rect["u0"]) & (cu <= rect["u1"]) & (cv >= rect["v0"]) & (cv <= rect["v1"])
            start_p = p + n * 1e-6
            for k, sub, shape, value in occluders:
                if not ok.any():
                    break
                if k == patch.element and (patch.own_box is None or sub == patch.own_box):
                    continue
                if shape == "box":
                    hit = _hit_box(start_p, q, value)
                elif shape == "obox":
                    hit = _hit_obox(start_p, q, value)
                else:
                    hit = _hit_cylinder(start_p, q, value)
                ok &= ~hit
            seen |= ok
        out[start:start + len(p)] = seen
    return out


def generate_room(spec: dict[str, Any], *, labels: bool, spacing: float | None = None,
                  seed: int | None = None, boxes: dict[str, Any] | None = None, object_labels: bool = False) -> Room:
    h = float(spec["spacing"] if spacing is None else spacing)
    rng = np.random.default_rng(int(spec["seed"] if seed is None else seed))
    panos = np.array(objects_panoramas(spec, boxes), dtype=np.float64)
    occluders = _occluders(spec)
    extra = boxes  # 下の H 形鋼の柱の箱の列と名前が重なるので控える
    box_list = list(extra["boxes"]) if extra is not None else []
    first_box = len(spec["elements"])
    for b, box in enumerate(box_list):
        occluders.append((first_box + b, 0, "obox", box))
    patches: list[_Patch] = []
    for k, el in enumerate(spec["elements"]):
        p = el["params"]
        label = LABELS[el.get("labelKind", el["kind"])]
        if el["kind"] == "wall":
            patches += _wall_patches(k, el, h)
        elif el["kind"] in ("floor", "ceiling"):
            outline = np.asarray(p["outline"], dtype=np.float64)
            lo, hi = outline.min(axis=0), outline.max(axis=0)
            q, _ = _rect(np.array([lo[0], lo[1], p["height"]]), np.array([1.0, 0, 0]), hi[0] - lo[0],
                         np.array([0, 1.0, 0]), hi[1] - lo[1], h)
            n = np.array([0, 0, 1.0 if el["kind"] == "floor" else -1.0])
            patches.append(_Patch(q, np.tile(n, (len(q), 1)), np.full(len(q), label, np.uint8), k))
        elif el["kind"] == "column" and "hBeam" in el:
            boxes = _hbeam_boxes(el)
            for b, (c, half) in enumerate(boxes):
                for q, n in _box_faces(c, half, p["bottom"], p["top"], h):
                    q, n = q[~_inside_other(q, boxes, b)], n[~_inside_other(q, boxes, b)]
                    patches.append(_Patch(q, n, np.full(len(q), label, np.uint8), k, own_box=b))
        elif el["kind"] == "column" and p["section"]["shape"] == "rect":
            s = p["section"]
            for q, n in _box_faces(np.array(p["position"]), np.array([s["width"] / 2, s["depth"] / 2]),
                                   p["bottom"], p["top"], h):
                patches.append(_Patch(q, n, np.full(len(q), label, np.uint8), k))
        elif el["kind"] == "column":
            q, n = _cylinder(np.array([*p["position"], p["bottom"]]), np.array([*p["position"], p["top"]]),
                             p["section"]["diameter"] / 2, h)
            patches.append(_Patch(q, n, np.full(len(q), label, np.uint8), k))
        elif el["kind"] == "pipe":
            axis = np.asarray(p["axis"], dtype=np.float64)
            for a, b, dia in zip(axis[:-1], axis[1:], p["diameters"]):
                q, n = _cylinder(a, b, dia / 2, h)
                patches.append(_Patch(q, n, np.full(len(q), label, np.uint8), k))
    faces_of: list[int] = []
    for b, box in enumerate(box_list):
        for q, n, f in _box_patches(first_box + b, b, box, h):
            patches.append(_Patch(q, n, np.zeros(len(q), np.uint8), first_box + b))
            faces_of.append(f)
    hidden_by = {el["name"]: k for k, el in enumerate(spec["elements"])}
    pts, nrm, lab, src, rev, fac = [], [], [], [], [], []
    box_patch = 0
    for patch in patches:
        keep = _visible(patch, panos, occluders) if patch.visibility else np.ones(len(patch.points), bool)
        for box in box_list:  # 箱の下の床・箱の裏の壁(接する面の向こう)の点は作らない
            if patch.element == hidden_by[box["contactMember"]]:
                keep &= ~inside_box(patch.points, box, 1e-9)
        is_box = patch.element >= first_box
        pts.append(patch.points[keep])
        nrm.append(patch.normals[keep])
        lab.append(patch.label[keep])
        src.append(np.full(int(keep.sum()), patch.element, dtype=np.int16))
        rev.append(np.full(int(keep.sum()), patch.reveal_of is not None))
        fac.append(np.full(int(keep.sum()), faces_of[box_patch] if is_box else -1, dtype=np.int16))
        box_patch += int(is_box)
    points = np.vstack(pts)
    normals = np.vstack(nrm)
    label_arr = np.concatenate(lab).astype(np.uint8)
    # 格子の揺らし: 面の上で間隔の半分までずらす(格子とボクセルの境の重なりで点の密度が面ごとに偏らないように)
    ref = np.where(np.abs(normals[:, 2:3]) < 0.9, np.array([[0.0, 0.0, 1.0]]), np.array([[1.0, 0.0, 0.0]]))
    e1 = np.cross(normals, ref)
    e1 /= np.linalg.norm(e1, axis=1, keepdims=True)
    e2 = np.cross(normals, e1)
    jitter = rng.uniform(-h / 2, h / 2, size=(len(points), 2))
    points = points + e1 * jitter[:, :1] + e2 * jitter[:, 1:]
    points = points + normals * rng.normal(0.0, float(spec["noise"]), size=(len(points), 1))
    wrong = rng.random(len(points)) < float(spec["wrongLabelRatio"])
    shift = rng.integers(1, 7, size=int(wrong.sum()))
    label_arr[wrong] = ((label_arr[wrong].astype(np.int64) - 1 + shift) % 7 + 1).astype(np.uint8)
    if not labels:
        label_arr = np.zeros(len(points), dtype=np.uint8)
    origin = np.asarray(spec["origin"], dtype=np.float64)
    room = Room(points + origin, label_arr, np.concatenate(src), list(spec["elements"]), normals,
                np.concatenate(rev))
    if extra is not None:
        source = room.source
        face = np.concatenate(fac)
        colors = np.tile(np.asarray(extra["elementColor"], dtype=np.uint8), (len(points), 1))
        for b, box in enumerate(box_list):
            for f, name in enumerate(BOX_FACES):
                colors[face == 6 * b + f] = box["colors"][name]
        room.colors, room.face = colors, face
        if object_labels:
            obj = np.zeros(len(points), dtype=np.uint8)
            names = [box["name"] for box in box_list]
            for entry in extra["labels"]:
                obj[source == first_box + names.index(entry["box"])] = entry["no"]
            room.object_labels = obj
    return room


def objects_panoramas(spec: dict[str, Any], boxes: dict[str, Any] | None) -> list[list[float]]:
    """点を作るパノラマの位置(origin からの相対)。足し分を渡すと定義の 2 つに足し分の `panoramas` を足す(詳細設計 §20.8)。"""
    extra = boxes.get("panoramas", []) if boxes is not None else []
    return [list(p["position"]) for p in spec["panoramas"]] + [list(p["position"]) for p in extra]


def panoramas(spec: dict[str, Any]) -> list[dict[str, Any]]:
    """bimFit に渡すパノラマ(部屋と廊下。origin からの相対)。"""
    return [dict(p) for p in spec["panoramas"]] + [dict(p) for p in spec.get("corridorPanoramas", [])]


def header_for(points: np.ndarray, origin: np.ndarray, spec: dict[str, Any], *, conditions: dict[str, float] | None = None,
               threads: int = 4) -> dict[str, Any]:
    from sv_inference.bim.schema import fit_layout

    rel = points - origin
    lo, hi = rel.min(axis=0), rel.max(axis=0)
    center = (lo + hi) / 2
    size = hi - lo + 1.0
    shift = np.asarray(spec["origin"], dtype=np.float64) - origin
    panos = [{"imageId": p["imageId"], "position": (np.asarray(p["position"]) + shift).tolist()}
             for p in panoramas(spec)]
    return {"version": 1, "origin": origin.tolist(), "range": {"center": center.tolist(), "size": size.tolist(),
                                                               "yaw": 0.0},
            "labelKinds": LABEL_KINDS, "conditions": dict(conditions or CONDITIONS), "panoramas": panos,
            "threads": threads, "points": {"count": int(len(points)), "format": 1}, "blobs": fit_layout(len(points))}


def write_job(job_dir: Path, room: Room, spec: dict[str, Any], *, origin: np.ndarray | None = None,
              conditions: dict[str, float] | None = None) -> dict[str, Any]:
    """bimFit のジョブの置き場(header.json・input.bin)を書き、見出しを返す。"""
    o = np.asarray(spec["origin"] if origin is None else origin, dtype=np.float64)
    header = header_for(room.points, o, spec, conditions=conditions)
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "header.json").write_text(json.dumps(header), encoding="utf-8")
    rel = np.ascontiguousarray(room.points - o, dtype="<f4")
    kinds = room.labels.astype(np.uint8)
    pad = (-len(kinds)) % 4
    with open(job_dir / "input.bin", "wb") as f:
        f.write(rel.tobytes())
        f.write(kinds.tobytes())
        f.write(bytes(pad))
    return header


def dump(out: Path, *, labels: bool = True, spacing: float | None = None, objects: bool = False) -> None:
    """E2E のための書き出し: points.bin(float64 × 3、サイト座標、LE)・labels.bin(u8)・meta.json。

    objects が真なら箱の足し分(`fixtures/bim-room-objects.json`)を渡して作り、colors.bin(u8 × 3)と
    objectLabels.bin(u8、箱 A は cabinet の番号)も書き、meta の panoramas に足し分のパノラマを足して
    objectLabels(`{no, name}[]`)を載せる(詳細設計 §20.8)。
    """
    spec = load_spec()
    boxes = load_boxes() if objects else None
    room = generate_room(spec, labels=labels, spacing=spacing, boxes=boxes, object_labels=objects)
    out.mkdir(parents=True, exist_ok=True)
    (out / "points.bin").write_bytes(np.ascontiguousarray(room.points, dtype="<f8").tobytes())
    (out / "labels.bin").write_bytes(room.labels.tobytes())
    origin = np.asarray(spec["origin"], dtype=np.float64)
    panos = panoramas(spec) + (list(boxes.get("panoramas", [])) if boxes is not None else [])
    meta: dict[str, Any] = {
        "count": int(len(room.points)), "origin": origin.tolist(),
        "panoramas": [{"imageId": p["imageId"], "position": (np.asarray(p["position"]) + origin).tolist()}
                      for p in panos],
        "labelKinds": LABEL_KINDS}
    if boxes is not None:
        assert room.colors is not None and room.object_labels is not None
        (out / "colors.bin").write_bytes(np.ascontiguousarray(room.colors, dtype=np.uint8).tobytes())
        (out / "objectLabels.bin").write_bytes(room.object_labels.tobytes())
        meta["objectLabels"] = [{"no": e["no"], "name": e["name"]} for e in boxes["labels"]]
    (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")


def load_dump(path: Path) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    meta = json.loads((path / "meta.json").read_text(encoding="utf-8"))
    points = np.frombuffer((path / "points.bin").read_bytes(), dtype="<f8").reshape(-1, 3)
    labels = np.frombuffer((path / "labels.bin").read_bytes(), dtype=np.uint8)
    return points, labels, meta


def _main(argv: list[str]) -> int:
    """`dump <出力> [--spacing <m>] [--objects]`。spacing は点の間隔(既定は定義の 5 mm。E2E は 2 cm を渡す)。"""
    if len(argv) >= 2 and argv[0] == "dump":
        rest, spacing, objects = argv[2:], None, False
        while rest:
            if rest[0] == "--objects":
                objects, rest = True, rest[1:]
            elif rest[0] == "--spacing" and len(rest) >= 2:
                spacing, rest = float(rest[1]), rest[2:]
            else:
                break
        if not rest:
            dump(Path(argv[1]), spacing=spacing, objects=objects)
            return 0
    print("usage: python -m tests.bim_room dump <出力> [--spacing <m>] [--objects]", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))


# ---- 小さな形(型ごとの試験が使う。乱数は default_rng(0)) ----

def plane_points(origin: tuple[float, float, float], e1: tuple[float, float, float], l1: float,
                 e2: tuple[float, float, float], l2: float, spacing: float, noise: float = 0.0,
                 rng: np.random.Generator | None = None) -> tuple[np.ndarray, np.ndarray]:
    """矩形の面の格子の点と法線(e1 × e2 の向き)。雑音は法線の向き。"""
    a, b = np.asarray(e1, dtype=np.float64), np.asarray(e2, dtype=np.float64)
    p, _ = _rect(np.asarray(origin, dtype=np.float64), a, l1, b, l2, spacing)
    n = np.cross(a, b)
    n /= np.linalg.norm(n)
    normals = np.tile(n, (len(p), 1))
    if noise:
        p = p + normals * (rng or np.random.default_rng(0)).normal(0.0, noise, size=(len(p), 1))
    return p, normals


def cylinder_points(a: tuple[float, float, float], b: tuple[float, float, float], radius: float, spacing: float,
                    noise: float = 0.0, rng: np.random.Generator | None = None) -> tuple[np.ndarray, np.ndarray]:
    """円柱の側面の点と外向きの法線。"""
    p, n = _cylinder(np.asarray(a, dtype=np.float64), np.asarray(b, dtype=np.float64), radius, spacing)
    if noise:
        p = p + n * (rng or np.random.default_rng(0)).normal(0.0, noise, size=(len(p), 1))
    return p, n


def small_header(points: int = 10, panoramas: int = 1) -> dict[str, Any]:
    """点の数だけを決めた bimFit の見出し(見出しと口の試験が使う)。"""
    from sv_inference.bim.schema import fit_layout

    return {"version": 1, "origin": [1000.0, 2000.0, 50.0], "range": {"center": [0.0, 0.0, 0.0],
                                                                      "size": [4.0, 4.0, 3.0], "yaw": 0.0},
            "labelKinds": list(LABEL_KINDS), "conditions": dict(CONDITIONS),
            "panoramas": [{"imageId": k, "position": [0.0, 0.0, 1.5]} for k in range(panoramas)], "threads": 2,
            "points": {"count": points, "format": 1}, "blobs": fit_layout(points)}


def small_body(points: np.ndarray, kinds: np.ndarray) -> bytes:
    pad = (-len(kinds)) % 4
    return np.ascontiguousarray(points, dtype="<f4").tobytes() + np.asarray(kinds, np.uint8).tobytes() + bytes(pad)


def sample_job(job_dir: Path) -> dict[str, Any]:
    """確かめの小さな部屋(壁 2 枚の角と配管 1 本、間隔 2 cm)のジョブの置き場。段取りの試験が使う。"""
    from sv_inference.verify import bim_sample_points

    pts, panos = bim_sample_points()
    header = small_header(len(pts))
    lo, hi = pts.min(axis=0), pts.max(axis=0)
    header["origin"] = [0.0, 0.0, 0.0]
    header["range"] = {"center": ((lo + hi) / 2).tolist(), "size": (hi - lo + 1).tolist(), "yaw": 0.0}
    header["panoramas"] = [{"imageId": 1, "position": list(panos[0])}]
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "header.json").write_text(json.dumps(header), encoding="utf-8")
    (job_dir / "input.bin").write_bytes(small_body(pts, np.zeros(len(pts), np.uint8)))
    return header


# ---- オブジェクト化の要求(詳細設計 §20.8。真の要素をそのまま固めた部材として渡す) ----

def member_id(k: int) -> str:
    return f"00000000-0000-4000-8000-{k + 1:012d}"


def objects_members(spec: dict[str, Any]) -> list[dict[str, Any]]:
    """定義の要素を固めた部材(`{id, kind, params, defaultThickness}`。origin からの相対)。"""
    return [{"id": member_id(k), "kind": el["kind"], "params": el["params"], "defaultThickness": False}
            for k, el in enumerate(spec["elements"])]


def objects_header(points: np.ndarray, spec: dict[str, Any], *, labels: list[dict[str, Any]] | None = None,
                   conditions: dict[str, float] | None = None, mode: str = "run",
                   targets: list[dict[str, Any]] | None = None, plane: dict[str, Any] | None = None,
                   glb_lengths: list[int] | None = None, members: list[dict[str, Any]] | None = None,
                   panoramas: list[list[float]] | None = None) -> dict[str, Any]:
    from sv_inference.bim.schema import objects_layout

    origin = np.asarray(spec["origin"], dtype=np.float64)
    rel = np.asarray(points, dtype=np.float64) - origin
    head: dict[str, Any] = {
        "version": 1, "origin": origin.tolist(), "mode": mode,
        "members": objects_members(spec) if members is None else members, "labels": labels or [],
        "conditions": dict(conditions or OBJECT_CONDITIONS),
        "panoramas": [{"position": list(p)} for p in (panoramas if panoramas is not None
                                                       else [p["position"] for p in spec["panoramas"]])],
        "threads": 1, "points": {"count": int(len(points)), "format": 2}, "blobs": objects_layout(len(points),
                                                                                                    glb_lengths)}
    if mode == "run":
        lo, hi = rel.min(axis=0), rel.max(axis=0)
        head["range"] = {"center": ((lo + hi) / 2).tolist(), "size": (hi - lo + 0.2).tolist(), "yaw": 0.0}
    if targets is not None:
        head["targets"] = targets
    if plane is not None:
        head["plane"] = plane
    return head


def objects_body(rel: np.ndarray, colors: np.ndarray, labels: np.ndarray, glbs: list[bytes] | None = None) -> bytes:
    """形 2 の入力(位置・色・ラベルの番号と対象の GLB を、u8 と GLB は 4 の倍数へ 0 で詰める)。"""
    def pad(b: bytes) -> bytes:
        return b + bytes((-len(b)) % 4)

    out = np.ascontiguousarray(rel, dtype="<f4").tobytes() + pad(np.asarray(colors, np.uint8).tobytes()) \
        + pad(np.asarray(labels, np.uint8).tobytes())
    return out + b"".join(pad(g) for g in (glbs or []))


def write_objects_job(job_dir: Path, header: dict[str, Any], rel: np.ndarray, colors: np.ndarray,
                      labels: np.ndarray, glbs: list[bytes] | None = None) -> None:
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "header.json").write_text(json.dumps(header), encoding="utf-8")
    (job_dir / "input.bin").write_bytes(objects_body(rel, colors, labels, glbs))


def box_points(center: tuple[float, float, float], size: tuple[float, float, float], spacing: float,
               skip: tuple[str, ...] = ("bottom",), colors: dict[str, list[int]] | None = None
               ) -> tuple[np.ndarray, np.ndarray]:
    """軸にそろえた箱(中心・3 辺)の skip 以外の面の格子の点と、面ごとの色(既定は面の番号で決めた色)。"""
    spec = {"name": "box", "center": list(center[:2]), "size": list(size), "yaw": 0, "bottom": center[2] - size[2] / 2,
            "contact": list(skip)}
    pts, cols = [], []
    for q, _, f in _box_patches(0, 0, spec, spacing):
        pts.append(q)
        name = BOX_FACES[f]
        cols.append(np.tile(np.asarray((colors or {}).get(name, [40 * f + 20, 200 - 30 * f, 90]), np.uint8),
                            (len(q), 1)))
    return np.vstack(pts), np.vstack(cols)


def floor_scene(boxes: list[tuple[tuple[float, float, float], tuple[float, float, float]]], spacing: float = 0.02,
                extent: float = 6.0, wall: bool = False) -> tuple[np.ndarray, np.ndarray, list[dict[str, Any]]]:
    """床(extent 四方、z = 0)と床の上の箱(床に接しない 5 面)、任意で y = 0 の壁の点・色・固めた部材(origin 0)。
    箱の下の床の点は作らない。"""
    x, y = np.meshgrid(np.arange(spacing / 2, extent, spacing), np.arange(spacing / 2, extent, spacing))
    floor = np.stack([x.ravel(), y.ravel(), np.zeros(x.size)], axis=1)
    pts, cols = [], []
    for center, size in boxes:
        hidden = (np.abs(floor[:, 0] - center[0]) <= size[0] / 2) & (np.abs(floor[:, 1] - center[1]) <= size[1] / 2)
        floor = floor[~hidden]
        p, c = box_points((center[0], center[1], size[2] / 2), size, spacing)
        pts.append(p)
        cols.append(c)
    members = [{"id": member_id(0), "kind": "floor", "defaultThickness": False,
                "params": {"outline": [[0.0, 0.0], [extent, 0.0], [extent, extent], [0.0, extent]], "height": 0.0,
                           "thickness": 0.2}}]
    pts.insert(0, floor)
    cols.insert(0, np.full((len(floor), 3), 150, np.uint8))
    if wall:
        u, z = np.meshgrid(np.arange(spacing / 2, extent, spacing), np.arange(spacing / 2, 2.5, spacing))
        pts.append(np.stack([u.ravel(), np.zeros(u.size), z.ravel()], axis=1))
        cols.append(np.full((u.size, 3), 120, np.uint8))
        members.append({"id": member_id(1), "kind": "wall", "defaultThickness": False,
                        "params": {"start": [0.0, -0.075], "end": [extent, -0.075], "thickness": 0.15, "bottom": 0.0,
                                   "top": 2.5, "openings": []}})
    return np.vstack(pts), np.vstack(cols), members


def scene_job(job_dir: Path, points: np.ndarray, colors: np.ndarray, members: list[dict[str, Any]], *,
              panoramas: list[list[float]] | None = None, labels: np.ndarray | None = None,
              label_table: list[dict[str, Any]] | None = None, conditions: dict[str, float] | None = None,
              mode: str = "run", targets: list[dict[str, Any]] | None = None, plane: dict[str, Any] | None = None,
              glbs: list[bytes] | None = None) -> dict[str, Any]:
    """小さな形のオブジェクト化のジョブの置き場(origin 0)を書き、見出しを返す。"""
    spec = {"origin": [0.0, 0.0, 0.0], "elements": [], "panoramas": []}
    header = objects_header(points, spec, labels=label_table, conditions=conditions, mode=mode, targets=targets,
                            plane=plane, glb_lengths=[len(g) for g in glbs or []], members=members,
                            panoramas=[[3.0, 3.0, 1.5]] if panoramas is None else panoramas)
    write_objects_job(job_dir, header, points, colors,
                      np.zeros(len(points), np.uint8) if labels is None else labels, glbs)
    return header

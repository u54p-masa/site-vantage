"""部材の型と受け付ける値、要求と結果の JSON の検証(詳細設計 §18.7.1・§18.2.1・§18.3.3)。

受け付ける値の判定 `check_params` は TS の `checkParams`(`shared/bim-api.ts`)と同じ規則と境の比べの幅(EPS)で、
両者のずれは試験ベクトル `tests/vectors/bim-params.json` で見つける。JSON との行き来はこのファイルの 1 か所に置く。
座標は `[x, y]`・`[x, y, z]` の列、長さは m、角はラジアン。
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any, Literal, Union

KINDS = ("wall", "floor", "ceiling", "column", "pipe")
OPENING_KINDS = ("door", "window", "opening")
STATES = ("candidate", "approved", "edited", "rejected")
Kind = Literal["wall", "floor", "ceiling", "column", "pipe"]

EPS = 1e-9  # 境の比べの幅(遠い座標の引き算の丸めを吸う。TS と同じ)
COORD_MAX = 1e7
OPENINGS_MAX = 100
OUTLINE_MIN, OUTLINE_MAX = 3, 500
PIPE_VERTICES_MIN, PIPE_VERTICES_MAX = 2, 100
WALL_LENGTH_MIN = 0.05
THICKNESS_MIN, THICKNESS_MAX = 0.01, 2.0
OPENING_MIN = 0.05
AREA_MIN = 0.01
COLUMN_MIN = 0.01
PIPE_SEGMENT_MIN = 0.01
DIAMETER_MIN, DIAMETER_MAX = 0.005, 2.0
EXTERNAL_MAX = 256
EXPORT_MEMBERS_MAX = 10_000
UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")

Vec2 = tuple[float, float]
Vec3 = tuple[float, float, float]


class ParamsError(ValueError):
    """JSON の形の不正(口は 400)。文には値を載せない。"""


@dataclass(frozen=True)
class Opening:
    id: str
    kind: str
    u: float
    v: float
    width: float
    height: float


@dataclass(frozen=True)
class Wall:
    start: Vec2
    end: Vec2
    thickness: float
    bottom: float
    top: float
    openings: tuple[Opening, ...] = ()

    @property
    def length(self) -> float:
        return math.hypot(self.end[0] - self.start[0], self.end[1] - self.start[1])


@dataclass(frozen=True)
class Slab:
    """床と天井(種類は部材の側に持つ)。"""

    outline: tuple[Vec2, ...]
    height: float
    thickness: float


@dataclass(frozen=True)
class RectSection:
    width: float
    depth: float
    angle: float


@dataclass(frozen=True)
class CircleSection:
    diameter: float


@dataclass(frozen=True)
class Column:
    position: Vec2
    section: Union[RectSection, CircleSection]
    bottom: float
    top: float


@dataclass(frozen=True)
class Pipe:
    axis: tuple[Vec3, ...]
    diameters: tuple[float, ...]


Params = Union[Wall, Slab, Column, Pipe]


@dataclass(frozen=True)
class EvidencePanorama:
    image_id: int
    visible_ratio: float
    distance: float


@dataclass(frozen=True)
class Evidence:
    confidence: float
    points: int
    rms_mm: float
    p95_mm: float
    coverage: float
    label_ratio: float | None
    hull_outline: bool
    panoramas: tuple[EvidencePanorama, ...] = ()


@dataclass(frozen=True)
class FittedMember:
    """当てはめの結果の 1 件(`id`・`seq`・`state` を持たない。§18.3.3)。"""

    kind: str
    params: Params
    default_thickness: bool
    evidence: Evidence


@dataclass
class Candidate:
    """型ごとの当てはめの出力(根拠の前)。`used` は使った点、`faces` は残差と被覆を測る点(吸った面の点を除く)の
    前処理の点の番号。`frame` は壁の面の向きなど、根拠と開口が使う型ごとの値。"""

    kind: str
    params: Params
    default_thickness: bool
    used: Any  # np.ndarray
    faces: Any  # np.ndarray
    label_ratio: float | None
    hull_outline: bool = False
    frame: dict[str, Any] | None = None


# ---- 受け付ける値(checkParams の対) ----

def _num_check(value: float, coord: bool) -> str | None:
    if not math.isfinite(value):
        return "notFinite"
    return "coordRange" if coord and abs(value) > COORD_MAX else None


def _first(checks: list[str | None]) -> str | None:
    return next((c for c in checks if c is not None), None)


def _thickness_ok(t: float) -> bool:
    return THICKNESS_MIN - EPS <= t <= THICKNESS_MAX + EPS


def _check_openings(openings: tuple[Opening, ...], length: float, height: float) -> str | None:
    if len(openings) > OPENINGS_MAX:
        return "openingCount"
    ids: set[str] = set()
    rects: list[tuple[float, float, float, float]] = []
    for o in openings:
        n = _first([_num_check(x, False) for x in (o.u, o.v, o.width, o.height)])
        if n is not None:
            return n
        if not isinstance(o.id, str) or UUID_RE.fullmatch(o.id) is None or o.id in ids:
            return "openingId"
        if o.kind not in OPENING_KINDS:
            return "openingKind"
        if o.u < -EPS:
            return "openingU"
        if o.width < OPENING_MIN - EPS or o.u + o.width > length + EPS:
            return "openingWidth"
        if o.v < -EPS:
            return "openingV"
        if o.height < OPENING_MIN - EPS or o.v + o.height > height + EPS:
            return "openingHeight"
        ids.add(o.id)
        rects.append((o.u, o.v, o.u + o.width, o.v + o.height))
    for i, a in enumerate(rects):
        for b in rects[i + 1:]:
            if min(a[2], b[2]) - max(a[0], b[0]) > EPS and min(a[3], b[3]) - max(a[1], b[1]) > EPS:
                return "openingOverlap"
    return None


def _check_wall(p: Wall) -> str | None:
    n = _first([*(_num_check(x, True) for x in (*p.start, *p.end)), _num_check(p.thickness, False),
                _num_check(p.bottom, True), _num_check(p.top, True)])
    if n is not None:
        return n
    length = p.length
    if length < WALL_LENGTH_MIN - EPS:
        return "wallLength"
    if not _thickness_ok(p.thickness):
        return "thickness"
    height = p.top - p.bottom
    if not height > 0:
        return "wallHeight"
    return _check_openings(p.openings, length, height)


def signed_area(outline: tuple[Vec2, ...] | list[Vec2]) -> float:
    """輪郭の符号付きの面積(最初の頂点からの相対で求める)。"""
    if len(outline) < 3:
        return 0.0
    ox, oy = outline[0]
    s = 0.0
    n = len(outline)
    for i in range(n):
        ax, ay = outline[i]
        bx, by = outline[(i + 1) % n]
        s += (ax - ox) * (by - oy) - (bx - ox) * (ay - oy)
    return s / 2


def _orient(a: Vec2, b: Vec2, c: Vec2) -> int:
    v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    return 0 if abs(v) <= 1e-12 else (1 if v > 0 else -1)


def _on_segment(a: Vec2, b: Vec2, c: Vec2) -> bool:
    return (min(a[0], b[0]) - 1e-12 <= c[0] <= max(a[0], b[0]) + 1e-12
            and min(a[1], b[1]) - 1e-12 <= c[1] <= max(a[1], b[1]) + 1e-12)


def segments_touch(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2) -> bool:
    """線分が交わるか(端点で触れる・共線で重なるも交わる)。"""
    d1, d2 = _orient(q1, q2, p1), _orient(q1, q2, p2)
    d3, d4 = _orient(p1, p2, q1), _orient(p1, p2, q2)
    if d1 * d2 < 0 and d3 * d4 < 0:
        return True
    return ((d1 == 0 and _on_segment(q1, q2, p1)) or (d2 == 0 and _on_segment(q1, q2, p2))
            or (d3 == 0 and _on_segment(p1, p2, q1)) or (d4 == 0 and _on_segment(p1, p2, q2)))


def self_intersects(outline: tuple[Vec2, ...] | list[Vec2]) -> bool:
    """自分と交差するか(隣でない辺の交わりの総当たり)。"""
    n = len(outline)
    ox, oy = outline[0]
    rel = [(x - ox, y - oy) for x, y in outline]
    for i in range(n):
        for j in range(i + 1, n):
            if j == i + 1 or (i == 0 and j == n - 1):
                continue
            if segments_touch(rel[i], rel[(i + 1) % n], rel[j], rel[(j + 1) % n]):
                return True
    return False


def _check_slab(p: Slab) -> str | None:
    n = _first([*(_num_check(x, True) for q in p.outline for x in q), _num_check(p.height, True),
                _num_check(p.thickness, False)])
    if n is not None:
        return n
    if not OUTLINE_MIN <= len(p.outline) <= OUTLINE_MAX:
        return "outlineVertices"
    if self_intersects(p.outline):
        return "outlineSelfIntersect"
    if abs(signed_area(p.outline)) < AREA_MIN - EPS:
        return "outlineArea"
    return None if _thickness_ok(p.thickness) else "thickness"


def _check_column(p: Column) -> str | None:
    s = p.section
    dims = [s.width, s.depth] if isinstance(s, RectSection) else [s.diameter]
    extra = [_num_check(s.angle, False)] if isinstance(s, RectSection) else []
    n = _first([*(_num_check(x, True) for x in p.position), *(_num_check(d, False) for d in dims), *extra,
                _num_check(p.bottom, True), _num_check(p.top, True)])
    if n is not None:
        return n
    if any(d < COLUMN_MIN - EPS for d in dims):
        return "columnSize"
    return None if p.top - p.bottom > 0 else "columnHeight"


def _check_pipe(p: Pipe) -> str | None:
    n = _first([*(_num_check(x, True) for q in p.axis for x in q), *(_num_check(d, False) for d in p.diameters)])
    if n is not None:
        return n
    if not PIPE_VERTICES_MIN <= len(p.axis) <= PIPE_VERTICES_MAX:
        return "pipeVertices"
    if len(p.diameters) != len(p.axis) - 1:
        return "pipeDiameterCount"
    for a, b in zip(p.axis, p.axis[1:]):
        if math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) < PIPE_SEGMENT_MIN - EPS:
            return "pipeSegment"
    ok = all(DIAMETER_MIN - EPS <= d <= DIAMETER_MAX + EPS for d in p.diameters)
    return None if ok else "pipeDiameter"


def check_params(kind: str, params: Params) -> str | None:
    """受け付けるなら None、拒むなら最初に見つけた違反の理由のコード(TS の `checkParams` と同じコード)。"""
    if kind == "wall" and isinstance(params, Wall):
        return _check_wall(params)
    if kind in ("floor", "ceiling") and isinstance(params, Slab):
        return _check_slab(params)
    if kind == "column" and isinstance(params, Column):
        return _check_column(params)
    if kind == "pipe" and isinstance(params, Pipe):
        return _check_pipe(params)
    return "shape"


def check_json(kind: object, value: object) -> str | None:
    """JSON の値の受け付ける値(形の誤りは `shape`)。"""
    if kind not in KINDS:
        return "shape"
    try:
        params = params_from_json(str(kind), value)
    except ParamsError:
        return "shape"
    return check_params(str(kind), params)


# ---- JSON との行き来 ----

def _keys(value: object, keys: set[str]) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != keys:
        raise ParamsError("bad keys")
    return value


def _float(value: object) -> float:
    """数値(有限かは check_params が見る)。"""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ParamsError("bad number")
    return float(value)


def _finite(value: object) -> float:
    out = _float(value)
    if not math.isfinite(out):
        raise ParamsError("bad number")
    return out


def _vec(value: object, n: int) -> tuple[float, ...]:
    if not isinstance(value, list) or len(value) != n:
        raise ParamsError("bad vector")
    return tuple(_float(v) for v in value)


def _list(value: object) -> list[Any]:
    if not isinstance(value, list):
        raise ParamsError("bad list")
    return value


def params_from_json(kind: str, value: object) -> Params:
    if kind == "wall":
        raw = _keys(value, {"start", "end", "thickness", "bottom", "top", "openings"})
        openings = []
        for o in _list(raw["openings"]):
            item = _keys(o, {"id", "kind", "u", "v", "width", "height"})
            if not isinstance(item["id"], str) or not isinstance(item["kind"], str):
                raise ParamsError("bad opening")
            openings.append(Opening(item["id"], item["kind"], _float(item["u"]), _float(item["v"]),
                                    _float(item["width"]), _float(item["height"])))
        return Wall(_vec(raw["start"], 2), _vec(raw["end"], 2), _float(raw["thickness"]),  # type: ignore[arg-type]
                    _float(raw["bottom"]), _float(raw["top"]), tuple(openings))
    if kind in ("floor", "ceiling"):
        raw = _keys(value, {"outline", "height", "thickness"})
        return Slab(tuple(_vec(q, 2) for q in _list(raw["outline"])), _float(raw["height"]),  # type: ignore[misc]
                    _float(raw["thickness"]))
    if kind == "column":
        raw = _keys(value, {"position", "section", "bottom", "top"})
        s = raw["section"]
        if isinstance(s, dict) and s.get("shape") == "rect" and set(s) == {"shape", "width", "depth", "angle"}:
            section: RectSection | CircleSection = RectSection(_float(s["width"]), _float(s["depth"]),
                                                               _float(s["angle"]))
        elif isinstance(s, dict) and s.get("shape") == "circle" and set(s) == {"shape", "diameter"}:
            section = CircleSection(_float(s["diameter"]))
        else:
            raise ParamsError("bad section")
        return Column(_vec(raw["position"], 2), section, _float(raw["bottom"]),  # type: ignore[arg-type]
                      _float(raw["top"]))
    if kind == "pipe":
        raw = _keys(value, {"axis", "diameters"})
        return Pipe(tuple(_vec(q, 3) for q in _list(raw["axis"])),  # type: ignore[misc]
                    tuple(_float(d) for d in _list(raw["diameters"])))
    raise ParamsError("bad kind")


def params_to_json(params: Params) -> dict[str, Any]:
    if isinstance(params, Wall):
        return {"start": list(params.start), "end": list(params.end), "thickness": params.thickness,
                "bottom": params.bottom, "top": params.top,
                "openings": [{"id": o.id, "kind": o.kind, "u": o.u, "v": o.v, "width": o.width, "height": o.height}
                             for o in params.openings]}
    if isinstance(params, Slab):
        return {"outline": [list(q) for q in params.outline], "height": params.height,
                "thickness": params.thickness}
    if isinstance(params, Column):
        s = params.section
        section: dict[str, Any] = ({"shape": "rect", "width": s.width, "depth": s.depth, "angle": s.angle}
                                   if isinstance(s, RectSection) else {"shape": "circle", "diameter": s.diameter})
        return {"position": list(params.position), "section": section, "bottom": params.bottom, "top": params.top}
    return {"axis": [list(q) for q in params.axis], "diameters": list(params.diameters)}


def evidence_to_json(e: Evidence) -> dict[str, Any]:
    return {"confidence": e.confidence, "points": e.points, "rmsMm": e.rms_mm, "p95Mm": e.p95_mm,
            "coverage": e.coverage, "labelRatio": e.label_ratio, "hullOutline": e.hull_outline,
            "panoramas": [{"imageId": p.image_id, "visibleRatio": p.visible_ratio, "distance": p.distance}
                          for p in e.panoramas]}


def evidence_from_json(value: object) -> Evidence:
    raw = _keys(value, {"confidence", "points", "rmsMm", "p95Mm", "coverage", "labelRatio", "hullOutline",
                        "panoramas"})
    ratio = raw["labelRatio"]
    points = raw["points"]
    if not isinstance(raw["hullOutline"], bool) or isinstance(points, bool) or not isinstance(points, int):
        raise ParamsError("bad evidence")
    panoramas = []
    for p in _list(raw["panoramas"]):
        item = _keys(p, {"imageId", "visibleRatio", "distance"})
        image = item["imageId"]
        if isinstance(image, bool) or not isinstance(image, int):
            raise ParamsError("bad imageId")
        panoramas.append(EvidencePanorama(image, _finite(item["visibleRatio"]), _finite(item["distance"])))
    return Evidence(_finite(raw["confidence"]), points, _finite(raw["rmsMm"]), _finite(raw["p95Mm"]),
                    _finite(raw["coverage"]), None if ratio is None else _finite(ratio), raw["hullOutline"],
                    tuple(panoramas))


def member_to_json(m: FittedMember) -> dict[str, Any]:
    return {"kind": m.kind, "params": params_to_json(m.params), "defaultThickness": m.default_thickness,
            "evidence": evidence_to_json(m.evidence)}


def member_from_json(value: object) -> FittedMember:
    raw = _keys(value, {"kind", "params", "defaultThickness", "evidence"})
    if raw["kind"] not in KINDS or not isinstance(raw["defaultThickness"], bool):
        raise ParamsError("bad member")
    return FittedMember(raw["kind"], params_from_json(raw["kind"], raw["params"]), raw["defaultThickness"],
                        evidence_from_json(raw["evidence"]))


def translate(params: Params, dx: float, dy: float, dz: float) -> Params:
    """平行移動した写し(原点からの相対とサイト座標の行き来)。"""
    if isinstance(params, Wall):
        return Wall((params.start[0] + dx, params.start[1] + dy), (params.end[0] + dx, params.end[1] + dy),
                    params.thickness, params.bottom + dz, params.top + dz, params.openings)
    if isinstance(params, Slab):
        return Slab(tuple((x + dx, y + dy) for x, y in params.outline), params.height + dz, params.thickness)
    if isinstance(params, Column):
        return Column((params.position[0] + dx, params.position[1] + dy), params.section, params.bottom + dz,
                      params.top + dz)
    return Pipe(tuple((x + dx, y + dy, z + dz) for x, y, z in params.axis), params.diameters)


# ---- 書き出しの要求(§18.3.3) ----

@dataclass(frozen=True)
class ExportMember:
    id: str
    kind: str
    params: Params
    state: str
    confidence: float
    default_thickness: bool
    external: dict[str, str | None]
    storey_key: str | None


@dataclass(frozen=True)
class Storey:
    key: str
    building: str
    name: str
    elevation: float


@dataclass(frozen=True)
class IfcRequest:
    members: tuple[ExportMember, ...]
    storeys: tuple[Storey, ...]
    site_name: str
    guids: dict[str, str]
    names: dict[str, str]
    objects: tuple[ExportObject, ...] = ()


@dataclass(frozen=True)
class GlbRequest:
    members: tuple[ExportMember, ...]
    names: dict[str, str]
    colors: dict[str, str]
    objects: tuple[ExportObject, ...] = ()


_COLOR = re.compile(r"#[0-9a-fA-F]{6}")


def _string(value: object, limit: int = 1024) -> str:
    if not isinstance(value, str) or len(value) > limit:
        raise ParamsError("bad string")
    return value


def _export_member(value: object, with_storey: bool) -> ExportMember:
    keys = {"id", "kind", "params", "state", "confidence", "defaultThickness", "external"}
    raw = _keys(value, keys | {"storeyKey"} if with_storey else keys)
    member_id = _string(raw["id"])
    if UUID_RE.fullmatch(member_id) is None or raw["kind"] not in KINDS or raw["state"] not in STATES \
            or not isinstance(raw["defaultThickness"], bool):
        raise ParamsError("bad member")
    params = params_from_json(raw["kind"], raw["params"])
    if check_params(raw["kind"], params) is not None:
        raise ParamsError("bad params")
    external = _keys(raw["external"], {"plateRecordId", "equipmentKey", "poiId"})
    for v in external.values():
        if v is not None:
            _string(v, EXTERNAL_MAX)
    confidence = _finite(raw["confidence"])
    if not 0 <= confidence <= 1:
        raise ParamsError("bad confidence")
    storey = _string(raw["storeyKey"]) if with_storey else None
    return ExportMember(member_id, raw["kind"], params, raw["state"], confidence, raw["defaultThickness"],
                        dict(external), storey)


def _members(value: object, with_storey: bool) -> tuple[ExportMember, ...]:
    items = _list(value)
    if len(items) > EXPORT_MEMBERS_MAX:
        raise ParamsError("too many members")
    members = tuple(_export_member(m, with_storey) for m in items)
    if len({m.id for m in members}) != len(members):
        raise ParamsError("duplicate id")
    return members


def _names(value: object, members: tuple[ExportMember, ...]) -> dict[str, str]:
    if not isinstance(value, dict):
        raise ParamsError("bad names")
    names = {str(k): _string(v) for k, v in value.items()}
    if any(m.id not in names for m in members):
        raise ParamsError("missing name")
    return names


def parse_ifc_request(value: object) -> IfcRequest:
    """`ifcExport` の `payload`。形・UUID・階の鍵の誤りは ParamsError(口は 400)。GlobalId の鍵の欠けは ifc.py が見る。"""
    raw = _optional_objects(value, {"members", "storeys", "siteName", "guids", "names"})
    members = _members(raw["members"], True)
    objects = export_objects(raw, True, {m.id for m in members})
    storeys = []
    for s in _list(raw["storeys"]):
        item = _keys(s, {"key", "building", "name", "elevation"})
        storeys.append(Storey(_string(item["key"]), _string(item["building"]), _string(item["name"]),
                              _finite(item["elevation"])))
    keys = {s.key for s in storeys}
    if not storeys or len(keys) != len(storeys) or any(m.storey_key not in keys for m in (*members, *objects)):
        raise ParamsError("bad storeys")
    guids = raw["guids"]
    if not isinstance(guids, dict) or not all(isinstance(k, str) and isinstance(v, str) and UUID_RE.fullmatch(v)
                                              for k, v in guids.items()):
        raise ParamsError("bad guids")
    return IfcRequest(members, tuple(storeys), _string(raw["siteName"]), dict(guids), _names(raw["names"], members),
                      objects)


def parse_glb_request(value: object) -> GlbRequest:
    """`glbExport` の `payload`。"""
    raw = _optional_objects(value, {"members", "names", "colors"})
    members = _members(raw["members"], False)
    objects = export_objects(raw, False, {m.id for m in members})
    colors = raw["colors"]
    if not isinstance(colors, dict) or not all(k in KINDS and isinstance(v, str) and _COLOR.fullmatch(v)
                                               for k, v in colors.items()) \
            or any(m.kind not in colors for m in members):
        raise ParamsError("bad colors")
    return GlbRequest(members, _names(raw["names"], members), dict(colors), objects)


def _optional_objects(value: object, keys: set[str]) -> dict[str, Any]:
    """`objects`(オブジェクト。§20.3.3)を持っても持たなくてもよい payload。"""
    if isinstance(value, dict) and "objects" in value:
        return _keys(value, keys | {"objects"})
    return _keys(value, keys)


# ---- オブジェクト化 `bimObjects` の要求と結果(詳細設計 §20.3.3・§20.7.1) ----

OBJECT_MODES = ("run", "join", "split")
OBJECT_MEMBERS_MAX = 10_000
OBJECT_LABELS_MAX = 255
OBJECT_PANORAMAS_MAX = 10_000
JOIN_MIN, JOIN_MAX = 2, 20
NORMAL_MIN = 1e-6
LABEL_NAME_MAX = 1024
OBJECT_NAME_MAX = 100
TOUCHING_MAX = 100
ROLES = ("keep", "new")


@dataclass(frozen=True)
class ObjBox:
    """鉛直の軸の周りに yaw 回した直方体(中心・3 辺。§20.2.1 の `box`)。"""

    center: Vec3
    size: Vec3
    yaw: float

    def bounds(self, margin: float = 0.0) -> tuple[Vec3, Vec3]:
        """各辺を margin 広げた箱の、軸にそろえた外接箱。"""
        c, s = abs(math.cos(self.yaw)), abs(math.sin(self.yaw))
        sx, sy = self.size[0] + 2 * margin, self.size[1] + 2 * margin
        hx, hy, hz = (sx * c + sy * s) / 2, (sx * s + sy * c) / 2, self.size[2] / 2 + margin
        cx, cy, cz = self.center
        return (cx - hx, cy - hy, cz - hz), (cx + hx, cy + hy, cz + hz)

    def to_json(self) -> dict[str, Any]:
        return {"center": list(self.center), "size": list(self.size), "yaw": self.yaw}


@dataclass(frozen=True)
class FixedMember:
    """要求の固めた部材(座標は原点からの相対)。"""

    id: str
    kind: str
    params: Params
    default_thickness: bool


@dataclass(frozen=True)
class Target:
    id: str
    box: ObjBox
    blob: str


@dataclass(frozen=True)
class SplitPlane:
    point: Vec3
    normal: Vec3  # 単位


@dataclass(frozen=True)
class ObjectsRequest:
    mode: str
    range: ObjBox | None
    targets: tuple[Target, ...]
    plane: SplitPlane | None
    members: tuple[FixedMember, ...]
    labels: dict[int, str]
    panoramas: tuple[Vec3, ...]


def _uuid(value: object) -> str:
    if not isinstance(value, str) or UUID_RE.fullmatch(value) is None:
        raise ParamsError("bad id")
    return value


def _obj_box(value: object) -> ObjBox:
    raw = _keys(value, {"center", "size", "yaw"})
    size = tuple(_finite(v) for v in _vec(raw["size"], 3))
    if any(s <= 0 for s in size):
        raise ParamsError("bad box")
    return ObjBox(tuple(_finite(v) for v in _vec(raw["center"], 3)), size, _finite(raw["yaw"]))  # type: ignore[arg-type]


def _fixed_member(value: object) -> FixedMember:
    raw = _keys(value, {"id", "kind", "params", "defaultThickness"})
    if raw["kind"] not in KINDS or not isinstance(raw["defaultThickness"], bool):
        raise ParamsError("bad member")
    params = params_from_json(raw["kind"], raw["params"])
    if check_params(raw["kind"], params) is not None:
        raise ParamsError("bad params")
    return FixedMember(_uuid(raw["id"]), raw["kind"], params, raw["defaultThickness"])


def parse_objects_request(raw: dict[str, Any], blob_names: set[str]) -> ObjectsRequest:
    """見出しのうちモード・範囲・対象・平面・部材・ラベル・パノラマ(`schema.parse_objects_header` が呼ぶ)。

    `range` は `run` だけ、`plane` は `split` だけに置く。`targets` は `join` で 2〜20 件、`split` で 1 件、`run` で
    0 件。対象の `blob` は塊の表にある名前で、重ならない。形の誤りは ParamsError(口は 400)。"""
    mode = raw.get("mode")
    if mode not in OBJECT_MODES:
        raise ParamsError("bad mode")
    has_range, has_plane = "range" in raw, "plane" in raw
    if has_range != (mode == "run") or has_plane != (mode == "split"):
        raise ParamsError("bad mode keys")
    extent = _obj_box(raw["range"]) if has_range else None
    targets = []
    for t in _list(raw.get("targets", [])):
        item = _keys(t, {"id", "box", "blob"})
        if not isinstance(item["blob"], str) or item["blob"] not in blob_names:
            raise ParamsError("bad target blob")
        targets.append(Target(_uuid(item["id"]), _obj_box(item["box"]), item["blob"]))
    count = {"run": (0, 0), "join": (JOIN_MIN, JOIN_MAX), "split": (1, 1)}[mode]
    if not count[0] <= len(targets) <= count[1] or len({t.id for t in targets}) != len(targets) \
            or len({t.blob for t in targets}) != len(targets):
        raise ParamsError("bad targets")
    plane = None
    if has_plane:
        item = _keys(raw["plane"], {"point", "normal"})
        point = tuple(_finite(v) for v in _vec(item["point"], 3))
        normal = tuple(_finite(v) for v in _vec(item["normal"], 3))
        length = math.sqrt(sum(v * v for v in normal))
        if length < NORMAL_MIN:
            raise ParamsError("bad plane")
        plane = SplitPlane(point, tuple(v / length for v in normal))  # type: ignore[arg-type]
    items = _list(raw["members"])
    if len(items) > OBJECT_MEMBERS_MAX:
        raise ParamsError("too many members")
    members = tuple(_fixed_member(m) for m in items)
    if len({m.id for m in members}) != len(members):
        raise ParamsError("duplicate id")
    entries = _list(raw["labels"])
    if len(entries) > OBJECT_LABELS_MAX:
        raise ParamsError("too many labels")
    labels: dict[int, str] = {}
    for e in entries:
        item = _keys(e, {"no", "name"})
        no = item["no"]
        if isinstance(no, bool) or not isinstance(no, int) or not 1 <= no <= OBJECT_LABELS_MAX or no in labels:
            raise ParamsError("bad label")
        labels[no] = _string(item["name"], LABEL_NAME_MAX)
    panos = _list(raw["panoramas"])
    if len(panos) > OBJECT_PANORAMAS_MAX:
        raise ParamsError("too many panoramas")
    positions = tuple(tuple(_finite(v) for v in _vec(_keys(p, {"position"})["position"], 3)) for p in panos)
    return ObjectsRequest(mode, extent, tuple(targets), plane, members, labels, positions)  # type: ignore[arg-type]


@dataclass(frozen=True)
class FilledFace:
    member_id: str
    face: str
    points: int


@dataclass(frozen=True)
class ObjectResult:
    """結果の 1 件(`id`・`seq`・`state`・ファイル名を持たない。§20.3.3)。glb・marks はファイルのバイト列。"""

    box: ObjBox
    touching: tuple[str, ...]
    points: int
    depth: int
    voxel: float
    simplified: bool
    confidence: float
    rep_points: int
    label_ratio: float | None
    filled_ratio: float
    filled: tuple[FilledFace, ...]
    membrane: dict[str, int] | None
    name_candidate: dict[str, Any] | None  # {no, ratio}
    role: str | None
    glb: bytes
    marks: bytes


def object_to_json(o: ObjectResult, glb_blob: int, marks_blob: int) -> dict[str, Any]:
    if o.role is not None and o.role not in ROLES:
        raise ValueError("bad role")
    return {"box": o.box.to_json(), "touching": list(o.touching[:TOUCHING_MAX]), "points": o.points,
            "meshing": {"depth": o.depth, "voxel": o.voxel, "simplified": o.simplified},
            "evidence": {"confidence": o.confidence, "repPoints": o.rep_points, "labelRatio": o.label_ratio,
                         "filledRatio": o.filled_ratio,
                         "filled": [{"memberId": f.member_id, "face": f.face, "points": f.points} for f in o.filled],
                         "membrane": None if o.membrane is None else dict(o.membrane)},
            "nameCandidate": None if o.name_candidate is None else dict(o.name_candidate), "role": o.role,
            "glb": glb_blob, "marks": marks_blob}


# ---- 書き出しの要求のオブジェクト(§20.3.3 の payload の objects) ----

@dataclass(frozen=True)
class ExportObject:
    id: str
    name: str
    state: str
    confidence: float
    points: int
    touching: tuple[str, ...]
    label_name: str | None
    external: dict[str, str | None]
    box: ObjBox  # 中心はサイト座標
    storey_key: str | None
    glb: bytes


def _export_object(value: object, ifc: bool) -> ExportObject:
    import base64
    import binascii

    keys = {"id", "name", "state", "confidence", "points", "touching", "labelName", "external", "box", "storeyKey",
            "glb"} if ifc else {"id", "name", "box", "glb"}
    raw = _keys(value, keys)
    object_id = _uuid(raw["id"])
    name = _string(raw["name"])
    if not isinstance(raw["glb"], str):
        raise ParamsError("bad glb")
    try:
        data = base64.b64decode(raw["glb"], validate=True)
    except (binascii.Error, ValueError):
        raise ParamsError("bad glb") from None
    box = _obj_box(raw["box"])
    if not ifc:
        return ExportObject(object_id, name, "approved", 0.0, 0, (), None, {}, box, None, data)
    if raw["state"] not in STATES:
        raise ParamsError("bad state")
    confidence = _finite(raw["confidence"])
    points = raw["points"]
    if not 0 <= confidence <= 1 or isinstance(points, bool) or not isinstance(points, int) or points < 0:
        raise ParamsError("bad object")
    touching = tuple(_uuid(t) for t in _list(raw["touching"]))
    label = raw["labelName"]
    external = _keys(raw["external"], {"plateRecordId", "equipmentKey", "poiId"})
    for v in external.values():
        if v is not None:
            _string(v, EXTERNAL_MAX)
    return ExportObject(object_id, name, raw["state"], confidence, points, touching,
                        None if label is None else _string(label), dict(external), box, _string(raw["storeyKey"]),
                        data)


def export_objects(raw: dict[str, Any], ifc: bool, member_ids: set[str]) -> tuple[ExportObject, ...]:
    """payload の `objects`(無ければ空)。ID は部材とも重ならない。"""
    items = _list(raw.get("objects", []))
    if len(items) > EXPORT_MEMBERS_MAX:
        raise ParamsError("too many objects")
    objects = tuple(_export_object(o, ifc) for o in items)
    ids = {o.id for o in objects}
    if len(ids) != len(objects) or ids & member_ids:
        raise ParamsError("duplicate id")
    return objects

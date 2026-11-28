"""`bimFit` の見出しの検証(詳細設計 §18.7.2・§18.3.3・§18.3.4)。

見出しは `{version, origin, range: {center, size, yaw}, labelKinds, conditions, panoramas, threads,
points: {count, format}, blobs}`。未知のキーと欠けは拒む。塊の表は `positions`(float32 × 3 × 点の数)・
`kinds`(u8 × 点の数を 4 の倍数へ 0 で詰める)の順で、隙間なく並び、長さが点の数から決まる値と合わなければならない。
`input_job.py` の `PARSERS` が呼ぶ。合わなければ `SchemaError`(文に値を載せない)。
オブジェクト化 `bimObjects` の見出し `parse_objects_header`(点の形 2)もここで検証する(詳細設計 §20.3.3・§20.3.4)。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from ..mesh.schema import BlobRef, SchemaError, _blob_table, _is_int, _keys, _number, _threads, _vec3, padded

__all__ = ["FitHeader", "Panorama", "SchemaError", "parse_fit_header", "fit_layout", "CONDITION_KEYS", "ObjectsHeader",
           "parse_objects_header", "objects_layout", "OBJECT_CONDITION_KEYS"]

HEADER_VERSION = 1
POINTS_MAX = 30_000_000
PANORAMAS_MAX = 10_000
POINTS_FORMAT = 1
INPUT_BYTES_MAX = POINTS_MAX * 12 + padded(POINTS_MAX)
LABEL_KINDS = ("wall", "floor", "ceiling", "column", "pipe", "door", "window")  # 種類の番号 1〜7
# 条件のキー(§18.9。値の正は main の BIM_FIT_DEFAULTS)。`seed` と回数・点の数は 0 以上の整数
CONDITION_KEYS = (
    "seed", "voxel", "outlierNeighbors", "outlierStd", "normalRadius", "normalMaxNeighbors", "occupancy",
    "planeDistance", "planeIterations", "planeMinPoints", "regionDistance", "regionNormalDeg", "regionMinArea",
    "orientationDeg", "cylinderDistance", "cylinderRadiusMin", "cylinderRadiusMax", "cylinderMinLength",
    "cylinderMinPoints", "cylinderIterations", "prismFaceWidth", "labelMinRatio", "labelMajority", "columnAxisDeg",
    "columnRadiusMin", "columnHeightRatio", "columnMinLength", "pipeRadiusMax", "wallGrid", "wallGapFill",
    "heightPercentile", "snapDistance", "pairAngleDeg", "pairDistanceMin", "pairDistanceMax", "pairOverlap",
    "openingGrid", "openingPanoramaRange", "openingMinSize", "openingFillRatio", "openingLabelRatio", "openingBand",
    "slabGrid", "slabSimplify", "prismAngleDeg", "prismAbsorbMargin", "prismAbsorbRatio", "pipeMergeDeg",
    "pipeMergeGap", "pipeCornerFactor", "evidenceSamples", "evidenceRange", "evidenceVisibleRatio",
    "evidencePanoramas", "residualScaleMm", "wallThickness", "slabThickness",
)
INTEGER_CONDITIONS = frozenset({"seed", "outlierNeighbors", "normalMaxNeighbors", "planeIterations", "planeMinPoints",
                                "cylinderMinPoints", "cylinderIterations", "evidenceSamples", "evidencePanoramas"})


@dataclass(frozen=True)
class Panorama:
    image_id: int
    position: tuple[float, float, float]  # 原点からの相対


@dataclass(frozen=True)
class RangeBox:
    center: tuple[float, float, float]  # 原点からの相対
    size: tuple[float, float, float]
    yaw: float

    def bounds(self) -> tuple[tuple[float, float, float], tuple[float, float, float]]:
        """鉛直の軸の周りに回した箱の、軸にそろえた外接箱。"""
        c, s = abs(math.cos(self.yaw)), abs(math.sin(self.yaw))
        hx = (self.size[0] * c + self.size[1] * s) / 2
        hy = (self.size[0] * s + self.size[1] * c) / 2
        hz = self.size[2] / 2
        cx, cy, cz = self.center
        return (cx - hx, cy - hy, cz - hz), (cx + hx, cy + hy, cz + hz)


@dataclass(frozen=True)
class FitHeader:
    version: int
    origin: tuple[float, float, float]
    range: RangeBox
    conditions: dict[str, float]
    panoramas: tuple[Panorama, ...]
    threads: int
    point_count: int
    blobs: tuple[BlobRef, ...]

    @property
    def total_bytes(self) -> int:
        return sum(b.length for b in self.blobs)

    def blob(self, name: str) -> BlobRef | None:
        return next((b for b in self.blobs if b.name == name), None)


def expected_blobs(point_count: int) -> list[tuple[str, int]]:
    return [("positions", point_count * 12), ("kinds", padded(point_count))]


def fit_layout(point_count: int) -> list[dict[str, Any]]:
    """見出しの `blobs` を組み立てる(試験と確かめが使う)。"""
    out, offset = [], 0
    for name, length in expected_blobs(point_count):
        out.append({"name": name, "offset": offset, "length": length})
        offset += length
    return out


def _conditions(value: object) -> dict[str, float]:
    raw = _keys(value, set(CONDITION_KEYS))
    out: dict[str, float] = {}
    for key in CONDITION_KEYS:
        v = _number(raw[key])
        if key in INTEGER_CONDITIONS:
            if not _is_int(raw[key]) or not 0 <= v < 2**31:
                raise SchemaError("bad condition")
        elif v < 0:
            raise SchemaError("bad condition")
        out[key] = v
    return out


def _panorama(value: object) -> Panorama:
    raw = _keys(value, {"imageId", "position"})
    image = raw["imageId"]
    if not _is_int(image) or not 0 <= image < 2**53:
        raise SchemaError("bad imageId")
    return Panorama(image, _vec3(raw["position"]))


def parse_fit_header(value: object) -> FitHeader:
    raw = _keys(value, {"version", "origin", "range", "labelKinds", "conditions", "panoramas", "threads", "points",
                        "blobs"})
    if not _is_int(raw["version"]) or raw["version"] != HEADER_VERSION:
        raise SchemaError("bad version")
    origin = _vec3(raw["origin"])
    box = _keys(raw["range"], {"center", "size", "yaw"})
    size = _vec3(box["size"])
    if any(s <= 0 for s in size):
        raise SchemaError("bad range")
    extent = RangeBox(_vec3(box["center"]), size, _number(box["yaw"]))
    if raw["labelKinds"] != list(LABEL_KINDS):
        raise SchemaError("bad labelKinds")
    conditions = _conditions(raw["conditions"])
    entries = raw["panoramas"]
    if not isinstance(entries, list) or len(entries) > PANORAMAS_MAX:
        raise SchemaError("bad panoramas")
    panoramas = tuple(_panorama(p) for p in entries)
    threads = _threads(raw["threads"])
    points = _keys(raw["points"], {"count", "format"})
    count = points["count"]
    if not _is_int(points["format"]) or points["format"] != POINTS_FORMAT:
        raise SchemaError("bad format")
    if not _is_int(count) or not 1 <= count <= POINTS_MAX:
        raise SchemaError("bad point count")
    blobs = _blob_table(raw["blobs"], expected_blobs(count), INPUT_BYTES_MAX)
    return FitHeader(HEADER_VERSION, origin, extent, conditions, panoramas, threads, count, blobs)


# ---- オブジェクト化 `bimObjects` の見出し(詳細設計 §20.3.3・§20.3.4・§20.7.1) ----

OBJECTS_POINTS_FORMAT = 2
OBJECTS_INPUT_BYTES_MAX = POINTS_MAX * 12 + 2 * padded(POINTS_MAX * 3) + 64 * 1024 * 1024
# 要求の条件のキー(§20.9。値の正は main の BIM_OBJECTS_DEFAULTS・BIM_OBJECTS_CONSTANTS)
OBJECT_CONDITION_KEYS = (
    "explainWall", "explainColumn", "explainPipeRatio", "explainPipeMin", "voxel", "minClusterPoints",
    "contactDistance", "contactPoints", "fillGrid", "nameRatio", "seed", "indexGrid", "boxMargin", "tooLargeEdge",
    "tooLargePoints", "maxObjects", "repVoxel", "densityQuantile", "markDistance", "maxFaces", "membraneRange",
    "visibilitySamples", "visibleRatio", "membranePanoramas", "occupancyCell", "occupancySkip", "depthNear",
    "clusterTimeout",
)
OBJECT_INTEGER_CONDITIONS = frozenset({"minClusterPoints", "contactPoints", "seed", "tooLargePoints", "maxObjects",
                                       "maxFaces", "visibilitySamples", "membranePanoramas"})
OBJECT_POSITIVE_CONDITIONS = frozenset(set(OBJECT_CONDITION_KEYS) - {"seed", "densityQuantile"})


@dataclass(frozen=True)
class ObjectsHeader:
    version: int
    origin: tuple[float, float, float]
    request: Any  # params.ObjectsRequest
    conditions: dict[str, float]
    threads: int
    point_count: int
    blobs: tuple[BlobRef, ...]

    @property
    def total_bytes(self) -> int:
        return sum(b.length for b in self.blobs)

    def blob(self, name: str) -> BlobRef | None:
        return next((b for b in self.blobs if b.name == name), None)


def objects_layout(point_count: int, glb_lengths: list[int] | None = None) -> list[dict[str, Any]]:
    """見出しの `blobs` を組み立てる(試験と確かめが使う)。GLB の塊の名前は `glb-<n>`(n は 0 から)。"""
    out, offset = [], 0
    named = [("positions", point_count * 12), ("colors", padded(point_count * 3)), ("labels", padded(point_count))]
    named += [(f"glb-{k}", padded(n)) for k, n in enumerate(glb_lengths or [])]
    for name, length in named:
        out.append({"name": name, "offset": offset, "length": length})
        offset += length
    return out


def _object_conditions(value: object) -> dict[str, float]:
    raw = _keys(value, set(OBJECT_CONDITION_KEYS))
    out: dict[str, float] = {}
    for key in OBJECT_CONDITION_KEYS:
        v = _number(raw[key])
        if key in OBJECT_INTEGER_CONDITIONS and (not _is_int(raw[key]) or not 0 <= v < 2**31):
            raise SchemaError("bad condition")
        if v < 0 or (key in OBJECT_POSITIVE_CONDITIONS and v <= 0):
            raise SchemaError("bad condition")
        out[key] = v
    if out["densityQuantile"] >= 1 or out["visibleRatio"] > 1 or out["nameRatio"] > 1:
        raise SchemaError("bad condition")
    return out


def parse_objects_header(value: object) -> ObjectsHeader:
    """`bimObjects` の見出し。`points.format` が 2 でない・塊の表が §20.3.4 の並びと長さに合わない・モードと対象の
    形が合わないものは `SchemaError`(口は 400)。"""
    from .params import ParamsError, parse_objects_request

    raw = _keys(value, {"version", "origin", "mode", "members", "labels", "conditions", "panoramas", "threads",
                        "points", "blobs"}, {"range", "targets", "plane"})
    if not _is_int(raw["version"]) or raw["version"] != HEADER_VERSION:
        raise SchemaError("bad version")
    origin = _vec3(raw["origin"])
    conditions = _object_conditions(raw["conditions"])
    threads = _threads(raw["threads"])
    points = _keys(raw["points"], {"count", "format"})
    count = points["count"]
    if not _is_int(points["format"]) or points["format"] != OBJECTS_POINTS_FORMAT:
        raise SchemaError("bad format")
    if not _is_int(count) or not 1 <= count <= POINTS_MAX:
        raise SchemaError("bad point count")
    table = raw["blobs"]
    if not isinstance(table, list) or len(table) < 3:
        raise SchemaError("bad blobs")
    names = [e.get("name") if isinstance(e, dict) else None for e in table[3:]]
    lengths = [e.get("length") if isinstance(e, dict) else None for e in table[3:]]
    if not all(isinstance(n, str) and n.startswith("glb-") for n in names) \
            or not all(_is_int(n) and n > 0 and n % 4 == 0 for n in lengths):
        raise SchemaError("bad glb blob")
    expected = [("positions", count * 12), ("colors", padded(count * 3)), ("labels", padded(count))]
    expected += list(zip(names, lengths))  # type: ignore[arg-type]
    blobs = _blob_table(table, expected, OBJECTS_INPUT_BYTES_MAX)
    try:
        request = parse_objects_request(raw, set(names))  # type: ignore[arg-type]
    except ParamsError:
        raise SchemaError("bad request") from None
    if [t.blob for t in request.targets] != names:
        raise SchemaError("blob order")
    return ObjectsHeader(HEADER_VERSION, origin, request, conditions, threads, count, blobs)

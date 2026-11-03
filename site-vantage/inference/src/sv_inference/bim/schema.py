"""`bimFit` の見出しの検証(詳細設計 §18.7.2・§18.3.3・§18.3.4)。

見出しは `{version, origin, range: {center, size, yaw}, labelKinds, conditions, panoramas, threads,
points: {count, format}, blobs}`。未知のキーと欠けは拒む。塊の表は `positions`(float32 × 3 × 点の数)・
`kinds`(u8 × 点の数を 4 の倍数へ 0 で詰める)の順で、隙間なく並び、長さが点の数から決まる値と合わなければならない。
`input_job.py` の `PARSERS` が呼ぶ。合わなければ `SchemaError`(文に値を載せない)。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from ..mesh.schema import BlobRef, SchemaError, _blob_table, _is_int, _keys, _number, _threads, _vec3, padded

__all__ = ["FitHeader", "Panorama", "SchemaError", "parse_fit_header", "fit_layout", "CONDITION_KEYS"]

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

"""面張りの見出し・条件・結果・統計の型と、JSON との行き来・検証(詳細設計 §17.3.3・§17.3.4・§17.7.1)。

見出しの未知のキーは拒む。塊の表 `blobs` は §17.3.4 の決まった並びで、隙間なく並び、長さが見出しから決まる値と
合わなければならない(開く時点で検証し、入力の先頭を読まずに済ませるため)。
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Literal

import numpy as np

GRID_WIDTH = 2048
GRID_HEIGHT = 1024
GRID_PIXELS = GRID_WIDTH * GRID_HEIGHT
POINTS_MAX = 50_000_000
PANORAMAS_MAX = 200
INPUT_BYTES_MAX = 4 * 1024**3
DEPTH_MIN, DEPTH_MAX = 9, 12
HEADER_VERSION = 1

DepthSource = Literal["tile", "cloud"]


class SchemaError(ValueError):
    """見出しの形の不正(400)。文には値を載せない。"""


@dataclass(frozen=True)
class BoxL:
    """フレーム L の軸にそろった直方体(中心と半分の辺)。"""

    center: tuple[float, float, float]
    half: tuple[float, float, float]

    def contains(self, points: np.ndarray, margin: float = 0.0) -> np.ndarray:
        c = np.asarray(self.center)
        h = np.asarray(self.half) + margin
        return np.all(np.abs(np.asarray(points) - c) <= h, axis=-1)

    def to_json(self) -> dict[str, Any]:
        return {"center": list(self.center), "half": list(self.half)}


@dataclass(frozen=True)
class VoxelSpec:
    size: float
    origin: tuple[float, float, float]

    def to_json(self) -> dict[str, Any]:
        return {"size": self.size, "origin": list(self.origin)}


@dataclass(frozen=True)
class MeshConditions:
    depth: int | Literal["auto"]
    density_percent: float
    distance_threshold: float
    hole_fill: bool
    threads: int
    seed: int

    def to_json(self) -> dict[str, Any]:
        return {"depth": self.depth, "densityPercent": self.density_percent,
                "distanceThreshold": self.distance_threshold, "holeFill": self.hole_fill,
                "threads": self.threads, "seed": self.seed}


@dataclass(frozen=True)
class PanoInput:
    index: int
    position: tuple[float, float, float]
    depth_source: DepthSource | None
    mask: bool
    estimate: bool

    def to_json(self) -> dict[str, Any]:
        return {"index": self.index, "position": list(self.position), "depthSource": self.depth_source,
                "mask": self.mask, "estimate": self.estimate}


@dataclass(frozen=True)
class BlobRef:
    name: str
    offset: int
    length: int

    def to_json(self) -> dict[str, Any]:
        return {"name": self.name, "offset": self.offset, "length": self.length}


@dataclass(frozen=True)
class MeshHeader:
    version: int
    yaw: float
    box: BoxL
    range: BoxL
    voxel: VoxelSpec
    conditions: MeshConditions
    point_count: int
    panoramas: tuple[PanoInput, ...]
    blobs: tuple[BlobRef, ...]

    @property
    def total_bytes(self) -> int:
        return sum(b.length for b in self.blobs)

    def blob(self, name: str) -> BlobRef | None:
        for ref in self.blobs:
            if ref.name == name:
                return ref
        return None

    def to_json(self) -> dict[str, Any]:
        return {"version": self.version, "yaw": self.yaw, "box": self.box.to_json(), "range": self.range.to_json(),
                "voxel": self.voxel.to_json(), "conditions": self.conditions.to_json(),
                "points": {"count": self.point_count}, "panoramas": [p.to_json() for p in self.panoramas],
                "blobs": [b.to_json() for b in self.blobs]}


@dataclass
class MeshArrays:
    """メッシュ(頂点 float64 × 3、面 int32 × 3)。Open3D の型は段の関数の中だけで使う。"""

    vertices: np.ndarray
    faces: np.ndarray
    colors: np.ndarray | None = None

    def __post_init__(self) -> None:
        self.vertices = np.ascontiguousarray(self.vertices, dtype=np.float64).reshape(-1, 3)
        self.faces = np.ascontiguousarray(self.faces, dtype=np.int32).reshape(-1, 3)

    @property
    def face_count(self) -> int:
        return int(self.faces.shape[0])


@dataclass
class PanoUse:
    """使い道ごとの使い方(§17.2.3)。"""

    state: Literal["used", "skipped", "notPlanned"]
    reason: str | None = None

    def to_json(self) -> dict[str, Any]:
        return {"state": self.state} if self.reason is None else {"state": self.state, "reason": self.reason}


@dataclass
class MeshStats:
    """推論の部品の側の統計(§17.3.4 の結果の見出しの `stats`)。点の数の範囲・箱と人が削った面は main が足す。"""

    representatives: int = 0
    filled_points: int = 0
    faces_initial: int = 0
    faces_density: int = 0
    faces_membrane: int = 0
    faces_filled: int = 0
    faces_current: int = 0
    marks_far: int = 0
    marks_filled: int = 0
    marks_suspect: int = 0
    membrane_rounds: int = 0
    visible_ratio: float = 0.0
    undecided_ratio: float = 0.0
    skipped_stages: list[dict[str, str]] = field(default_factory=list)
    duration_ms: int = 0

    def to_json(self) -> dict[str, Any]:
        return {"points": {"representatives": self.representatives, "filled": self.filled_points},
                "faces": {"initial": self.faces_initial, "density": self.faces_density,
                          "membrane": self.faces_membrane, "filled": self.faces_filled,
                          "current": self.faces_current},
                "marks": {"far": self.marks_far, "filled": self.marks_filled, "suspect": self.marks_suspect},
                "membrane": {"rounds": self.membrane_rounds, "visibleRatio": self.visible_ratio,
                             "undecidedRatio": self.undecided_ratio},
                "skippedStages": list(self.skipped_stages), "durationMs": self.duration_ms}


# ---- 検証 ----

def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _number(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise SchemaError("bad number")
    return float(value)


def _keys(value: object, keys: set[str]) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != keys:
        raise SchemaError("bad keys")
    return value


def _vec3(value: object) -> tuple[float, float, float]:
    if not isinstance(value, list) or len(value) != 3:
        raise SchemaError("bad vector")
    x, y, z = (_number(v) for v in value)
    return (x, y, z)


def _box(value: object) -> BoxL:
    raw = _keys(value, {"center", "half"})
    half = _vec3(raw["half"])
    if any(h <= 0 for h in half):
        raise SchemaError("bad box")
    return BoxL(_vec3(raw["center"]), half)


def _conditions(value: object) -> MeshConditions:
    raw = _keys(value, {"depth", "densityPercent", "distanceThreshold", "holeFill", "threads", "seed"})
    depth = raw["depth"]
    if depth != "auto" and not (_is_int(depth) and DEPTH_MIN <= depth <= DEPTH_MAX):
        raise SchemaError("bad depth")
    density = _number(raw["densityPercent"])
    threshold = _number(raw["distanceThreshold"])
    if not 0 <= density <= 10 or not 0 < threshold <= 1:
        raise SchemaError("bad condition")
    if not isinstance(raw["holeFill"], bool):
        raise SchemaError("bad holeFill")
    threads, seed = raw["threads"], raw["seed"]
    if not _is_int(threads) or not 1 <= threads <= 1024 or not _is_int(seed) or not 0 <= seed < 2**31:
        raise SchemaError("bad threads")
    return MeshConditions(depth, density, threshold, raw["holeFill"], threads, seed)


def _panorama(value: object) -> PanoInput:
    raw = _keys(value, {"index", "position", "depthSource", "mask", "estimate"})
    index = raw["index"]
    if not _is_int(index) or not 0 <= index < PANORAMAS_MAX:
        raise SchemaError("bad index")
    source = raw["depthSource"]
    if source not in ("tile", "cloud", None):
        raise SchemaError("bad depthSource")
    if not isinstance(raw["mask"], bool) or not isinstance(raw["estimate"], bool):
        raise SchemaError("bad flags")
    if source is None and (raw["mask"] or raw["estimate"]):
        raise SchemaError("grid without depth")
    return PanoInput(index, _vec3(raw["position"]), source, raw["mask"], raw["estimate"])


def padded(length: int) -> int:
    """4 の倍数へ詰めた長さ。"""
    return (length + 3) // 4 * 4


def expected_blobs(point_count: int, panoramas: tuple[PanoInput, ...]) -> list[tuple[str, int]]:
    """§17.3.4 の入力の並びと、見出しから決まる長さ。"""
    out = [("positions", point_count * 12), ("colors", padded(point_count * 3))]
    for pano in panoramas:
        if pano.depth_source is None:
            continue
        n = pano.index
        out += [(f"depth-{n}", GRID_PIXELS * 4), (f"count-{n}", GRID_PIXELS)]
        if pano.mask:
            out.append((f"mask-{n}", GRID_PIXELS // 8))
        if pano.estimate:
            out += [(f"estimate-{n}", GRID_PIXELS * 4), (f"rgb-{n}", GRID_PIXELS * 3)]
    return out


def parse_header(value: object) -> MeshHeader:
    """見出しを検証して型にする。合わなければ SchemaError。"""
    raw = _keys(value, {"version", "yaw", "box", "range", "voxel", "conditions", "points", "panoramas", "blobs"})
    if raw["version"] != HEADER_VERSION or not _is_int(raw["version"]):
        raise SchemaError("bad version")
    yaw = _number(raw["yaw"])
    box, extent = _box(raw["box"]), _box(raw["range"])
    voxel_raw = _keys(raw["voxel"], {"size", "origin"})
    size = _number(voxel_raw["size"])
    if not 0 < size <= 1:
        raise SchemaError("bad voxel")
    voxel = VoxelSpec(size, _vec3(voxel_raw["origin"]))
    conditions = _conditions(raw["conditions"])
    count = _keys(raw["points"], {"count"})["count"]
    if not _is_int(count) or not 1 <= count <= POINTS_MAX:
        raise SchemaError("bad point count")
    entries = raw["panoramas"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= PANORAMAS_MAX:
        raise SchemaError("bad panoramas")
    panoramas = tuple(_panorama(p) for p in entries)
    if len({p.index for p in panoramas}) != len(panoramas):
        raise SchemaError("duplicate index")
    if not any(p.depth_source is not None for p in panoramas):
        raise SchemaError("no depth")
    if not conditions.hole_fill and any(p.estimate for p in panoramas):
        raise SchemaError("estimate without holeFill")
    blobs_raw = raw["blobs"]
    if not isinstance(blobs_raw, list):
        raise SchemaError("bad blobs")
    blobs: list[BlobRef] = []
    for entry in blobs_raw:
        item = _keys(entry, {"name", "offset", "length"})
        if not isinstance(item["name"], str) or not _is_int(item["offset"]) or not _is_int(item["length"]):
            raise SchemaError("bad blob")
        blobs.append(BlobRef(item["name"], item["offset"], item["length"]))
    expected = expected_blobs(count, panoramas)
    if len(blobs) != len(expected):
        raise SchemaError("blob count")
    offset = 0
    for ref, (name, length) in zip(blobs, expected):
        if ref.name != name or ref.offset != offset or ref.length != length:
            raise SchemaError("blob layout")
        offset += length
    if offset > INPUT_BYTES_MAX:
        raise SchemaError("input too large")
    return MeshHeader(HEADER_VERSION, yaw, box, extent, voxel, conditions, count, panoramas, tuple(blobs))


def layout(point_count: int, panoramas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """見出しの `blobs` を組み立てる(試験と見本の書き出しが使う)。"""
    parsed = tuple(_panorama(p) for p in panoramas)
    out = []
    offset = 0
    for name, length in expected_blobs(point_count, parsed):
        out.append({"name": name, "offset": offset, "length": length})
        offset += length
    return out

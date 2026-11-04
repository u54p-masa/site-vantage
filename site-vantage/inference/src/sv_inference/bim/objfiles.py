"""オブジェクトの GLB と印のファイルの書きと読み(詳細設計 §20.7.9・§20.2.3)。

GLB はシーン 1・ノード 1・メッシュ 1・プリミティブ 1(三角形)・材質 1(白の基本色に頂点の色を掛ける)で、
`POSITION`(float32 × 3)・`COLOR_0`(正規化の u8 × 4)・添字(u16。頂点が 65,535 を超えれば u32)を持つ。
頂点は外接箱の中心からの相対で、サイトの (x, y, z) を glTF の (x, z, −y) に置く(角で回さない)。面の順を保ち、
頂点を併合しない。trimesh の書き出しは材質を持たせられず添字の幅も選べないので、struct で書く。
読み `read_glb` は TS の `inspectGlb` と同じ約束(§20.2.3)を確かめ、外れたら `GlbError`。印のファイルの読み
`read_marks` は TS の `parseMarks` の対で、外れたら `MarksError`。両者のずれは `tests/vectors/bim-object-files.json` で見つける。
"""

from __future__ import annotations

import json
import struct
from typing import Any

import numpy as np

MAGIC = b"glTF"
CHUNK_JSON, CHUNK_BIN = 0x4E4F534A, 0x004E4942
FACES_MIN, FACES_MAX = 1, 3000
MARKS_MAGIC = b"SVMK"
MARKS_VERSION = 1
MARK_BITS = 0b111
FLOAT, UBYTE, USHORT, UINT = 5126, 5121, 5123, 5125
TRIANGLES = 4


class GlbError(ValueError):
    """GLB の約束の外れ(文に値を載せない)。"""


class MarksError(ValueError):
    """印のファイルの約束の外れ。"""


def _pad(data: bytes, fill: bytes = b"\x00") -> bytes:
    return data + fill * ((-len(data)) % 4)


def to_gltf(vertices: np.ndarray) -> np.ndarray:
    """サイトの (x, y, z) → glTF の (x, z, −y)。"""
    v = np.asarray(vertices, dtype=np.float64).reshape(-1, 3)
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], axis=1)


def from_gltf(positions: np.ndarray) -> np.ndarray:
    """glTF の (X, Y, Z) → サイトの (X, −Z, Y)。"""
    p = np.asarray(positions, dtype=np.float64).reshape(-1, 3)
    return np.stack([p[:, 0], -p[:, 2], p[:, 1]], axis=1)


def write_glb(vertices: np.ndarray, colors: np.ndarray, faces: np.ndarray) -> bytes:
    """頂点(外接箱の中心からの相対、サイトの軸)・頂点の色(u8 × 3)・面の GLB。"""
    v = to_gltf(vertices).astype("<f4")
    n = len(v)
    rgba = np.empty((n, 4), dtype=np.uint8)
    rgba[:, :3] = np.asarray(colors, dtype=np.uint8).reshape(-1, 3)
    rgba[:, 3] = 255
    wide = n > 0xFFFF
    index = np.ascontiguousarray(np.asarray(faces).reshape(-1), dtype="<u4" if wide else "<u2")
    index_bytes = _pad(index.tobytes())
    pos_bytes = v.tobytes()
    col_bytes = rgba.tobytes()
    views = [(0, len(index.tobytes())), (len(index_bytes), len(pos_bytes)),
             (len(index_bytes) + len(pos_bytes), len(col_bytes))]
    binary = index_bytes + pos_bytes + col_bytes
    lo = v.min(axis=0).astype(np.float64) if n else np.zeros(3)
    hi = v.max(axis=0).astype(np.float64) if n else np.zeros(3)
    doc: dict[str, Any] = {
        "asset": {"version": "2.0", "generator": "SiteVantage"},
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 1, "COLOR_0": 2}, "indices": 0, "material": 0,
                                    "mode": TRIANGLES}]}],
        "materials": [{"pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0,
                                                "roughnessFactor": 1}}],
        "accessors": [
            {"bufferView": 0, "componentType": UINT if wide else USHORT, "count": int(index.size), "type": "SCALAR"},
            {"bufferView": 1, "componentType": FLOAT, "count": n, "type": "VEC3", "min": [float(x) for x in lo],
             "max": [float(x) for x in hi]},
            {"bufferView": 2, "componentType": UBYTE, "normalized": True, "count": n, "type": "VEC4"}],
        "bufferViews": [{"buffer": 0, "byteOffset": o, "byteLength": length} for o, length in views],
        "buffers": [{"byteLength": len(binary)}],
    }
    head = _pad(json.dumps(doc, separators=(",", ":")).encode("utf-8"), b" ")
    total = 12 + 8 + len(head) + 8 + len(binary)
    return (MAGIC + struct.pack("<II", 2, total) + struct.pack("<II", len(head), CHUNK_JSON) + head
            + struct.pack("<II", len(binary), CHUNK_BIN) + binary)


_SIZES = {FLOAT: 4, UBYTE: 1, USHORT: 2, UINT: 4}
_WIDTH = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}
_DTYPES = {FLOAT: "<f4", UBYTE: "u1", USHORT: "<u2", UINT: "<u4"}


def _single(doc: dict[str, Any], key: str) -> dict[str, Any]:
    items = doc.get(key)
    if not isinstance(items, list) or len(items) != 1 or not isinstance(items[0], dict):
        raise GlbError(key)
    return items[0]


def _accessor(doc: dict[str, Any], binary: bytes, index: object, kinds: dict[int, tuple[str, ...]],
              normalized: bool | None) -> np.ndarray:
    accessors = doc.get("accessors")
    if not isinstance(index, int) or isinstance(index, bool) or not isinstance(accessors, list) \
            or not 0 <= index < len(accessors):
        raise GlbError("accessor")
    acc = accessors[index]
    ctype, atype, count = acc.get("componentType"), acc.get("type"), acc.get("count")
    if ctype not in kinds or atype not in kinds[ctype] or not isinstance(count, int) or count < 0 \
            or "sparse" in acc or (normalized is not None and bool(acc.get("normalized", False)) != normalized):
        raise GlbError("accessor type")
    views = doc.get("bufferViews")
    view_index = acc.get("bufferView")
    if not isinstance(views, list) or not isinstance(view_index, int) or not 0 <= view_index < len(views):
        raise GlbError("bufferView")
    view = views[view_index]
    element = _SIZES[ctype] * _WIDTH[atype]
    stride = view.get("byteStride", element)
    offset = int(view.get("byteOffset", 0)) + int(acc.get("byteOffset", 0))
    length = int(view.get("byteLength", -1))
    need = (count - 1) * stride + element if count else 0
    if view.get("buffer", 0) != 0 or not isinstance(stride, int) or stride < element or offset % _SIZES[ctype] \
            or stride % _SIZES[ctype] or int(acc.get("byteOffset", 0)) + need > length \
            or int(view.get("byteOffset", 0)) + length > len(binary):
        raise GlbError("bufferView range")
    rows = np.frombuffer(binary, dtype=np.uint8, count=count * stride, offset=offset) if count * stride + offset \
        <= len(binary) else np.frombuffer(binary + bytes(stride), dtype=np.uint8, count=count * stride, offset=offset)
    arr = np.ascontiguousarray(rows.reshape(count, stride)[:, :element]).view(_DTYPES[ctype])
    return arr.reshape(count, _WIDTH[atype]) if atype != "SCALAR" else arr.reshape(-1)


def read_glb(data: bytes) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """GLB → 頂点(外接箱の中心からの相対、サイトの軸、float64 × 3)・頂点の色(u8 × 3)・面(int64 × 3)。"""
    raw = bytes(data)
    if len(raw) < 20 or raw[:4] != MAGIC:
        raise GlbError("magic")
    version, total = struct.unpack("<II", raw[4:12])
    if version != 2 or total != len(raw):
        raise GlbError("length")
    json_len, json_type = struct.unpack("<II", raw[12:20])
    if json_type != CHUNK_JSON or 20 + json_len + 8 > len(raw):
        raise GlbError("json chunk")
    bin_len, bin_type = struct.unpack("<II", raw[20 + json_len:28 + json_len])
    if bin_type != CHUNK_BIN or 28 + json_len + bin_len != len(raw):
        raise GlbError("bin chunk")
    try:
        doc = json.loads(raw[20:20 + json_len].decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise GlbError("json") from None
    if not isinstance(doc, dict):
        raise GlbError("json")
    binary = raw[28 + json_len:]
    scene = _single(doc, "scenes")
    node = _single(doc, "nodes")
    if scene.get("nodes") != [0] or node.get("mesh") != 0 or any(k in node for k in
                                                                ("matrix", "translation", "rotation", "scale", "children")):
        raise GlbError("node")
    prim = _single(_single(doc, "meshes"), "primitives")
    if doc.get("textures") or doc.get("images") or prim.get("mode", TRIANGLES) != TRIANGLES or "targets" in prim:
        raise GlbError("primitive")
    materials = doc.get("materials", [])
    if not isinstance(materials, list) or len(materials) > 1:
        raise GlbError("material")
    attrs = prim.get("attributes")
    if not isinstance(attrs, dict) or set(attrs) != {"POSITION", "COLOR_0"}:
        raise GlbError("attributes")
    positions = _accessor(doc, binary, attrs["POSITION"], {FLOAT: ("VEC3",)}, None)
    colors = _accessor(doc, binary, attrs["COLOR_0"], {UBYTE: ("VEC3", "VEC4")}, True)
    index = _accessor(doc, binary, prim.get("indices"), {USHORT: ("SCALAR",), UINT: ("SCALAR",)}, None)
    n = len(positions)
    if len(colors) != n or index.size % 3:
        raise GlbError("counts")
    faces = index.astype(np.int64).reshape(-1, 3)
    if not FACES_MIN <= len(faces) <= FACES_MAX or n > 3 * len(faces) or (faces >= n).any():
        raise GlbError("faces")
    if not np.isfinite(positions).all():
        raise GlbError("positions")
    return from_gltf(positions), np.ascontiguousarray(colors[:, :3], dtype=np.uint8), faces


def write_marks(flags: np.ndarray, distances: np.ndarray) -> bytes:
    """印のファイル(§20.2.3): SVMK・版・面の数・面ごとの印・4 バイトの境までの 0・面ごとの距離(float32)。"""
    f = np.ascontiguousarray(flags, dtype=np.uint8).reshape(-1)
    d = np.ascontiguousarray(distances, dtype="<f4").reshape(-1)
    if len(f) != len(d):
        raise ValueError("lengths")
    return MARKS_MAGIC + struct.pack("<II", MARKS_VERSION, len(f)) + _pad(f.tobytes()) + d.tobytes()


def read_marks(data: bytes) -> tuple[np.ndarray, np.ndarray]:
    """印のファイル → (印 u8, 距離 float32)。"""
    raw = bytes(data)
    if len(raw) < 12 or raw[:4] != MARKS_MAGIC:
        raise MarksError("magic")
    version, n = struct.unpack("<II", raw[4:12])
    head = 12 + n + (-n) % 4
    if version != MARKS_VERSION or len(raw) != head + 4 * n:
        raise MarksError("length")
    flags = np.frombuffer(raw, dtype=np.uint8, count=n, offset=12)
    distances = np.frombuffer(raw, dtype="<f4", count=n, offset=head)
    if (flags & ~np.uint8(MARK_BITS)).any() or not np.isfinite(distances).all() or (distances < 0).any():
        raise MarksError("values")
    return flags.copy(), distances.copy()

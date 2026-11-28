"""オブジェクト化の試験ベクトルを書く道具(詳細設計 §20.7.6・§20.7.9・§20.11)。

`python tests/bim_object_vectors.py`(cwd は packages/app/inference/、PYTHONPATH に src)で
`tests/vectors/bim-object-files.json` と `tests/vectors/bim-object-depth.json` を書き直す。期待値は試される関数を
通さずに作る: GLB は struct で手で組み(`write_glb`・`write_marks` の出力は「読めるものの中に少なくとも 1 つずつ」の
ために足すが、期待の値は渡した入力から決める)、奥行きの格子は点を画素の中心の方向に置いて、画素の番号と距離を
式から直接求める。
"""

from __future__ import annotations

import base64
import json
import math
import struct
import sys
from pathlib import Path
from typing import Any

import numpy as np

VECTORS = Path(__file__).parent / "vectors"
W, H = 2048, 1024


# ---- GLB(§20.2.3) ----

def _pad(data: bytes, fill: bytes = b"\x00") -> bytes:
    return data + fill * ((-len(data)) % 4)


def hand_glb(positions: list[list[float]], colors: list[list[int]], indices: list[int], *, index_bits: int = 16,
             components: int = 4, mode: int = 4, meshes: int = 1, color_type: int = 5121,
             position_type: int = 5126, with_color: bool = True, texture: bool = False) -> bytes:
    """glTF の POSITION の値・色・添字をそのまま持つ GLB を struct で組む。"""
    pos = struct.pack(f"<{3 * len(positions)}{'f' if position_type == 5126 else 'H'}",
                      *[x for p in positions for x in p]) if position_type == 5126 else \
        struct.pack(f"<{3 * len(positions)}H", *[int(x) for p in positions for x in p])
    if color_type == 5121 and components == 3:  # 頂点の属性の境(4 バイト)へ各要素を 0 で詰め、byteStride 4 を書く
        col = bytes(v for c in colors for v in c + [0])
    elif color_type == 5121:
        col = bytes(v for c in colors for v in (c + [255])[:components])
    else:
        col = struct.pack(f"<{components * len(colors)}f", *[v / 255 for c in colors for v in (c + [255])[:components]])
    idx = struct.pack(f"<{len(indices)}{'H' if index_bits == 16 else 'I'}", *indices)
    parts = [_pad(idx), _pad(pos), _pad(col)]
    offsets = [0, len(parts[0]), len(parts[0]) + len(parts[1])]
    binary = b"".join(parts)
    n = len(positions)
    attributes = {"POSITION": 1, "COLOR_0": 2} if with_color else {"POSITION": 1}
    accessors = [
        {"bufferView": 0, "componentType": 5123 if index_bits == 16 else 5125, "count": len(indices), "type": "SCALAR"},
        {"bufferView": 1, "componentType": position_type, "count": n, "type": "VEC3",
         "min": [min(p[k] for p in positions) for k in range(3)], "max": [max(p[k] for p in positions) for k in range(3)]},
        {"bufferView": 2, "componentType": color_type, "count": n, "type": "VEC3" if components == 3 else "VEC4",
         **({"normalized": True} if color_type == 5121 else {})}]
    views = [{"buffer": 0, "byteOffset": offsets[0], "byteLength": len(idx)},
             {"buffer": 0, "byteOffset": offsets[1], "byteLength": len(pos)},
             {"buffer": 0, "byteOffset": offsets[2], "byteLength": len(col)}]
    if components == 3 and color_type == 5121:
        views[2]["byteStride"] = 4
    doc: dict[str, Any] = {
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": attributes, "indices": 0, "material": 0, "mode": mode}]}] * meshes,
        "materials": [{"pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1]}}],
        "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(binary)}]}
    if texture:
        doc["textures"] = [{"source": 0}]
        doc["images"] = [{"uri": "data:image/png;base64,"}]
    head = _pad(json.dumps(doc, separators=(",", ":")).encode("utf-8"), b" ")
    total = 12 + 8 + len(head) + 8 + len(binary)
    return (b"glTF" + struct.pack("<II", 2, total) + struct.pack("<II", len(head), 0x4E4F534A) + head
            + struct.pack("<II", len(binary), 0x004E4942) + binary)


TETRA_POS = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
TETRA_IDX = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]
TETRA_COL = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [10, 20, 30]]


def glb_cases() -> list[dict[str, Any]]:
    from sv_inference.bim.objfiles import write_glb

    def ok(name: str, data: bytes, positions: list[list[float]], colors: list[list[int]], indices: list[int],
           index: int, components: int) -> dict[str, Any]:
        return {"name": name, "base64": base64.b64encode(data).decode("ascii"), "ok": True,
                "faces": len(indices) // 3, "index": index, "colorComponents": components,
                "positions": [x for p in positions for x in p], "colors": [x for c in colors for x in c],
                "indices": indices}

    def bad(name: str, data: bytes) -> dict[str, Any]:
        return {"name": name, "base64": base64.b64encode(data).decode("ascii"), "ok": False, "faces": None}

    out = []
    # write_glb の出力: サイトの (1, 2, 3) は glTF の (1, 3, −2)
    site = [[1.0, 2.0, 3.0], [0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]
    gltf = [[p[0], p[2], -p[1]] for p in site]
    data = write_glb(np.array(site), np.array(TETRA_COL, dtype=np.uint8), np.array(TETRA_IDX).reshape(-1, 3))
    out.append(ok("write_glb の 4 面(サイトの (1, 2, 3) は POSITION の (1, 3, −2))", data, gltf, TETRA_COL, TETRA_IDX,
                  16, 4))
    out.append(ok("手で組んだ 4 面、POSITION に (1, 2, 3)、添字 16 ビット、色 4 成分",
                  hand_glb([[1.0, 2.0, 3.0]] + TETRA_POS[1:], TETRA_COL, TETRA_IDX), [[1.0, 2.0, 3.0]] + TETRA_POS[1:],
                  TETRA_COL, TETRA_IDX, 16, 4))
    out.append(ok("手で組んだ 4 面、添字 32 ビット、色 4 成分", hand_glb(TETRA_POS, TETRA_COL, TETRA_IDX, index_bits=32),
                  TETRA_POS, TETRA_COL, TETRA_IDX, 32, 4))
    pos3 = TETRA_POS + [[2.0, 2.0, 2.0]]
    col3 = TETRA_COL + [[1, 2, 3]]
    idx3 = TETRA_IDX[:9] + [1, 2, 4]
    out.append(ok("手で組んだ 4 面、頂点 5、色 3 成分(byteStride 4)",
                  hand_glb(pos3, col3, idx3, components=3), pos3, col3, idx3, 16, 3))
    gidx = TETRA_IDX * 750  # 4 面を 750 回
    out.append(ok("面 3,000(上限。4 面を繰り返す)", hand_glb(TETRA_POS, TETRA_COL, gidx), TETRA_POS, TETRA_COL, gidx,
                  16, 4))
    out.append(bad("印が glTF でない", b"glTX" + hand_glb(TETRA_POS, TETRA_COL, TETRA_IDX)[4:]))
    out.append(bad("メッシュが 2 つ", hand_glb(TETRA_POS, TETRA_COL, TETRA_IDX, meshes=2)))
    out.append(bad("三角形でない(mode 1)", hand_glb(TETRA_POS, TETRA_COL, TETRA_IDX, mode=1)))
    out.append(bad("COLOR_0 が無い", hand_glb(TETRA_POS, TETRA_COL, TETRA_IDX, with_color=False)))
    out.append(bad("COLOR_0 が float", hand_glb(TETRA_POS, TETRA_COL, TETRA_IDX, color_type=5126)))
    out.append(bad("テクスチャを持つ", hand_glb(TETRA_POS, TETRA_COL, TETRA_IDX, texture=True)))
    out.append(bad("添字が頂点の数以上", hand_glb(TETRA_POS, TETRA_COL, TETRA_IDX[:-1] + [4])))
    out.append(bad("面 3,001", hand_glb(TETRA_POS, TETRA_COL, gidx + [0, 1, 2])))
    out.append(bad("頂点が面の 3 倍を超える", hand_glb(TETRA_POS + [[5.0, 5.0, 5.0]] * 9, TETRA_COL + [[0, 0, 0]] * 9,
                                                      [0, 1, 2])))
    whole = hand_glb(TETRA_POS, TETRA_COL, TETRA_IDX)
    out.append(bad("途中で切れている", whole[:-8]))
    return out


def marks_cases() -> list[dict[str, Any]]:
    from sv_inference.bim.objfiles import write_marks

    def hand(flags: list[int], distances: list[float], *, magic: bytes = b"SVMK", version: int = 1,
             count: int | None = None) -> bytes:
        n = len(flags) if count is None else count
        return (magic + struct.pack("<II", version, n) + _pad(bytes(flags)) + struct.pack(f"<{len(distances)}f",
                                                                                         *distances))

    def entry(name: str, data: bytes, ok: bool, faces: int | None) -> dict[str, Any]:
        return {"name": name, "base64": base64.b64encode(data).decode("ascii"), "ok": ok, "faces": faces}

    return [
        entry("write_marks の面 4(ビット 0・1・2 を混ぜる)", write_marks(np.array([0, 1, 2, 4], np.uint8),
                                                                  np.array([0, 0.5, 1.25, 7], np.float32)), True, 4),
        entry("手で組んだ面 1(詰め 3)", hand([3], [0.25]), True, 1),
        entry("手で組んだ面 5(詰め 3)", hand([7, 0, 1, 2, 4], [0, 1, 2, 3, 4]), True, 5),
        entry("印が SVMK でない", hand([1], [0.0], magic=b"SVMX"), False, None),
        entry("版が 2", hand([1], [0.0], version=2), False, None),
        entry("長さが面の数と合わない", hand([1, 1], [0.0, 1.0], count=3), False, None),
        entry("使わないビット 3 が立つ", hand([8], [0.0]), False, None),
        entry("距離が負", hand([0], [-0.5]), False, None),
        entry("距離が NaN", hand([0], [math.nan]), False, None),
    ]


# ---- 奥行きの格子(§20.7.6。mesh-depth.ts の DepthGridBuilder の約束) ----

def pixel_direction(i: int, j: int) -> tuple[float, float, float]:
    """画素 (i, j) の中心の方向(方位 (j + 0.5) ÷ 2,048 × 360° − 180°、仰角 90° − (i + 0.5) ÷ 1,024 × 180°)。"""
    az = math.radians((j + 0.5) / W * 360.0 - 180.0)
    el = math.radians(90.0 - (i + 0.5) / H * 180.0)
    return math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)


def grid_position(v: tuple[float, ...]) -> tuple[float, float]:
    """方向 → 格子の連続の位置 (y, x)(`shared/mesh-grid.ts` の gridPosition と同じ度の式)。"""
    az = math.degrees(math.atan2(v[1], v[0]))
    el = math.degrees(math.atan2(v[2], math.hypot(v[0], v[1])))
    x = (az + 180.0) / 360.0 * W
    x = x - W if x >= W else (x + W if x < 0 else x)
    return (90.0 - el) / 180.0 * H, x


def f32(x: float) -> float:
    return struct.unpack("<f", struct.pack("<f", x))[0]


def depth_case(name: str, position: tuple[float, float, float], radius: float,
               items: list[tuple[int, int, float]]) -> dict[str, Any]:
    """items は (行 i, 列 j, 距離)。点を画素の中心の方向の距離に置き、点の座標は float32 に丸めた値とする。期待は使う点
    (0.5 m 以上・上限の距離以下)を画素ごとに数え(255 で頭打ち)、最も近い距離を float32 にした値。"""
    points: list[float] = []
    pixels: dict[int, list[float]] = {}
    for i, j, dist in items:
        d = pixel_direction(i, j)
        p = [f32(position[k] + d[k] * dist) for k in range(3)]
        points += p
        rel = tuple(p[k] - position[k] for k in range(3))
        y, x = grid_position(rel)
        if (math.floor(y), math.floor(x)) != (i, j) or min(y % 1, x % 1, 1 - y % 1, 1 - x % 1) < 0.2:
            raise ValueError(f"点が画素の中心から離れた: {name} {(i, j)}")  # 丸めで境に寄る点は使わない
        actual = math.sqrt(sum(r * r for r in rel))
        if 0.5 <= actual <= radius:
            pixels.setdefault(i * W + j, []).append(actual)
    expected = [{"index": k, "depth": f32(min(v)), "count": min(255, len(v))} for k, v in sorted(pixels.items())]
    return {"name": name, "position": list(position), "radius": radius, "points": points, "pixels": expected}


def depth_cases() -> list[dict[str, Any]]:
    pos = (1000.25, -2000.5, 51.5)
    same = [(300, 700, 3.0), (300, 700, 3.0)]  # 同じ画素の同じ距離の 2 点
    crowd = [(512, 1500, 2.0 + 0.001 * k) for k in range(300)]  # 256 点を超える画素
    common = [(100, 100, 4.0), (100, 100, 2.5), (800, 2000, 7.25), (511, 0, 1.0), (30, 1023, 2.0), (990, 5, 3.5)]
    return [
        depth_case("範囲の箱の最も遠い角まで 12 m: 上限の外・0.5 m 未満・同じ距離の 2 点・300 点の画素", pos, 12.0,
                   common + same + crowd + [(200, 200, 12.5), (400, 400, 0.4), (401, 401, 0.5)]),
        depth_case("上限の距離が小さい(3 m)", (0.0, 0.0, 1.5), 3.0, [(10, 20, 2.9), (10, 20, 3.1), (600, 900, 3.0)]),
    ]


def dump(doc: dict[str, Any]) -> str:
    """キーごとに 1 行、列の要素ごとに 1 行で書く(数値の列は折り返さない)。"""
    lines = ["{"]
    keys = list(doc)
    for n, key in enumerate(keys):
        tail = "," if n < len(keys) - 1 else ""
        value = doc[key]
        if isinstance(value, list):
            items = [" " * 4 + json.dumps(v, ensure_ascii=False, separators=(",", ":")) for v in value]
            lines.append(f"  {json.dumps(key)}: [\n" + ",\n".join(items) + f"\n  ]{tail}")
        else:
            lines.append(f"  {json.dumps(key)}: {json.dumps(value, ensure_ascii=False)}{tail}")
    return "\n".join(lines) + "\n}\n"


def main() -> int:
    VECTORS.mkdir(exist_ok=True)
    files = {"comment": "オブジェクトの GLB と印のファイルの読みの約束(詳細設計 §20.2.3・§20.7.9)。tests/bim_object_vectors.py が"
                        "書く。ok が真の GLB の positions は glTF の POSITION の値のまま、colors は COLOR_0 の RGB(0〜255)。"
                        "vitest(UT-2614・UT-2667)と pytest(UT-2762)が読む。",
             "glb": glb_cases(), "marks": marks_cases()}
    (VECTORS / "bim-object-files.json").write_text(dump(files), encoding="utf-8")
    depth = {"comment": "点群の奥行きの格子 2,048 × 1,024(詳細設計 §20.7.6、mesh-depth.ts の DepthGridBuilder と objview.py)。"
                        "tests/bim_object_vectors.py が書く。points はサイト座標の (x, y, z) を並べた列、pixels は点の入った"
                        "画素だけを {index: 行 × 2,048 + 列, depth: 最も近い距離(float32 の値), count: 点の数(255 で頭打ち)}"
                        "で挙げる。挙げない画素は 0。パノラマの位置から 0.5 m 未満と radius を超える点は使わない。"
                        "vitest(UT-2707)と pytest(UT-2737)が読む。",
             "cases": depth_cases()}
    (VECTORS / "bim-object-depth.json").write_text(dump(depth), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())

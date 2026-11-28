"""bim/objfiles.py の GLB と印のファイル(詳細設計 §20.7.9・§20.2.3)。期待値は手で決めた値と tests/vectors/bim-object-files.json。"""

from __future__ import annotations

import base64
import json
import struct
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from bim_object_vectors import hand_glb
from sv_inference.bim import objfiles

VECTORS = Path(__file__).parent / "vectors" / "bim-object-files.json"


def _chunks(data: bytes) -> tuple[dict[str, Any], bytes]:
    json_len = struct.unpack("<I", data[12:16])[0]
    doc = json.loads(data[20:20 + json_len])
    bin_len = struct.unpack("<I", data[20 + json_len:24 + json_len])[0]
    return doc, data[28 + json_len:28 + json_len + bin_len]


def test_ut_2760_write_read_glb() -> None:
    """UT-2760 write_glb と read_glb はサイトの (x, y, z) と glTF の (x, z, −y) を行き来し、面の順を保って頂点を併合しない。"""
    vertices = np.array([[1, 2, 3], [0, 0, 0], [1, 0, 0], [1, 2, 3], [0, 1, 0], [0, 0, 1]], dtype=np.float64)
    colors = np.array([[255, 0, 0], [0, 255, 0], [0, 0, 255], [9, 8, 7], [1, 2, 3], [4, 5, 6]], dtype=np.uint8)
    faces = np.array([[3, 4, 5], [0, 1, 2]])
    data = objfiles.write_glb(vertices, colors, faces)
    doc, binary = _chunks(data)
    assert len(doc["scenes"]) == 1 and len(doc["nodes"]) == 1 and len(doc["meshes"]) == 1
    prim = doc["meshes"][0]["primitives"]
    assert len(prim) == 1 and prim[0]["mode"] == 4 and "textures" not in doc and "images" not in doc
    assert len(doc["materials"]) == 1
    acc = doc["accessors"]
    pos, col, idx = acc[prim[0]["attributes"]["POSITION"]], acc[prim[0]["attributes"]["COLOR_0"]], acc[prim[0]["indices"]]
    assert (pos["componentType"], pos["type"]) == (5126, "VEC3")
    assert (col["componentType"], col["normalized"]) == (5121, True)
    view = doc["bufferViews"][pos["bufferView"]]
    raw = struct.unpack("<18f", binary[view["byteOffset"]:view["byteOffset"] + 72])
    assert raw[:3] == (1.0, 3.0, -2.0)
    view = doc["bufferViews"][idx["bufferView"]]
    assert struct.unpack("<6H", binary[view["byteOffset"]:view["byteOffset"] + 12]) == (3, 4, 5, 0, 1, 2)
    v, c, f = objfiles.read_glb(data)
    assert np.allclose(v, vertices) and (c == colors).all() and (f == faces).all() and len(v) == 6


def test_ut_2761_write_marks() -> None:
    """UT-2761 write_marks は SVMK・版 1・面の数・印・4 バイトの詰め・float32 の距離の並び。"""
    for n in (1, 4, 5):
        flags = np.array([[0, 1, 2, 4, 7][k % 5] for k in range(n)], dtype=np.uint8)
        dist = np.arange(n, dtype=np.float32) * 0.5 + 0.25
        data = objfiles.write_marks(flags, dist)
        pad = (-n) % 4
        assert len(data) == 12 + n + pad + 4 * n
        assert data[:4] == b"SVMK" and struct.unpack("<II", data[4:12]) == (1, n)
        assert data[12:12 + n] == flags.tobytes() and data[12 + n:12 + n + pad] == bytes(pad)
        assert struct.unpack(f"<{n}f", data[12 + n + pad:]) == tuple(float(x) for x in dist)
    assert len(objfiles.write_marks(np.array([1], np.uint8), np.array([0.0], np.float32))) == 12 + 1 + 3 + 4
    with pytest.raises(ValueError):
        objfiles.write_marks(np.zeros(2, np.uint8), np.zeros(3, np.float32))


def test_ut_2762_vectors() -> None:
    """UT-2762 bim-object-files.json の全部の GLB と印のファイルで、読めるかと面の数が期待と一致する。"""
    data = json.loads(VECTORS.read_text(encoding="utf-8"))
    for case in data["glb"]:
        raw = base64.b64decode(case["base64"])
        try:
            v, c, f = objfiles.read_glb(raw)
            got = (True, len(f))
        except objfiles.GlbError:
            got = (False, None)
        assert got == (case["ok"], case["faces"]), case["name"]
        if case["ok"]:
            assert np.allclose(objfiles.to_gltf(v).reshape(-1), case["positions"])
            assert (c.reshape(-1) == case["colors"]).all() and (f.reshape(-1) == case["indices"]).all()
    for case in data["marks"]:
        try:
            flags, _ = objfiles.read_marks(base64.b64decode(case["base64"]))
            got = (True, len(flags))
        except objfiles.MarksError:
            got = (False, None)
        assert got == (case["ok"], case["faces"]), case["name"]
    assert any(c["ok"] and c["name"].startswith("write_glb") for c in data["glb"])
    assert any(c["ok"] and c["name"].startswith("write_marks") for c in data["marks"])


def test_ut_w1460_read_glb_branches() -> None:
    """UT-W1460 objfiles の読みの分岐(4 成分の色・添字の幅)と、外れの理由ごとの GlbError。"""
    pos = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]
    col = [[10, 20, 30], [40, 50, 60], [70, 80, 90]]
    v4, c4, f4 = objfiles.read_glb(hand_glb(pos, col, [0, 1, 2], components=4))  # a
    assert c4.shape == (3, 3) and (c4 == col).all()
    v32, c32, f32 = objfiles.read_glb(hand_glb(pos, col, [0, 1, 2], index_bits=32))  # b
    v16, c16, f16 = objfiles.read_glb(hand_glb(pos, col, [0, 1, 2], index_bits=16))  # c
    assert np.array_equal(v32, v16) and np.array_equal(c32, c16) and np.array_equal(f32, f16)
    assert objfiles.from_gltf(objfiles.to_gltf(v4)).tolist() == v4.tolist()
    good = hand_glb(pos, col, [0, 1, 2])
    doc, binary = _chunks(good)

    def rebuild(change: Any) -> bytes:
        d = json.loads(json.dumps(doc))
        change(d)
        head = json.dumps(d).encode("utf-8")
        head += b" " * ((-len(head)) % 4)
        total = 28 + len(head) + len(binary)
        return (b"glTF" + struct.pack("<II", 2, total) + struct.pack("<II", len(head), 0x4E4F534A) + head
                + struct.pack("<II", len(binary), 0x004E4942) + binary)

    bad = [b"glTF" + struct.pack("<II", 1, len(good)) + good[12:],  # 版
           good[:12] + struct.pack("<II", 4, 0x4E4F5300) + good[20:],  # JSON の塊の種類
           rebuild(lambda d: d["nodes"][0].update({"translation": [1, 0, 0]})),
           rebuild(lambda d: d.update({"materials": [{}, {}]})),
           rebuild(lambda d: d["meshes"][0]["primitives"][0]["attributes"].update({"NORMAL": 1})),
           rebuild(lambda d: d["accessors"][0].update({"bufferView": 9})),
           rebuild(lambda d: d["accessors"][1].update({"count": 4})),
           rebuild(lambda d: d["bufferViews"][1].update({"byteLength": 4})),
           rebuild(lambda d: d["accessors"][0].update({"count": 4})),
           rebuild(lambda d: d["meshes"][0]["primitives"][0].update({"indices": "x"})),
           rebuild(lambda d: d["accessors"][2].update({"normalized": False})),
           rebuild(lambda d: d.update({"scenes": []})),
           rebuild(lambda d: d["accessors"][2].update({"count": 2})),  # 色の数が頂点の数と違う
           good[:-len(binary) - 4] + struct.pack("<I", 0x004E4943) + binary]  # BIN の塊の種類
    head_bad = good[:20] + b"[" + good[21:]
    for raw in bad + [head_bad]:
        with pytest.raises(objfiles.GlbError):
            objfiles.read_glb(raw)
    nan = hand_glb([[float("nan"), 0.0, 0.0]] + pos[1:], col, [0, 1, 2])
    with pytest.raises(objfiles.GlbError):
        objfiles.read_glb(nan)
    rows = hand_glb(pos, col, [0, 1, 2])  # JSON が辞書でない
    json_len = struct.unpack("<I", rows[12:16])[0]
    with pytest.raises(objfiles.GlbError):
        objfiles.read_glb(rows[:20] + b"[]" + b" " * (json_len - 2) + rows[20 + json_len:])
    with pytest.raises(objfiles.MarksError):
        objfiles.read_marks(b"SVM")

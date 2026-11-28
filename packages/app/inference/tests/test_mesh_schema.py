"""mesh/schema.py の見出しの検証(詳細設計 §17.3.3・§17.3.4・§17.7.2・§19.3.3・§19.7.3)。"""

from __future__ import annotations

import copy
from typing import Any

import numpy as np
import pytest

import mesh_inputs
from sv_inference.mesh import schema
from sv_inference.mesh.schema import SchemaError, parse_header


def _bad(h: dict) -> None:
    with pytest.raises(SchemaError):
        parse_header(h)


def test_ut_2170_header() -> None:
    """UT-2170 schema.py は見出しを検証し、未知のキー・塊の表の隙間と重なり・長さの不一致・奥行きのあるパノラマ 0 を拒む。"""
    h = mesh_inputs.header()
    parsed = parse_header(h)  # a
    assert isinstance(parsed, schema.MeshHeader) and isinstance(parsed.box, schema.BoxL)
    assert isinstance(parsed.voxel, schema.VoxelSpec) and isinstance(parsed.conditions, schema.MeshConditions)
    assert all(isinstance(p, schema.PanoInput) for p in parsed.panoramas)
    assert all(isinstance(b, schema.BlobRef) for b in parsed.blobs)
    _bad(mesh_inputs.mutate(h, extra=1))  # b
    gap = copy.deepcopy(h)  # c
    for blob in gap["blobs"][1:]:
        blob["offset"] += 4
    _bad(gap)
    overlap = copy.deepcopy(h)  # d
    overlap["blobs"][1]["offset"] -= 4
    _bad(overlap)
    short = copy.deepcopy(h)  # e
    short["blobs"][0]["length"] = 10 * 12 - 4
    _bad(short)
    depth = copy.deepcopy(h)  # f
    depth["blobs"][2]["length"] = 8
    _bad(depth)
    none = mesh_inputs.header(panoramas=[  # g
        {"index": 0, "position": [0, 0, 0], "depthSource": None, "mask": False, "estimate": False}])
    _bad(none)
    assert parsed.to_json() == h  # h


def test_ut_w1173_blob_flags() -> None:
    """UT-W1173 schema.py の塊の表の分岐(estimate・rgb の有無と holeFill の組)。"""
    _bad(mesh_inputs.header(hole_fill=False))  # a: holeFill 偽で estimate の塊がある
    h = mesh_inputs.header()  # b: estimate があるのに rgb が無い
    no_rgb = copy.deepcopy(h)
    no_rgb["blobs"] = [b for b in no_rgb["blobs"] if b["name"] != "rgb-0"]
    offset = 0
    for blob in no_rgb["blobs"]:
        blob["offset"] = offset
        offset += blob["length"]
    _bad(no_rgb)
    mask = copy.deepcopy(h)  # c
    for k, blob in enumerate(mask["blobs"]):
        if blob["name"] == "mask-0":
            blob["length"] += 4
            for later in mask["blobs"][k + 1:]:
                later["offset"] += 4
    _bad(mask)


def test_schema_rejects_values() -> None:
    """値の範囲(深さ・割合・スレッド・点の数・パノラマの index の重なり・入力の上限)。"""
    h = mesh_inputs.header()
    for key, value in (("depth", 8), ("depth", 13), ("densityPercent", 11), ("threads", 0), ("holeFill", 1),
                       ("distanceThreshold", 0)):
        bad = copy.deepcopy(h)
        bad["conditions"][key] = value
        _bad(bad)
    dup = mesh_inputs.header(panoramas=[
        {"index": 0, "position": [0, 0, 0], "depthSource": "cloud", "mask": False, "estimate": False},
        {"index": 0, "position": [1, 0, 0], "depthSource": "cloud", "mask": False, "estimate": False}])
    _bad(dup)
    _bad(mesh_inputs.mutate(h, version=2))
    big = copy.deepcopy(h)
    big["box"]["half"] = [0, 1, 1]
    _bad(big)
    bad_pos = copy.deepcopy(h)
    bad_pos["panoramas"][0]["position"] = [0, 0]
    _bad(bad_pos)
    huge = mesh_inputs.header(points=schema.POINTS_MAX + 1)
    _bad(huge)
    many = mesh_inputs.header(points=40_000_000, panoramas=[
        {"index": k, "position": [0, 0, 0], "depthSource": "cloud", "mask": True, "estimate": True}
        for k in range(200)])
    _bad(many)  # 入力の全体が 4 GiB を超える


def test_ut_2568_tile_and_lod_header() -> None:
    """UT-2568 schema.py は MeshHeader.tile と LodHeader を検証し、未知のキー・塊の長さ・面の番号・facesMax の超えを
    400 にする(400 は input_job が SchemaError から写す)。"""
    h = mesh_inputs.tile_header()  # a
    parsed = parse_header(h)
    assert parsed.tile == schema.TileSpec("B2", (5.0, 5.0, 2.0), (0.25, 0.0625))
    assert parsed.to_json() == h
    lod = schema.parse_lod_header(mesh_inputs.lod_header(10, 4, threads=3))
    assert (lod.vertex_count, lod.face_count, lod.threads, lod.ratios) == (10, 4, 3, (0.25, 0.0625))
    assert lod.to_json() == mesh_inputs.lod_header(10, 4, threads=3)
    assert lod.total_bytes == 120 + 32 + 48 and lod.blob("faces") == schema.BlobRef("faces", 152, 48)
    two = copy.deepcopy(h)  # b
    two["tile"]["origin"] = [1.0, 2.0]
    _bad(two)
    one = copy.deepcopy(h)
    one["tile"]["lod"]["ratios"] = [0.25]
    _bad(one)
    extra = mesh_inputs.mutate(mesh_inputs.lod_header(10, 4), extra=1)  # c
    with pytest.raises(SchemaError):
        schema.parse_lod_header(extra)
    odd = mesh_inputs.lod_header(10, 4)  # d
    odd["blobs"][2]["length"] = 47
    with pytest.raises(SchemaError):
        schema.parse_lod_header(odd)
    with pytest.raises(SchemaError):  # e: 面の頂点の番号が頂点の数と同じ
        schema.check_lod_faces(np.array([[0, 1, 10]], dtype=np.uint32), 10)
    schema.check_lod_faces(np.array([[0, 1, 9]], dtype=np.uint32), 10)
    over = mesh_inputs.lod_header(10, schema.LOD_FACES_MAX + 1)  # f
    with pytest.raises(SchemaError):
        schema.parse_lod_header(over)
    schema.parse_lod_header(mesh_inputs.lod_header(10, schema.LOD_FACES_MAX))


def test_ut_w1361_schema_branches() -> None:
    """UT-W1361 schema.py の tile と LodHeader の分岐(型の違い・欠落・範囲の両側)。"""
    h = mesh_inputs.tile_header()
    no_lod = copy.deepcopy(h)
    del no_lod["tile"]["lod"]
    assert parse_header(no_lod).tile == schema.TileSpec("B2", (5.0, 5.0, 2.0), None)
    assert parse_header(no_lod).to_json() == no_lod
    for name in ("b2", "B0", "", 3, "B2 ", "ABCD1", "A123456"):
        bad = copy.deepcopy(h)
        bad["tile"]["name"] = name
        _bad(bad)
    for ratios in ([0.25, 0.25], [0.0625, 0.25], [1, 0.5], [0.5, 0], ["a", 0.1], 0.25, [0.25, 0.0625, 0.01]):
        bad = copy.deepcopy(h)
        bad["tile"]["lod"]["ratios"] = ratios
        _bad(bad)
    for tile in ({"name": "B2"}, {"name": "B2", "origin": [0, 0, 0], "extra": 1}, "B2", None):
        _bad(mesh_inputs.mutate(h, tile=tile))
    good = mesh_inputs.lod_header(3, 1)
    schema.parse_lod_header(good)

    def lod_bad(change: Any) -> None:
        bad = copy.deepcopy(good)
        change(bad)
        with pytest.raises(SchemaError):
            schema.parse_lod_header(bad)

    lod_bad(lambda b: b.update(version=2))
    lod_bad(lambda b: b.update(version=True))
    lod_bad(lambda b: b.update(threads=0))
    lod_bad(lambda b: b.update(threads=1025))
    lod_bad(lambda b: b.update(threads=1.5))
    lod_bad(lambda b: b.update(lod={"ratios": [0.5]}))
    lod_bad(lambda b: b.update(box={"center": [0, 0, 0], "half": [0, 1, 1]}))
    lod_bad(lambda b: b.update(blobs="x"))
    lod_bad(lambda b: b.update(blobs=b["blobs"][:2]))
    lod_bad(lambda b: b.update(blobs=[1, 2, 3]))
    lod_bad(lambda b: b["blobs"][0].update(length="12"))
    lod_bad(lambda b: b["blobs"][0].update(length=13))
    lod_bad(lambda b: b.update(blobs=schema.lod_layout(2, 1)))  # 頂点 2
    lod_bad(lambda b: b.update(blobs=schema.lod_layout(3, 0)))  # 面 0
    lod_bad(lambda b: b["blobs"][1].update(length=8))  # 色の長さ(4 の倍数へ詰めた 12 でない)
    lod_bad(lambda b: b["blobs"][1].update(name="rgb"))
    lod_bad(lambda b: b["blobs"][2].update(offset=b["blobs"][2]["offset"] + 4))
    lod_bad(lambda b: b.update(blobs=schema.lod_layout(300_000_000, 1)))  # 入力の全体が 4 GiB を超える
    lod_bad(lambda b: b.pop("lod"))
    with pytest.raises(SchemaError):
        schema.parse_lod_header("x")
    assert schema.check_lod_faces(np.zeros((0, 3), dtype=np.uint32), 3) is None


def test_ut_w1361_header_branches() -> None:
    """UT-W1361 schema.py の残りの分岐(乱数の種・パノラマの項目・ボクセル・塊の表の型)と、結果の枠の長さの検証。"""
    from sv_inference.mesh import result as result_frame
    from sv_inference.mesh.schema import MeshArrays

    h = mesh_inputs.header()
    assert parse_header(h).blob("nope") is None
    for key, value in (("seed", -1), ("seed", 2**31)):
        bad = copy.deepcopy(h)
        bad["conditions"][key] = value
        _bad(bad)
    for key, value in (("index", 200), ("depthSource", "lidar"), ("mask", 1), ("estimate", None)):
        bad = copy.deepcopy(h)
        bad["panoramas"][0][key] = value
        _bad(bad)
    bad = copy.deepcopy(h)
    bad["panoramas"][1] = {"index": 1, "position": [0, 0, 0], "depthSource": None, "mask": True, "estimate": False}
    _bad(bad)
    bad = copy.deepcopy(h)
    bad["voxel"]["size"] = 0
    _bad(bad)
    _bad(mesh_inputs.mutate(h, panoramas=[]))
    _bad(mesh_inputs.mutate(h, blobs={}))
    bad = copy.deepcopy(h)
    bad["blobs"][0]["offset"] = "0"
    _bad(bad)
    mesh = MeshArrays(np.zeros((3, 3)), np.array([[0, 1, 2]]), np.zeros((3, 3), dtype=np.uint8))
    with pytest.raises(ValueError):
        result_frame.build_lod([MeshArrays(mesh.vertices, mesh.faces)], {}, {})
    body = result_frame.build_lod([mesh, mesh], {"snapped": 0, "retargeted": 0, "outOfTolerance": 0}, {})
    header, arrays = result_frame.parse(body)
    assert header["counts"]["l2"] == {"vertices": 3, "faces": 1} and len(arrays) == 6
    from sv_inference import frames

    with pytest.raises(ValueError):
        result_frame.parse(frames.build({"counts": {"l1": {"vertices": 3, "faces": 1}}}, [b""]))

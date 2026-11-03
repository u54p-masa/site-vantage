"""mesh/schema.py の見出しの検証(詳細設計 §17.3.3・§17.3.4・§17.7.2)。"""

from __future__ import annotations

import copy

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

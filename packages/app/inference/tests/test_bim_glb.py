"""bim/glb.py の GLB(詳細設計 §18.7.10、機能設計 §17.7.3)。"""

from __future__ import annotations

import json
import math
import struct
from typing import Any

import numpy as np

from sv_inference.bim import glb, shapes
from sv_inference.bim import params as P

WALL_ID = "00000000-0000-4000-8000-000000000001"
PIPE_ID = "00000000-0000-4000-8000-000000000002"
EXT = {"plateRecordId": None, "equipmentKey": None, "poiId": None}


def request() -> P.GlbRequest:
    wall = {"start": [1000.0, 2000.0], "end": [1004.0, 2000.0], "thickness": 0.15, "bottom": 50.0, "top": 52.8,
            "openings": [{"id": "00000000-0000-4000-8000-0000000000d1", "kind": "door", "u": 1.0, "v": 0.0,
                          "width": 0.9, "height": 2.1}]}
    pipe = {"axis": [[1000.5, 2001.0, 52.5], [1003.5, 2001.0, 52.5]], "diameters": [0.1]}
    members = [{"id": WALL_ID, "kind": "wall", "params": wall, "state": "approved", "confidence": 0.9,
                "defaultThickness": True, "external": EXT},
               {"id": PIPE_ID, "kind": "pipe", "params": pipe, "state": "edited", "confidence": 0.7,
                "defaultThickness": False, "external": EXT}]
    return P.parse_glb_request({"members": members, "names": {WALL_ID: "壁 1", PIPE_ID: "配管 2"},
                                "colors": {"wall": "#4c8bf5", "pipe": "#00acc1"}})


def _gltf(data: bytes) -> dict[str, Any]:
    length = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20:20 + length])


def test_ut_2389_glb() -> None:
    """UT-2389 GLB は部材ごとのノード・外接箱の中心の平行移動・Y-up の回転・種類の色で、ドアと窓を出さない。"""
    import io

    import trimesh

    req = request()
    data, count = glb.build_glb(req)
    assert count == 2
    tree = _gltf(data)
    nodes = {n["name"]: n for n in tree["nodes"]}
    assert set(nodes) == {glb.ROOT, "壁 1", "配管 2"}
    assert nodes["壁 1"]["extras"] == {"memberId": WALL_ID, "kind": "wall"}
    assert nodes["配管 2"]["extras"] == {"memberId": PIPE_ID, "kind": "pipe"}
    lo = np.full(3, np.inf)
    hi = -lo
    for m in req.members:
        v, _ = shapes.member_mesh64(m.kind, m.params, (0, 0, 0))
        lo, hi = np.minimum(lo, v.min(0)), np.maximum(hi, v.max(0))
    center = (lo + hi) / 2
    matrix = np.array(nodes[glb.ROOT]["matrix"]).reshape(4, 4).T
    assert np.allclose(matrix[:3, 3], [center[0], center[2], -center[1]])
    assert np.allclose(matrix[:3, :3], [[1, 0, 0], [0, math.cos(-math.pi / 2), -math.sin(-math.pi / 2)],
                                        [0, math.sin(-math.pi / 2), math.cos(-math.pi / 2)]], atol=1e-12)
    colors = sorted(tuple(np.round(np.array(m["pbrMetallicRoughness"]["baseColorFactor"]) * 255).astype(int))
                    for m in tree["materials"])
    assert colors == sorted([(0x4c, 0x8b, 0xf5, 255), (0x00, 0xac, 0xc1, 255)])
    assert all(m.get("alphaMode") == "OPAQUE" for m in tree["materials"])
    scene = trimesh.load(io.BytesIO(data), file_type="glb")
    walls = [g for name, g in scene.geometry.items() if name == WALL_ID]
    _, wall_tri = shapes.member_mesh("wall", req.members[0].params, (0, 0, 0))
    assert len(walls) == 1 and len(walls[0].faces) == len(wall_tri)
    assert len(scene.geometry) == 2  # ドアの板の形が無い


def test_ut_2777_object_node() -> None:
    """UT-2777 GLB の書き出しはオブジェクトを 1 ノードで加え、extras が {memberId, kind: 'object'}、頂点を出す箱の
    中心からの相対へ移す。印を出さない。"""
    import base64
    import io

    import trimesh

    from sv_inference.bim import objfiles

    oid = "00000000-0000-4000-8000-0000000000c1"
    verts = np.array([[-0.2, -0.3, -0.4], [0.2, -0.3, -0.4], [0.0, 0.3, -0.4], [0.0, 0.0, 0.4]])
    faces = np.array([[0, 2, 1], [0, 1, 3], [1, 2, 3], [0, 3, 2]])
    colors = np.array([[255, 0, 0], [0, 255, 0], [0, 0, 255], [9, 9, 9]], np.uint8)
    glb_bytes = objfiles.write_glb(verts, colors, faces)
    center = np.array([1001.0, 2002.0, 50.4])
    base = request()
    payload = {"members": [{"id": WALL_ID, "kind": "wall", "params": {
        "start": [1000.0, 2000.0], "end": [1004.0, 2000.0], "thickness": 0.15, "bottom": 50.0, "top": 52.8,
        "openings": []}, "state": "approved", "confidence": 0.9, "defaultThickness": True, "external": EXT}],
        "names": {WALL_ID: "壁 1"}, "colors": {"wall": "#4c8bf5"},
        "objects": [{"id": oid, "name": "棚", "box": {"center": center.tolist(), "size": [0.4, 0.6, 0.8], "yaw": 0.0},
                     "glb": base64.b64encode(glb_bytes).decode("ascii")}]}
    assert base.members
    data, count = glb.build_glb(P.parse_glb_request(payload))
    assert count == 2
    tree = _gltf(data)
    nodes = {n["name"]: n for n in tree["nodes"]}
    assert set(nodes) == {glb.ROOT, "壁 1", "棚"}  # 根と要素 2 つ
    assert nodes["棚"]["extras"] == {"memberId": oid, "kind": "object"}
    mesh = tree["meshes"][nodes["棚"]["mesh"]]
    assert "COLOR_0" in mesh["primitives"][0]["attributes"]
    assert all("SVMK" not in json.dumps(m) for m in tree["meshes"])
    scene = trimesh.load(io.BytesIO(data), file_type="glb")
    geom = scene.geometry[oid]
    transform, _ = scene.graph[scene.graph.nodes_geometry[[scene.graph[n][1] for n in scene.graph.nodes_geometry]
                                                          .index(oid)]]
    world = trimesh.transform_points(geom.vertices, transform)
    site = np.stack([world[:, 0], -world[:, 2], world[:, 1]], axis=1)  # 根の回し(Z-up → Y-up)を戻す
    assert np.allclose(site, verts + center, atol=1e-4)
    assert len(geom.faces) == 4

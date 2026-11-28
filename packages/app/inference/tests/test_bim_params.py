"""bim/params.py の型と受け付ける値、JSON との行き来(詳細設計 §18.7.1・§18.2.1・§18.3.3)。"""

from __future__ import annotations

import copy
import json
import math
from pathlib import Path
from typing import Any

import pytest

from bim_room import small_header
from sv_inference.bim import params as P
from sv_inference.bim.schema import SchemaError, parse_fit_header

VECTORS = Path(__file__).parent / "vectors" / "bim-params.json"
SPECIAL = {"NaN": math.nan, "Infinity": math.inf, "-Infinity": -math.inf}


def _decode(value: Any) -> Any:
    if isinstance(value, str) and value in SPECIAL:
        return SPECIAL[value]
    if isinstance(value, list):
        return [_decode(v) for v in value]
    if isinstance(value, dict):
        return {k: (v if k in ("id", "kind", "shape") else _decode(v)) for k, v in value.items()}
    return value


def test_ut_2380_vectors() -> None:
    """UT-2380 params.py の受け付ける値の判定が共有の試験ベクトルで TS の checkParams と同じ答え。"""
    cases = json.loads(VECTORS.read_text(encoding="utf-8"))["cases"]
    for case in cases:
        reason = P.check_json(case["kind"], _decode(case["params"]))
        assert (reason is None) is case["valid"], (case["name"], reason)
    refs = {c.get("case") for c in cases}
    assert {"UT-2200", "UT-2201", "UT-2202", "UT-2203", "UT-2204", "UT-2205"} <= refs
    assert P.check_json("beam", {}) == "shape" and P.check_json("wall", {"start": [0, 0]}) == "shape"
    assert P.check_params("wall", P.Slab(((0, 0), (1, 0), (0, 1)), 0, 0.2)) == "shape"


def _members() -> list[P.FittedMember]:
    e = P.Evidence(0.8, 100, 2.5, 4.0, 0.7, None, False, (P.EvidencePanorama(3, 0.9, 2.0),))
    o = P.Opening("00000000-0000-4000-8000-000000000001", "door", 1.0, 0.0, 0.9, 2.1)
    return [P.FittedMember("wall", P.Wall((0.1, 0.2), (4.3, 0.2), 0.15, 0.0, 2.8, (o,)), True, e),
            P.FittedMember("floor", P.Slab(((0, 0), (1, 0), (1, 1)), 0.0, 0.2), True, e),
            P.FittedMember("ceiling", P.Slab(((0, 0), (1, 0), (1, 1)), 2.8, 0.2), False, e),
            P.FittedMember("column", P.Column((1.0, 2.0), P.RectSection(0.4, 0.3, 0.5), 0.0, 2.8), False, e),
            P.FittedMember("column", P.Column((1.0, 2.0), P.CircleSection(0.35), 0.0, 2.8), False, e),
            P.FittedMember("pipe", P.Pipe(((0, 0, 1.0), (1, 0, 1.0), (1, 1, 1.0)), (0.1, 0.123456789)), False,
                           P.Evidence(0.5, 10, 1.0, 1.0, 0.5, 0.25, True, ()))]


def test_ut_2381_roundtrip_and_errors(harness_factory: Any, tmp_path: Path) -> None:
    """UT-2381 params.py の JSON との行き来で値が保たれ、要求の形の誤りは 400。"""
    for m in _members():  # a
        assert P.member_from_json(json.loads(json.dumps(P.member_to_json(m)))) == m
    base = small_header(10)  # b
    bads = []
    h = copy.deepcopy(base)
    h["labelKinds"] = h["labelKinds"] + ["beam"]
    bads.append(h)
    h = copy.deepcopy(base)
    h["range"]["size"] = [-1.0, 1.0, 1.0]
    bads.append(h)
    h = copy.deepcopy(base)
    del h["conditions"]["seed"]
    bads.append(h)
    h = copy.deepcopy(base)
    h["panoramas"][0]["position"] = [0.0, 0.0]
    bads.append(h)
    from test_server_mesh import Runner, _harness, _json

    server = _harness(harness_factory, tmp_path, Runner())
    for k, h in enumerate(bads):
        with pytest.raises(SchemaError):
            parse_fit_header(h)
        assert _json(server, "/v1/bim-open", {"requestId": 10 + k, "kind": "bimFit", "header": h,
                                              "totalBytes": 132}).status == 400
    payload = ifc_payload()  # c
    payload["guids"]["project"] = "not-a-uuid"
    with pytest.raises(P.ParamsError):
        P.parse_ifc_request(payload)
    assert _json(server, "/v1/ifc-export", {"requestId": 30, "payload": payload}).status == 400


def ifc_payload() -> dict[str, Any]:
    mid = "00000000-0000-4000-8000-0000000000aa"
    return {"members": [{"id": mid, "kind": "floor", "params": {"outline": [[0, 0], [1, 0], [1, 1]], "height": 0.0,
                                                               "thickness": 0.2},
                         "state": "approved", "confidence": 0.5, "defaultThickness": True,
                         "external": {"plateRecordId": None, "equipmentKey": None, "poiId": None}, "storeyKey": "s0"}],
            "storeys": [{"key": "s0", "building": "", "name": "1", "elevation": 0.0}], "siteName": "x",
            "guids": {"project": "00000000-0000-4000-8000-000000000001", "site": "00000000-0000-4000-8000-000000000002",
                      "building:": "00000000-0000-4000-8000-000000000003",
                      "storey:s0": "00000000-0000-4000-8000-000000000004", mid: mid},
            "names": {mid: "床 1"}}


def test_ut_2381_payload_errors() -> None:
    """UT-2381 書き出しの要求の形の誤り(部材・階・色・名前)。"""
    good = ifc_payload()
    assert P.parse_ifc_request(good).members[0].storey_key == "s0"
    for mutate in (lambda p: p["members"][0].update(kind="beam"), lambda p: p["members"][0].update(storeyKey="s9"),
                   lambda p: p["members"][0].update(confidence=2.0), lambda p: p.update(names={}),
                   lambda p: p["members"][0]["params"].update(thickness=0.0), lambda p: p.update(storeys=[]),
                   lambda p: p["members"].append(copy.deepcopy(p["members"][0])),
                   lambda p: p["members"][0]["external"].update(poiId=5)):
        p = copy.deepcopy(good)
        mutate(p)
        with pytest.raises(P.ParamsError):
            P.parse_ifc_request(p)
    glb = {"members": [{k: v for k, v in good["members"][0].items() if k != "storeyKey"}], "names": good["names"],
           "colors": {"floor": "#7cb342"}}
    assert P.parse_glb_request(glb).colors == {"floor": "#7cb342"}
    with pytest.raises(P.ParamsError):
        P.parse_glb_request({**glb, "colors": {"floor": "green"}})
    for bad in ({"kind": "wall"}, {"start": [0, 0]}, None):
        with pytest.raises(P.ParamsError):
            P.params_from_json("wall", bad)
    with pytest.raises(P.ParamsError):
        P.params_from_json("column", {"position": [0, 0], "section": {"shape": "hex"}, "bottom": 0, "top": 1})
    with pytest.raises(P.ParamsError):
        P.params_from_json("beam", {})
    with pytest.raises(P.ParamsError):
        P.evidence_from_json({"confidence": 1, "points": True, "rmsMm": 0, "p95Mm": 0, "coverage": 0,
                              "labelRatio": None, "hullOutline": False, "panoramas": []})
    moved = P.translate(_members()[0].params, 1, 2, 3)
    assert moved.start == (1.1, 2.2) and moved.bottom == 3.0
    assert P.translate(_members()[5].params, 1, 0, 0).axis[0] == (1, 0, 1.0)
    assert P.translate(_members()[1].params, 0, 1, 0).outline[0] == (0, 1)
    assert P.translate(_members()[3].params, 0, 0, 1).top == 3.8


def test_ut_2381_shape_branches() -> None:
    """UT-2381 形の誤りの細かな分岐(数値・列・開口・画像・部材・名前・件数)。"""
    wall = {"start": [0, 0], "end": [4, 0], "thickness": 0.15, "bottom": 0, "top": 2.8, "openings": []}
    o = {"id": "00000000-0000-4000-8000-000000000001", "kind": "door", "u": 1, "v": 0, "width": 1, "height": 1}
    for bad in ({**wall, "thickness": "x"}, {**wall, "start": [0]}, {**wall, "openings": {}},
                {**wall, "openings": [{**o, "id": 5}]}):
        assert P.check_json("wall", bad) == "shape"
    assert P.check_json("wall", {**wall, "openings": [{**o, "u": math.nan}]}) == "notFinite"
    assert P.check_json("wall", {**wall, "openings": [{**o, "v": -0.1}]}) == "openingV"
    assert P.signed_area([(0, 0), (1, 0)]) == 0.0
    ev = {"confidence": 1, "points": 1, "rmsMm": 0, "p95Mm": 0, "coverage": 0, "labelRatio": None,
          "hullOutline": False, "panoramas": [{"imageId": "x", "visibleRatio": 1, "distance": 1}]}
    with pytest.raises(P.ParamsError):
        P.evidence_from_json(ev)
    with pytest.raises(P.ParamsError):
        P.evidence_from_json({**ev, "panoramas": [], "rmsMm": math.inf})
    with pytest.raises(P.ParamsError):
        P.member_from_json({"kind": "beam", "params": {}, "defaultThickness": False, "evidence": ev})
    good = ifc_payload()
    with pytest.raises(P.ParamsError):
        P.parse_ifc_request({**good, "names": []})
    with pytest.raises(P.ParamsError):
        P.parse_ifc_request({**good, "members": good["members"] * (P.EXPORT_MEMBERS_MAX + 1)})


# ---- オブジェクト化の要求と結果(詳細設計 §20.3.3・§20.7.1) ----

def _objects_heads() -> dict[str, dict[str, Any]]:
    import bim_room
    import numpy as np

    from sv_inference.bim.schema import objects_layout

    spec = {"origin": [1000.0, 2000.0, 50.0], "elements": [], "panoramas": []}
    pts = np.zeros((4, 3)) + np.array(spec["origin"])
    members = [{"id": bim_room.member_id(0), "kind": "floor", "defaultThickness": False,
                "params": {"outline": [[0, 0], [4, 0], [4, 4], [0, 4]], "height": 0.0, "thickness": 0.2}}]
    run = bim_room.objects_header(pts, spec, members=members, labels=[{"no": 1, "name": "cabinet"}])
    box = {"center": [1.0, 1.0, 0.5], "size": [0.5, 0.5, 1.0], "yaw": 0.3}
    join = bim_room.objects_header(pts, spec, members=members, mode="join", glb_lengths=[16, 32],
                                   targets=[{"id": bim_room.member_id(10 + k), "box": box, "blob": f"glb-{k}"}
                                            for k in range(2)])
    split = bim_room.objects_header(pts, spec, members=members, mode="split", glb_lengths=[16],
                                    targets=[{"id": bim_room.member_id(10), "box": box, "blob": "glb-0"}],
                                    plane={"point": [1, 1, 0], "normal": [0, 0, 3]})
    assert join["blobs"] == objects_layout(4, [16, 32])
    return {"run": run, "join": join, "split": split}


def test_ut_2770_objects_request(harness_factory: Any, tmp_path: Path) -> None:
    """UT-2770 params.py は bimObjects の要求と結果の形を確かめ、外れた見出しは口(/v1/bim-objects-open)で 400。"""
    from sv_inference.bim.schema import OBJECT_CONDITION_KEYS, parse_objects_header

    heads = _objects_heads()
    for mode, head in heads.items():  # a
        parsed = parse_objects_header(head)
        assert parsed.request.mode == mode and parsed.point_count == 4
    split = parse_objects_header(heads["split"]).request
    assert split.plane.normal == (0.0, 0.0, 1.0) and split.range is None and len(split.targets) == 1
    run = parse_objects_header(heads["run"]).request
    assert run.labels == {1: "cabinet"} and run.members[0].kind == "floor" and run.range is not None
    assert set(heads["run"]["conditions"]) == set(OBJECT_CONDITION_KEYS)
    bad: list[dict[str, Any]] = []
    b = copy.deepcopy(heads["run"])
    b["mode"] = "merge"
    bad.append(b)
    c = copy.deepcopy(heads["run"])
    del c["range"]
    bad.append(c)
    for count in (1, 21):  # d
        d = copy.deepcopy(heads["join"])
        target = d["targets"][0]
        d["targets"] = [dict(target, id=f"00000000-0000-4000-8000-{900 + k:012d}", blob=f"glb-{k}")
                        for k in range(count)]
        d["blobs"] = d["blobs"][:3] + [{"name": f"glb-{k}", "offset": d["blobs"][2]["offset"]
                                        + d["blobs"][2]["length"] + 16 * k, "length": 16} for k in range(count)]
        bad.append(d)
    e = copy.deepcopy(heads["split"])
    del e["plane"]
    bad.append(e)
    f = copy.deepcopy(heads["run"])
    f["labels"] = [{"no": 1 + k % 255, "name": "x"} for k in range(256)]
    bad.append(f)
    g = copy.deepcopy(heads["split"])
    g["targets"][0]["blob"] = "glb-9"
    bad.append(g)
    more = []
    for change in (lambda h: h["plane"].update({"normal": [0, 0, 0]}), lambda h: h.update({"range": h["targets"][0]["box"]}),
                   lambda h: h["targets"][0]["box"].update({"size": [0, 1, 1]}),
                   lambda h: h["members"][0].update({"kind": "door"}),
                   lambda h: h["members"][0]["params"].update({"thickness": 5.0}),
                   lambda h: h["members"].append(dict(h["members"][0])),
                   lambda h: h["targets"][0].update({"id": "x"}),
                   lambda h: h.update({"panoramas": [{"position": [0, 0]}]}),
                   lambda h: h["conditions"].update({"maxFaces": 1.5}),
                   lambda h: h["conditions"].update({"voxel": 0}),
                   lambda h: h["conditions"].update({"densityQuantile": 1}),
                   lambda h: h.update({"version": 2}),
                   lambda h: h["points"].update({"count": 0})):
        h = copy.deepcopy(heads["split"])
        change(h)
        more.append(h)
    from sv_inference.bim.schema import SchemaError

    for value in bad + more:
        with pytest.raises(SchemaError):
            parse_objects_header(value)
    from sv_inference.bim.params import ParamsError, parse_objects_request

    with pytest.raises(ParamsError):
        parse_objects_request({**heads["run"], "labels": [{"no": 1, "name": "a"}, {"no": 1, "name": "b"}]}, set())
    with pytest.raises(ParamsError):
        parse_objects_request({**heads["run"], "members": [heads["run"]["members"][0]] * 10_001}, set())
    with pytest.raises(ParamsError):
        parse_objects_request({**heads["run"], "panoramas": [{"position": [0, 0, 0]}] * 10_001}, set())
    from test_bim_server import _objects_upload_status
    from test_server_mesh import Runner, _harness

    h = _harness(harness_factory, tmp_path, Runner())
    assert _objects_upload_status(h, 1, heads["run"]) == 200
    for k, value in enumerate([b, c, f, g]):
        assert _objects_upload_status(h, 10 + k, value) == 400
    missing = copy.deepcopy(heads["run"])
    missing["conditions"].pop("fillGrid")
    assert _objects_upload_status(h, 20, missing) == 400  # UT-2768 d


def test_ut_2770_objects_result() -> None:
    """UT-2770 結果の要素の形(§20.3.3 のキー)と、書き出しの要求のオブジェクトの検証。"""
    import base64

    obj = P.ObjectResult(P.ObjBox((1.0, 2.0, 3.0), (0.5, 0.6, 0.7), 0.25), ("a",) * 101, 10, 9, 0.02, True, 0.8,
                         5, None, 0.1, (P.FilledFace("m", "floor", 3),), None, {"no": 2, "ratio": 0.6}, "keep",
                         b"g", b"m")
    out = P.object_to_json(obj, 4, 5)
    assert set(out) == {"box", "touching", "points", "meshing", "evidence", "nameCandidate", "role", "glb", "marks"}
    assert out["glb"] == 4 and out["marks"] == 5 and len(out["touching"]) == 100
    assert out["evidence"]["filled"] == [{"memberId": "m", "face": "floor", "points": 3}]
    with pytest.raises(ValueError):
        P.object_to_json(P.ObjectResult(**{**obj.__dict__, "role": "x"}), 0, 1)
    payload = ifc_payload()
    oid = "00000000-0000-4000-8000-00000000abcd"
    item = {"id": oid, "name": "棚", "state": "approved", "confidence": 0.5, "points": 3, "touching": [],
            "labelName": None, "external": {"plateRecordId": None, "equipmentKey": None, "poiId": None},
            "box": {"center": [1, 2, 3], "size": [1, 1, 1], "yaw": 0}, "storeyKey": "s0",
            "glb": base64.b64encode(b"glTF").decode()}
    req = P.parse_ifc_request({**payload, "objects": [item]})
    assert req.objects[0].glb == b"glTF" and req.objects[0].name == "棚"
    assert P.parse_ifc_request(payload).objects == ()
    for change in ({"glb": "@@"}, {"glb": 3}, {"state": "x"}, {"confidence": 2}, {"points": -1},
                   {"id": payload["members"][0]["id"]}, {"storeyKey": "zz"}):
        with pytest.raises(P.ParamsError):
            P.parse_ifc_request({**payload, "objects": [{**item, **change}]})
    with pytest.raises(P.ParamsError):
        P.parse_ifc_request({**payload, "objects": [item, item]})
    with pytest.raises(P.ParamsError):
        P.parse_ifc_request({**payload, "objects": [item] * 10_001})
    with pytest.raises(P.ParamsError):
        P.parse_ifc_request({**payload, "objects": [{**item, "external": {**item["external"], "poiId": "x" * 300}}]})
    glb_item = {k: item[k] for k in ("id", "name", "box", "glb")}
    glb_req = P.parse_glb_request({"members": [], "names": {}, "colors": {}, "objects": [glb_item]})
    assert glb_req.objects[0].id == oid
    lo, hi = P.ObjBox((0.0, 0.0, 0.0), (2.0, 1.0, 1.0), math.pi / 2).bounds()
    assert lo == pytest.approx((-0.5, -1.0, -0.5)) and hi == pytest.approx((0.5, 1.0, 0.5))

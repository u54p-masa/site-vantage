"""箱を足した合成の部屋と数え方・精度・書き出し(詳細設計 §20.8・§20.11、機能設計 §19.13)。

精度の試験は間隔 5 mm の部屋(箱 A・B・C を足す)を 1 回だけ作り、真の要素を固めた部材として渡して、ラベルなしと
ラベルありの 2 回をオブジェクト化する(本物の孫)。数えた値と記録だけ取る値は tests/out/bim-room-objects-score.json に
書く。IFC の試験は tests/out/bim-room-objects.ifc を書く(web-ifc の試験 UT-2784 が読む)。
"""

from __future__ import annotations

import json
import time
import uuid
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import bim_object_score
import bim_room
from sv_inference.bim import ifc, objects, objfiles
from sv_inference.bim import params as P
from sv_inference.progress import CancelToken

OUT = Path(__file__).parent / "out"
NS = uuid.UUID("0b1ec7a5-5c0e-4d1f-9a2b-3c4d5e6f7a8b")
SIZE_TOL, CONTACT_TOL, VOLUME_TOL = 0.02, 0.005, 0.05
CONTACT_DISTANCE = bim_room.OBJECT_CONDITIONS["contactDistance"]


def test_ut_2779_generate_boxes() -> None:
    """UT-2779 generate_room の箱の足し分は接する面と隠れた床・壁に点を作らず、ラベルを別の列で返す。"""
    spec, boxes = bim_room.load_spec(), bim_room.load_boxes()
    room = bim_room.generate_room(spec, labels=False, spacing=0.02, boxes=boxes, object_labels=True)  # a
    rel = room.points - np.asarray(spec["origin"])
    a, b, c = boxes["boxes"]
    index = {el["name"]: k for k, el in enumerate(spec["elements"])}
    first = len(spec["elements"])
    jitter = 0.011  # 面の上の揺らし(間隔の半分)の分だけ内側で見る
    for k, box in enumerate((a, b)):
        band = {**box, "size": [box["size"][0] - 2 * jitter, box["size"][1] - 2 * jitter, 0.02], "bottom": -0.01}
        assert not (bim_room.inside_box(rel, band) & (room.source == index["floor"])).any()  # 箱の下の床
        assert not (room.face == 6 * k + bim_room.BOX_FACES.index("bottom")).any()  # 箱の底
    assert not (room.face == 6 * 2 + bim_room.BOX_FACES.index("-x")).any()  # C の西の面
    behind = (np.abs(rel[:, 0]) < 0.01) & (rel[:, 1] > 3.6 + jitter) & (rel[:, 1] < 4.4 - jitter) \
        & (rel[:, 2] > 0.8 + jitter) & (rel[:, 2] < 1.3 - jitter)
    assert not (behind & (room.source == index["west"])).any()  # C の裏の壁
    for k, box in enumerate((a, b, c)):
        mine = room.source == first + k
        assert mine.sum() > 0
        for f, name in enumerate(bim_room.BOX_FACES):
            on = room.face == 6 * k + f
            if on.any():
                assert (room.colors[on] == box["colors"][name]).all()
    for k, box in enumerate((a, b, c)):  # 接する面を除く 5 面がどれも足したパノラマから見える
        sx, sy, sz = box["size"]
        area = {"top": sx * sy, "bottom": sx * sy, "+x": sy * sz, "-x": sy * sz, "+y": sx * sz, "-y": sx * sz}
        for f, name in enumerate(bim_room.BOX_FACES):
            if name not in box["contact"]:
                assert (room.face == 6 * k + f).sum() * 0.02 ** 2 >= 0.95 * area[name], (box["name"], name)
        others = (room.source < first) & (room.source != index[box["contactMember"]])
        assert not (bim_room.inside_box(rel, box, CONTACT_DISTANCE) & others).any(), box["name"]  # 他の要素から離す
    assert (room.object_labels[room.source == first] == 1).all()
    assert (room.object_labels[room.source != first] == 0).all()
    plain = bim_room.generate_room(spec, labels=False, spacing=0.02)  # b
    assert plain.object_labels is None and plain.colors is None and plain.face is None
    assert (plain.source < first).all()  # 箱の点を作らない


def _cube(center: list[float], size: list[float], filled_top: bool = False) -> dict[str, Any]:
    """中心と 3 辺の閉じた直方体のメッシュ(頂点は中心からの相対)。filled_top なら上面の 2 面に補完の印。"""
    half = np.asarray(size) / 2
    v = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], dtype=np.float64) * half
    f = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6],
                  [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])
    flags = np.zeros(12, np.uint8)
    top = [k for k, tri in enumerate(f) if (v[tri][:, 2] > 0).all()]
    if filled_top:
        flags[top] = 2
    return {"box": {"center": center, "size": [size[1], size[0], size[2]], "yaw": 0.0}, "vertices": v, "faces": f,
            "flags": flags}


def _with_filled(cube: dict[str, Any], tris: list[list[list[float]]]) -> dict[str, Any]:
    """直方体に補完の印の付いた三角形(頂点は中心からの相対)を足す(閉じた形の内側に浮く面は向きの和で体積に効かない
    ように、表と裏の 2 面で足す)。"""
    v, f, flags = cube["vertices"], cube["faces"], cube["flags"]
    for tri in tris:
        k = len(v)
        v = np.vstack([v, np.asarray(tri, dtype=np.float64)])
        f = np.vstack([f, [[k, k + 1, k + 2], [k, k + 2, k + 1]]])
        flags = np.concatenate([flags, [2, 2]]).astype(np.uint8)
    return {**cube, "vertices": v, "faces": f, "flags": flags}


def test_ut_2780_score() -> None:
    """UT-2780 score_objects は中心が真の箱の中のものを組み、見逃し・余り・寸法・接触面の距離・体積の割合を返す。"""
    a, b, c = bim_room.load_boxes()["boxes"]
    in_a = [*a["center"], 0.4]
    s = bim_object_score.score_objects([a, b, c], [_cube(in_a, [1.0, 0.6, 0.8]),
                                                   _cube([a["center"][0] + 0.1, a["center"][1], 0.4], [0.5, 0.5, 0.5]),
                                                   _cube([6.6, 1.6, 0.6], [0.5, 0.5, 1.2])])  # a
    assert s["duplicates"] == 1 and s["missed"] == 1 and s["extra"] == 0 and s["pairs"]["A"] == 0
    s = bim_object_score.score_objects([a], [_cube(in_a, [1.0, 0.6, 0.8]), _cube([2.0, 5.0, 0.5], [0.2, 0.2, 0.2])])
    assert s["extra"] == 1  # b
    cube = _cube(in_a, [1.0, 0.6, 0.8])
    s = bim_object_score.score_objects([a], [cube], {"m": "floor"})  # c
    assert s["size"]["A"] == pytest.approx([0.0, 0.0, 0.0], abs=1e-12)
    assert s["volume"]["A"] == pytest.approx(0.0, abs=1e-12)
    assert s["contact"]["A"] is None  # 補完の印が無い
    floor = -0.4  # 中心からの相対の床の高さ
    inner = [[-0.3, -0.1, floor + 0.002], [0.3, -0.1, floor + 0.002], [0.0, 0.2, floor + 0.002]]
    up = [[x, y, floor + 0.8] for x, y, _ in inner]
    edge = [[-0.49, -0.1, floor + 0.015], [-0.3, -0.1, floor + 0.015], [-0.4, 0.2, floor + 0.015]]  # 縁から 1 cm
    c1 = bim_object_score.score_objects([a], [_with_filled(cube, [inner])])
    assert c1["contact"]["A"] == pytest.approx(0.002) and c1["volume"]["A"] == pytest.approx(0.0, abs=1e-9)
    c2 = bim_object_score.score_objects([a], [_with_filled(cube, [inner, up])])
    assert c2["contact"]["A"] == pytest.approx(0.8)  # 内側の高さ 0.8 の面(真の接する面 z 0 から)
    assert bim_object_score.score_objects([a], [_with_filled(cube, [edge])])["contact"]["A"] is None  # 縁の帯
    assert bim_object_score.score_objects([a], [_cube(in_a, [1.0, 0.6, 0.8], filled_top=True)])["contact"]["A"] is None
    open_cube = _cube(in_a, [1.0, 0.6, 0.8])
    open_cube["faces"], open_cube["flags"] = open_cube["faces"][2:], open_cube["flags"][2:]  # d 辺を共有する 2 面を除く
    assert bim_object_score.score_objects([a], [open_cube])["volume"]["A"] == pytest.approx(0.0, abs=1e-9)
    bowtie = _cube(in_a, [1.0, 0.6, 0.8])  # e 頂点 0 だけを共有する 2 面 [0, 1, 3]・[0, 4, 5] を除く
    keep = np.ones(12, bool)
    keep[[0, 4]] = False
    bowtie["faces"], bowtie["flags"] = bowtie["faces"][keep], bowtie["flags"][keep]
    assert bim_object_score.score_objects([a], [bowtie])["volume"]["A"] == pytest.approx(0.0, abs=1e-9)


@pytest.fixture(scope="module")
def room_runs(tmp_path_factory: pytest.TempPathFactory) -> dict[bool, dict[str, Any]]:
    """間隔 5 mm の部屋をラベルなしとラベルありでオブジェクト化した結果と数えた値。"""
    spec, boxes = bim_room.load_spec(), bim_room.load_boxes()
    room = bim_room.generate_room(spec, labels=False, boxes=boxes, object_labels=True)
    origin = np.asarray(spec["origin"])
    names = {bim_room.member_id(k): el["name"] for k, el in enumerate(spec["elements"])}
    out: dict[bool, dict[str, Any]] = {}
    for labels in (False, True):
        job = tmp_path_factory.mktemp("labels" if labels else "plain")
        table = [{"no": 1, "name": "cabinet"}] if labels else []
        head = bim_room.objects_header(room.points, spec, labels=table,
                                       panoramas=bim_room.objects_panoramas(spec, boxes))
        obj_labels = room.object_labels if labels else np.zeros(len(room.points), np.uint8)
        bim_room.write_objects_job(job, head, room.points - origin, room.colors, obj_labels)
        started = time.monotonic()
        code = objects.run_job(job, 1, lambda *a: None, CancelToken(0))
        seconds = time.monotonic() - started
        assert code == 0
        result, blobs = objects.parse_result((job / "result.svf").read_bytes())
        items = []
        for o in result["objects"]:
            v, _, f = objfiles.read_glb(blobs[o["glb"]])
            flags, _ = objfiles.read_marks(blobs[o["marks"]])
            items.append({**o, "vertices": v, "faces": f, "flags": flags, "depth": o["meshing"]["depth"],
                          "faceCount": len(f), "seconds": seconds})
        score = bim_object_score.score_objects(boxes["boxes"], items, names)
        out[labels] = {"result": result, "blobs": blobs, "items": items, "score": score, "seconds": seconds,
                       "origin": origin}
    OUT.mkdir(exist_ok=True)
    record = {("labels" if k else "plain"): {"score": v["score"], "stats": v["result"]["stats"],
                                             "seconds": round(v["seconds"], 1)} for k, v in out.items()}
    (OUT / "bim-room-objects-score.json").write_text(json.dumps(record, ensure_ascii=False, indent=1, default=str),
                                                     encoding="utf-8")
    return out


def _counts_and_sizes(run: dict[str, Any]) -> None:
    s = run["score"]
    assert len(s["pairs"]) == 3 and s["missed"] == 0 and s["extra"] == 0 and s["duplicates"] == 0
    for name, diff in s["size"].items():
        assert all(abs(d) <= SIZE_TOL for d in diff), (name, diff)


def _contact_and_volume(run: dict[str, Any]) -> None:
    s = run["score"]
    for name in ("A", "B", "C"):
        assert s["contact"][name] is not None and s["contact"][name] <= CONTACT_TOL, (name, s["contact"])
        assert abs(s["volume"][name]) <= VOLUME_TOL, (name, s["volume"])
    touching = {name: s["record"][name]["touchingNames"] for name in ("A", "B", "C")}
    assert touching == {"A": ["floor"], "B": ["floor"], "C": ["west"]}, touching


def test_ut_2781_plain(room_runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2781 ラベルなしの合成の部屋で、箱 3 つに 1 つずつ組め、外接箱 ±2 cm に収まる(接している部材・深さ・面の数・
    時間は記録に出す)。"""
    run = room_runs[False]
    _counts_and_sizes(run)
    print("UT-2781", json.dumps(run["score"]["record"], ensure_ascii=False, default=str))


def test_ut_2781_contact_volume(room_runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2781 ラベルなしの合成の部屋の接触面 5 mm・体積 ±5%。"""
    _contact_and_volume(room_runs[False])


def test_ut_2782_labels(room_runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2782 ラベルありの合成の部屋で、箱 A の名前の候補が cabinet になり、組と寸法はラベルなしと同じ合格線。"""
    run = room_runs[True]
    _counts_and_sizes(run)
    pairs = run["score"]["pairs"]
    items = run["items"]
    candidate = items[pairs["A"]]["nameCandidate"]
    assert candidate is not None and candidate["no"] == 1 and candidate["ratio"] >= 0.5
    assert items[pairs["B"]]["nameCandidate"] is None and items[pairs["C"]]["nameCandidate"] is None


def test_ut_2782_contact_volume(room_runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2782 ラベルありの合成の部屋の接触面 5 mm・体積 ±5%。"""
    _contact_and_volume(room_runs[True])


def _export(run: dict[str, Any]) -> tuple[bytes | None, list[str], dict[str, int]]:
    import base64

    spec = bim_room.load_spec()
    origin = run["origin"]
    members, guids = [], {"project": str(uuid.uuid5(NS, "project")), "site": str(uuid.uuid5(NS, "site")),
                          "building:": str(uuid.uuid5(NS, "building")), "storey:s0": str(uuid.uuid5(NS, "storey"))}
    names = {}
    for k, el in enumerate(spec["elements"]):
        mid = bim_room.member_id(k)
        params = P.params_to_json(P.translate(P.params_from_json(el["kind"], el["params"]), *origin))
        members.append({"id": mid, "kind": el["kind"], "params": params, "state": "approved", "confidence": 0.9,
                        "defaultThickness": False, "external": {"plateRecordId": None, "equipmentKey": None,
                                                                "poiId": None}, "storeyKey": "s0"})
        guids[mid] = mid
        names[mid] = el["name"]
        for o in el["params"].get("openings", []):
            guids[f"{mid}/opening:{o['id']}"] = str(uuid.uuid5(NS, f"{mid}/opening:{o['id']}"))
            guids[f"{mid}/fill:{o['id']}"] = str(uuid.uuid5(NS, f"{mid}/fill:{o['id']}"))
        for j in range(len(el["params"].get("diameters", []))):
            guids[f"{mid}/segment:{j}"] = str(uuid.uuid5(NS, f"{mid}/segment:{j}"))
    objs = []
    pairs = {v: k for k, v in run["score"]["pairs"].items()}
    for k, o in enumerate(run["result"]["objects"]):
        oid = str(uuid.uuid5(NS, f"object:{k}"))
        candidate = o["nameCandidate"]
        name = "cabinet" if candidate is not None else f"オブジェクト {k + 1}"
        box = {**o["box"], "center": (np.asarray(o["box"]["center"]) + origin).tolist()}
        objs.append({"id": oid, "name": name, "state": "approved", "confidence": o["evidence"]["confidence"],
                     "points": o["points"], "touching": o["touching"], "labelName": name if candidate else None,
                     "external": {"plateRecordId": None, "equipmentKey": None, "poiId": None}, "box": box,
                     "storeyKey": "s0", "glb": base64.b64encode(run["blobs"][o["glb"]]).decode("ascii")})
        assert pairs.get(k) is not None
    payload = {"members": members, "storeys": [{"key": "s0", "building": "", "name": "1F", "elevation": 0.0}],
               "siteName": "合成の部屋", "guids": guids, "names": names, "objects": objs}
    return ifc.build_ifc(P.parse_ifc_request(payload))


def test_ut_2783_ifc(room_runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2783 合成の部屋の 3 つのオブジェクトを承認して書き出すと IFC の検証に通り、Proxy が 3 つ同じ階に入る。"""
    import ifcopenshell
    import ifcopenshell.util.element

    run = room_runs[True]
    first, invalid, counts = _export(run)
    second, _, _ = _export(run)
    assert first is not None and invalid == [] and counts["IfcBuildingElementProxy"] == 3
    OUT.mkdir(exist_ok=True)
    (OUT / "bim-room-objects.ifc").write_bytes(first)
    f1 = ifcopenshell.file.from_string(first.decode("utf-8"))
    f2 = ifcopenshell.file.from_string(second.decode("utf-8"))
    assert len(ifc._validate(f1)) == 0
    proxies = f1.by_type("IfcBuildingElementProxy")
    assert len({ifcopenshell.util.element.get_container(p).id() for p in proxies}) == 1
    a = run["items"][run["score"]["pairs"]["A"]]
    assert a["nameCandidate"] is not None
    assert "cabinet" in [p.Name for p in proxies]
    assert sorted(e.GlobalId for e in f1.by_type("IfcRoot")) == sorted(e.GlobalId for e in f2.by_type("IfcRoot"))

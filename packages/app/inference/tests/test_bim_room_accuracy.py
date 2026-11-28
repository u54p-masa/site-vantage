"""合成の部屋(間隔 5 mm)の当てはめの見つけと誤差、書き出し(詳細設計 §18.11・§18.8、機能設計 §17.14.2)。

ラベルありとなしの 2 回を当てはめ、score_members で数える。H 形鋼の柱の判定に要る部材ごとの使った点は、前処理と
根拠の段の関数をスパイに替えて控え、点の出どころへ引き当てる。書き出しの試験は tests/out/ に bim-room.ifc と
bim-room-expect.json を書く(web-ifc の試験 UT-2394 が読む)。
"""

from __future__ import annotations

import json
import time
import uuid
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import bim_room
import bim_score
from sv_inference.bim import evidence, fit, glb, ifc, pre
from sv_inference.bim import params as P
from sv_inference.progress import CancelToken

OUT = Path(__file__).parent / "out"
NS = uuid.UUID("5f0c1d2e-3b4a-5968-8776-a5b4c3d2e1f0")
HBEAM = "hBeam"


def _fit(tmp: Path, labels: bool) -> dict[str, Any]:
    from scipy.spatial import cKDTree

    spec = bim_room.load_spec()
    room = bim_room.generate_room(spec, labels=labels)
    job = tmp / ("labels" if labels else "plain")
    bim_room.write_job(job, room, spec)
    seen: dict[str, Any] = {}
    mp = pytest.MonkeyPatch()
    real_prepare, real_measure = pre.prepare, evidence.measure

    def prepare(*a: Any, **k: Any) -> Any:
        seen["prep"] = real_prepare(*a, **k)
        return seen["prep"]

    def measure(candidates: Any, *a: Any, **k: Any) -> Any:
        seen["candidates"] = list(candidates)
        return real_measure(candidates, *a, **k)

    mp.setattr(pre, "prepare", prepare)
    mp.setattr(evidence, "measure", measure)
    started = time.monotonic()
    code = fit.run_job(job, 8, lambda *_: None, CancelToken(0))
    seconds = time.monotonic() - started
    mp.undo()
    assert code == 0
    head = fit.parse_result((job / "result.svf").read_bytes())
    rel = (room.points - np.asarray(spec["origin"])).astype(np.float32)
    _, index = cKDTree(rel).query(np.asarray(seen["prep"].points, dtype=np.float32))
    source = room.source[index]
    used = [source[c.used] for c in seen["candidates"]]
    members = head["members"]
    score = bim_score.score_members(room.truth, members, used_sources=used, stats=head["stats"])
    return {"members": members, "score": score, "truth": room.truth, "seconds": seconds, "stats": head["stats"]}


@pytest.fixture(scope="module")
def runs(tmp_path_factory: pytest.TempPathFactory) -> dict[bool, dict[str, Any]]:
    tmp = tmp_path_factory.mktemp("bim-room")
    return {True: _fit(tmp, True), False: _fit(tmp, False)}


def _hbeam_ok(run: dict[str, Any]) -> str:
    """H 形鋼の柱: 過半を占める壁が無く、外接の矩形の角柱 1 本か残差。どちらかを返す。"""
    s = run["score"]
    hb = s["hBeam"]
    members = run["members"]
    assert not any(members[j]["kind"] == "wall" for j in hb["members"])
    columns = [j for j in hb["members"] if members[j]["kind"] == "column"]
    if hb["prism"] is not None:
        assert columns == [hb["prism"]]
        return "prism"
    assert columns == [] and hb["residual"]
    return "residual"


def _counts(run: dict[str, Any]) -> None:
    s = run["score"]
    for kind, n in (("wall", 4), ("column", 2), ("pipe", 2)):
        assert len(s["pairs"][kind]) == n and s["missed"][kind] == [] and s["false"][kind] == [], kind
    assert len(s["openings"]) == 2


def test_ut_2353_labels(runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2353 合成の部屋(ラベルあり)で壁 4・開口 2・柱 2・配管 2 が組め、種類と開口の種類が真と一致する。"""
    run = runs[True]
    _counts(run)
    assert {o["truthKind"]: o["memberKind"] for o in run["score"]["openings"]} == {"door": "door", "window": "window"}
    for t, m, _ in run["score"]["pairs"]["column"]:
        assert run["truth"][t]["params"]["section"]["shape"] == run["members"][m]["params"]["section"]["shape"]
    run["hbeam"] = _hbeam_ok(run)
    print("H 形鋼の柱(ラベルあり):", run["hbeam"], run["score"]["recorded"]["hBeam"])


def test_ut_2355_plain(runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2355 合成の部屋(ラベルなし)で同じ数が組め、開口は opening。"""
    run = runs[False]
    _counts(run)
    assert {o["memberKind"] for o in run["score"]["openings"]} == {"opening"}
    assert all(m["evidence"]["labelRatio"] is None for m in run["members"])
    print("H 形鋼の柱(ラベルなし):", _hbeam_ok(run), run["score"]["recorded"]["hBeam"])


def test_ut_2354_errors(runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2354 合成の部屋の壁の基準線の誤差が ±2 cm 以内、配管の外径の差が ±5 mm 以内(ラベルありとなし)。"""
    for labels, run in runs.items():
        s = run["score"]
        assert len(s["wallErrors"]) == 4 and max(s["wallErrors"]) <= 0.02, labels
        assert len(s["pipeDiameterErrors"]) >= 2 and max(abs(d) for d in s["pipeDiameterErrors"]) <= 0.005, labels
        walls_used = {m for _, m, _ in s["pairs"]["wall"]}
        assert not walls_used & set(s["hBeam"]["members"])
        print("壁の誤差", labels, [round(e, 4) for e in s["wallErrors"]], "外径の差",
              [round(d, 4) for d in s["pipeDiameterErrors"]])


def test_ut_2356_recorded(runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2356 合成の部屋の記録だけ取る値を残し、東の壁は測った厚み・他は既定値の印。"""
    run = runs[True]
    rec = run["score"]["recorded"]
    flags = {w["truth"]: w["defaultThickness"] for w in rec["walls"]}
    assert flags == {"south": True, "north": True, "west": True, "east": False}
    east = [w for w in rec["walls"] if w["truth"] == "east"][0]
    assert east["thickness"] > 0
    for key in ("columns", "openings", "slabs", "evidence", "durationMs", "hBeam"):
        assert rec[key] is not None
    assert {s["kind"] for s in rec["slabs"]} == {"floor", "ceiling"}
    print(json.dumps({"walls": rec["walls"], "columns": rec["columns"], "openings": rec["openings"],
                      "slabs": rec["slabs"], "hBeam": rec["hBeam"], "seconds": round(run["seconds"], 1)},
                     ensure_ascii=False, default=str))


def _export(members: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any]]:
    guids = {k: str(uuid.uuid5(NS, k)) for k in ("project", "site", "building:", "storey:s0")}
    export, names = [], {}
    for k, m in enumerate(members):
        mid = str(uuid.uuid5(NS, f"member:{k}"))
        guids[mid] = mid
        for o in m["params"].get("openings", []):
            guids[f"{mid}/opening:{o['id']}"] = str(uuid.uuid5(NS, f"{mid}/opening:{o['id']}"))
            if o["kind"] != "opening":
                guids[f"{mid}/fill:{o['id']}"] = str(uuid.uuid5(NS, f"{mid}/fill:{o['id']}"))
        for s in range(len(m["params"].get("diameters", []))):
            guids[f"{mid}/segment:{s}"] = str(uuid.uuid5(NS, f"{mid}/segment:{s}"))
        names[mid] = f"{m['kind']} {k + 1}"
        export.append({"id": mid, "kind": m["kind"], "params": m["params"], "state": "approved",
                       "confidence": m["evidence"]["confidence"], "defaultThickness": m["defaultThickness"],
                       "external": {"plateRecordId": None, "equipmentKey": None, "poiId": None}, "storeyKey": "s0"})
    storeys = [{"key": "s0", "building": "", "name": "1", "elevation": 0.0}]
    ifc_payload = {"members": export, "storeys": storeys, "siteName": "合成の部屋", "guids": guids, "names": names}
    colors = {"wall": "#4c8bf5", "floor": "#7cb342", "ceiling": "#ab47bc", "column": "#fb8c00", "pipe": "#00acc1"}
    glb_payload = {"members": [{k: v for k, v in m.items() if k != "storeyKey"} for m in export], "names": names,
                   "colors": colors}
    return ifc_payload, glb_payload


def test_ut_2393_export(runs: dict[bool, dict[str, Any]]) -> None:
    """UT-2393 合成の部屋の組んだ部材を全部書き出すと IFC の検証に通り、2 回の書き出しで GlobalId が同じ。"""
    import ifcopenshell

    run = runs[True]
    members = run["members"]
    ifc_payload, glb_payload = _export(members)
    first, invalid, counts = ifc.build_ifc(P.parse_ifc_request(ifc_payload))
    second, _, _ = ifc.build_ifc(P.parse_ifc_request(ifc_payload))
    assert first is not None and second is not None and invalid == []
    fa, fb = (ifcopenshell.file.from_string(x.decode("utf-8")) for x in (first, second))
    assert ifc._validate(fa) == []
    hbeam_prism = run["score"]["hBeam"]["prism"] is not None
    scored = sum(len(run["score"]["pairs"][k]) for k in ("wall", "column", "pipe", "floor", "ceiling"))
    assert len(members) == scored + (1 if hbeam_prism else 0)
    ga = sorted((e.is_a(), e.GlobalId) for e in fa.by_type("IfcRoot"))
    gb = sorted((e.is_a(), e.GlobalId) for e in fb.by_type("IfcRoot"))
    assert ga == gb and any(t.startswith("IfcRel") for t, _ in ga) and any(t == "IfcPropertySet" for t, _ in ga)
    data, count = glb.build_glb(P.parse_glb_request(glb_payload))
    assert count == len(members) and data[:4] == b"glTF"
    OUT.mkdir(exist_ok=True)
    (OUT / "bim-room.ifc").write_bytes(first)
    expect = {"columns": len(fa.by_type("IfcColumn")), "pipeSegments": len(fa.by_type("IfcPipeSegment")),
              "hBeamPrism": hbeam_prism}
    (OUT / "bim-room-expect.json").write_text(json.dumps(expect), encoding="utf-8")
    assert expect["columns"] == counts["IfcColumn"] and expect["pipeSegments"] == counts["IfcPipeSegment"]
    print("bim-room-expect.json", expect)

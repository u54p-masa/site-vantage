"""bim/ifc.py の IFC4 の組み立てと検証(詳細設計 §18.7.9、機能設計 §17.7.1)。"""

from __future__ import annotations

import copy
import uuid
from typing import Any

import numpy as np
import pytest

from sv_inference.bim import ifc
from sv_inference.bim import params as P

EXT = {"plateRecordId": None, "equipmentKey": None, "poiId": None}
NS = uuid.UUID("12345678-1234-5678-1234-567812345678")


def uid(name: str) -> str:
    return str(uuid.uuid5(NS, name))


def member(name: str, kind: str, params: dict[str, Any], storey: str = "s0", state: str = "approved",
           default: bool = False) -> dict[str, Any]:
    return {"id": uid(name), "kind": kind, "params": params, "state": state, "confidence": 0.75,
            "defaultThickness": default, "external": dict(EXT), "storeyKey": storey}


def opening(name: str, kind: str, u: float, v: float, w: float, h: float) -> dict[str, Any]:
    return {"id": uid(name), "kind": kind, "u": u, "v": v, "width": w, "height": h}


def payload(members: list[dict[str, Any]], storeys: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    storeys = storeys or [{"key": "s0", "building": "A", "name": "1F", "elevation": 0.0},
                          {"key": "s1", "building": "A", "name": "2F", "elevation": 3.0}]
    guids = {"project": uid("project"), "site": uid("site")}
    for s in storeys:
        guids[f"building:{s['building']}"] = uid(f"building:{s['building']}")
        guids[f"storey:{s['key']}"] = uid(f"storey:{s['key']}")
    for m in members:
        guids[m["id"]] = m["id"]
        for o in m["params"].get("openings", []):
            guids[f"{m['id']}/opening:{o['id']}"] = uid(f"{m['id']}/opening:{o['id']}")
            if o["kind"] != "opening":
                guids[f"{m['id']}/fill:{o['id']}"] = uid(f"{m['id']}/fill:{o['id']}")
        for k in range(len(m["params"].get("diameters", []))):
            guids[f"{m['id']}/segment:{k}"] = uid(f"{m['id']}/segment:{k}")
    return {"members": members, "storeys": storeys, "siteName": "サイト", "guids": guids,
            "names": {m["id"]: f"name-{k}" for k, m in enumerate(members)}}


def full() -> list[dict[str, Any]]:
    wall = {"start": [1000.0, 2000.0], "end": [1006.0, 2000.0], "thickness": 0.15, "bottom": 0.0, "top": 2.8,
            "openings": [opening("d", "door", 0.5, 0.0, 0.9, 2.1), opening("w", "window", 2.0, 0.9, 1.2, 1.0),
                         opening("o", "opening", 4.0, 0.5, 0.6, 0.6)]}
    square = [[1000.0, 2000.0], [1006.0, 2000.0], [1006.0, 2004.0], [1000.0, 2004.0]]
    return [member("wall", "wall", wall),
            member("floor", "floor", {"outline": square, "height": 0.0, "thickness": 0.2}, default=True),
            member("ceiling", "ceiling", {"outline": square, "height": 2.8, "thickness": 0.2}),
            member("rect", "column", {"position": [1002.0, 2002.0], "section": {"shape": "rect", "width": 0.4,
                                                                               "depth": 0.6, "angle": 0.3},
                                      "bottom": 0.0, "top": 2.8}),
            member("circle", "column", {"position": [1004.0, 2002.0], "section": {"shape": "circle", "diameter": 0.35},
                                        "bottom": 3.0, "top": 5.8}, storey="s1"),
            member("pipe", "pipe", {"axis": [[1000.5, 2003.5, 2.5], [1005.5, 2003.5, 2.5], [1005.5, 2003.5, 0.5]],
                                    "diameters": [0.1, 0.08]}, state="edited")]


def build(members: list[dict[str, Any]], storeys: list[dict[str, Any]] | None = None, **kw: Any) -> tuple[Any, ...]:
    return ifc.build_ifc(P.parse_ifc_request(payload(members, storeys)), **kw)


def load(data: bytes) -> Any:
    import ifcopenshell

    return ifcopenshell.file.from_string(data.decode("utf-8"))


def _errors(f: Any) -> int:
    return len(ifc._validate(f))


def test_ut_2384_structure() -> None:
    """UT-2384 IFC は空間の構造の下に種類ごとの要素と開口・ドア・窓を組み、単位がメートルとラジアン。"""
    data, invalid, counts = build(full())
    assert invalid == [] and data is not None
    f = load(data)
    project = f.by_type("IfcProject")[0]
    assert project.Name == "SiteVantage"
    site = project.IsDecomposedBy[0].RelatedObjects[0]
    assert site.is_a("IfcSite") and site.Name == "サイト"
    building = site.IsDecomposedBy[0].RelatedObjects[0]
    storeys = building.IsDecomposedBy[0].RelatedObjects
    assert building.is_a("IfcBuilding") and sorted(s.Elevation for s in storeys) == [0.0, 3.0]
    assert [w.PredefinedType for w in f.by_type("IfcWall")] == ["STANDARD"]
    assert [s.PredefinedType for s in f.by_type("IfcSlab")] == ["FLOOR"]
    assert [c.PredefinedType for c in f.by_type("IfcCovering")] == ["CEILING"]
    assert [c.PredefinedType for c in f.by_type("IfcColumn")] == ["COLUMN"] * 2
    assert [p.PredefinedType for p in f.by_type("IfcPipeSegment")] == ["RIGIDSEGMENT"] * 2
    assert len(f.by_type("IfcOpeningElement")) == 3
    wall = f.by_type("IfcWall")[0]
    assert len(f.by_type("IfcRelVoidsElement")) == 3 and all(r.RelatingBuildingElement == wall
                                                              for r in f.by_type("IfcRelVoidsElement"))
    fills = {r.RelatedBuildingElement.is_a(): r for r in f.by_type("IfcRelFillsElement")}
    assert set(fills) == {"IfcDoor", "IfcWindow"}
    door = f.by_type("IfcDoor")[0]
    assert (door.OverallWidth, door.OverallHeight) == (0.9, 2.1)
    window = f.by_type("IfcWindow")[0]
    assert (window.OverallWidth, window.OverallHeight) == (1.2, 1.0)
    units = {u.UnitType: u.Name for u in f.by_type("IfcSIUnit")}
    assert units["LENGTHUNIT"] == "METRE" and units["PLANEANGLEUNIT"] == "RADIAN" and units.keys() == {
        "LENGTHUNIT", "PLANEANGLEUNIT"}
    assert _errors(f) == 0
    assert counts["IfcWall"] == 1 and counts["IfcPipeSegment"] == 2


def _bbox(f: Any, element: Any) -> tuple[np.ndarray, np.ndarray]:
    import ifcopenshell.geom

    settings = ifcopenshell.geom.settings()
    settings.set("use-world-coords", True)
    shape = ifcopenshell.geom.create_shape(settings, element)
    v = np.asarray(shape.geometry.verts).reshape(-1, 3)
    return v.min(axis=0), v.max(axis=0)


def test_ut_2385_shapes() -> None:
    """UT-2385 IFC の形と置き方は種類ごとの押し出しで、階の配置からの相対・サイト座標のまま。"""
    from sv_inference.bim.evidence import _basis  # noqa: F401 — 配管の軸の向きは shapes と同じ

    members = full()
    data, _, _ = build(members)
    f = load(data)
    wall = f.by_type("IfcWall")[0]
    reps = {r.RepresentationIdentifier: r for r in wall.Representation.Representations}
    solid = reps["Body"].Items[0]
    assert solid.SweptArea.is_a("IfcRectangleProfileDef") and solid.Depth == 2.8
    assert tuple(solid.SweptArea.Position.Location.Coordinates) == (3.0, 0.0)
    assert (solid.SweptArea.XDim, solid.SweptArea.YDim) == (6.0, 0.15)
    assert reps["Axis"].Items[0].is_a("IfcPolyline")
    depth = {o.Representation.Representations[0].Items[0].Depth for o in f.by_type("IfcOpeningElement")}
    assert depth == {0.15 + 0.02}
    assert {d.Representation.Representations[0].Items[0].Depth for d in f.by_type("IfcDoor") + f.by_type("IfcWindow")} \
        == {0.05}
    floor = f.by_type("IfcSlab")[0].Representation.Representations[0].Items[0]
    ceiling = f.by_type("IfcCovering")[0].Representation.Representations[0].Items[0]
    assert tuple(floor.ExtrudedDirection.DirectionRatios) == (0.0, 0.0, -1.0)
    assert tuple(ceiling.ExtrudedDirection.DirectionRatios) == (0.0, 0.0, 1.0)
    for seg in f.by_type("IfcPipeSegment"):
        rel = seg.ObjectPlacement.RelativePlacement
        z = np.array(rel.Axis.DirectionRatios)
        assert np.isclose(abs(z[0]), 1.0) or np.isclose(abs(z[2]), 1.0)
    for st in f.by_type("IfcBuildingStorey"):
        loc = st.ObjectPlacement.RelativePlacement.Location.Coordinates
        assert tuple(loc[:2]) == (0.0, 0.0) and loc[2] == st.Elevation
    for element in f.by_type("IfcWall") + f.by_type("IfcColumn") + f.by_type("IfcPipeSegment"):
        assert element.ObjectPlacement.PlacementRelTo.PlacesObject[0].is_a("IfcBuildingStorey")
    lo, hi = _bbox(f, wall)
    assert np.allclose(lo, [1000.0, 2000.0 - 0.075, 0.0], atol=1e-3) and np.allclose(hi, [1006.0, 2000.075, 2.8],
                                                                                         atol=1e-3)
    lo, hi = _bbox(f, f.by_type("IfcSlab")[0])
    assert np.allclose(lo, [1000, 2000, -0.2], atol=1e-3) and np.allclose(hi, [1006, 2004, 0.0], atol=1e-3)
    circle = [c for c in f.by_type("IfcColumn") if c.Representation.Representations[0].Items[0].SweptArea.is_a(
        "IfcCircleProfileDef")][0]
    lo, hi = _bbox(f, circle)
    assert np.allclose(lo, [1004 - 0.175, 2002 - 0.175, 3.0], atol=2e-3) and np.allclose(hi[2], 5.8, atol=1e-3)
    segs = sorted(f.by_type("IfcPipeSegment"), key=lambda s: s.Name)
    lo, hi = _bbox(f, segs[0])
    assert np.allclose(lo, [1000.5, 2003.45, 2.45], atol=2e-3) and np.allclose(hi, [1005.5, 2003.55, 2.55], atol=2e-3)


def test_ut_2386_guids() -> None:
    """UT-2386 IFC の GlobalId は要求の guids の compress で、足りなければ 400。"""
    import ifcopenshell.guid

    members = full()
    request = payload(members)
    a, _, _ = ifc.build_ifc(P.parse_ifc_request(request))
    b, _, _ = ifc.build_ifc(P.parse_ifc_request(request))
    fa, fb = load(a), load(b)
    pipe_ids = {m["id"] for m in members if m["kind"] == "pipe"}  # 配管は区間ごとの要素で、部材の鍵の要素を作らない
    expect = {ifcopenshell.guid.compress(uuid.UUID(v).hex) for k, v in request["guids"].items() if k not in pipe_ids}
    roots = {e.GlobalId for e in fa.by_type("IfcRoot")}
    assert expect <= roots
    assert sorted((e.is_a(), e.GlobalId) for e in fa.by_type("IfcRoot")) == \
        sorted((e.is_a(), e.GlobalId) for e in fb.by_type("IfcRoot"))
    wall = fa.by_type("IfcWall")[0]
    assert wall.GlobalId == ifcopenshell.guid.compress(uuid.UUID(members[0]["id"]).hex)
    door_key = next(k for k in request["guids"] if "/fill:" in k)
    broken = copy.deepcopy(request)
    del broken["guids"][door_key]
    with pytest.raises(ifc.GuidMissing):
        ifc.build_ifc(P.parse_ifc_request(broken))


def test_ut_2387_names_and_pset() -> None:
    """UT-2387 IFC の名前とプロパティセット SiteVantage_Member の値。"""
    import ifcopenshell.util.element

    wall = member("wall", "wall", {"start": [0.0, 0.0], "end": [4.0, 0.0], "thickness": 0.12, "bottom": 0.0,
                                   "top": 2.8, "openings": []})
    pipe = member("pipe", "pipe", {"axis": [[0, 1, 2.5], [3, 1, 2.5], [3, 3, 2.5]], "diameters": [0.1, 0.1]},
                  state="edited")
    request = payload([wall, pipe])
    data, _, _ = ifc.build_ifc(P.parse_ifc_request(request))
    f = load(data)
    w = f.by_type("IfcWall")[0]
    assert w.Name == request["names"][wall["id"]] and w.Description is None
    ps = ifcopenshell.util.element.get_psets(w)[ifc.PSET]
    assert (ps["MemberId"], ps["State"], ps["Confidence"], ps["ThicknessSource"]) == (wall["id"], "approved", 0.75,
                                                                                       "measured")
    assert (ps["PlateRecordId"], ps["EquipmentKey"], ps["PoiId"]) == ("", "", "")
    segs = [ifcopenshell.util.element.get_psets(s)[ifc.PSET] for s in f.by_type("IfcPipeSegment")]
    assert sorted((s["MemberId"], s["SegmentIndex"], s["State"]) for s in segs) == [(pipe["id"], 0, "edited"),
                                                                                   (pipe["id"], 1, "edited")]


def test_ut_2388_invalid() -> None:
    """UT-2388 検証で誤りの出た実体を部材の ID へ引き当て、schemaInvalid でバイト列を返さない。"""
    members = full()

    def fake(f: Any) -> list[Any]:
        seg = f.by_type("IfcPipeSegment")[1]
        opening = f.by_type("IfcOpeningElement")[0]
        return [seg, opening, seg.Representation, None, "x"]

    data, invalid, _ = build(members, validate=fake)
    assert data is None and sorted(invalid) == sorted([members[5]["id"], members[0]["id"]])


@pytest.mark.parametrize("case", ["a", "b", "c", "d", "e", "f"])
def test_ut_w1262_branches(case: str) -> None:
    """UT-W1262 ifc.py の空間の構造と要素の分岐(建物の無い階・階 1 つ・開口の種類・区間の数)。"""
    plain = {"start": [0.0, 0.0], "end": [4.0, 0.0], "thickness": 0.15, "bottom": 0.0, "top": 2.8, "openings": []}
    storeys = None
    if case == "a":
        members = [member("w", "wall", plain)]
        storeys = [{"key": "s0", "building": "", "name": "1", "elevation": 0.0}]
    elif case == "b":
        members = [member("w", "wall", plain), member("v", "wall", plain, storey="s1")]
        storeys = [{"key": "s0", "building": "A", "name": "1", "elevation": 0.0},
                   {"key": "s1", "building": "", "name": "1", "elevation": 0.0}]
    elif case == "c":
        members = [member("w", "wall", plain)]
    elif case == "d":
        members = [member("w", "wall", {**plain, "openings": [opening("o", "opening", 1, 0, 1, 1)]})]
    elif case == "e":
        members = [member("p", "pipe", {"axis": [[0, 0, 1], [2, 0, 1]], "diameters": [0.1]})]
    else:
        members = [member("c", "column", {"position": [0, 0], "section": {"shape": "circle", "diameter": 0.3},
                                          "bottom": 0.0, "top": 2.8})]
    data, _, _ = build(members, storeys)
    f = load(data)
    assert _errors(f) == 0
    if case == "a":
        assert len(f.by_type("IfcBuilding")) == 1
    if case == "b":
        assert len(f.by_type("IfcBuilding")) == 2
    if case == "c":
        assert len(f.by_type("IfcOpeningElement")) == 0
    if case == "d":
        assert len(f.by_type("IfcRelFillsElement")) == 0 and len(f.by_type("IfcOpeningElement")) == 1
    if case == "e":
        assert len(f.by_type("IfcPipeSegment")) == 1
    if case == "f":
        assert len(f.by_type("IfcCircleProfileDef")) == 1


def test_ut_2388_validator_reports() -> None:
    """UT-2388 ifcopenshell.validate の誤り(必須の属性の欠け)が実体として返る。"""
    b = ifc._Builder(P.parse_ifc_request(payload(full())))
    storeys = b.structure()
    for m in b.request.members:
        b.element(m, storeys[m.storey_key])
    b.assign_guids()
    solid = b.f.by_type("IfcExtrudedAreaSolid")[0]
    solid.Depth = None
    assert [e.id() for e in ifc._validate(b.f)] == [solid.id()]

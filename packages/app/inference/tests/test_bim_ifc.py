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


# ---- オブジェクト(詳細設計 §20.7.10) ----

CUBE_V = np.array([[x, y, z] for x in (-0.2, 0.2) for y in (-0.3, 0.3) for z in (-0.4, 0.4)], dtype=np.float64)
CUBE_F = np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6],
                   [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])


def obj(name: str, center: list[float], state: str = "approved", storey: str = "s0", touching: list[str] | None = None,
        label: str | None = None, colors: np.ndarray | None = None, faces: np.ndarray = CUBE_F) -> dict[str, Any]:
    import base64

    from sv_inference.bim import objfiles

    c = np.full((len(CUBE_V), 3), 120, np.uint8) if colors is None else colors
    glb = objfiles.write_glb(CUBE_V, c, faces)
    return {"id": uid(name), "name": f"obj-{name}", "state": state, "confidence": 0.625, "points": 1234,
            "touching": touching or [], "labelName": label,
            "external": {"plateRecordId": "P1", "equipmentKey": None, "poiId": None},
            "box": {"center": center, "size": [0.4, 0.6, 0.8], "yaw": 0.0}, "storeyKey": storey,
            "glb": base64.b64encode(glb).decode("ascii")}


def build_objects(members: list[dict[str, Any]], objects: list[dict[str, Any]],
                  storeys: list[dict[str, Any]] | None = None, **kw: Any) -> tuple[Any, ...]:
    return ifc.build_ifc(P.parse_ifc_request({**payload(members, storeys), "objects": objects}), **kw)


def _wall() -> dict[str, Any]:
    return member("wall", "wall", {"start": [1000.0, 2000.0], "end": [1006.0, 2000.0], "thickness": 0.15,
                                   "bottom": 0.0, "top": 2.8, "openings": []})


def test_ut_2772_object_proxy() -> None:
    """UT-2772 IFC のオブジェクトは IfcBuildingElementProxy に IfcTriangulatedFaceSet の Body を付け、外接箱の中心に置く。"""
    data, invalid, counts = build_objects([_wall()], [obj("a", [1001.5, 2001.25, 0.4]), obj("b", [1003.0, 2002.0, 0.4])])
    assert data is not None and invalid == [] and counts["IfcBuildingElementProxy"] == 2
    f = load(data)
    proxies = f.by_type("IfcBuildingElementProxy")
    storey = f.by_type("IfcBuildingStorey")[0]
    assert all(p.PredefinedType == "NOTDEFINED" for p in proxies)
    a = next(p for p in proxies if p.Name == "obj-a")
    placement = a.ObjectPlacement
    assert placement.PlacementRelTo == storey.ObjectPlacement
    loc = placement.RelativePlacement
    assert list(loc.Location.Coordinates) == pytest.approx([1001.5, 2001.25, 0.4])
    assert loc.Axis is None or list(loc.Axis.DirectionRatios) == pytest.approx([0, 0, 1])
    assert loc.RefDirection is None or list(loc.RefDirection.DirectionRatios) == pytest.approx([1, 0, 0])
    (rep,) = a.Representation.Representations
    assert (rep.RepresentationIdentifier, rep.RepresentationType) == ("Body", "Tessellation")
    (faceset,) = rep.Items
    assert faceset.is_a("IfcTriangulatedFaceSet")
    assert np.allclose(np.array(faceset.Coordinates.CoordList), CUBE_V)
    assert np.array(faceset.CoordIndex).tolist() == (CUBE_F + 1).tolist()
    assert _errors(f) == 0


def test_ut_2773_closed() -> None:
    """UT-2773 Closed はどの辺もちょうど 2 つの面に属するときだけ真。"""
    assert ifc.closed(CUBE_F)  # a
    assert not ifc.closed(CUBE_F[1:])  # b
    fan = np.array([[0, 1, 2], [0, 1, 3], [0, 1, 4]])  # c 1 辺を 3 つの面が共有
    assert not ifc.closed(np.vstack([CUBE_F, fan + 8]))
    flipped = CUBE_F.copy()
    flipped[0] = flipped[0][::-1]
    assert ifc.closed(flipped)  # d
    assert not ifc.closed(np.zeros((0, 3), int))
    data, _, _ = build_objects([], [obj("open", [1.0, 1.0, 1.0], faces=CUBE_F[1:])])
    assert load(data).by_type("IfcTriangulatedFaceSet")[0].Closed is False


def test_ut_2774_colours() -> None:
    """UT-2774 面の色は 3 頂点の色の平均を各色 16 段に丸め、IfcColourRgbList と 1 からの ColourIndex で付ける。"""
    colors = np.zeros((9, 3), np.uint8)
    colors[0:3] = [255, 0, 0]  # a
    colors[5] = [48, 48, 48]  # b (0,0,0)・(0,0,0)・(48,48,48)
    colors[6:9] = [255, 0, 0]  # c
    faces = np.array([[0, 1, 2], [3, 4, 5], [6, 7, 8]])
    table, index = ifc.face_colours(colors, faces)
    level = round(16 / 255 * 15) / 15  # 16 段(0〜15)の式
    assert table == [(1.0, 0.0, 0.0), (level, level, level)] and index == [1, 2, 1]
    data, _, _ = build_objects([], [obj("c", [1.0, 1.0, 1.0], colors=np.tile([255, 0, 0], (8, 1)).astype(np.uint8))])
    f = load(data)
    (cmap,) = f.by_type("IfcIndexedColourMap")
    assert list(cmap.ColourIndex) == [1] * 12 and [list(c) for c in cmap.Colours.ColourList] == [[1.0, 0.0, 0.0]]
    assert cmap.MappedTo == f.by_type("IfcTriangulatedFaceSet")[0]


def test_ut_2775_names_psets_guids() -> None:
    """UT-2775 オブジェクトの名前・SiteVantage_Member の値・GlobalId、関係とプロパティセットの GlobalId が 2 回で同じ。"""
    import ifcopenshell.guid
    import ifcopenshell.util.element

    objects = [obj("x", [1.0, 1.0, 1.0], touching=[uid("t1"), uid("t2")], label="cabinet"),
               obj("y", [2.0, 1.0, 1.0], state="edited")]
    first, _, _ = build_objects([_wall()], objects)
    second, _, _ = build_objects([_wall()], objects)
    f1, f2 = load(first), load(second)
    x = next(p for p in f1.by_type("IfcBuildingElementProxy") if p.Name == "obj-x")
    y = next(p for p in f1.by_type("IfcBuildingElementProxy") if p.Name == "obj-y")
    px = ifcopenshell.util.element.get_psets(x)[ifc.PSET]
    assert {k: v for k, v in px.items() if k != "id"} == {
        "MemberId": uid("x"), "State": "approved", "Confidence": 0.625, "PointCount": 1234,
        "TouchingMembers": f"{uid('t1')},{uid('t2')}", "LabelName": "cabinet", "PlateRecordId": "P1",
        "EquipmentKey": "", "PoiId": ""}
    py = ifcopenshell.util.element.get_psets(y)[ifc.PSET]
    assert py["TouchingMembers"] == "" and py["LabelName"] == "" and py["State"] == "edited"
    assert x.GlobalId == ifcopenshell.guid.compress(uuid.UUID(uid("x")).hex)
    assert sorted(e.GlobalId for e in f1.by_type("IfcRoot")) == sorted(e.GlobalId for e in f2.by_type("IfcRoot"))


def test_ut_2776_object_invalid() -> None:
    """UT-2776 検証で誤りの出たオブジェクトの実体をその ID へ引き当て、schemaInvalid でバイト列を返さない。"""
    def fake(f: Any) -> list[Any]:
        return [f.by_type("IfcTriangulatedFaceSet")[0], f.by_type("IfcWall")[0]]

    data, invalid, _ = build_objects([_wall()], [obj("v", [1.0, 1.0, 1.0]), obj("w", [3.0, 1.0, 1.0])],
                                     validate=fake)
    assert data is None and sorted(invalid) == sorted([uid("v"), uid("wall")])


def test_ut_w1462_object_branches() -> None:
    """UT-W1462 ifc.py のオブジェクトの分岐(部材なし・オブジェクトだけ・階 2 つへの振り分け)。"""
    data, invalid, counts = build_objects([], [obj("only", [1.0, 1.0, 1.0])])  # a
    assert data is not None and counts["IfcBuildingElementProxy"] == 1 and _errors(load(data)) == 0
    plain = ifc.build_ifc(P.parse_ifc_request(payload([_wall()])))  # b objects のキーが無い要求
    empty = build_objects([_wall()], [])
    assert plain[2] == empty[2] and plain[2]["IfcBuildingElementProxy"] == 0
    a, b = load(plain[0]), load(empty[0])
    assert sorted((e.is_a(), e.GlobalId) for e in a.by_type("IfcRoot")) == \
        sorted((e.is_a(), e.GlobalId) for e in b.by_type("IfcRoot"))
    data, _, _ = build_objects([], [obj("s0", [1.0, 1.0, 1.0]), obj("s1", [1.0, 1.0, 4.0], storey="s1")])  # c
    f = load(data)
    import ifcopenshell.util.element

    where = {p.Name: ifcopenshell.util.element.get_container(p).Name for p in f.by_type("IfcBuildingElementProxy")}
    assert where == {"obj-s0": "1F", "obj-s1": "2F"}

"""IFC4 の組み立てと検証(詳細設計 §18.7.9、機能設計 §17.7.1・§17.7.2)。

`build_ifc(request) -> (bytes | None, invalid_member_ids, counts)`。空間の構造・要素・関係・プロパティセットは
IfcOpenShell の `api`(root・aggregate・spatial・unit・context・geometry・feature・pset)で組み、形の実体
(押し出しの断面と立体・配置)は `file.create_entity` で作る(STEP の文を直接書かない)。

- 単位はメートルとラジアン、表現の文脈は `Model/Body/MODEL_VIEW` と `Model/Axis/GRAPH_VIEW`。
- 置き方: 階の配置は z = Elevation だけを持ち、要素の `ObjectPlacement` は階の配置からの相対(座標はサイト座標のまま)。
- GlobalId: 要求の `guids`(キーは §18.7.9)の UUID を `ifcopenshell.guid.compress` で 22 文字にする。鍵が無ければ
  `GuidMissing`(口は 400)。関係とプロパティセットは親の UUID からの UUIDv5(§18.2.5)で、組んだ後に置き換える。
- 検証: `ifcopenshell.validate` の誤りの実体を属する部材の ID へ引き当てる。1 件でもあれば bytes は None。
- 取り消しの確かめ `check` を部材ごとに呼ぶ。
- オブジェクト(詳細設計 §20.7.10): `IfcBuildingElementProxy`(NOTDEFINED)を外接箱の中心に回さずに置き、形は
  `IfcCartesianPointList3D`(置き場所からの相対)と `IfcTriangulatedFaceSet`(添字は 1 から。どの辺もちょうど 2 つの
  面に属するときだけ Closed)を `Body`・`Tessellation` の表現にする。面の色は 3 頂点の色の平均を各色 16 段に丸めて
  `IfcColourRgbList` と `IfcIndexedColourMap` で付ける。GlobalId は要求の guids にオブジェクトの ID の鍵があればその
  UUID、無ければオブジェクトの ID。
"""

from __future__ import annotations

import math
import uuid
from typing import Any, Callable

import numpy as np

from . import objfiles
from .params import (CircleSection, Column, ExportMember, ExportObject, IfcRequest, ParamsError, Pipe, RectSection,
                     Slab, Wall)
from .shapes import segment_basis

PSET = "SiteVantage_Member"
OPENING_MARGIN = 0.02
FILL_DEPTH = 0.05
COUNT_TYPES = ("IfcWall", "IfcSlab", "IfcCovering", "IfcColumn", "IfcPipeSegment", "IfcOpeningElement", "IfcDoor",
               "IfcWindow", "IfcBuildingElementProxy")
COLOUR_STEPS = 16  # 面の色の段(各色)


def closed(faces: np.ndarray) -> bool:
    """どの辺(向きを問わない)もちょうど 2 つの面に属するか。"""
    f = np.asarray(faces, dtype=np.int64).reshape(-1, 3)
    if not len(f):
        return False
    edges = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1)
    _, counts = np.unique(edges, axis=0, return_counts=True)
    return bool((counts == 2).all())


def face_colours(colors: np.ndarray, faces: np.ndarray) -> tuple[list[tuple[float, float, float]], list[int]]:
    """面ごとの色(3 頂点の平均を各色 16 段に丸めた 0〜1)の重ならない列と、面ごとの番号(1 から、出てきた順)。"""
    mean = np.asarray(colors, dtype=np.float64)[np.asarray(faces, dtype=np.int64)].mean(axis=1) / 255.0
    steps = np.round(mean * (COLOUR_STEPS - 1)) / (COLOUR_STEPS - 1)
    table: dict[tuple[float, float, float], int] = {}
    index: list[int] = []
    for row in steps:
        key = (float(row[0]), float(row[1]), float(row[2]))
        if key not in table:
            table[key] = len(table) + 1
        index.append(table[key])
    return list(table), index


class GuidMissing(ParamsError):
    """要求の guids に要素の鍵が無い(400)。"""


def _validate(f: Any) -> list[Any]:
    """検証の誤りの実体の列(試験が差し替える)。"""
    import ifcopenshell.validate

    logger = ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(f, logger)
    return [s.get("instance") for s in logger.statements if s.get("level") in ("error", "ERROR")]


class _Builder:
    def __init__(self, request: IfcRequest) -> None:
        import ifcopenshell
        import ifcopenshell.api.context
        import ifcopenshell.api.project
        import ifcopenshell.api.root
        import ifcopenshell.api.unit

        self.api = __import__("ifcopenshell.api", fromlist=["api"])
        self.request = request
        self.f = ifcopenshell.api.project.create_file(version="IFC4")
        self.uuids: dict[int, uuid.UUID] = {}
        self.member_of: list[tuple[int, int, str]] = []
        f = self.f
        self.project = self._root("IfcProject", "project", name="SiteVantage")
        length = ifcopenshell.api.unit.add_si_unit(f, unit_type="LENGTHUNIT")
        angle = ifcopenshell.api.unit.add_si_unit(f, unit_type="PLANEANGLEUNIT")
        ifcopenshell.api.unit.assign_unit(f, units=[length, angle])
        model = ifcopenshell.api.context.add_context(f, context_type="Model")
        self.body = ifcopenshell.api.context.add_context(f, context_type="Model", context_identifier="Body",
                                                         target_view="MODEL_VIEW", parent=model)
        self.axis = ifcopenshell.api.context.add_context(f, context_type="Model", context_identifier="Axis",
                                                         target_view="GRAPH_VIEW", parent=model)

    # ---- 共通 ----

    def guid(self, key: str, fallback: str | None = None) -> uuid.UUID:
        value = self.request.guids.get(key, fallback)
        if value is None:
            raise GuidMissing("guid")
        return uuid.UUID(value)

    def _root(self, ifc_class: str, key: str, name: str | None = None, predefined: str | None = None,
              fallback: str | None = None) -> Any:
        import ifcopenshell.api.root

        entity = ifcopenshell.api.root.create_entity(self.f, ifc_class=ifc_class, predefined_type=predefined,
                                                     name=name)
        self.uuids[entity.id()] = self.guid(key, fallback)
        return entity

    def place(self, product: Any, matrix: np.ndarray) -> None:
        import ifcopenshell.api.geometry

        ifcopenshell.api.geometry.edit_object_placement(self.f, product=product, matrix=matrix, is_si=True)

    def p3(self, loc: tuple[float, ...], axis: tuple[float, ...] | None = None,
           ref: tuple[float, ...] | None = None) -> Any:
        f = self.f
        return f.create_entity("IfcAxis2Placement3D", f.create_entity("IfcCartesianPoint", [float(x) for x in loc]),
                               None if axis is None else f.create_entity("IfcDirection", [float(x) for x in axis]),
                               None if ref is None else f.create_entity("IfcDirection", [float(x) for x in ref]))

    def p2(self, x: float, y: float) -> Any:
        return self.f.create_entity("IfcAxis2Placement2D", self.f.create_entity("IfcCartesianPoint", [x, y]))

    def solid(self, profile: Any, position: Any, direction: tuple[float, float, float], depth: float) -> Any:
        return self.f.create_entity("IfcExtrudedAreaSolid", profile, position,
                                    self.f.create_entity("IfcDirection", list(direction)), float(depth))

    def body_rep(self, product: Any, items: list[Any]) -> None:
        import ifcopenshell.api.geometry

        rep = self.f.create_entity("IfcShapeRepresentation", self.body, "Body", "SweptSolid", items)
        ifcopenshell.api.geometry.assign_representation(self.f, product=product, representation=rep)

    def rect(self, x: float, y: float, w: float, h: float) -> Any:
        return self.f.create_entity("IfcRectangleProfileDef", "AREA", None, self.p2(x, y), float(w), float(h))

    def pset(self, product: Any, values: dict[str, Any]) -> None:
        import ifcopenshell.api.pset

        ps = ifcopenshell.api.pset.add_pset(self.f, product=product, name=PSET)
        ifcopenshell.api.pset.edit_pset(self.f, pset=ps, properties=values)

    # ---- 空間の構造 ----

    def structure(self) -> dict[str, Any]:
        import ifcopenshell.api.aggregate

        f = self.f
        site = self._root("IfcSite", "site", name=self.request.site_name)
        ifcopenshell.api.aggregate.assign_object(f, products=[site], relating_object=self.project)
        self.place(site, np.eye(4))
        buildings: dict[str, Any] = {}
        for s in self.request.storeys:
            if s.building not in buildings:
                b = self._root("IfcBuilding", f"building:{s.building}", name=s.building or None)
                buildings[s.building] = b
                self.place(b, np.eye(4))
        ifcopenshell.api.aggregate.assign_object(f, products=list(buildings.values()), relating_object=site)
        storeys: dict[str, Any] = {}
        for s in self.request.storeys:
            st = self._root("IfcBuildingStorey", f"storey:{s.key}", name=s.name)
            st.Elevation = float(s.elevation)
            storeys[s.key] = st
        for name, b in buildings.items():
            mine = [storeys[s.key] for s in self.request.storeys if s.building == name]
            ifcopenshell.api.aggregate.assign_object(f, products=mine, relating_object=b)
        for s in self.request.storeys:
            m = np.eye(4)
            m[2, 3] = s.elevation
            self.place(storeys[s.key], m)
        return storeys

    # ---- 要素 ----

    def element(self, m: ExportMember, storey: Any) -> list[Any]:
        import ifcopenshell.api.spatial

        name = self.request.names[m.id]
        props = {"MemberId": m.id, "State": m.state, "Confidence": float(m.confidence),
                 "ThicknessSource": "default" if m.default_thickness else "measured",
                 "PlateRecordId": m.external.get("plateRecordId") or "",
                 "EquipmentKey": m.external.get("equipmentKey") or "", "PoiId": m.external.get("poiId") or ""}
        made: list[Any] = []
        p = m.params
        if isinstance(p, Pipe):
            axis = np.asarray(p.axis, dtype=np.float64)
            for k in range(len(axis) - 1):
                seg = self._root("IfcPipeSegment", f"{m.id}/segment:{k}", name=name, predefined="RIGIDSEGMENT")
                ifcopenshell.api.spatial.assign_container(self.f, products=[seg], relating_structure=storey)
                d = axis[k + 1] - axis[k]
                length = float(np.linalg.norm(d))
                d /= length
                e1, e2 = segment_basis(d)
                mat = np.eye(4)
                mat[:3, 0], mat[:3, 1], mat[:3, 2], mat[:3, 3] = e1, e2, d, axis[k]
                self.place(seg, mat)
                profile = self.f.create_entity("IfcCircleProfileDef", "AREA", None, self.p2(0.0, 0.0),
                                               float(p.diameters[k] / 2))
                self.body_rep(seg, [self.solid(profile, self.p3((0, 0, 0)), (0, 0, 1), length)])
                self.pset(seg, {**props, "SegmentIndex": k})
                made.append(seg)
            return made
        if isinstance(p, Wall):
            el = self._root("IfcWall", m.id, name=name, predefined="STANDARD")
            ifcopenshell.api.spatial.assign_container(self.f, products=[el], relating_structure=storey)
            mat = self._wall_matrix(p)
            self.place(el, mat)
            length = p.length
            self.body_rep(el, [self.solid(self.rect(length / 2, 0.0, length, p.thickness), self.p3((0, 0, 0)),
                                          (0, 0, 1), p.top - p.bottom)])
            import ifcopenshell.api.geometry

            line = self.f.create_entity("IfcPolyline", [self.f.create_entity("IfcCartesianPoint", [0.0, 0.0]),
                                                        self.f.create_entity("IfcCartesianPoint", [length, 0.0])])
            axis_rep = self.f.create_entity("IfcShapeRepresentation", self.axis, "Axis", "Curve2D", [line])
            ifcopenshell.api.geometry.assign_representation(self.f, product=el, representation=axis_rep)
            self.pset(el, props)
            made.append(el)
            made += self._openings(m, p, el, storey, mat)
            return made
        if isinstance(p, Slab):
            floor = m.kind == "floor"
            el = self._root("IfcSlab" if floor else "IfcCovering", m.id, name=name,
                            predefined="FLOOR" if floor else "CEILING")
            ifcopenshell.api.spatial.assign_container(self.f, products=[el], relating_structure=storey)
            mat = np.eye(4)
            mat[2, 3] = p.height
            self.place(el, mat)
            pts = [self.f.create_entity("IfcCartesianPoint", [float(x), float(y)]) for x, y in p.outline]
            poly = self.f.create_entity("IfcPolyline", pts + [pts[0]])
            profile = self.f.create_entity("IfcArbitraryClosedProfileDef", "AREA", None, poly)
            self.body_rep(el, [self.solid(profile, self.p3((0, 0, 0)), (0, 0, -1.0 if floor else 1.0), p.thickness)])
            self.pset(el, props)
            return [el]
        assert isinstance(p, Column)
        el = self._root("IfcColumn", m.id, name=name, predefined="COLUMN")
        ifcopenshell.api.spatial.assign_container(self.f, products=[el], relating_structure=storey)
        angle = p.section.angle if isinstance(p.section, RectSection) else 0.0
        mat = np.eye(4)
        mat[:2, :2] = [[math.cos(angle), -math.sin(angle)], [math.sin(angle), math.cos(angle)]]
        mat[:3, 3] = [p.position[0], p.position[1], p.bottom]
        self.place(el, mat)
        if isinstance(p.section, CircleSection):
            profile = self.f.create_entity("IfcCircleProfileDef", "AREA", None, self.p2(0.0, 0.0),
                                           float(p.section.diameter / 2))
        else:
            profile = self.rect(0.0, 0.0, p.section.width, p.section.depth)
        self.body_rep(el, [self.solid(profile, self.p3((0, 0, 0)), (0, 0, 1), p.top - p.bottom)])
        self.pset(el, props)
        return [el]

    def object_element(self, o: ExportObject, storey: Any) -> list[Any]:
        """オブジェクトの IfcBuildingElementProxy(§20.7.10)。"""
        import ifcopenshell.api.geometry
        import ifcopenshell.api.spatial

        vertices, colors, faces = objfiles.read_glb(o.glb)
        el = self._root("IfcBuildingElementProxy", o.id, name=o.name, predefined="NOTDEFINED", fallback=o.id)
        ifcopenshell.api.spatial.assign_container(self.f, products=[el], relating_structure=storey)
        mat = np.eye(4)
        mat[:3, 3] = o.box.center
        self.place(el, mat)
        f = self.f
        coords = f.create_entity("IfcCartesianPointList3D", [[float(x) for x in v] for v in vertices])
        faceset = f.create_entity("IfcTriangulatedFaceSet", coords, None, closed(faces),
                                  [[int(i) + 1 for i in tri] for tri in faces], None)
        table, index = face_colours(colors, faces)
        rgb = f.create_entity("IfcColourRgbList", [list(c) for c in table])
        f.create_entity("IfcIndexedColourMap", faceset, None, rgb, index)
        rep = f.create_entity("IfcShapeRepresentation", self.body, "Body", "Tessellation", [faceset])
        ifcopenshell.api.geometry.assign_representation(f, product=el, representation=rep)
        self.pset(el, {"MemberId": o.id, "State": o.state, "Confidence": float(o.confidence), "PointCount": o.points,
                       "TouchingMembers": ",".join(o.touching), "LabelName": o.label_name or "",
                       "PlateRecordId": o.external.get("plateRecordId") or "",
                       "EquipmentKey": o.external.get("equipmentKey") or "", "PoiId": o.external.get("poiId") or ""})
        return [el]

    @staticmethod
    def _wall_matrix(p: Wall) -> np.ndarray:
        d = (np.array(p.end) - np.array(p.start)) / p.length
        mat = np.eye(4)
        mat[:2, :2] = [[d[0], -d[1]], [d[1], d[0]]]
        mat[:3, 3] = [p.start[0], p.start[1], p.bottom]
        return mat

    def _openings(self, m: ExportMember, p: Wall, wall: Any, storey: Any, mat: np.ndarray) -> list[Any]:
        import ifcopenshell.api.feature
        import ifcopenshell.api.spatial

        made = []
        for o in p.openings:
            opening = self._root("IfcOpeningElement", f"{m.id}/opening:{o.id}", predefined="OPENING")
            self.place(opening, mat)
            depth = p.thickness + OPENING_MARGIN
            position = self.p3((o.u + o.width / 2, -depth / 2, o.v + o.height / 2), (0, 1, 0), (1, 0, 0))
            self.body_rep(opening, [self.solid(self.rect(0.0, 0.0, o.width, o.height), position, (0, 0, 1), depth)])
            ifcopenshell.api.feature.add_feature(self.f, feature=opening, element=wall)
            made.append(opening)
            if o.kind not in ("door", "window"):
                continue
            ifc_class = "IfcDoor" if o.kind == "door" else "IfcWindow"
            fill = self._root(ifc_class, f"{m.id}/fill:{o.id}", predefined=o.kind.upper())
            fill.OverallWidth = float(o.width)
            fill.OverallHeight = float(o.height)
            ifcopenshell.api.spatial.assign_container(self.f, products=[fill], relating_structure=storey)
            self.place(fill, mat)
            plate = self.p3((o.u + o.width / 2, -FILL_DEPTH / 2, o.v + o.height / 2), (0, 1, 0), (1, 0, 0))
            self.body_rep(fill, [self.solid(self.rect(0.0, 0.0, o.width, o.height), plate, (0, 0, 1), FILL_DEPTH)])
            ifcopenshell.api.feature.add_filling(self.f, opening=opening, element=fill)
            made.append(fill)
        return made

    # ---- GlobalId ----

    def assign_guids(self) -> None:
        import ifcopenshell.guid

        def key(e: Any) -> uuid.UUID:
            return self.uuids[e.id()]

        for e in self.f.by_type("IfcRoot"):
            if e.id() in self.uuids:
                continue
            t = e.is_a()
            if t == "IfcRelAggregates":
                u = uuid.uuid5(key(e.RelatingObject), "rel:IfcRelAggregates")
            elif t == "IfcRelContainedInSpatialStructure":
                u = uuid.uuid5(key(e.RelatingStructure), "rel:IfcRelContainedInSpatialStructure")
            elif t == "IfcRelVoidsElement":
                u = uuid.uuid5(key(e.RelatedOpeningElement), "rel:IfcRelVoidsElement")
            elif t == "IfcRelFillsElement":
                u = uuid.uuid5(key(e.RelatedBuildingElement), "rel:IfcRelFillsElement")
            elif t == "IfcRelDefinesByProperties":
                u = uuid.uuid5(key(e.RelatedObjects[0]), f"rel:IfcRelDefinesByProperties:{e.RelatingPropertyDefinition.Name}")
            elif t == "IfcPropertySet":
                owner = e.DefinesOccurrence[0].RelatedObjects[0]
                u = uuid.uuid5(key(owner), f"pset:{e.Name}")
            else:  # pragma: no cover — api が他の IfcRoot を作ることは無い
                raise RuntimeError("unexpected root")
            self.uuids[e.id()] = u
        for e in self.f.by_type("IfcRoot"):
            e.GlobalId = ifcopenshell.guid.compress(self.uuids[e.id()].hex)


def build_ifc(request: IfcRequest, check: Callable[[], None] = lambda: None,
              validate: Callable[[Any], list[Any]] | None = None) -> tuple[bytes | None, list[str], dict[str, int]]:
    b = _Builder(request)
    storeys = b.structure()
    ranges: list[tuple[int, int, str]] = []
    for m in request.members:
        check()
        start = _max_id(b.f)
        assert m.storey_key is not None
        b.element(m, storeys[m.storey_key])
        ranges.append((start, _max_id(b.f), m.id))
    for o in request.objects:
        check()
        start = _max_id(b.f)
        assert o.storey_key is not None
        b.object_element(o, storeys[o.storey_key])
        ranges.append((start, _max_id(b.f), o.id))
    check()
    b.assign_guids()
    errors = (validate or _validate)(b.f)
    invalid: list[str] = []
    for inst in errors:
        if inst is None:
            continue
        try:
            eid = inst.id() if hasattr(inst, "id") else int(inst)
        except (TypeError, ValueError):
            continue
        for lo, hi, mid in ranges:
            if lo < eid <= hi and mid not in invalid:
                invalid.append(mid)
    counts = {t: len(b.f.by_type(t)) for t in COUNT_TYPES}
    if errors:
        return None, invalid, counts
    return b.f.to_string().encode("utf-8"), [], counts


def _max_id(f: Any) -> int:
    return int(f.get_max_id())

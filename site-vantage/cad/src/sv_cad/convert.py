"""STEP・IGES・BREP を読み、面を割って GLB を書く(詳細設計 §67.7)。

OCP の import はこの module の中に閉じる。呼び手(__main__)は import の失敗を
環境の壊れ(kind env)として扱う。
"""

from __future__ import annotations

import os
from dataclasses import dataclass

from OCP.BRep import BRep_Builder, BRep_Tool
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRepTools import BRepTools
from OCP.IFSelect import IFSelect_RetDone
from OCP.IGESCAFControl import IGESCAFControl_Reader
from OCP.Message import Message, Message_Gravity, Message_ProgressRange
from OCP.RWGltf import RWGltf_CafWriter
from OCP.RWMesh import RWMesh_CoordinateSystem, RWMesh_NameFormat
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_AsciiString, TCollection_ExtendedString
from OCP.OCP.collections import IndexedDataMap_TCollection_AsciiString_TCollection_AsciiString, Sequence_TDF_Label

from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS, TopoDS_Shape
from OCP.UnitsMethods import UnitsMethods_LengthUnit
from OCP.XCAFApp import XCAFApp_Application
from OCP.XCAFDoc import XCAFDoc_DocumentTool

FORMATS = ("step", "iges", "brep")

class ConvertError(Exception):
    """変換の失敗。kind は read・empty・mesh・write のどれか(詳細設計 §67.5.1 の写しの元)。"""

    def __init__(self, kind: str) -> None:
        super().__init__(kind)
        self.kind = kind

@dataclass
class ConvertResult:
    meshes: int
    triangles: int

def quiet() -> None:
    """OCCT の既定の通知(読み書きの統計)を標準出力に出さない。標準出力は 1 行の JSON の結果に使うため。"""
    printers = Message.DefaultMessenger_s().Printers()
    for printer in printers:
        printer.SetTraceLevel(Message_Gravity.Message_Fail)


def new_document() -> TDocStd_Document:
    """長さの単位をメートルに置いた XCAF の文書を作る。"""
    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    app.InitDocument(doc)
    XCAFDoc_DocumentTool.SetLengthUnit_s(doc, 1.0, UnitsMethods_LengthUnit.UnitsMethods_LengthUnit_Meter)
    return doc

def read_document(path: str, fmt: str) -> TDocStd_Document:
    """入力を XCAF の文書へ読む。STEP・IGES は文書の単位(m)へ換算され、BREP は値のまま。"""
    if not os.path.isfile(path):
        raise ConvertError("read")
    doc = new_document()
    if fmt == "brep":
        shape = TopoDS_Shape()
        ok = BRepTools.Read_s(shape, path, BRep_Builder())
        if not ok:
            raise ConvertError("read")
        if shape.IsNull():
            raise ConvertError("empty")
        XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()).AddShape(shape)
        return doc
    reader = STEPCAFControl_Reader() if fmt == "step" else IGESCAFControl_Reader()
    reader.SetColorMode(True)
    reader.SetNameMode(True)
    if reader.ReadFile(path) != IFSelect_RetDone:
        raise ConvertError("read")
    if not reader.Transfer(doc):
        raise ConvertError("read")
    return doc

def free_shapes(doc: TDocStd_Document) -> list[TopoDS_Shape]:
    tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    labels = Sequence_TDF_Label()
    tool.GetFreeShapes(labels)
    shapes = []
    for i in range(1, labels.Length() + 1):
        shape = tool.GetShape_s(labels.Value(i))
        if not shape.IsNull():
            shapes.append(shape)
    return shapes

def count_triangles(shape: TopoDS_Shape) -> int:
    total = 0
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    while explorer.More():
        tri = BRep_Tool.Triangulation_s(TopoDS.Face(explorer.Current()), TopLoc_Location())
        if tri is not None:
            total += tri.NbTriangles()
        explorer.Next()
    return total

def mesh_document(doc: TDocStd_Document, linear: float, angular: float) -> int:
    """文書の自由な形ごとに面を割る(線は絶対値・並列あり)。三角形の総数を返す。"""
    shapes = free_shapes(doc)
    if not shapes:
        raise ConvertError("empty")
    triangles = 0
    for shape in shapes:
        mesher = BRepMesh_IncrementalMesh(shape, linear, False, angular, True)
        if not mesher.IsDone():
            raise ConvertError("mesh")
        triangles += count_triangles(shape)
    if triangles == 0:
        raise ConvertError("empty")
    return triangles

def write_glb(doc: TDocStd_Document, out: str) -> None:
    """GLB を書く。座標の変換器の入力を出力と同じ系にして軸を替えず(Z 上のまま)、入力の単位を m にする。"""
    writer = RWGltf_CafWriter(TCollection_AsciiString(out), True)
    converter = writer.ChangeCoordinateSystemConverter()
    converter.SetInputLengthUnit(1.0)
    converter.SetInputCoordinateSystem(RWMesh_CoordinateSystem.RWMesh_CoordinateSystem_glTF)
    converter.SetOutputCoordinateSystem(RWMesh_CoordinateSystem.RWMesh_CoordinateSystem_glTF)
    # ノードとメッシュの名前を製品名にする(製品名が空のノードだけインスタンスの名前)。既定ではインスタンスの自動名 =>[0:1:1:2] が
    # ノードの名前になり、製品名を使う occt-import-js と部品の木の節名が分かれる(詳細設計 §67.7)。
    writer.SetNodeNameFormat(RWMesh_NameFormat.RWMesh_NameFormat_ProductOrInstance)
    writer.SetMeshNameFormat(RWMesh_NameFormat.RWMesh_NameFormat_Product)
    writer.SetParallel(True)
    if not writer.Perform(doc, IndexedDataMap_TCollection_AsciiString_TCollection_AsciiString(), Message_ProgressRange()):
        raise ConvertError("write")

def remove_quietly(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass

def convert(src: str, out: str, fmt: str, linear: float, angular: float) -> ConvertResult:
    """読み → 面の割り → GLB の書き出し。失敗したときは出力を残さない。"""
    quiet()
    try:
        doc = read_document(src, fmt)
        meshes = len(free_shapes(doc))
        triangles = mesh_document(doc, linear, angular)
        write_glb(doc, out)
        if not os.path.isfile(out):
            raise ConvertError("write")
        return ConvertResult(meshes=meshes, triangles=triangles)
    except BaseException:
        remove_quietly(out)
        raise

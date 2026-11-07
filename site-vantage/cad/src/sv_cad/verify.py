"""導入の確かめ(詳細設計 §67.4.1)。OCP で箱を作り、convert と同じ処理で work/verify/ に GLB を書く。"""

from __future__ import annotations

import importlib.metadata
import os
import platform

from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.XCAFDoc import XCAFDoc_DocumentTool

from sv_cad import convert as conv

OCP_DISTRIBUTIONS = ("cadquery-ocp-novtk", "cadquery-ocp")


def ocp_version() -> str:
    for name in OCP_DISTRIBUTIONS:
        try:
            return importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            continue
    return "unknown"


def verify(cwd: str | None = None) -> dict:
    """箱の STEP を書いて変換し、三角形ができれば Python と OCP の版を返す。外れは例外。"""
    work = os.path.join(cwd or os.getcwd(), "work", "verify")
    os.makedirs(work, exist_ok=True)
    src = os.path.join(work, "verify.step")
    out = os.path.join(work, "verify.glb")
    conv.quiet()
    doc = conv.new_document()
    XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()).AddShape(BRepPrimAPI_MakeBox(0.1, 0.2, 0.3).Shape())
    writer = STEPCAFControl_Writer()
    writer.Transfer(doc, STEPControl_AsIs)
    writer.Write(src)
    result = conv.convert(src, out, "step", 0.01, 1.0)
    if result.triangles <= 0:
        raise conv.ConvertError("empty")
    return {"python": platform.python_version(), "ocp": ocp_version()}

"""sv_cad の変換の単体試験(UT-7167〜UT-7171・UT-W3035。詳細設計 §67.7・§67.1.4)。

入力の STEP・IGES・BREP は試験の中で OCP で作った箱と円柱を書く。出力の GLB は試験の中で読み直して数える。
長さは m・軸は Z が上。cwd は packages/app/cad/(pyproject.toml の pythonpath で src を通す)。
"""

from __future__ import annotations

import json
import os
import struct
import subprocess
import sys

import pytest

from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.BRepTools import BRepTools
from OCP.IGESCAFControl import IGESCAFControl_Writer
from OCP.Interface import Interface_Static
from OCP.Quantity import Quantity_Color, Quantity_TypeOfColor
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.UnitsMethods import UnitsMethods_LengthUnit
from OCP.XCAFDoc import XCAFDoc_ColorType, XCAFDoc_DocumentTool

from sv_cad import convert as conv
from sv_cad.__main__ import main

SRC = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src")


# --- 見本の作り方 ---------------------------------------------------------


def named_doc(shape, name: str | None = None, color=None, unit_m: float = 1.0):
    doc = conv.new_document()
    if unit_m != 1.0:
        XCAFDoc_DocumentTool.SetLengthUnit_s(doc, unit_m, UnitsMethods_LengthUnit.UnitsMethods_LengthUnit_Meter)
    label = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()).AddShape(shape)
    if name:
        TDataStd_Name.Set_s(label, TCollection_ExtendedString(name))
    if color:
        rgb = Quantity_Color(color[0], color[1], color[2], Quantity_TypeOfColor.Quantity_TOC_RGB)
        XCAFDoc_DocumentTool.ColorTool_s(doc.Main()).SetColor(label, rgb, XCAFDoc_ColorType.XCAFDoc_ColorGen)
    return doc


def write_step(doc, path: str, unit: str = "M") -> str:
    Interface_Static.SetCVal_s("write.step.unit", unit)
    writer = STEPCAFControl_Writer()
    writer.SetColorMode(True)
    writer.SetNameMode(True)
    writer.Transfer(doc, STEPControl_AsIs)
    writer.Write(path)
    return path


def write_iges(doc, path: str) -> str:
    Interface_Static.SetCVal_s("write.iges.unit", "M")
    writer = IGESCAFControl_Writer()
    writer.SetColorMode(True)
    writer.SetNameMode(True)
    writer.Transfer(doc)
    writer.Write(path)
    return path


def box_doc():
    return named_doc(BRepPrimAPI_MakeBox(1.0, 2.0, 3.0).Shape(), "Box", (1.0, 0.0, 0.0))


# --- GLB の読み -----------------------------------------------------------


def read_glb(path: str) -> dict:
    data = open(path, "rb").read()
    assert data[:4] == b"glTF"
    length = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20 : 20 + length])


def triangles_of(gltf: dict) -> int:
    total = 0
    for mesh in gltf["meshes"]:
        for prim in mesh["primitives"]:
            if prim.get("mode", 4) == 4:
                total += gltf["accessors"][prim["indices"]]["count"] // 3
    return total


def bounds_of(gltf: dict):
    lo = [float("inf")] * 3
    hi = [float("-inf")] * 3
    for mesh in gltf["meshes"]:
        for prim in mesh["primitives"]:
            acc = gltf["accessors"][prim["attributes"]["POSITION"]]
            lo = [min(a, b) for a, b in zip(lo, acc["min"])]
            hi = [max(a, b) for a, b in zip(hi, acc["max"])]
    return lo, hi


def assert_bounds(gltf: dict, lo, hi, tol: float = 1e-6) -> None:
    got_lo, got_hi = bounds_of(gltf)
    for got, want in zip(got_lo + got_hi, list(lo) + list(hi)):
        assert abs(got - want) <= tol, (got_lo, got_hi)


def run(argv, capsys):
    code = main(argv)
    lines = [line for line in capsys.readouterr().out.splitlines() if line.strip()]
    return code, [json.loads(line) for line in lines]


def convert_args(src, out, fmt, linear="0.01", angular="1.0"):
    return ["convert", "--in", src, "--out", out, "--format", fmt, "--linear-deflection", linear, "--angular-deflection", angular]


# --- UT-7167 --------------------------------------------------------------


def test_ut7167_box_step_has_12_triangles_in_metres_z_up_with_name_and_colour(tmp_path, capsys):
    """UT-7167 箱の STEP は三角形 12 枚で、範囲が箱の寸法(m・Z が上)と一致し、名前と色を保つ"""
    src = write_step(box_doc(), str(tmp_path / "box.step"))
    out = str(tmp_path / "out.glb")
    code, lines = run(convert_args(src, out, "step"), capsys)
    assert code == 0
    assert lines == [{"event": "result", "meshes": 1, "triangles": 12}]
    gltf = read_glb(out)
    assert triangles_of(gltf) == 12
    assert_bounds(gltf, (0, 0, 0), (1, 2, 3))
    names = [n.get("name") for n in gltf["nodes"]] + [m.get("name") for m in gltf["meshes"]]
    assert "Box" in names
    colours = [m["pbrMetallicRoughness"]["baseColorFactor"][:3] for m in gltf["materials"]]
    assert [1.0, 0.0, 0.0] in colours


def test_ut7167_subprocess_prints_one_json_line(tmp_path):
    """UT-7167 子プロセスとして流しても標準出力は result の 1 行(OCCT の通知を出さない)"""
    src = write_step(box_doc(), str(tmp_path / "box.step"))
    out = str(tmp_path / "out.glb")
    env = dict(os.environ, PYTHONPATH=SRC)
    proc = subprocess.run(
        [sys.executable, "-m", "sv_cad", *convert_args(src, out, "step")],
        capture_output=True, text=True, env=env, cwd=str(tmp_path), check=False,
    )
    assert proc.returncode == 0
    lines = [line for line in proc.stdout.splitlines() if line.strip()]
    assert len(lines) == 1
    assert json.loads(lines[0])["event"] == "result"


# --- UT-7168 --------------------------------------------------------------


def test_ut7168_iges_box_in_metres(tmp_path, capsys):
    """UT-7168 a. IGES も変換でき、範囲が m の値"""
    src = write_iges(box_doc(), str(tmp_path / "box.igs"))
    out = str(tmp_path / "out.glb")
    code, _ = run(convert_args(src, out, "iges", "0.005", "0.5"), capsys)
    assert code == 0
    gltf = read_glb(out)
    assert triangles_of(gltf) == 12
    assert_bounds(gltf, (0, 0, 0), (1, 2, 3))


def test_ut7168_brep_keeps_values(tmp_path, capsys):
    """UT-7168 b. BREP は単位を持たないので書いた値のまま"""
    src = str(tmp_path / "box.brep")
    assert BRepTools.Write_s(BRepPrimAPI_MakeBox(10.0, 20.0, 30.0).Shape(), src)
    out = str(tmp_path / "out.glb")
    code, _ = run(convert_args(src, out, "brep", "0.005", "0.5"), capsys)
    assert code == 0
    gltf = read_glb(out)
    assert triangles_of(gltf) == 12
    assert_bounds(gltf, (0, 0, 0), (10, 20, 30))


def test_ut7168_mm_step_comes_out_in_metres(tmp_path, capsys):
    """UT-7168 c. mm の STEP は m で出る"""
    doc = named_doc(BRepPrimAPI_MakeBox(1000.0, 2000.0, 3000.0).Shape(), "Box", unit_m=0.001)
    src = write_step(doc, str(tmp_path / "mm.step"), unit="MM")
    assert "MILLI" in open(src).read()
    out = str(tmp_path / "out.glb")
    code, _ = run(convert_args(src, out, "step"), capsys)
    assert code == 0
    gltf = read_glb(out)
    assert triangles_of(gltf) == 12
    assert_bounds(gltf, (0, 0, 0), (1, 2, 3))


# --- UT-7169 --------------------------------------------------------------


def test_ut7169_linear_deflection_changes_triangle_count(tmp_path, capsys):
    """UT-7169 面の割り方の引数で曲面の三角形の数が変わる(0.001 > 0.01 > 0.1)"""
    doc = named_doc(BRepPrimAPI_MakeCylinder(0.5, 1.0).Shape(), "Cyl")
    src = write_step(doc, str(tmp_path / "cyl.step"))
    counts = {}
    for linear in ("0.01", "0.001", "0.1"):
        out = str(tmp_path / f"out-{linear}.glb")
        code, lines = run(convert_args(src, out, "step", linear, "1.0"), capsys)
        assert code == 0
        counts[linear] = triangles_of(read_glb(out))
        assert lines[0]["triangles"] == counts[linear]
    assert counts["0.001"] > counts["0.01"] > counts["0.1"]


# --- UT-7170 --------------------------------------------------------------


def test_ut7170_missing_input_is_read(tmp_path, capsys):
    """UT-7170 a. --in に無いパスは kind read"""
    out = str(tmp_path / "out.glb")
    code, lines = run(convert_args(str(tmp_path / "none.step"), out, "step"), capsys)
    assert code != 0
    assert lines == [{"event": "error", "kind": "read"}]
    assert not os.path.exists(out)


@pytest.mark.parametrize("fmt", ["step", "iges"])
def test_ut7170_not_a_cad_file_is_read(tmp_path, capsys, fmt):
    """UT-7170 b. 中身が STEP(IGES)でないファイルは kind read"""
    src = tmp_path / "junk.dat"
    src.write_text("this is not a CAD file\n")
    out = str(tmp_path / "out.glb")
    code, lines = run(convert_args(str(src), out, fmt), capsys)
    assert code != 0
    assert lines == [{"event": "error", "kind": "read"}]
    assert not os.path.exists(out)


def test_ut7170_broken_brep_is_read(tmp_path, capsys):
    """UT-7170 b. 中身が BREP でないファイルは kind read"""
    src = tmp_path / "junk.brep"
    src.write_text("garbage\n")
    out = str(tmp_path / "out.glb")
    code, lines = run(convert_args(str(src), out, "brep"), capsys)
    assert code != 0
    assert lines == [{"event": "error", "kind": "read"}]


def test_ut7170_step_without_shapes_is_empty(tmp_path, capsys):
    """UT-7170 c. 形の無い STEP は kind empty"""
    src = write_step(conv.new_document(), str(tmp_path / "empty.step"))
    out = str(tmp_path / "out.glb")
    code, lines = run(convert_args(src, out, "step"), capsys)
    assert code != 0
    assert lines[-1]["event"] == "error"
    assert lines[-1]["kind"] in ("empty", "read")
    assert not os.path.exists(out)


def test_ut7170_shape_without_faces_is_empty(tmp_path, capsys):
    """UT-7170 c. 面の無い形(頂点だけ)の BREP は kind empty"""
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
    from OCP.gp import gp_Pnt

    src = str(tmp_path / "vertex.brep")
    assert BRepTools.Write_s(BRepBuilderAPI_MakeVertex(gp_Pnt(0, 0, 0)).Shape(), src)
    out = str(tmp_path / "out.glb")
    code, lines = run(convert_args(src, out, "brep"), capsys)
    assert code != 0
    assert lines == [{"event": "error", "kind": "empty"}]
    assert not os.path.exists(out)


def test_ut7170_unknown_format_is_argument_error(tmp_path, capsys):
    """UT-7170 d. --format obj は引数の誤り"""
    out = str(tmp_path / "out.glb")
    with pytest.raises(SystemExit) as caught:
        main(convert_args(str(tmp_path / "x.obj"), out, "obj"))
    assert caught.value.code != 0
    assert not os.path.exists(out)


@pytest.mark.parametrize("value", ["0", "-1", "nan", "inf", "abc"])
def test_ut7170_non_positive_deflection_is_argument_error(tmp_path, capsys, value):
    """UT-7170 e. --linear-deflection 0・−1(と数でない値)は引数の誤り"""
    out = str(tmp_path / "out.glb")
    with pytest.raises(SystemExit) as caught:
        main(convert_args(str(tmp_path / "x.step"), out, "step", value))
    assert caught.value.code != 0
    assert not os.path.exists(out)


@pytest.mark.parametrize("argv", [["convert"], ["verify"]])
def test_ut7170_ocp_import_failure_is_env(tmp_path, capsys, monkeypatch, argv):
    """UT-7170 f. OCP の import の失敗は kind env の 1 行"""
    for name in [n for n in sys.modules if n == "OCP" or n.startswith("OCP.") or n in ("sv_cad.convert", "sv_cad.verify")]:
        monkeypatch.delitem(sys.modules, name)
    monkeypatch.setitem(sys.modules, "OCP", None)
    import sv_cad

    monkeypatch.delattr(sv_cad, "convert", raising=False)
    monkeypatch.delattr(sv_cad, "verify", raising=False)
    out = str(tmp_path / "out.glb")
    full = convert_args(str(tmp_path / "x.step"), out, "step") if argv == ["convert"] else argv
    code, lines = run(full, capsys)
    assert code != 0
    assert lines == [{"event": "error", "kind": "env"}]
    assert not os.path.exists(out)


def test_ut7170_write_failure_is_write(tmp_path, capsys):
    """UT-7170 書き出せない出力先は kind write で、出力を残さない"""
    src = write_step(box_doc(), str(tmp_path / "box.step"))
    out = str(tmp_path / "no-such-dir" / "out.glb")
    code, lines = run(convert_args(src, out, "step"), capsys)
    assert code != 0
    assert lines == [{"event": "error", "kind": "write"}]
    assert not os.path.exists(out)


def test_ut7170_mesh_failure_is_mesh(tmp_path, capsys, monkeypatch):
    """UT-7170 面の割りに失敗したら kind mesh"""

    class NotDone:
        def __init__(self, *args):
            pass

        def IsDone(self):
            return False

    monkeypatch.setattr(conv, "BRepMesh_IncrementalMesh", NotDone)
    src = write_step(box_doc(), str(tmp_path / "box.step"))
    out = str(tmp_path / "out.glb")
    code, lines = run(convert_args(src, out, "step"), capsys)
    assert code != 0
    assert lines == [{"event": "error", "kind": "mesh"}]


# --- UT-7171 --------------------------------------------------------------


def test_ut7171_verify_prints_python_and_ocp_versions(tmp_path, capsys, monkeypatch):
    """UT-7171 verify は箱を変換して result の行に Python と OCP の版を出す"""
    monkeypatch.chdir(tmp_path)
    code, lines = run(["verify"], capsys)
    assert code == 0
    assert len(lines) == 1
    assert lines[0]["event"] == "result"
    assert lines[0]["python"].startswith("3.12.")
    assert lines[0]["ocp"] not in ("", "unknown")
    glb = tmp_path / "work" / "verify" / "verify.glb"
    assert triangles_of(read_glb(str(glb))) > 0


def test_ut7171_verify_failure_is_error_line(tmp_path, capsys, monkeypatch):
    """UT-7171 verify の中の失敗は error の行で 0 以外"""
    from sv_cad import verify

    def broken(*args):
        raise conv.ConvertError("empty")

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(verify.conv, "convert", broken)
    code, lines = run(["verify"], capsys)
    assert code != 0
    assert lines == [{"event": "error", "kind": "verify"}]


def test_ut7171_ocp_version_falls_back(monkeypatch):
    """UT-W3035 OCP の配布物の名前が見つからなければ unknown"""
    from sv_cad import verify

    def missing(name):
        raise verify.importlib.metadata.PackageNotFoundError(name)

    monkeypatch.setattr(verify.importlib.metadata, "version", missing)
    assert verify.ocp_version() == "unknown"


# --- UT-7185 --------------------------------------------------------------

FIXTURES = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "e2e", "fixtures")


def names_of(gltf: dict) -> list[str]:
    return [n.get("name", "") for n in gltf["nodes"]] + [m.get("name", "") for m in gltf["meshes"]]


def assembly_doc():
    """アセンブリ ASSY の下に製品 BOX_RED(赤)と CYL_BLUE(青)を 1 つずつ置く。"""
    from OCP.gp import gp_Trsf, gp_Vec
    from OCP.TopLoc import TopLoc_Location

    doc = conv.new_document()
    shapes = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    colours = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
    assy = shapes.NewShape()
    TDataStd_Name.Set_s(assy, TCollection_ExtendedString("ASSY"))
    parts = [("BOX_RED", BRepPrimAPI_MakeBox(1.0, 1.0, 1.0).Shape(), (1.0, 0.0, 0.0), 0.0), ("CYL_BLUE", BRepPrimAPI_MakeCylinder(0.5, 1.0).Shape(), (0.0, 0.0, 1.0), 3.0)]
    for name, shape, rgb, x in parts:
        label = shapes.AddShape(shape, False)
        TDataStd_Name.Set_s(label, TCollection_ExtendedString(name))
        colours.SetColor(label, Quantity_Color(rgb[0], rgb[1], rgb[2], Quantity_TypeOfColor.Quantity_TOC_RGB), XCAFDoc_ColorType.XCAFDoc_ColorGen)
        move = gp_Trsf()
        move.SetTranslation(gp_Vec(x, 0.0, 0.0))
        shapes.AddComponent(assy, label, TopLoc_Location(move))
    shapes.UpdateAssemblies()
    return doc


def test_ut7185_cube_fixture_node_and_mesh_names_are_product_names(tmp_path, capsys):
    """UT-7185 見本 cube-1m.step を変換した GLB のノードとメッシュの名前は製品名で、=>[ で始まる自動名が無い"""
    out = str(tmp_path / "out.glb")
    code, _ = run(convert_args(os.path.join(FIXTURES, "cube-1m.step"), out, "step"), capsys)
    assert code == 0
    names = names_of(read_glb(out))
    assert "Cube" in names
    assert not [n for n in names if n.startswith("=>[") or "=>[" in n], names


def test_ut7185_assembly_parts_keep_product_names(tmp_path, capsys):
    """UT-7185 アセンブリの下の BOX_RED・CYL_BLUE はノードとメッシュの名前が製品名で、=>[ を含む名前が無い"""
    src = write_step(assembly_doc(), str(tmp_path / "assy.step"))
    out = str(tmp_path / "out.glb")
    code, _ = run(convert_args(src, out, "step"), capsys)
    assert code == 0
    gltf = read_glb(out)
    names = names_of(gltf)
    assert not [n for n in names if "=>[" in n], names
    mesh_names = [m.get("name", "") for m in gltf["meshes"]]
    assert sorted(mesh_names) == ["BOX_RED", "CYL_BLUE"], mesh_names
    node_names = [n.get("name", "") for n in gltf["nodes"]]
    assert "BOX_RED" in node_names and "CYL_BLUE" in node_names, node_names

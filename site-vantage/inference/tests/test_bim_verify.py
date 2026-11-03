"""verify.py の下位のコマンド verify bim(詳細設計 §18.7.11)。"""

from __future__ import annotations

import io
import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import types

from sv_inference import probe, verify
from sv_inference.bim import fit, ifc, walls
from sv_inference.bim.schema import CONDITION_KEYS


def _run(tmp_path: Path) -> tuple[int, list[dict[str, Any]]]:
    out = io.StringIO()
    code = verify.run(lambda: verify.verify_bim(tmp_path / "work"), out, "verifyBim")
    return code, [json.loads(line) for line in out.getvalue().splitlines()]


def test_ut_2392_verify(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2392 verify.py は壁 2 枚の角と配管 1 本の小さな部屋を当てはめて IFC の検証まで通し、通らなければ verifyFailed。"""
    assert set(verify.BIM_SAMPLE_CONDITIONS) == set(CONDITION_KEYS)
    code, lines = _run(tmp_path)  # a
    assert code == 0 and lines[-1]["ok"] is True and (lines[-1]["walls"], lines[-1]["pipes"]) == (2, 1)
    assert [x["event"] for x in lines] == ["progress", "progress", "result"]
    assert not list((tmp_path / "work").iterdir())
    real = walls.fit
    monkeypatch.setattr(walls, "fit", lambda *a, **k: real(*a, **k)[:1])  # b
    code, lines = _run(tmp_path)
    assert code == 1 and lines[-1] == {"event": "error", "kind": "bimMismatch"}
    monkeypatch.undo()
    monkeypatch.setattr(ifc, "_validate", lambda f: [f.by_type("IfcWall")[0]])  # c
    code, lines = _run(tmp_path)
    assert code == 1 and lines[-1] == {"event": "error", "kind": "bimInvalid"}
    monkeypatch.undo()
    monkeypatch.setattr(fit, "run_job", lambda *a, **k: fit.EXIT_MEMORY)
    code, lines = _run(tmp_path)
    assert lines[-1] == {"event": "error", "kind": "memory"}


def test_ut_2392_probe_versions(tmp_path: Path) -> None:
    """UT-2392 調べは ifcopenshell・trimesh の版を返し、読めなければ None。"""
    assert probe.library_version("ifcopenshell") and probe.library_version("trimesh")
    assert probe.library_version("x", lambda name: types.SimpleNamespace(__version__="1.2")) == "1.2"
    assert probe.library_version("ifcopenshell", lambda name: (_ for _ in ()).throw(ImportError())) is None
    report = probe.run_probe(tmp_path, None, loader=lambda: (_ for _ in ()).throw(ImportError()),
                             driver=lambda: None, llama_output=lambda p: "", ram=lambda: 1, form="wsl",
                             free=lambda p: 1, ocr_output=lambda p: "", library=lambda n: f"v-{n}")
    assert report["ifcopenshell"] == "v-ifcopenshell" and report["trimesh"] == "v-trimesh"

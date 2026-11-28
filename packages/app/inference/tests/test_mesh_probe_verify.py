"""調べ・確かめ verify mesh-sample・CPU のみの形(詳細設計 §17.7.12、機能設計 §16.2)。"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

import mesh_room
from sv_inference import probe, verify

ROOT = Path(__file__).resolve().parents[1]


def _manifest(tmp_path: Path, complete: bool) -> tuple[Path, Path]:
    root = tmp_path / "version"
    root.mkdir(parents=True)
    home = tmp_path / "hf"
    model = {"id": "depth-any-panoramas", "repo": "org/dap", "revision": "abc", "include": ["model.pt"]}
    (root / "manifest.json").write_text(json.dumps({"models": [model], "llama": {}}), encoding="utf-8")
    snap = home / "hub" / "models--org--dap" / "snapshots" / "abc"
    snap.mkdir(parents=True)
    if complete:
        (snap / "model.pt").write_bytes(b"w")
    return root, home


@pytest.fixture(scope="module")
def sample(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("mesh-sample")
    mesh_room.dump_sample(out)
    return out


def test_ut_2190_probe(tmp_path: Path) -> None:
    """UT-2190 a・b 調べは Open3D の版と深度推定の重みの有無を返す。"""
    import open3d

    root, home = _manifest(tmp_path, True)
    report = probe.run_probe(root, home, loader=lambda: (_ for _ in ()).throw(ImportError()),
                             driver=lambda: None, llama_output=lambda exe: "", ram=lambda: 1, form="wsl")
    assert report["open3d"] == open3d.__version__ and report["depthWeights"] is True  # a
    empty_root, empty_home = _manifest(tmp_path / "b", False)
    report = probe.run_probe(empty_root, empty_home, loader=lambda: None, driver=lambda: None,
                             llama_output=lambda exe: "", ram=lambda: 1, form="wsl",
                             open3d=lambda: (_ for _ in ()).throw(ImportError()))
    assert report["depthWeights"] is False and report["open3d"] is None  # b


def test_ut_2190_verify_mesh_sample(sample: Path, tmp_path: Path) -> None:
    """UT-2190 c・d・e 確かめ verify mesh-sample は縮めた見本を面張りして基準と比べる。"""
    result = verify.verify_mesh_sample(sample, tmp_path / "work")  # c
    assert result["ok"] and result["seconds"] > 0 and result["peakRamMiB"] > 0
    assert list((tmp_path / "work").iterdir()) == []
    reference = json.loads((sample / "reference.json").read_text(encoding="utf-8"))
    measured = {"faces": result["faces"], "membraneRatio": result["membraneRatio"],
                "distanceMedian": result["distanceMedian"]}
    assert verify.mesh_sample_ok(reference, measured)
    shifted = {**reference, "faces": round(reference["faces"] * 1.011)}  # d
    assert not verify.mesh_sample_ok(shifted, measured)
    smaller = {**reference, "membraneRatioMax": measured["membraneRatio"] / 2}  # e
    assert not verify.mesh_sample_ok(smaller, measured)
    if measured["membraneRatio"] == 0:  # pragma: no cover — 見本の開口の縁の面が 0 のとき
        smaller = {**reference, "distanceMedianMax": measured["distanceMedian"] / 2}
        assert not verify.mesh_sample_ok(smaller, measured)
    lines: list[str] = []

    class Out:
        def write(self, text: str) -> None:
            lines.append(text)

        def flush(self) -> None:
            pass

    broken = tmp_path / "broken"
    broken.mkdir()
    assert verify.run(lambda: verify.verify_mesh_sample(broken, tmp_path / "w2"), Out(), "verifyMeshSample") == 1
    assert json.loads(lines[-1]) == {"event": "error", "kind": "sample"}


_SERVE_CPU = r"""
import json, sys
from pathlib import Path
import sv_inference.__main__ as m
root = Path(sys.argv[1])
app, llama = m.build_app(root, None)
app.load()
reply = app.dispatch("GET", "/v1/health", None, b"")
print(json.dumps({"health": json.loads(reply.body), "torch": "torch" in sys.modules, "llama": llama is None,
                  "residency": app.residency is None}))
"""


def test_ut_2191_cpu_variant(tmp_path: Path) -> None:
    """UT-2191 CPU のみの形の serve はモデルを読まずに idle になり、配布物の組に PyTorch・SAM 3.1・llama.cpp を含まない。"""
    root = tmp_path / "v"
    root.mkdir()
    (root / "manifest.json").write_text(json.dumps({"variant": "cpu", "models": [], "tiers": [], "llama": None}))
    out = subprocess.run([sys.executable, "-c", _SERVE_CPU, str(root)], capture_output=True, text=True,
                         timeout=120, check=True)
    got: dict[str, Any] = json.loads(out.stdout.strip().splitlines()[-1])  # a
    assert got["health"]["state"] == "idle" and got["health"]["models"] == []
    assert got["health"]["tier"] is None and got["health"]["precision"] is None
    assert got["health"]["gpuMemoryUsedMiB"] is None
    assert got["torch"] is False and got["llama"] and got["residency"]
    gpu_versions = {}
    for name in ("requirements-linux.lock", "requirements-win.lock"):
        text = (ROOT / name).read_text(encoding="utf-8")
        gpu_versions[name] = re.search(r"^open3d==(\S+)", text, re.M).group(1)  # type: ignore[union-attr]
    for name in ("requirements-cpu-linux.lock", "requirements-cpu-win.lock"):  # b
        lines = [ln for ln in (ROOT / name).read_text(encoding="utf-8").splitlines()
                 if ln and not ln.startswith("#") and not ln.startswith(" ") and not ln.startswith("--")]
        packages = {re.split(r"[=@ ]", ln, maxsplit=1)[0].strip().lower() for ln in lines}
        assert not packages & {"torch", "torchvision", "triton", "sam3", "llama-cpp-python"}
        assert not any(p.startswith("nvidia-") or p.startswith("cuda-") for p in packages)
        assert {"open3d", "numpy", "scipy"} <= packages
        version = re.search(r"^open3d==(\S+)", (ROOT / name).read_text(encoding="utf-8"), re.M).group(1)  # type: ignore[union-attr]
        assert set(gpu_versions.values()) == {version}


def test_ut_7966_verify_mesh_sample_from_shipped_reference(tmp_path: Path) -> None:
    """UT-7966 配布物の形(samples/mesh/ に基準だけ)で verify mesh-sample が入力を作って面張りし、同梱の基準に通る。"""
    sample = tmp_path / "samples" / "mesh"
    sample.mkdir(parents=True)
    (sample / "reference.json").write_bytes((ROOT / "samples" / "mesh" / "reference.json").read_bytes())
    result = verify.verify_mesh_sample(sample, tmp_path / "work")
    assert result["ok"] and result["seconds"] > 0
    assert list((tmp_path / "work").iterdir()) == [] and [p.name for p in sample.iterdir()] == ["reference.json"]

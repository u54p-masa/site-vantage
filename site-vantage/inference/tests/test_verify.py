"""verify.py の確かめ(詳細設計 §15.5.3、機能設計 §14.2.4)。偽のモデルで段取りと出力の行を見る。"""

from __future__ import annotations

import io
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import numpy as np
import pytest
from PIL import Image

from conftest import FakeQwen, FakeSam, make_residency, mask_with
from sv_inference import verify
from sv_inference.protocol import Detection, FaceResult
from sv_inference.residency import GpuMemoryError

SAMPLES = Path(__file__).resolve().parents[1] / "samples"


def _samples(tmp_path: Path, reference: Any) -> Path:
    root = tmp_path / "samples"
    (root / "reference").mkdir(parents=True)
    faces = []
    for face in range(2):
        pixels = np.zeros((1008, 1008, 3), dtype=np.uint8)
        pixels[0, 0, 0] = face
        Image.fromarray(pixels).save(root / f"f{face}.png")
        faces.append({"face": face, "image": f"f{face}.png"})
    Image.fromarray(mask_with((5, 5), (6, 5))).save(root / "reference" / "m0.png")
    runs = [{"method": "word", "text": "chair", "threshold": 0.5, "reference": reference},
            {"method": "sentence", "text": "every chair", "threshold": 0.5,
             "reference": reference and [{**reference[0], "boxes": 1}]}]
    (root / "sample.json").write_text(json.dumps({"faces": faces, "runs": runs}))
    return root


def _residency(log: list[str], mask: np.ndarray) -> Any:
    sam = FakeSam(log, lambda face, prompt: [Detection(0.9, mask)] if face == 0 else [])
    qwen = FakeQwen(log, lambda face, text: '[{"bbox_2d":[0,0,10,10]}]' if face == 0 else "[]")
    return make_residency(log, sam=sam, qwen=qwen)


def test_verify_sample_passes_and_reports(tmp_path: Path) -> None:
    root = _samples(tmp_path, [{"face": 0, "masks": ["m0.png"]}])
    log: list[str] = []
    ticks = iter(range(100))
    done: list[tuple[int, int]] = []
    result = verify.verify_sample(root, 2, _residency(log, mask_with((5, 5), (6, 5))), gpu_used=lambda: 321,
                                  ram_used=lambda: None, clock=lambda: float(next(ticks)),
                                  progress=lambda d, t: done.append((d, t)))
    assert result == {"event": "result", "ok": True, "tier": 2, "precision": "fp16", "secondsPerFace": 0.5,
                      "peakGpuMiB": 321, "peakRamMiB": 0}
    assert done == [(0, 2), (1, 2), (2, 2)] and log[-1] == "qwen.stop"


def test_verify_sample_failures(tmp_path: Path) -> None:
    root = _samples(tmp_path, [{"face": 0, "masks": ["m0.png"]}])
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_sample(root, 2, _residency([], mask_with((500, 500))), gpu_used=lambda: 0, ram_used=lambda: 0)
    assert err.value.kind == "sampleMismatch"
    log: list[str] = []
    oom = make_residency(log, sam=FakeSam(log, fail={"load": GpuMemoryError()}))
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_sample(root, 2, oom, gpu_used=lambda: 0, ram_used=lambda: 0)
    assert err.value.kind == "gpuMemory"
    broken = make_residency(log, sam=FakeSam(log, fail={"load": RuntimeError()}))
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_sample(root, 2, broken, gpu_used=lambda: 0, ram_used=lambda: 0)
    assert err.value.kind == "modelFailed"
    missing = _samples(tmp_path / "x", None)
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_sample(missing, 2, _residency([], mask_with((0, 0))), gpu_used=lambda: 0, ram_used=lambda: 0)
    assert err.value.kind == "referenceMissing"
    Image.new("RGB", (10, 10)).save(missing / "f0.png")
    with pytest.raises(verify.VerifyError) as err:
        verify.load_samples(missing)
    assert err.value.kind == "sample"


def test_verify_compare_branches() -> None:
    mask = mask_with((1, 1))
    ok = [FaceResult(0, "ok", [Detection(0.9, mask, [0, 0, 1, 1])])]
    masks = {"m": mask}.__getitem__
    assert verify.compare(ok, [{"face": 0, "masks": ["m"], "boxes": 1}], masks) is True
    assert verify.compare(ok, [{"face": 0, "masks": ["m"], "boxes": 2}], masks) is False
    assert verify.compare(ok, [{"face": 1, "masks": []}], masks) is False
    assert verify.compare([FaceResult(0, "timeout")], [{"face": 0, "masks": []}], masks) is False
    assert verify.mask_iou(np.zeros((2, 2), bool), np.zeros((2, 2), bool)) == 1.0


def test_shipped_samples_are_readable() -> None:
    """同梱の見本は 1,008 × 1,008 の 6 面で、基準の結果は GPU の PC の確かめで埋める。"""
    sample = verify.load_samples(SAMPLES)
    assert sorted(face for face, _ in sample["faces"]) == list(range(6))
    assert {run["method"] for run in sample["runs"]} == {"word", "sentence"}


class _Cuda:
    def __init__(self, available: bool) -> None:
        self._available = available

    def is_available(self) -> bool:
        return self._available


class _Tensor:
    def __init__(self, value: float) -> None:
        self._value = value

    def sum(self) -> "_Tensor":
        return self

    def item(self) -> float:
        return self._value


def _torch(available: bool = True, total: float = 8.0) -> Any:
    return SimpleNamespace(__version__="2.11.0", cuda=_Cuda(available), ones=lambda n, device: _Tensor(total))


def _env_root(tmp_path: Path) -> Path:
    root = tmp_path / "v"
    (root / "llama").mkdir(parents=True)
    (root / "manifest.json").write_text(json.dumps({"llama": {"wsl": {"tag": "b12063"}, "native": {"tag": "b12063"}}}))
    verify.executable(root / "llama").write_text("server")
    return root


def test_verify_env(tmp_path: Path) -> None:
    root = _env_root(tmp_path)
    good = dict(sam_import=lambda: None, llama_output=lambda exe: "(build 12063, commit x)",
                llama_devices=lambda exe: "Available devices:\n  CUDA0: NVIDIA GeForce RTX 2060", form="wsl")
    assert verify.verify_env(root, loader=_torch, **good)["llama"] == "b12063"  # type: ignore[arg-type]
    cases: list[tuple[dict[str, Any], str]] = [
        (dict(loader=lambda: (_ for _ in ()).throw(ImportError())), "torch"),
        (dict(loader=lambda: _torch(available=False)), "cuda"),
        (dict(loader=lambda: _torch(total=7.0)), "cuda"),
        (dict(loader=lambda: SimpleNamespace(cuda=None)), "cuda"),
        (dict(sam_import=lambda: (_ for _ in ()).throw(ImportError())), "sam"),
        (dict(llama_output=lambda exe: "(build 1, commit x)"), "llamaTag"),
        (dict(llama_devices=lambda exe: "no devices"), "llamaCuda"),
        (dict(form="other"), "llamaTag"),
    ]
    for overrides, kind in cases:
        kwargs = {"loader": _torch, **good, **overrides}
        with pytest.raises(verify.VerifyError) as err:
            verify.verify_env(root, **kwargs)
        assert err.value.kind == kind, overrides


def test_verify_env_kinds(tmp_path: Path) -> None:
    """UT-7960 llama.cpp の失敗を実行ファイル無し・版違い・CUDA を認めないに分け、CPU のみの形は torch・SAM・llama を見ない。"""
    root = _env_root(tmp_path)
    good: dict[str, Any] = dict(loader=_torch, sam_import=lambda: None, llama_output=lambda exe: "(build 12063, commit x)",
                                llama_devices=lambda exe: "CUDA0: RTX", form="native")

    def raises(exc: Exception) -> Any:
        def f(*_: Any) -> Any:
            raise exc
        return f

    cases: list[tuple[dict[str, Any], str]] = [
        (dict(llama_output=lambda exe: ""), "llamaMissing"),
        (dict(llama_output=raises(OSError())), "llamaMissing"),
        (dict(llama_devices=raises(OSError())), "llamaCuda"),
        (dict(llama_devices=lambda exe: "Available devices:\n  (none)"), "llamaCuda"),
    ]
    for overrides, kind in cases:
        with pytest.raises(verify.VerifyError) as err:
            verify.verify_env(root, **{**good, **overrides})
        assert err.value.kind == kind, overrides
    verify.executable(root / "llama").unlink()
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_env(root, **good)
    assert err.value.kind == "llamaMissing"
    (root / "manifest.json").write_text("{")
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_env(root, **good)
    assert err.value.kind == "llamaTag"

    # CPU のみの形: torch・SAM・llama.cpp を呼ばず、manifest.json と Open3D の import だけを見る。
    cpu = tmp_path / "cpu"
    cpu.mkdir()
    (cpu / "manifest.json").write_text(json.dumps({"variant": "cpu", "llama": None}))
    boom = raises(AssertionError("呼ばない"))
    result = verify.verify_env(cpu, variant="cpu", loader=boom, sam_import=boom, llama_output=boom, llama_devices=boom,
                               open3d_import=lambda: SimpleNamespace(__version__="0.19.0"))
    assert result["ok"] is True and result["variant"] == "cpu" and result["open3d"] == "0.19.0"
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_env(cpu, variant="cpu", open3d_import=raises(ImportError()))
    assert err.value.kind == "meshDeps"
    (cpu / "manifest.json").unlink()
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_env(cpu, variant="cpu", open3d_import=lambda: SimpleNamespace())
    assert err.value.kind == "manifest"


def test_verify_run_lines() -> None:
    out = io.StringIO()
    assert verify.run(lambda: {"event": "result", "ok": True}, out, "verifyEnv") == 0
    assert [json.loads(x)["event"] for x in out.getvalue().splitlines()] == ["progress", "progress", "result"]
    for exc, kind in ((verify.VerifyError("cuda"), "cuda"), (RuntimeError("zz-secret"), "failed")):
        out = io.StringIO()

        def boom(e: Exception = exc) -> dict[str, Any]:
            raise e

        assert verify.run(boom, out, "verifySample") == 1
        assert json.loads(out.getvalue().splitlines()[-1]) == {"event": "error", "kind": kind}
        assert "zz-secret" not in out.getvalue()


def test_verify_ocr_samples(tmp_path: Path) -> None:
    """verify ocr は同梱の見本のプレートを読み、期待の文字列がそろうかを見る(詳細設計 §16.4.6)。"""
    plates_dir = Path(__file__).resolve().parents[1] / "samples" / "plates"
    spec = json.loads((plates_dir / "plates.json").read_text(encoding="utf-8"))
    answers = {i + 1: [{"text": e} for e in p["expect"]] for i, p in enumerate(spec["plates"])}
    seen: list[tuple[str, bool, tuple[int, ...]]] = []

    def read(rid: int, image: Any, script: str, vertical: bool) -> tuple[str, list[dict[str, Any]]]:
        seen.append((script, vertical, image.shape))
        return "ok", answers[rid]

    times = iter([0.0, 0.5, 1.0, 1.2, 2.0, 2.1])
    result = verify.verify_ocr(plates_dir, read, ram_used=lambda: 900, clock=lambda: next(times))
    assert result == {"event": "result", "ok": True, "kind": "ocr", "secondsPerImage": 0.5, "peakRamMiB": 900}
    assert [s[:2] for s in seen] == [("latin", False), ("mixed", False), ("japanese", True)]
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_ocr(plates_dir, lambda *a: ("ok", [{"text": "nothing"}]), ram_used=lambda: 1)
    assert err.value.kind == "sampleMismatch"
    for bad in (lambda *a: ("timeout", []), lambda *a: (_ for _ in ()).throw(RuntimeError("x"))):
        with pytest.raises(verify.VerifyError) as err:
            verify.verify_ocr(plates_dir, bad, ram_used=lambda: 1)
        assert err.value.kind == "modelFailed"
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_ocr(tmp_path, read, ram_used=lambda: 1)
    assert err.value.kind == "sample"
    (tmp_path / "plates.json").write_text('{"plates": [{"image": "x.png", "script": "greek", "vertical": false, "expect": ["a"]}]}')
    Image.new("RGB", (4, 4)).save(tmp_path / "x.png")
    with pytest.raises(verify.VerifyError) as err:
        verify.verify_ocr(tmp_path, read, ram_used=lambda: 1)
    assert err.value.kind == "sample"
    assert verify.normalize_text(" ａｈｕ - 3f ") == "AHU-3F"

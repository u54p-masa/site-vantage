"""probe.py の調べ(詳細設計 §15.5.5、機能設計 §14.2.7)。"""

from __future__ import annotations

import functools
import io
import json
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from sv_inference import probe

MIB = 1024 * 1024
KEYS = {"devices", "driverCuda", "torch", "cudaAvailable", "llama", "ramMiB", "models", "open3d", "depthWeights", "workFreeBytes", "meshLod"}  # §17.7.12 で 3 つ、§19.3.3 で 1 つ足した


class FakeCuda:
    """torch.cuda の調べに使う口だけを持つ偽。モデルを読む口を持たない。"""

    def __init__(self, devices: list[tuple[str, int, int, tuple[int, int]]], log: list[str]) -> None:
        self._devices = devices
        self._log = log

    def is_available(self) -> bool:
        return True

    def device_count(self) -> int:
        return len(self._devices)

    def mem_get_info(self, index: int) -> tuple[int, int]:
        self._log.append(f"mem_get_info:{index}")
        _, total, free, _ = self._devices[index]
        return free * MIB, total * MIB

    def get_device_capability(self, index: int) -> tuple[int, int]:
        return self._devices[index][3]

    def get_device_name(self, index: int) -> str:
        return self._devices[index][0]


def _root(tmp_path: Path, tag: str = "b12063") -> tuple[Path, Path]:
    root = tmp_path / "v"
    (root / "llama").mkdir(parents=True)
    manifest = {"llama": {"native": {"tag": tag}, "wsl": {"tag": tag}},
                "models": [{"id": "qwen3-vl-4b", "repo": "Qwen/Q", "revision": "r1", "include": ["a.gguf", "m.gguf"]},
                           {"id": "sam3.1", "repo": "facebook/sam3.1", "revision": "r2"}]}
    (root / "manifest.json").write_text(json.dumps(manifest))
    hf = tmp_path / "hf"
    snap = hf / "hub" / "models--Qwen--Q" / "snapshots" / "r1"
    snap.mkdir(parents=True)
    (snap / "a.gguf").write_bytes(b"x")
    (snap / "m.gguf").write_bytes(b"x")
    return root, hf


def test_ut_1696_probe_last_json_line(tmp_path: Path, capfd: pytest.CaptureFixture[str],
                                      monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-1696 probe.py はモデルを読まずに調べの結果を最後の JSON の行で返す。"""
    root, hf = _root(tmp_path)
    log: list[str] = []
    cuda = FakeCuda([("RTX 2060", 6144, 5105, (7, 5)), ("RTX 4090", 24564, 23000, (8, 9))], log)
    torch = SimpleNamespace(__version__="2.11.0+cu128", cuda=cuda)
    version = "version: 0.8.0-dev (build 12063, commit 2cbca389f)\nbuilt with GNU 13.3.0"
    real = probe.run_probe

    def last_line(**kwargs: Any) -> dict[str, Any]:
        monkeypatch.setattr(probe, "run_probe", functools.partial(real, **kwargs))
        out = io.StringIO()
        out.write("noise line\n")
        assert probe.main(root, hf, out) == 0
        return json.loads(out.getvalue().splitlines()[-1])

    last = last_line(loader=lambda: torch, driver=lambda: "12.8", llama_output=lambda exe: version,
                     ram=lambda: 32_000)
    assert set(last) == KEYS
    assert [set(d) for d in last["devices"]] == [{"index", "name", "totalMiB", "freeMiB", "capability"}] * 2
    assert [d["freeMiB"] for d in last["devices"]] == [5105, 23000]
    assert last["devices"][0]["capability"] == 7.5 and last["torch"] == "2.11.0+cu128"
    assert last["llama"] == {"tag": "b12063", "ok": True} and last["cudaAvailable"] is True
    assert last["models"] == {"qwen3-vl-4b": {"revision": "r1", "complete": True},
                              "sam3.1": {"revision": "r2", "complete": False}}
    assert all(entry.startswith("mem_get_info") for entry in log)  # モデルの読み込みを呼ばない

    def broken_import() -> Any:
        raise ImportError("libcudart.so.12: cannot open shared object file zz-trace-marker")

    failed = last_line(loader=broken_import, driver=lambda: None,
                       llama_output=lambda exe: "version: (build 11000, commit x)", ram=lambda: 1)
    assert failed["torch"] is None and failed["devices"] == [] and failed["cudaAvailable"] is False
    assert failed["llama"] == {"tag": "b11000", "ok": False}  # 版の違い
    captured = capfd.readouterr()
    assert "zz-trace-marker" not in captured.out + captured.err + json.dumps(failed)
    assert "Traceback" not in captured.out + captured.err


def test_probe_helpers(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """調べの部品: 版の読み・llama-server の無い置き場・記録の無い置き場・本物の main の出力。"""
    assert probe.llama_tag("no build here") is None
    root = tmp_path / "empty"
    root.mkdir()
    report = probe.run_probe(root, None, loader=lambda: (_ for _ in ()).throw(ImportError()), driver=lambda: None,
                             ram=lambda: 1, form="native")
    assert report["llama"] == {"tag": None, "ok": False} and report["models"] == {}
    assert probe.cuda_free_mib(lambda: (_ for _ in ()).throw(ImportError())) is None
    cuda = FakeCuda([("g", 100, 40, (7, 5))], [])
    assert probe.cuda_free_mib(lambda: SimpleNamespace(cuda=cuda)) == 40
    assert probe.total_ram_mib() > 0
    script = tmp_path / "fake-llama"
    script.write_text(f"#!{sys.executable}\nprint('version: 0.8.0 (build 12063, commit x)')\n")
    script.chmod(0o755)
    assert probe.llama_tag(probe.llama_version_output(script)) == "b12063"
    monkeypatch.setattr(probe, "run_probe", lambda r, h: {"devices": []})
    out = io.StringIO()
    assert probe.main(root, None, out) == 0 and out.getvalue() == '{"devices":[]}\n'
    with pytest.raises((OSError, subprocess.SubprocessError)):
        probe.llama_version_output(tmp_path / "missing")

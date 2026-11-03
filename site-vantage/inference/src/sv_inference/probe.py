"""調べ(詳細設計 §15.5.5、機能設計 §14.2.7)。モデルを読まずに、機器・ドライバ・PyTorch・llama-server・
PC のメモリ・導入済みのモデルを調べ、標準出力の最後の行に JSON で返す。鍵も token も受け取らない。

`freeMiB` は CUDA の空きの量(`torch.cuda.mem_get_info`)で、`nvidia-smi` の値は使わない(WSL2 では
Windows 側の使用が出ないため)。
"""

from __future__ import annotations

import ctypes
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import IO, Any, Callable

from .llama_server import executable
from .residency import snapshot_dir
from .server import detect_form

MIB = 1024 * 1024
LLAMA_VERSION_TIMEOUT_SEC = 20
# 深度推定のモデルの ID(機能設計 §16.2.3。既定と代わりの候補)
DEPTH_MODEL_IDS = ("depth-any-panoramas", "depthmaster", "moge")


def import_torch() -> Any:
    import torch

    return torch


def torch_report(loader: Callable[[], Any] = import_torch) -> dict[str, Any]:
    """PyTorch の版・CUDA が使えるか・機器ごとの名前と総量と空きと計算能力。import の失敗は種別なしで空にする。"""
    try:
        torch = loader()
        available = bool(torch.cuda.is_available())
        devices = []
        for index in range(torch.cuda.device_count() if available else 0):
            free, total = torch.cuda.mem_get_info(index)
            major, minor = torch.cuda.get_device_capability(index)
            devices.append({"index": index, "name": str(torch.cuda.get_device_name(index)),
                            "totalMiB": int(total // MIB), "freeMiB": int(free // MIB),
                            "capability": float(f"{major}.{minor}")})
        return {"torch": str(torch.__version__), "cudaAvailable": available, "devices": devices}
    except Exception:  # noqa: BLE001 — 例外の文とスタックを出さない
        return {"torch": None, "cudaAvailable": False, "devices": []}


def cuda_driver_version() -> str | None:  # pragma: no cover — ドライバの在る PC で見る
    """ドライバの CUDA の版(`cuDriverGetVersion`。12080 → "12.8")。"""
    name = "nvcuda.dll" if sys.platform == "win32" else "libcuda.so.1"
    try:
        lib = ctypes.CDLL(name)
        value = ctypes.c_int()
        if lib.cuDriverGetVersion(ctypes.byref(value)) != 0:
            return None
        return f"{value.value // 1000}.{value.value % 1000 // 10}"
    except OSError:
        return None


def cuda_free_mib(loader: Callable[[], Any] = import_torch, index: int = 0) -> int | None:
    """CUDA の空きの量(健康確認の `gpuMemoryUsedMiB` の起点にも使う)。"""
    try:
        torch = loader()
        return int(torch.cuda.mem_get_info(index)[0] // MIB)
    except Exception:  # noqa: BLE001
        return None


def llama_version_output(exe: Path) -> str:
    result = subprocess.run([str(exe), "--version"], stdin=subprocess.DEVNULL, capture_output=True,
                            timeout=LLAMA_VERSION_TIMEOUT_SEC, check=False)
    return (result.stdout + result.stderr).decode("utf-8", "replace")


def llama_tag(output: str) -> str | None:
    """`version: … (build 12063, commit …)` からタグ `b12063` を取り出す。"""
    match = re.search(r"\(build (\d+)", output)
    return f"b{match.group(1)}" if match else None


def import_open3d() -> Any:
    import open3d

    return open3d


def open3d_version(loader: Callable[[], Any] = import_open3d) -> str | None:
    """Open3D が読み込めればその版(メッシュ化の判定。詳細設計 §17.7.12)。読めなければ None。"""
    try:
        return str(loader().__version__)
    except Exception:  # noqa: BLE001 — 例外の文を出さない
        return None


def depth_weights(models: dict[str, dict[str, Any]]) -> bool:
    """深度推定の重みがそろっているか(候補のどれかの取るファイルがそろう)。"""
    return any(models.get(model_id, {}).get("complete") for model_id in DEPTH_MODEL_IDS)


def work_free_bytes(root: Path) -> int:
    """作業の置き場(版の環境の work/。無ければ版の環境)の空き。"""
    work = root / "work"
    return int(shutil.disk_usage(work if work.is_dir() else root).free)


def mesh_lod_limits() -> dict[str, int]:
    """この版が受ける meshLod の上限(詳細設計 §19.3.3。受けない版はこのキーを出さない)。"""
    from sv_inference.mesh.schema import LOD_FACES_MAX, LOD_INPUT_BYTES_MAX

    return {"inputBytesMax": LOD_INPUT_BYTES_MAX, "facesMax": LOD_FACES_MAX}


def total_ram_mib() -> int:
    import psutil

    return int(psutil.virtual_memory().total // MIB)


def models_report(manifest: dict[str, Any], hf_home: Path | None) -> dict[str, dict[str, Any]]:
    """取得済みかは記録の revision の取るファイルがそろうかで見る(読み込まない)。"""
    out: dict[str, dict[str, Any]] = {}
    for model in manifest.get("models", []):
        revision = model.get("revision")
        complete = False
        if hf_home is not None:
            base = snapshot_dir(hf_home, model["repo"], revision)
            names = model.get("include") or []
            complete = all((base / n).is_file() for n in names) if names else base.is_dir() and any(base.iterdir())
        out[str(model["id"])] = {"revision": revision, "complete": complete}
    return out


def run_probe(root: Path, hf_home: Path | None, *, loader: Callable[[], Any] = import_torch,
              driver: Callable[[], str | None] = cuda_driver_version,
              llama_output: Callable[[Path], str] = llama_version_output,
              ram: Callable[[], int] = total_ram_mib, form: str | None = None,
              open3d: Callable[[], Any] = import_open3d,
              free: Callable[[Path], int] = work_free_bytes) -> dict[str, Any]:
    try:
        manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        manifest = {}
    expected = ((manifest.get("llama") or {}).get(form or detect_form()) or {}).get("tag")
    try:
        tag = llama_tag(llama_output(executable(root / "llama")))
    except (OSError, subprocess.SubprocessError):
        tag = None
    report = torch_report(loader)
    models = models_report(manifest, hf_home)
    return {"devices": report["devices"], "driverCuda": driver(), "torch": report["torch"],
            "cudaAvailable": report["cudaAvailable"],
            "llama": {"tag": tag, "ok": tag is not None and tag == expected},
            "ramMiB": ram(), "models": models, "open3d": open3d_version(open3d),
            "depthWeights": depth_weights(models), "workFreeBytes": free(root), "meshLod": mesh_lod_limits()}


def main(root: Path, hf_home: Path | None, stdout: IO[str]) -> int:
    stdout.write(json.dumps(run_probe(root, hf_home), separators=(",", ":")) + "\n")
    stdout.flush()
    return 0

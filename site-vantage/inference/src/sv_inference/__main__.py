"""下位のコマンド `serve`・`probe`・`verify`・`fetch` の振り分け(詳細設計 §15.1.3)。

`serve --tier <段>` は鍵を標準入力の 1 行目(16 進 64 字と改行)から読み、待ち受けを開いて準備の行を
標準出力の 1 行目に書き、直後に標準出力の記述子を標準エラーへ付け替え(詳細設計 §15.3.2)、標準入力の
終わりを見張る。版の環境の置き場(`manifest.json`・`llama/`・`samples/`)はこのパッケージの位置から求める。
pytest のカバレッジから除く(詳細設計 §15.14)。
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import time
from pathlib import Path

from . import fetch, probe, verify
from .auth import Authenticator
from .llama_server import LlamaServer, executable
from .ocr_proc import OcrModel, OcrProcess, venv_python
from .residency import Residency, plan_tier
from .server import App, InferenceServer, detect_form, ready_line, watch_stdin

_KEY = re.compile(rb"[0-9a-f]{64}")


def version_root() -> Path:
    """`versions/<版>/src/sv_inference/__main__.py` → `versions/<版>`。"""
    return Path(__file__).resolve().parents[2]


def hf_home() -> Path | None:
    value = os.environ.get("HF_HOME")
    return Path(value) if value else None


def now_ms() -> int:
    return time.time_ns() // 1_000_000


def build_residency(root: Path, tier: int) -> tuple[Residency, LlamaServer]:
    from .models.qwen import REPEAT_PENALTY_2B, Qwen
    from .models.sam import Sam

    home = hf_home()
    if home is None:
        raise ValueError("HF_HOME is not set")
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    plan = plan_tier(manifest, tier, home)
    gguf = [f for f in plan.qwen.files if "mmproj" not in f.name.lower()]
    mmproj = [f for f in plan.qwen.files if "mmproj" in f.name.lower()]
    if len(gguf) != 1 or len(mmproj) != 1:
        raise ValueError("qwen files")
    llama = LlamaServer(executable(root / "llama"), gguf[0], mmproj[0])
    penalty = REPEAT_PENALTY_2B if "2b" in plan.qwen.model_id.lower() else None
    qwen = Qwen(llama, plan.qwen.model_id, plan.qwen.revision, repeat_penalty=penalty)
    sam = Sam(plan.sam.model_id, plan.sam.revision, plan.sam.files[0])
    return Residency(tier, plan.mode, sam, qwen), llama


def ocr_models(manifest: dict) -> list[OcrModel]:
    """manifest の `ocr.models` の ID を models の行(kind ocr)の repo の名前と revision にする(詳細設計 §16.4.6)。"""
    rows = {m.get("id"): m for m in manifest.get("models", [])}
    out = []
    for model_id in (manifest.get("ocr") or {}).get("models", []):
        row = rows[model_id]
        out.append(OcrModel(str(row["repo"]).split("/", 1)[1], str(row["revision"])))
    return out


def build_ocr(root: Path) -> OcrProcess | None:
    """OCR の環境(versions/<版>/ocr/.venv)と manifest の ocr が在るときだけ OCR の子を作る(起動は最初の要求で)。"""
    home = hf_home()
    ocr_dir = root / "ocr"
    if home is None or not venv_python(ocr_dir).is_file():
        return None
    try:
        manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
        models = ocr_models(manifest)
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return None
    return OcrProcess(ocr_dir, home, models) if models else None


def _tree_rss_mib(proc: "object") -> int:
    """推論の部品と子(llama-server)の常駐の大きさの和。"""
    import psutil

    total = 0
    for p in [proc, *proc.children(recursive=True)]:  # type: ignore[attr-defined]
        try:
            total += p.memory_info().rss
        except psutil.Error:
            pass
    return int(total // probe.MIB)


def _ocr_read(proc: OcrProcess, request_id: int, image: "object", script: str, vertical: bool) -> tuple[str, list]:
    import numpy as np

    pixels = np.ascontiguousarray(image)
    height, width = pixels.shape[:2]
    result = proc.read(request_id, width, height, script, vertical, pixels.tobytes())
    return result.status, result.lines


def serve(tier: int) -> int:
    line = sys.stdin.buffer.readline(80).rstrip(b"\r\n")
    if not _KEY.fullmatch(line):
        return 2
    key = bytes.fromhex(line.decode("ascii"))
    root = version_root()
    residency, llama = build_residency(root, tier)
    baseline = probe.cuda_free_mib()

    def gpu_used() -> int:
        current = probe.cuda_free_mib()
        return max(0, baseline - current) if baseline is not None and current is not None else 0

    ocr = build_ocr(root)
    app = App(residency, form=detect_form(), clock=now_ms, gpu_used=gpu_used, ocr=ocr)
    server = InferenceServer(app, Authenticator(key, now_ms))
    del key, line
    os.write(1, ready_line(server.port, os.getpid()))
    os.dup2(2, 1)  # 以後の標準出力(ライブラリの出力)は標準エラーへ。main は 2 行目以降を読まない
    sys.stdout = sys.stderr
    watch_stdin(sys.stdin.buffer, server.stop)
    app.start_loading()
    try:
        server.serve_forever(poll_interval=0.2)
    finally:
        residency.close()
        llama.close()
        if ocr is not None:
            ocr.close()
        server.server_close()
    return 0


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(stream=sys.stderr, level=logging.WARNING, format="%(name)s %(message)s")
    args = list(sys.argv[1:] if argv is None else argv)
    command, rest = (args[0], args[1:]) if args else ("", [])
    if command == "fetch":
        return fetch.main(rest)
    if command == "probe":
        return probe.main(version_root(), hf_home(), sys.stdout)
    parser = argparse.ArgumentParser(prog="sv_inference")
    if command == "serve":
        parser.add_argument("--tier", type=int, required=True, choices=range(1, 5))
        return serve(parser.parse_args(rest).tier)
    if command == "verify":
        parser.add_argument("what", choices=("env", "sample", "ocr"))
        parser.add_argument("--tier", type=int, choices=range(1, 5))
        parsed = parser.parse_args(rest)
        root = version_root()
        if parsed.what == "env":
            return verify.run(lambda: verify.verify_env(root), sys.stdout, "verifyEnv")
        if parsed.what == "ocr":
            def ocr_sample() -> dict:
                import psutil

                proc = build_ocr(root)
                if proc is None:
                    raise verify.VerifyError("ocrMissing")
                try:
                    return verify.verify_ocr(
                        root / "samples" / "plates",
                        lambda rid, img, script, vertical: _ocr_read(proc, rid, img, script, vertical),
                        ram_used=lambda: _tree_rss_mib(psutil.Process()))
                finally:
                    proc.close()

            return verify.run(ocr_sample, sys.stdout, "verifySample")
        if parsed.tier is None:
            parser.error("--tier is required")

        def sample() -> dict:
            import psutil

            residency, llama = build_residency(root, parsed.tier)
            baseline = probe.cuda_free_mib()
            try:
                return verify.verify_sample(
                    root / "samples", parsed.tier, residency,
                    gpu_used=lambda: max(0, (baseline or 0) - (probe.cuda_free_mib() or baseline or 0)),
                    ram_used=lambda: _tree_rss_mib(psutil.Process()))
            finally:
                llama.close()

        return verify.run(sample, sys.stdout, "verifySample")
    parser.print_usage(sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())

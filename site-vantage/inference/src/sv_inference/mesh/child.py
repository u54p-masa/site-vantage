"""面張りの子プロセスの親の側(詳細設計 §17.7.3)。

`python -m sv_inference mesh-child --job <置き場> --threads <n> --mode <build|lod|bim-fit|bim-objects>` を `childproc.py` で起動し、環境に
`OMP_NUM_THREADS` を n で足す。子の標準出力は進みの JSON の行で、親は呼び手の `on_progress` へ写す。標準エラーは
行の数だけを数えて捨てる。取り消しの印が付くと子の標準入力へ `cancel` の行を 1 回書き、2 秒で終わらなければ
子のプロセスの木を終わらせる。
"""

from __future__ import annotations

import json
import subprocess
import sys
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import IO, Callable, Literal

import sv_inference

from .. import childproc
from ..progress import CancelToken

CANCEL_GRACE_SEC = 2.0
Outcome = Literal["done", "memory", "disk", "cancelled", "modelFailed"]
_EXIT: dict[int, Outcome] = {10: "memory", 11: "disk", 12: "cancelled"}


Mode = Literal["build", "lod", "bim-fit", "bim-objects"]  # bim-fit は部材の当てはめ(詳細設計 §18.7.2)、bim-objects はオブジェクト化(§20.7.2)


def child_command(job_dir: Path, threads: int, mode: Mode = "build") -> list[str]:
    return [sys.executable, "-m", "sv_inference", "mesh-child", "--job", str(job_dir), "--threads", str(threads),
            "--mode", mode]


def package_root() -> str:
    """子が `sv_inference` を import できるように渡す置き場(パッケージの親のフォルダ。秘密を含まない)。"""
    return str(Path(sv_inference.__file__).resolve().parents[1])


@dataclass
class ChildReport:
    outcome: Outcome
    stderr_lines: int
    exit_code: int | None


def run_child(job_dir: Path, threads: int, token: CancelToken,
              on_progress: Callable[[str, float, int | None], None], *,
              command: list[str] | None = None, grace: float = CANCEL_GRACE_SEC,
              environ: dict[str, str] | None = None,
              on_spawn: Callable[[subprocess.Popen[bytes]], None] | None = None, mode: Mode = "build") -> ChildReport:
    """子を起動して終わりまで待ち、終わり方を写す。command は試験の偽の子に差し替える。"""
    extra = {"OMP_NUM_THREADS": str(threads), "PYTHONPATH": package_root(), "PYTHONUNBUFFERED": "1"}
    spawned = childproc.spawn(command or child_command(job_dir, threads, mode), env=childproc.child_env(environ, extra),
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    proc = spawned.proc
    if on_spawn is not None:
        on_spawn(proc)
    stderr_count = [0]
    killed = threading.Event()

    def read_stdout(stream: IO[bytes]) -> None:
        for line in stream:
            try:
                item = json.loads(line)
                stage, ratio = item["stage"], float(item["ratio"])
                detail = item.get("detail")
            except (ValueError, KeyError, TypeError):
                continue  # 進みの行でないものは捨てる
            if isinstance(stage, str):
                on_progress(stage, ratio, detail if isinstance(detail, int) else None)

    def read_stderr(stream: IO[bytes]) -> None:
        for _ in stream:
            stderr_count[0] += 1

    readers = [threading.Thread(target=read_stdout, args=(proc.stdout,), daemon=True),
               threading.Thread(target=read_stderr, args=(proc.stderr,), daemon=True)]
    for reader in readers:
        reader.start()

    def on_cancel() -> None:
        try:
            assert proc.stdin is not None
            proc.stdin.write(b"cancel\n")
            proc.stdin.flush()
        except (OSError, ValueError):
            pass

        def reap() -> None:
            try:
                proc.wait(timeout=grace)
            except subprocess.TimeoutExpired:
                killed.set()
                childproc.kill_tree(proc)

        threading.Thread(target=reap, name="child-reap", daemon=True).start()

    token.on_cancel(on_cancel)
    code = proc.wait()
    for reader in readers:
        reader.join(timeout=5)
    spawned.close_job()
    try:
        if proc.stdin is not None:
            proc.stdin.close()
    except OSError:  # pragma: no cover — 閉じた管の閉じ直し
        pass
    if token.cancelled or killed.is_set():
        outcome: Outcome = "cancelled"
    elif code == 0 and (job_dir / "result.svf").is_file():
        outcome = "done"
    else:
        outcome = _EXIT.get(code, "modelFailed")
    return ChildReport(outcome, stderr_count[0], code)

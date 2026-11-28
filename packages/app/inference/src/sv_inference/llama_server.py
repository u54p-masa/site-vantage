"""llama-server(Qwen3-VL の既定の実行系)の子プロセス(詳細設計 §15.1.3、機能設計 §14.3.1)。

- 引数は `--host 127.0.0.1 --port <p>`・本体と mmproj の GGUF の直接の指定・全層を GPU へ・文脈 4,096・
  `--image-min-tokens 1024`・`--no-webui`・並びの数 1。取得の機能を使う引数は渡さない。
- 鍵は起動ごとに `secrets.token_hex(32)` で作り、子の環境変数 `LLAMA_API_KEY` で渡す(コマンド行・
  ファイルに出さない)。子の環境は許した変数とこれだけで、推論の部品の鍵を含めない。
- ポートは `127.0.0.1:0` で OS に決めさせ、待ち受けの持ち主が子の pid であることを確かめる。
  違えば子を止めて別のポートで起動し直す(3 回まで)。
- 子の標準出力と標準エラーは読み捨てる(行の数だけを数える)。
"""

from __future__ import annotations

import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import IO, Callable, Mapping

from . import childproc
from .childproc import ALLOWED_ENV  # noqa: F401 — 今までの import 先(試験と呼び手)
from .residency import GpuMemoryError, ModelLoadError

CONTEXT = 4096
IMAGE_MIN_TOKENS = 1024
READY_POLL_SEC = 0.5
PORT_ATTEMPTS = 3
START_TIMEOUT_SEC = 300.0
STOP_WAIT_SEC = 5.0

_OOM_MARK = b"out of memory"


class LlamaStartError(ModelLoadError):
    """llama-server の起動・準備の失敗(読み込みの失敗)。"""


def executable(llama_dir: Path) -> Path:
    return llama_dir / ("llama-server.exe" if sys.platform == "win32" else "llama-server")


def free_port() -> int:
    """`127.0.0.1:0` に bind して OS が決めたポートを読んで閉じる。"""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def listen_owners(port: int) -> set[int | None]:
    """そのポートの待ち受けの持ち主の pid の集まり(読めない持ち主は None)。"""
    import psutil

    return {c.pid for c in psutil.net_connections(kind="tcp")
            if c.status == psutil.CONN_LISTEN and c.laddr and c.laddr.port == port}


def health_status(port: int) -> int | None:
    """`GET /health` の状態のコード。鍵は付けない(llama-server の health は鍵を要しない)。"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2) as res:
            return int(res.status)
    except urllib.error.HTTPError as err:
        return int(err.code)
    except OSError:
        return None


class LlamaServer:
    """llama-server を 1 つ持つ。start・stop は呼び手(residency)が直列にする。

    Linux の親への結び付け(`PR_SET_PDEATHSIG`)は子を起動したスレッドの終わりで効くので、子の起動は
    推論の部品の終わりまで生きる専用のスレッドで行う(要求ごとのスレッドで起動すると、その要求が
    終わったときに子が殺される)。
    """

    def __init__(self, exe: Path, model: Path, mmproj: Path, *,
                 popen: Callable[..., subprocess.Popen[bytes]] = subprocess.Popen,
                 owners: Callable[[int], set[int | None]] = listen_owners,
                 health: Callable[[int], int | None] = health_status,
                 port_finder: Callable[[], int] = free_port,
                 sleep: Callable[[float], None] = time.sleep,
                 clock: Callable[[], float] = time.monotonic,
                 environ: Mapping[str, str] | None = None,
                 start_timeout: float = START_TIMEOUT_SEC) -> None:
        self._exe, self._model, self._mmproj = exe, model, mmproj
        self._popen, self._owners, self._health = popen, owners, health
        self._port_finder, self._sleep, self._clock = port_finder, sleep, clock
        self._environ = os.environ if environ is None else environ
        self._start_timeout = start_timeout
        self._proc: subprocess.Popen[bytes] | None = None
        self._key: str | None = None
        self._port: int | None = None
        self._spawned: childproc.Spawned | None = None
        self._oom = threading.Event()
        self._drainer: threading.Thread | None = None
        self.output_lines = 0  # 読み捨てた行の数(中身は控えない)

    def __repr__(self) -> str:  # 鍵を出さない
        return "LlamaServer()"

    @property
    def running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    @property
    def port(self) -> int | None:
        return self._port

    def base_url(self) -> str:
        if self._port is None:
            raise LlamaStartError("not started")
        return f"http://127.0.0.1:{self._port}"

    def authorization(self) -> dict[str, str]:
        if self._key is None:
            raise LlamaStartError("not started")
        return {"Authorization": f"Bearer {self._key}"}

    def args(self, port: int) -> list[str]:
        return [str(self._exe), "--host", "127.0.0.1", "--port", str(port), "-m", str(self._model),
                "--mmproj", str(self._mmproj), "--n-gpu-layers", "all", "--ctx-size", str(CONTEXT),
                "--image-min-tokens", str(IMAGE_MIN_TOKENS), "--no-webui", "--parallel", "1"]

    def child_env(self, key: str) -> dict[str, str]:
        return childproc.child_env(self._environ, {"LLAMA_API_KEY": key})

    def start(self) -> None:
        """起動して準備を待つ。持ち主の食い違いは 3 回まで別のポートでやり直す。"""
        self.stop()
        deadline = self._clock() + self._start_timeout
        for _ in range(PORT_ATTEMPTS):
            if self._attempt(deadline):
                return
        raise LlamaStartError("port owner mismatch")

    def _attempt(self, deadline: float) -> bool:
        port = self._port_finder()
        key = secrets.token_hex(32)
        self._oom.clear()
        proc = self._spawn(port, key)
        self._proc, self._key, self._port = proc, key, port
        while True:
            if proc.poll() is not None:
                self.stop()
                if self._drainer is not None:  # 終わりの行(メモリ不足の印)を読み切る
                    self._drainer.join(timeout=1.0)
                if self._oom.is_set():
                    raise GpuMemoryError("llama-server out of memory")
                raise LlamaStartError("llama-server exited")
            owners = self._owners(port)
            if owners and owners != {proc.pid}:
                self.stop()
                return False
            if owners and self._health(port) == 200:
                return True
            if self._clock() >= deadline:
                self.stop()
                raise LlamaStartError("llama-server start timeout")
            self._sleep(READY_POLL_SEC)

    def _spawn(self, port: int, key: str) -> subprocess.Popen[bytes]:
        """推論の部品の終わりまで生きるスレッドから起動する(`childproc.spawn`。§17.7.1)。"""
        self._spawned = childproc.spawn(self.args(port), env=self.child_env(key), popen=self._popen,
                                        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        proc = self._spawned.proc
        self._drainer = None
        if proc.stdout is not None:
            self._drainer = threading.Thread(target=self._drain, args=(proc.stdout,), daemon=True)
            self._drainer.start()
        return proc

    def _drain(self, stream: IO[bytes]) -> None:
        """出力を行の数だけ数えて捨てる。GPU のメモリ不足の印だけを見る(中身は控えない)。"""
        try:
            for line in stream:
                self.output_lines += 1
                if _OOM_MARK in line.lower():
                    self._oom.set()
        except (OSError, ValueError):
            pass

    def stop(self) -> None:
        """子を止める(終わらなければ 5 秒で kill)。鍵を捨てる。"""
        proc, self._proc = self._proc, None
        self._key = None
        self._port = None
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=STOP_WAIT_SEC)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        if self._spawned is not None:
            self._spawned.close_job()
            self._spawned = None

    def close(self) -> None:
        self.stop()

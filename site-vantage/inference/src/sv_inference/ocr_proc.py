"""OCR の子プロセス(詳細設計 §16.4.5、機能設計 §15.6.2)。起動・枠のやり取り・時間切れ・止め・起動の失敗の数え。

- 起動: 最初の `ocr` の要求で `versions/<版>/ocr/.venv` の Python で `-m sv_ocr --models <重みの置き場>` を、`ocr/src`
  を作業のフォルダにして起動する(`--model <名前>@<revision>` を 3 つ足す)。環境は §15.3.1 の許した変数から
  `HF_HOME` を除いたものに `OMP_NUM_THREADS=4`・`MKL_NUM_THREADS=4`・`FLAGS_use_mkldnn=1` を足したもので、鍵を含めない。
  親への結び付けと残りの片付けは llama-server と同じ(Linux は `PR_SET_PDEATHSIG`、Windows は Job Object)。
- 枠: 標準入出力の長さ付きの枠(`sv_ocr/frames.py` と同じ規則。sv_ocr を import しないので同じものをここに持つ)。
- 時間: 準備の枠は 120 秒、1 要求 30 秒。超えたら子を止めて `timeout` とし、次の要求で起動し直す。
- 起動の失敗: 準備の前の終わり・準備の時間切れ・準備の枠の形の不正を 1 回と数え、続けて 2 回で以後は起動せずに
  `OcrStartError`(503 ocrStart)。準備まで進めば数えを 0 に戻す。
- 子が要求の間に終わったら、その要求を `modelFailed` とし、起動の失敗に数えない。
- 取り消しは子を止め、止めた要求は `cancelled`。
- 標準エラーは行の数だけを数えて捨てる。受けた画像と読んだ文字列をファイルとログに書かない。
"""

from __future__ import annotations

import json
import os
import queue
import struct
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO, Any, Callable, Literal, Mapping

# 親への結び付けは llama-server・面張りの子と同じ childproc.py の部品(詳細設計 §17.7.1)。起動は platform を
# 試験から差し替えるため、ここで組み立てる
from .childproc import ALLOWED_ENV
from .childproc import WindowsJob as _WindowsJob
from .childproc import set_parent_death_signal as _set_parent_death_signal

HEADER_MAX = 64 * 1024
BLOB_MAX = 8 * 1024 * 1024
READY_TIMEOUT_SEC = 120.0
REQUEST_TIMEOUT_SEC = 30.0
START_FAILURES_MAX = 2
THREADS = 4
POLL_SEC = 0.05
STOP_WAIT_SEC = 5.0
_LEN = struct.Struct("<I")
_CREATE_NO_WINDOW = 0x08000000

CHILD_ENV = tuple(name for name in ALLOWED_ENV if name != "HF_HOME")
THREAD_ENV = {"OMP_NUM_THREADS": str(THREADS), "MKL_NUM_THREADS": str(THREADS), "FLAGS_use_mkldnn": "1"}

Status = Literal["ok", "badFormat", "timeout", "modelFailed", "cancelled"]


class FrameError(ValueError):
    """枠の形の不正・途中の終わり・上限の超え。"""


class OcrStartError(Exception):
    """OCR の子が続けて 2 回起動に失敗した(503 ocrStart)。"""


# ---- 枠(sv_ocr/frames.py と同じ規則) ----

def encode_header(header: dict[str, Any]) -> bytes:
    return json.dumps(header, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def build_frame(header: dict[str, Any], blob: bytes = b"") -> bytes:
    head = encode_header(header)
    if len(head) > HEADER_MAX or len(blob) > BLOB_MAX:
        raise FrameError("frame too large")
    return b"".join([_LEN.pack(len(head)), head, _LEN.pack(len(blob)), blob])


def _exact(stream: IO[bytes], size: int) -> bytes:
    parts: list[bytes] = []
    left = size
    while left > 0:
        chunk = stream.read(left)
        if not chunk:
            raise FrameError("truncated frame")
        parts.append(chunk)
        left -= len(chunk)
    return b"".join(parts)


def read_frame(stream: IO[bytes]) -> tuple[bytes, bytes] | None:
    """枠を 1 つ読む。枠の始めで終わっていれば None。長さは読む前に上限と比べる。"""
    first = stream.read(1)
    if not first:
        return None
    (head_len,) = _LEN.unpack(first + _exact(stream, _LEN.size - 1))
    if head_len > HEADER_MAX:
        raise FrameError("header too large")
    head = _exact(stream, head_len)
    (blob_len,) = _LEN.unpack(_exact(stream, _LEN.size))
    if blob_len > BLOB_MAX:
        raise FrameError("blob too large")
    return head, _exact(stream, blob_len)


def decode_header(head: bytes) -> dict[str, Any]:
    try:
        value = json.loads(head.decode("utf-8"))
    except ValueError:
        raise FrameError("bad header") from None
    if not isinstance(value, dict):
        raise FrameError("header is not an object")
    return value


# ---- 子プロセス ----

@dataclass
class OcrResult:
    status: Status
    lines: list[dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class OcrModel:
    name: str
    revision: str


def venv_python(ocr_dir: Path, platform: str = sys.platform) -> Path:
    """`versions/<版>/ocr/.venv` の Python。"""
    venv = ocr_dir / ".venv"
    return venv / "Scripts" / "python.exe" if platform == "win32" else venv / "bin" / "python"


def _is_line(value: object) -> bool:
    if not isinstance(value, dict) or set(value) != {"text", "score", "poly", "vertical"}:
        return False
    poly = value["poly"]
    return (isinstance(value["text"], str) and isinstance(value["score"], (int, float))
            and not isinstance(value["score"], bool) and isinstance(value["vertical"], bool)
            and isinstance(poly, list) and len(poly) == 4
            and all(isinstance(p, list) and len(p) == 2 and all(isinstance(c, (int, float)) for c in p) for p in poly))


class OcrProcess:
    """OCR の子を 1 つ持つ。read は 1 つずつ(cpu の通り道が直列にする)、cancel は別のスレッドから呼べる。

    Linux の親への結び付けは子を起動したスレッドの終わりで効くので、llama-server と同じく子の起動は推論の部品の
    終わりまで生きる専用のスレッドで行う。
    """

    def __init__(self, ocr_dir: Path, models_dir: Path, models: list[OcrModel], *,
                 python: Path | None = None,
                 popen: Callable[..., subprocess.Popen[bytes]] = subprocess.Popen,
                 environ: Mapping[str, str] | None = None,
                 clock: Callable[[], float] = time.monotonic,
                 platform: str = sys.platform,
                 ready_timeout: float = READY_TIMEOUT_SEC,
                 request_timeout: float = REQUEST_TIMEOUT_SEC) -> None:
        self._ocr_dir = ocr_dir
        self._models_dir = models_dir
        self._models = list(models)
        self._python = python if python is not None else venv_python(ocr_dir, platform)
        self._popen = popen
        self._environ = os.environ if environ is None else environ
        self._clock = clock
        self._platform = platform
        self._ready_timeout = ready_timeout
        self._request_timeout = request_timeout
        self._spawner = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ocr-spawn")
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[bytes] | None = None
        self._frames: queue.Queue[tuple[bytes, bytes] | None] = queue.Queue()
        self._job: Any = None
        self._cancelled = threading.Event()
        self._failures = 0
        self.disabled = False
        self.ready_models: list[Any] = []
        self.stderr_lines = 0  # 読み捨てた行の数(中身は控えない)
        self.starts = 0

    def __repr__(self) -> str:
        return "OcrProcess()"

    @property
    def running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def args(self) -> list[str]:
        out = [str(self._python), "-m", "sv_ocr", "--models", str(self._models_dir)]
        for model in self._models:
            out += ["--model", f"{model.name}@{model.revision}"]
        return out

    def child_env(self) -> dict[str, str]:
        env = {name: self._environ[name] for name in CHILD_ENV if name in self._environ}
        env.update(THREAD_ENV)
        return env

    # ---- 起動 ----

    def _spawn(self) -> subprocess.Popen[bytes]:
        kwargs: dict[str, Any] = {"stdin": subprocess.PIPE, "stdout": subprocess.PIPE, "stderr": subprocess.PIPE,
                                  "env": self.child_env(), "cwd": str(self._ocr_dir / "src"), "close_fds": True}
        if self._platform == "win32":
            kwargs["creationflags"] = _CREATE_NO_WINDOW
        else:
            kwargs["preexec_fn"] = _set_parent_death_signal
        proc = self._popen(self.args(), **kwargs)
        if self._platform == "win32":  # pragma: no cover — Windows だけ。GPU の PC の確かめで見る
            self._job = _WindowsJob()
            self._job.assign(proc)
        return proc

    def _pump(self, proc: subprocess.Popen[bytes], frames: "queue.Queue[tuple[bytes, bytes] | None]") -> None:
        """子の標準出力の枠を読み、待ち行列へ入れる。終わり・壊れた枠は None を入れて終える。"""
        try:
            assert proc.stdout is not None
            while True:
                frame = read_frame(proc.stdout)
                if frame is None:
                    break
                frames.put(frame)
        except (FrameError, OSError, ValueError):
            pass
        frames.put(None)

    def _drain(self, stream: IO[bytes]) -> None:
        try:
            for _ in stream:
                self.stderr_lines += 1
        except (OSError, ValueError):
            pass

    def _wait_frame(self, frames: "queue.Queue[tuple[bytes, bytes] | None]",
                    timeout: float) -> tuple[bytes, bytes] | None | Literal["timeout", "cancelled"]:
        deadline = self._clock() + timeout
        while True:
            if self._cancelled.is_set():
                return "cancelled"
            try:
                got = frames.get(timeout=POLL_SEC)
            except queue.Empty:
                pass
            else:  # 取り消しで止めた子の終わりは取り消しとして扱う
                return "cancelled" if got is None and self._cancelled.is_set() else got
            if self._clock() >= deadline:
                return "timeout"

    def _start(self) -> bool:
        """起動して準備の枠を待つ。準備まで進めば真。失敗は数え、続けて 2 回で以後は起動しない。"""
        self.starts += 1
        frames: queue.Queue[tuple[bytes, bytes] | None] = queue.Queue()
        try:
            proc = self._spawner.submit(self._spawn).result()
        except OSError:
            return self._start_failed()
        self._proc, self._frames = proc, frames
        threading.Thread(target=self._pump, args=(proc, frames), name="ocr-out", daemon=True).start()
        if proc.stderr is not None:
            threading.Thread(target=self._drain, args=(proc.stderr,), name="ocr-err", daemon=True).start()
        got = self._wait_frame(frames, self._ready_timeout)
        if got == "cancelled":
            self.stop()
            return False
        ready = None
        if isinstance(got, tuple):
            try:
                ready = decode_header(got[0])
            except FrameError:
                ready = None
        if (ready is None or set(ready) != {"ready", "models"} or ready["ready"] is not True
                or not isinstance(ready["models"], list)):
            self.stop()
            return self._start_failed()
        self.ready_models = list(ready["models"])
        self._failures = 0
        return True

    def _start_failed(self) -> bool:
        self._failures += 1
        if self._failures >= START_FAILURES_MAX:
            self.disabled = True
            raise OcrStartError("ocr child failed to start")
        return False

    # ---- 読み ----

    def read(self, request_id: int, width: int, height: int, script: str, vertical: bool, rgb: bytes) -> OcrResult:
        """1 枚を読む。起動に続けて 2 回失敗していれば OcrStartError。"""
        with self._lock:
            self._cancelled.clear()
            if self.disabled:
                raise OcrStartError("ocr child disabled")
            if not self.running:
                self.stop()
                if not self._start():
                    return OcrResult("cancelled" if self._cancelled.is_set() else "modelFailed")
            proc = self._proc
            assert proc is not None and proc.stdin is not None
            try:
                frame = build_frame({"id": request_id, "width": width, "height": height, "script": script,
                                     "vertical": vertical}, rgb)
            except FrameError:
                return OcrResult("badFormat")
            try:
                proc.stdin.write(frame)
                proc.stdin.flush()
            except (OSError, ValueError):
                self.stop()
                return OcrResult("modelFailed")
            got = self._wait_frame(self._frames, self._request_timeout)
            if got == "cancelled":
                self.stop()
                return OcrResult("cancelled")
            if got == "timeout":
                self.stop()
                return OcrResult("timeout")
            if got is None:  # 子が要求の間に終わった・壊れた枠を書いた
                self.stop()
                return OcrResult("modelFailed")
            return self._reply(got, request_id)

    def _reply(self, frame: tuple[bytes, bytes], request_id: int) -> OcrResult:
        try:
            header = decode_header(frame[0])
        except FrameError:
            self.stop()
            return OcrResult("modelFailed")
        status, lines = header.get("status"), header.get("lines")
        if (set(header) != {"id", "status", "lines"} or header.get("id") != request_id or frame[1]
                or status not in ("ok", "badFormat", "modelFailed") or not isinstance(lines, list)
                or not all(_is_line(line) for line in lines)):
            self.stop()
            return OcrResult("modelFailed")
        return OcrResult(status, list(lines) if status == "ok" else [])

    # ---- 止め ----

    def cancel(self) -> None:
        """今の要求を取り消す(子を止める)。読みは cancelled を返す。"""
        self._cancelled.set()
        self._kill()

    def _kill(self) -> None:
        proc = self._proc
        if proc is not None and proc.poll() is None:
            try:
                proc.kill()
            except OSError:
                pass

    def stop(self) -> None:
        """子を止めて待つ(すでに終わっていれば何もしない)。"""
        proc, self._proc = self._proc, None
        if proc is not None:
            if proc.poll() is None:
                try:
                    proc.kill()
                except OSError:
                    pass
            try:
                proc.wait(timeout=STOP_WAIT_SEC)
            except subprocess.TimeoutExpired:  # pragma: no cover — kill の後に終わらないことは無い
                pass
            for stream in (proc.stdin, proc.stdout, proc.stderr):
                try:
                    if stream is not None:
                        stream.close()
                except OSError:
                    pass
        if self._job is not None:  # pragma: no cover — Windows だけ
            self._job.close()
            self._job = None

    def close(self) -> None:
        """推論の部品の終わり。子を止め、起動のスレッドを畳む。"""
        self._cancelled.set()
        self.stop()
        self._spawner.shutdown(wait=False)

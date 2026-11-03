"""子プロセスの起動と結び付けと終わらせ方(詳細設計 §17.7.1・§17.7.3、機能設計 §14.3.1)。

llama-server と面張りの子が共有する。

- 環境: 許した変数(`ALLOWED_ENV`)と呼び手が足す変数だけを渡す。推論の部品の鍵を含めない。
- 親への結び付け: Windows は `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` の Job Object、Linux は `PR_SET_PDEATHSIG`。
  `PR_SET_PDEATHSIG` は子を起動したスレッドの終わりで効くので、子は推論の部品の終わりまで生きる 1 本の
  スレッド(`spawn` の中の実行器)から起動する(要求ごとのスレッドで起動すると、その要求の終わりで子が殺される)。
- 終わらせ方: 猶予の後に子のプロセスの木(孫を含む)を終わらせる。
"""

from __future__ import annotations

import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Mapping

# 詳細設計 §15.3.1 の許した変数
ALLOWED_ENV = ("SystemRoot", "TEMP", "TMP", "PATH", "HF_HOME", "HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE",
               "HF_HUB_DISABLE_TELEMETRY", "PYTHONUNBUFFERED", "CUDA_VISIBLE_DEVICES")

CREATE_NO_WINDOW = 0x08000000

_spawner = ThreadPoolExecutor(max_workers=1, thread_name_prefix="child-spawn")


def child_env(environ: Mapping[str, str] | None = None, extra: Mapping[str, str] | None = None) -> dict[str, str]:
    """許した変数だけを写し、呼び手の変数を足す。"""
    source = os.environ if environ is None else environ
    env = {name: source[name] for name in ALLOWED_ENV if name in source}
    env.update(extra or {})
    return env


def set_parent_death_signal() -> None:  # pragma: no cover — 子の側で動く(Linux)
    import ctypes
    import signal

    libc = ctypes.CDLL("libc.so.6", use_errno=True)
    libc.prctl(1, signal.SIGKILL)  # PR_SET_PDEATHSIG


class WindowsJob:  # pragma: no cover — Windows だけ。GPU の PC の確かめで見る
    """子を `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` の Job Object に入れ、推論の部品の終わりで子も終わらせる。"""

    def __init__(self) -> None:
        import ctypes
        from ctypes import wintypes

        class _Basic(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                        ("SchedulingClass", wintypes.DWORD)]

        class _Io(ctypes.Structure):
            _fields_ = [(n, ctypes.c_uint64) for n in ("ReadOperationCount", "WriteOperationCount",
                                                       "OtherOperationCount", "ReadTransferCount",
                                                       "WriteTransferCount", "OtherTransferCount")]

        class _Extended(ctypes.Structure):
            _fields_ = [("BasicLimitInformation", _Basic), ("IoInfo", _Io),
                        ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                        ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

        self._kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self._handle = self._kernel32.CreateJobObjectW(None, None)
        info = _Extended()
        info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not self._kernel32.SetInformationJobObject(self._handle, 9, ctypes.byref(info), ctypes.sizeof(info)):
            raise OSError("SetInformationJobObject failed")

    def assign(self, proc: subprocess.Popen[bytes]) -> None:
        if not self._kernel32.AssignProcessToJobObject(self._handle, int(proc._handle)):  # type: ignore[attr-defined]
            raise OSError("AssignProcessToJobObject failed")

    def close(self) -> None:
        self._kernel32.CloseHandle(self._handle)


class Spawned:
    """起動した子と、Windows の Job Object(閉じると子が終わる)。"""

    def __init__(self, proc: subprocess.Popen[bytes], job: Any) -> None:
        self.proc = proc
        self.job = job

    def close_job(self) -> None:
        if self.job is not None:  # pragma: no cover — Windows だけ
            self.job.close()
            self.job = None


def _spawn_here(args: list[str], popen: Callable[..., subprocess.Popen[bytes]], kwargs: dict[str, Any]) -> Spawned:
    if sys.platform == "win32":  # pragma: no cover
        kwargs["creationflags"] = kwargs.get("creationflags", 0) | CREATE_NO_WINDOW
    else:
        kwargs["preexec_fn"] = set_parent_death_signal
    proc = popen(args, **kwargs)
    job = None
    if sys.platform == "win32":  # pragma: no cover
        job = WindowsJob()
        job.assign(proc)
    return Spawned(proc, job)


def spawn(args: list[str], *, env: Mapping[str, str],
          popen: Callable[..., subprocess.Popen[bytes]] = subprocess.Popen, **kwargs: Any) -> Spawned:
    """長命なスレッドから子を起動し、親へ結び付ける。env は `child_env` で作ったものを渡す。"""
    options = {"env": dict(env), "close_fds": True, **kwargs}
    return _spawner.submit(_spawn_here, args, popen, options).result()


def kill_tree(proc: subprocess.Popen[bytes], wait: float = 5.0) -> None:
    """子と孫を終わらせる。既に終わっていれば何もしない(孫は psutil で引けた分だけ)。"""
    import psutil

    try:
        parent = psutil.Process(proc.pid)
        family = parent.children(recursive=True)
    except psutil.Error:
        family = []
    for member in family:
        try:
            member.kill()
        except psutil.Error:
            pass
    if proc.poll() is None:
        proc.kill()
    try:
        proc.wait(timeout=wait)
    except subprocess.TimeoutExpired:  # pragma: no cover — kill の後に終わらない子は無い
        pass
    psutil.wait_procs(family, timeout=wait)

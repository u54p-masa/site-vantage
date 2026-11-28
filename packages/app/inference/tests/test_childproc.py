"""childproc.py の子の起動・結び付け・終わらせ方(詳細設計 §17.7.1・§17.7.3)。"""

from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import psutil
import pytest

from sv_inference import childproc, llama_server

FAKE = Path(__file__).parent / "fakes" / "child.py"


@pytest.mark.skipif(sys.platform != "linux", reason="PR_SET_PDEATHSIG は Linux")
def test_ut_2178_childproc(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2178 childproc は許した環境変数だけで子を起動し、親へ結び付け、猶予の後にプロセスの木を終わらせる。"""
    monkeypatch.setenv("SECRET_X", "zz-secret")
    out = tmp_path / "env.json"
    env = childproc.child_env(None, {"OMP_NUM_THREADS": "3"})
    spawned = childproc.spawn([sys.executable, str(FAKE), "env", str(out)], env=env)
    assert spawned.proc.wait(timeout=20) == 0
    record = json.loads(out.read_text())
    assert "SECRET_X" not in record["env"] and record["env"]["OMP_NUM_THREADS"] == "3"
    assert record["pdeathsig"] == int(signal.SIGKILL)
    grand_file = tmp_path / "grand"
    spawned = childproc.spawn([sys.executable, str(FAKE), "hang", str(grand_file)], env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.DEVNULL)
    deadline = time.monotonic() + 20
    while not grand_file.exists() or not grand_file.read_text():
        assert time.monotonic() < deadline
        time.sleep(0.05)
    grand = int(grand_file.read_text())
    childproc.kill_tree(spawned.proc)
    assert spawned.proc.poll() is not None
    assert not psutil.pid_exists(grand) or psutil.Process(grand).status() == psutil.STATUS_ZOMBIE


def test_ut_2178_llama_uses_same_spawn(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """UT-2178 llama_server.py の起動も同じ関数(childproc.spawn と child_env)を使う。"""
    calls: list[list[str]] = []
    real = childproc.spawn

    def record(args: list[str], **kwargs):  # type: ignore[no-untyped-def]
        calls.append(args)
        return real([sys.executable, "-c", "pass"], **kwargs)

    monkeypatch.setattr(childproc, "spawn", record)
    server = llama_server.LlamaServer(tmp_path / "llama-server", tmp_path / "m.gguf", tmp_path / "mm.gguf",
                                      owners=lambda port: set(), port_finder=lambda: 5000, sleep=lambda s: None,
                                      start_timeout=0.0)
    with pytest.raises(llama_server.LlamaStartError):
        server.start()
    assert calls and calls[0][0].endswith("llama-server")
    assert server.child_env("k") == childproc.child_env(os.environ, {"LLAMA_API_KEY": "k"})
    assert llama_server.ALLOWED_ENV is childproc.ALLOWED_ENV

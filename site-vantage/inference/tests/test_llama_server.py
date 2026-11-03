"""llama_server.py の起動の引数・環境・鍵・待ち受けの持ち主(詳細設計 §15.1.3、機能設計 §14.3.1)。

偽の llama-server(fake_llama_server.py)を、版の環境の `llama/llama-server` と同じ置き方で起動する。
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import pytest

from sv_inference import llama_server
from sv_inference.llama_server import ALLOWED_ENV, LlamaServer, LlamaStartError
from sv_inference.residency import GpuMemoryError

FAKE = Path(__file__).parent / "fake_llama_server.py"
MARK = "zz-inference-key-marker"


def _exe(tmp_path: Path) -> Path:
    llama_dir = tmp_path / "llama"
    llama_dir.mkdir()
    exe = llama_server.executable(llama_dir)
    exe.write_text(f"#!{sys.executable}\nimport runpy\nrunpy.run_path({str(FAKE)!r}, run_name='__main__')\n")
    exe.chmod(0o755)
    return exe


def _records(model: Path) -> list[dict[str, Any]]:
    files = sorted(model.parent.glob(model.name + ".*.json"), key=lambda p: p.stat().st_mtime)
    return [json.loads(p.read_text()) for p in files]


class Spawned:
    """起動した子を控える popen の包み(子が残らないことを確かめる)。"""

    def __init__(self) -> None:
        self.procs: list[subprocess.Popen[bytes]] = []

    def __call__(self, *args: Any, **kwargs: Any) -> subprocess.Popen[bytes]:
        proc = subprocess.Popen(*args, **kwargs)
        self.procs.append(proc)
        return proc

    def all_ended(self) -> bool:
        return all(p.poll() is not None for p in self.procs)


def _server(tmp_path: Path, model_name: str = "model.gguf", **kwargs: Any) -> tuple[LlamaServer, Path, Spawned]:
    exe = _exe(tmp_path)
    model = tmp_path / model_name
    spawned = Spawned()
    environ = {"PATH": os.environ.get("PATH", ""), "HF_HOME": str(tmp_path), "SV_INFERENCE_KEY": MARK,
               "HF_TOKEN": MARK, "CUDA_VISIBLE_DEVICES": "0"}
    kwargs.setdefault("sleep", lambda s: time.sleep(0.05))
    kwargs.setdefault("start_timeout", 20.0)
    srv = LlamaServer(exe, model, tmp_path / "mmproj.gguf", popen=spawned, environ=environ, **kwargs)
    return srv, model, spawned


def _post(srv: LlamaServer, headers: dict[str, str]) -> int:
    req = urllib.request.Request(srv.base_url() + "/v1/chat/completions", data=b"{}", method="POST",
                                 headers={"Content-Type": "application/json", **headers})
    try:
        with urllib.request.urlopen(req, timeout=5) as res:
            return int(res.status)
    except urllib.error.HTTPError as err:
        return int(err.code)


def test_ut_1737_args_env_and_key(tmp_path: Path) -> None:
    """UT-1737 llama-server は 127.0.0.1 と起動ごとの鍵で起動し、鍵をコマンド行に出さない。"""
    srv, model, spawned = _server(tmp_path)
    try:
        srv.start()
        assert _post(srv, srv.authorization()) == 200
        assert _post(srv, {}) == 401
        first_header = srv.authorization()["Authorization"]
        srv.stop()
        srv.start()
        assert _post(srv, srv.authorization()) == 200
        assert srv.authorization()["Authorization"] != first_header  # 3. 2 回の鍵が違う
    finally:
        srv.close()
    records = _records(model)
    assert len(records) == 2
    for rec in records:
        argv, env = rec["argv"], rec["env"]
        assert argv[argv.index("--host") + 1] == "127.0.0.1"
        assert "--port" in argv and argv[argv.index("-m") + 1] == str(model)
        assert argv[argv.index("--mmproj") + 1] == str(tmp_path / "mmproj.gguf")
        assert argv[argv.index("--image-min-tokens") + 1] == "1024" and "--no-webui" in argv
        assert argv[argv.index("--ctx-size") + 1] == "4096" and argv[argv.index("--parallel") + 1] == "1"
        assert argv[argv.index("--n-gpu-layers") + 1] == "all"
        assert not {"-hf", "--hf-repo", "-mu", "--model-url", "--hf-token", "--api-key"} & set(argv)
        assert env["LLAMA_API_KEY"] not in " ".join(argv)
        assert set(env) - {"LC_CTYPE"} <= set(ALLOWED_ENV) | {"LLAMA_API_KEY"}  # LC_CTYPE は Python が足す
        assert MARK not in json.dumps(env) and len(env["LLAMA_API_KEY"]) == 64
    assert records[0]["env"]["LLAMA_API_KEY"] != records[1]["env"]["LLAMA_API_KEY"]
    # 4. 偽の出力は行の数だけを数えて捨て、中身を控えない
    assert srv.output_lines >= 4
    assert "fake-output-line" not in repr(vars(srv))
    assert MARK not in repr(srv) and spawned.all_ended()


def test_ut_1738_owner_mismatch_retries(tmp_path: Path) -> None:
    """UT-1738 llama-server の待ち受けの持ち主が子でなければ別のポートで 3 回まで起動し直す。"""
    real = llama_server.listen_owners

    # a. 子の pid
    (tmp_path / "a").mkdir()
    srv, _, spawned = _server(tmp_path / "a")
    srv.start()
    assert srv.running and len(spawned.procs) == 1
    srv.close()
    assert spawned.all_ended()

    # b. 1 回目だけ別の pid
    attempts = {"n": 0}

    def ports() -> int:
        attempts["n"] += 1
        return llama_server.free_port()

    def owners_b(port: int) -> set[int | None]:
        return {1} if attempts["n"] == 1 else real(port)

    (tmp_path / "b").mkdir()
    srv, _, spawned = _server(tmp_path / "b", owners=owners_b, port_finder=ports)
    srv.start()
    assert attempts["n"] == 2 and srv.running and spawned.procs[0].poll() is not None
    ports_used = {srv.port}
    srv.close()
    assert spawned.all_ended() and len(ports_used) == 1

    # c. 3 回とも別の pid
    (tmp_path / "c").mkdir()
    srv, _, spawned = _server(tmp_path / "c", owners=lambda port: {1})
    with pytest.raises(LlamaStartError):
        srv.start()
    assert len(spawned.procs) == 3 and spawned.all_ended()
    srv.close()

    # d. 子が /health の前に終わる
    (tmp_path / "d").mkdir()
    srv, _, spawned = _server(tmp_path / "d", model_name="exit.gguf")
    with pytest.raises(LlamaStartError):
        srv.start()
    assert spawned.all_ended()
    srv.close()


def test_llama_server_failures(tmp_path: Path) -> None:
    """メモリ不足の終わりは GpuMemoryError、準備の時間切れは読み込みの失敗(詳細設計 §15.1.3)。"""
    (tmp_path / "oom").mkdir()
    srv, _, spawned = _server(tmp_path / "oom", model_name="oom.gguf")
    with pytest.raises(GpuMemoryError):
        srv.start()
    srv.close()
    (tmp_path / "slow").mkdir()
    srv, _, spawned = _server(tmp_path / "slow", health=lambda port: 503, start_timeout=0.3)
    with pytest.raises(LlamaStartError):
        srv.start()
    assert spawned.all_ended()
    with pytest.raises(LlamaStartError):
        srv.base_url()
    with pytest.raises(LlamaStartError):
        srv.authorization()
    srv.close()
    assert llama_server.health_status(llama_server.free_port()) is None


def test_llama_server_kill_after_wait(tmp_path: Path) -> None:
    """terminate で終わらない子は kill する(詳細設計 §15.1.3 の止め)。"""

    class Stubborn:
        def __init__(self) -> None:
            self.calls: list[str] = []
            self._done = False

        def poll(self) -> int | None:
            return 0 if self._done else None

        def terminate(self) -> None:
            self.calls.append("terminate")

        def wait(self, timeout: float | None = None) -> int:
            if timeout is not None:
                raise subprocess.TimeoutExpired("x", timeout)
            self._done = True
            return 0

        def kill(self) -> None:
            self.calls.append("kill")

    srv, _, _ = _server(tmp_path)
    stub = Stubborn()
    srv._proc = stub  # type: ignore[assignment]
    srv.stop()
    assert stub.calls == ["terminate", "kill"] and stub.poll() == 0
    srv.close()

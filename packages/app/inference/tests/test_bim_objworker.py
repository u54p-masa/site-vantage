"""bim/objworker.py の塊の面張りの孫・時間切れ・作り直し(詳細設計 §20.7.2・§20.11)。

孫の面張りは tests/fakes/objbuild.py の関数に差し替える(`--build <ファイル>:<関数>`)。塊の通し番号は種(seed)で見分ける。
"""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any

import numpy as np
import psutil
import pytest

import bim_room
from fakes import objbuild
from sv_inference.bim import objects, objworker
from sv_inference.bim.params import ObjBox
from sv_inference.progress import Cancelled, CancelToken

THREE = [((1.0, 1.0, 0.0), (0.3, 0.3, 0.3)), ((3.0, 1.0, 0.0), (0.3, 0.3, 0.3)), ((1.0, 3.0, 0.0), (0.3, 0.3, 0.3))]


class Recording:
    """objworker.Worker を包み、塊ごとの孫のプロセスの ID を控える(run・close は Worker のものをそのまま呼ぶ)。"""

    made: list["Recording"] = []

    def __init__(self, timeout: float, build: str | None) -> None:
        self.inner = objworker.Worker(timeout, build=build)
        self.pids: list[int | None] = []
        Recording.made.append(self)

    def run(self, task: Path, check: Any = lambda: None) -> str:
        outcome = self.inner.run(task, check)
        self.pids.append(self.inner.pid)
        return outcome

    def close(self) -> None:
        self.inner.close()


def _run(tmp_path: Path, build: str, timeout: float = 300) -> tuple[int, dict[str, Any], list[Recording]]:
    Recording.made = []
    pts, cols, members = bim_room.floor_scene(THREE, spacing=0.02)
    cond = {**bim_room.OBJECT_CONDITIONS, "clusterTimeout": timeout}
    bim_room.scene_job(tmp_path, pts, cols, members, panoramas=[], conditions=cond)
    code = objects.run_job(tmp_path, 1, lambda *a: None, CancelToken(0), worker_build=f"{objbuild.PATH}:{build}",
                           worker_factory=Recording)
    head, _ = objects.parse_result((tmp_path / "result.svf").read_bytes()) if code == 0 else ({}, [])
    return code, head, Recording.made


def test_ut_2744_timeout(tmp_path: Path) -> None:
    """UT-2744 孫が 1 つの塊の時間の上限を超えたら終わらせて作り直し、その塊を timeout で飛ばして次へ進む。"""
    code, head, made = _run(tmp_path, "sleep_second", timeout=1)
    assert code == 0 and len(head["objects"]) == 2 and head["stats"]["skipped"]["timeout"] == 1
    pids = made[0].pids
    assert pids[0] is not None and pids[1] is None and pids[2] is not None and pids[2] != pids[0]
    for pid in (pids[0], pids[2]):
        assert not psutil.pid_exists(pid) or psutil.Process(pid).status() == psutil.STATUS_ZOMBIE


def test_ut_2745_failed_and_empty(tmp_path: Path) -> None:
    """UT-2745 孫の例外は failed、面が 0 は empty で飛ばし、全部を飛ばしても ok で空の列を返す。"""
    code, head, _ = _run(tmp_path / "a", "fail_then_empty")  # a
    assert code == 0 and len(head["objects"]) == 1
    assert head["stats"]["skipped"] == {"tooLarge": 0, "timeout": 0, "failed": 1, "empty": 1}
    code, head, _ = _run(tmp_path / "b", "always_fail")  # b
    assert code == 0 and head["status"] == "ok" and head["objects"] == [] and head["stats"]["skipped"]["failed"] == 3


def test_ut_2745_worker_main(tmp_path: Path) -> None:
    """UT-2745 孫の入口は ready の後に置き場ごとに ok・empty・failed の 1 行を返し、例外の文を出さない。"""
    box = ObjBox((0.0, 0.0, 0.0), (0.1, 0.1, 0.1), 0.0)
    for k in range(3):
        objworker.write_task(tmp_path / f"t{k}", np.zeros((3, 3)), np.zeros((3, 3), np.uint8), np.zeros((0, 3)),
                             np.zeros((0, 3)), box, {}, k, [])
    stdin = io.StringIO("\n".join(str(tmp_path / f"t{k}") for k in range(3)) + "\n\n")
    out = io.StringIO()
    assert objworker.main(["--build", f"{objbuild.PATH}:fail_then_empty"], stdin, out) == 0
    assert out.getvalue().split() == ["ready", "failed", "empty", "ok"]
    arrays, meta = objworker.read_result(tmp_path / "t2")
    assert len(arrays["faces"]) == 4 and meta == {"depth": 9, "simplified": False, "membraneRemoved": 0,
                                                  "repPoints": 4}
    assert objworker.main(["--build", f"{tmp_path}/missing.py:x"], io.StringIO(""), io.StringIO()) == 1
    assert objworker.load_build(None).__name__ == "build"
    assert objworker.handle(tmp_path / "nothing", objbuild.tetra) == "failed"
    env = objworker.worker_env()
    assert env["OMP_NUM_THREADS"] == "1" and "PYTHONPATH" in env
    assert objworker.worker_command("x:y")[-2:] == ["--build", "x:y"]


def test_ut_2745_worker_restart(tmp_path: Path) -> None:
    """UT-2745 孫が途中で終わったら failed で作り直し、起動に失敗したら failed、待つ間の取り消しは孫を終わらせて投げ直す。"""
    gone = objworker.Worker(5, command=["python3", "-c", "print('ready', flush=True); import sys; sys.stdin.readline()"])
    assert gone.run(tmp_path / "x") == "failed" and gone.pid is None
    broken = objworker.Worker(5, command=["python3", "-c", "pass"])
    assert broken.run(tmp_path / "x") == "failed"
    odd = objworker.Worker(5, command=["python3", "-c", "print('ready'); print('what', flush=True); input()"])
    assert odd.run(tmp_path / "x") == "failed"
    odd.close()
    token = CancelToken(0)
    slow = objworker.Worker(30, command=["python3", "-c", "print('ready', flush=True); import time; time.sleep(30)"])
    token.cancel()
    with pytest.raises(Cancelled):
        slow.run(tmp_path / "x", token.check)
    assert slow.pid is None
    stuck = objworker.Worker(30, command=["python3", "-c", "import time; time.sleep(30)"])
    with pytest.raises(Cancelled):
        stuck.run(tmp_path / "x", token.check)
    closed = objworker.Worker(5, command=["python3", "-c", "print('ready', flush=True)"])
    proc = closed._start(lambda: None)
    assert proc is not None
    proc.wait()
    proc.stdin.close()  # type: ignore[union-attr]
    closed._start = lambda check: proc  # type: ignore[method-assign]
    assert closed.run(tmp_path / "x") == "failed"

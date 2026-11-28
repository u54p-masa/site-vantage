"""mesh/child.py の子の起動・進み・終わり方・取り消し(詳細設計 §17.7.3)。"""

from __future__ import annotations

import sys
import threading
import time
from pathlib import Path

import pytest

from sv_inference.mesh.child import run_child
from sv_inference.progress import ProgressTable

FAKE = Path(__file__).parent / "fakes" / "child.py"


def _cmd(*args: str) -> list[str]:
    return [sys.executable, str(FAKE), *args]


def _run(tmp_path: Path, table: ProgressTable, request_id: int, command: list[str], **kwargs):
    row = table.get(request_id)
    assert row is not None

    def on_progress(stage: str, ratio: float, detail: int | None) -> None:
        table.update(request_id, stage=stage, ratio=ratio, detail=detail)

    return run_child(tmp_path, 1, row.token, on_progress, command=command, **kwargs)


@pytest.mark.parametrize("code,outcome", [(0, "done"), (10, "memory"), (11, "disk"), (12, "cancelled"),
                                          (1, "modelFailed")])
def test_ut_2179_progress_and_exit(tmp_path: Path, code: int, outcome: str) -> None:
    """UT-2179 child.py は子の進みの行を progress.py の要求 ID の行へ写し、標準エラーを数えて捨て、終わり方を写す。"""
    table = ProgressTable()
    table.add(7, "meshBuild")
    other = table.add(8, "meshBuild")
    report = _run(tmp_path, table, 7, _cmd("exit", str(code), str(tmp_path)))
    answer = table.answer(7)
    assert answer["stage"] == "poisson" and answer["ratio"] == 0.5
    assert other.stage == "" and other.ratio == 0
    assert report.stderr_lines == 3 and report.outcome == outcome
    assert "secret" not in repr(report)


def test_ut_2180_cancel(tmp_path: Path) -> None:
    """UT-2180 取り消しは子の標準入力へ cancel の行を書き、2 秒で終わらなければ子のプロセスの木を終わらせる。"""
    table = ProgressTable()
    table.add(7, "meshBuild")
    marker = tmp_path / "cancel-seen"
    threading.Timer(1.0, lambda: table.cancel(7)).start()
    started = time.monotonic()
    report = _run(tmp_path, table, 7, _cmd("obey", str(marker)))  # a
    assert report.outcome == "cancelled" and marker.read_text() == "cancel"
    assert time.monotonic() - started < 1.0 + 2.0
    table.add(9, "meshBuild")
    grand = tmp_path / "grand"
    fire = {}

    def cancel_later() -> None:
        fire["at"] = time.monotonic()
        table.cancel(9)

    threading.Timer(1.0, cancel_later).start()
    report = _run(tmp_path, table, 9, _cmd("hang", str(grand)))  # b
    ended = time.monotonic()
    assert report.outcome == "cancelled"
    assert 1.5 <= ended - fire["at"] <= 2.5 + 1.0
    import psutil

    pid = int(grand.read_text())
    time.sleep(0.2)
    assert not psutil.pid_exists(pid) or psutil.Process(pid).status() == psutil.STATUS_ZOMBIE


def test_ut_w1171_branches(tmp_path: Path) -> None:
    """UT-W1171 child.py の分岐(進みの行が JSON でない・取り消しの前に終わる・取り消しを 2 回)。"""
    table = ProgressTable()
    table.add(1, "meshBuild")
    report = _run(tmp_path, table, 1, _cmd("exit", "0", str(tmp_path)))  # a・b
    assert report.outcome == "done" and table.answer(1)["stage"] == "poisson"
    table.add(2, "meshBuild")
    marker = tmp_path / "seen2"

    def twice() -> None:
        table.cancel(2)
        table.cancel(2)

    threading.Timer(0.8, twice).start()
    report = _run(tmp_path, table, 2, _cmd("count", str(marker)))  # c
    assert report.outcome == "cancelled" and marker.read_text() == "1"

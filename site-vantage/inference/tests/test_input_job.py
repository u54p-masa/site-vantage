"""input_job.py の入力を分けて送るジョブ(詳細設計 §17.7.2、機能設計 §16.3.2)。"""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any, Callable

import pytest

import mesh_inputs
from sv_inference.input_job import DISK_RESERVE, InputJobs, JobError
from sv_inference.lanes import Lanes
from sv_inference.mesh.child import ChildReport
from sv_inference.progress import ProgressTable


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class Runner:
    """子の代わり。呼ばれた置き場を控え、release まで止まり、決めた終わり方で返す(result.svf を書く)。"""

    def __init__(self, outcome: str = "done", *, block: bool = False, body: bytes = b"r" * 10) -> None:
        self.outcome = outcome
        self.calls: list[Path] = []
        self.gate = threading.Event()
        if not block:
            self.gate.set()
        self.body = body

    def __call__(self, job_dir: Path, threads: int, token: Any,
                 on_progress: Callable[[str, float, int | None], None]) -> ChildReport:
        self.calls.append(job_dir)
        on_progress("normals", 0.5, None)
        while not self.gate.wait(0.02):
            if token.cancelled:
                return ChildReport("cancelled", 0, 12)
        if self.outcome == "done":
            (job_dir / "result.svf").write_bytes(self.body)
        return ChildReport(self.outcome, 0, 0)  # type: ignore[arg-type]


def _jobs(tmp_path: Path, runner: Runner | None = None, *, lanes: Lanes | None = None, clock: Clock | None = None,
          free: int = 10**15, part_max: int = 32 * 1024 * 1024) -> tuple[InputJobs, ProgressTable, Lanes]:
    table = ProgressTable()
    lanes = lanes or Lanes()
    jobs = InputJobs(tmp_path, lanes, table, runner=runner or Runner(), clock=clock or Clock(),
                     free_bytes=lambda p: free, part_max=part_max)
    jobs.clear()
    return jobs, table, lanes


def _payload(points: int = 10) -> tuple[dict, bytes]:
    h = mesh_inputs.header(points)
    return h, mesh_inputs.body(h)


def _upload(jobs: InputJobs, rid: int, h: dict, data: bytes, parts: int = 3) -> None:
    jobs.open(rid, "meshBuild", h, len(data))
    size = -(-len(data) // parts)
    for k in range(parts):
        jobs.part(rid, k, data[k * size:(k + 1) * size])


def _wait(cond: Callable[[], bool], limit: float = 5.0) -> None:
    deadline = time.monotonic() + limit
    while not cond():
        assert time.monotonic() < deadline
        time.sleep(0.01)


def _status(exc: pytest.ExceptionInfo[JobError]) -> int:
    return exc.value.status


def test_ut_2172_open_parts_close(tmp_path: Path) -> None:
    """UT-2172 入力のジョブは開く → 塊 → 閉じるで子を起動し、同じ requestId を同じ見出しで開き直すと同じ答えを返す。"""
    runner = Runner(block=True)
    jobs, table, lanes = _jobs(tmp_path, runner)
    h, data = _payload()
    _upload(jobs, 7, h, data)  # a
    assert (tmp_path / "jobs" / "7" / "header.json").is_file()
    assert (tmp_path / "jobs" / "7" / "input.bin").read_bytes() == data
    assert jobs.close(7, 3, len(data), mesh_inputs.sha(data)) == {"started": True}
    _wait(lambda: len(runner.calls) == 1)
    assert lanes.held("cpu") == 1
    assert jobs.open(7, "meshBuild", h, len(data)) == {"requestId": 7}  # b
    with pytest.raises(JobError) as err:  # c
        jobs.open(7, "meshBuild", mesh_inputs.header(11), len(data))
    assert _status(err) == 400
    runner.gate.set()
    _wait(lambda: table.answer(7)["state"] == "done")


def test_ut_2172_bad_request_ids(tmp_path: Path) -> None:
    """UT-2172 d. requestId が整数でない値・範囲の外は 400 で、置き場の外にも jobs/ の下にも何も作らない
    (requestId の形は protocol.parse_mesh_open が確かめる)。"""
    from sv_inference import protocol

    h, data = _payload()
    for value in ("../x", 0, -1, 1.5, 2**53):
        body = protocol.json_bytes({"requestId": value, "kind": "meshBuild", "header": h, "totalBytes": len(data)})
        with pytest.raises(protocol.ProtocolError):
            protocol.parse_mesh_open(body)
    jobs, _, _ = _jobs(tmp_path)
    assert list((tmp_path / "jobs").iterdir()) == []
    assert sorted(p.name for p in tmp_path.iterdir()) == ["jobs"]
    del jobs


def test_ut_2173_disk(tmp_path: Path) -> None:
    """UT-2173 開くときに空きが totalBytes + 2 GiB に満たなければ 503 disk。"""
    h, data = _payload()
    jobs, _, _ = _jobs(tmp_path, free=len(data) + DISK_RESERVE)
    assert jobs.open(1, "meshBuild", h, len(data)) == {"requestId": 1}  # a
    short, _, _ = _jobs(tmp_path / "b", free=len(data) + DISK_RESERVE - 1)
    with pytest.raises(JobError) as err:  # b
        short.open(1, "meshBuild", h, len(data))
    assert (err.value.status, err.value.code) == (503, "disk")
    assert list((tmp_path / "b" / "jobs").iterdir()) == []


def test_ut_2174_parts(tmp_path: Path) -> None:
    """UT-2174 塊は seq が最後の番号 + 1 なら足し、最後の番号と同じなら捨てて成功、他と合計の超えは 400。"""
    jobs, _, _ = _jobs(tmp_path)
    h, data = _payload()
    jobs.open(3, "meshBuild", h, len(data))
    half = len(data) // 2
    jobs.part(3, 0, data[:half])
    assert jobs.part(3, 1, data[half:-4]) == {"received": 1}  # a
    path = tmp_path / "jobs" / "3" / "input.bin"
    assert path.read_bytes() == data[:-4]
    assert jobs.part(3, 1, data[half:-4]) == {"received": 1}  # b
    assert path.read_bytes() == data[:-4]
    for seq, chunk in ((3, data[-4:]), (2, data[-4:] + b"x")):  # c・d
        with pytest.raises(JobError):
            jobs.part(3, seq, chunk)
    with pytest.raises(JobError):  # e
        jobs.part(99, 0, b"x")


def test_ut_2175_close_mismatch_and_queue(tmp_path: Path) -> None:
    """UT-2175 閉じるで塊の数・合計・SHA-256 が合わなければ 400 でジョブと入力を消し、cpu の通り道が空かなければ queued。"""
    h, data = _payload()
    jobs, table, lanes = _jobs(tmp_path)
    for rid, args in ((1, (2, len(data), mesh_inputs.sha(data))), (2, (3, len(data), "0" * 64)),
                      (3, (3, len(data) - 1, mesh_inputs.sha(data)))):  # a・b・c
        _upload(jobs, rid, h, data)
        with pytest.raises(JobError):
            jobs.close(rid, *args)
        assert not (tmp_path / "jobs" / str(rid)).exists()
        assert jobs.get(rid) is None and table.get(rid) is None
    assert lanes.try_acquire("cpu", 500)  # d: 別の要求が cpu の席を持つ
    runner = Runner()
    jobs, table, lanes = _jobs(tmp_path / "d", runner, lanes=lanes)
    _upload(jobs, 4, h, data)
    jobs.close(4, 3, len(data), mesh_inputs.sha(data))
    assert table.answer(4)["state"] == "queued" and not runner.calls
    lanes.release("cpu", 500)
    _wait(lambda: table.answer(4)["state"] == "done")
    lanes2 = Lanes()  # e: gpu の通り道を pano-depth が持つ
    assert lanes2.try_acquire("gpu", 600)
    runner = Runner()
    jobs, table, _ = _jobs(tmp_path / "e", runner, lanes=lanes2)
    _upload(jobs, 5, h, data)
    jobs.close(5, 3, len(data), mesh_inputs.sha(data))
    _wait(lambda: len(runner.calls) == 1)
    assert lanes2.held("gpu") == 1


def test_ut_2176_lifetime(tmp_path: Path) -> None:
    """UT-2176 ジョブの寿命は塊の間 60 秒、結果は返してから 60 秒・済んでから 10 分で、取り消しと失敗ではすぐ消す。"""
    clock = Clock()
    h, data = _payload()
    jobs, table, _ = _jobs(tmp_path, clock=clock)
    jobs.open(1, "meshBuild", h, len(data))  # a
    clock.now += 59
    jobs.sweep()
    assert jobs.get(1).state == "open"  # type: ignore[union-attr]
    clock.now += 1
    jobs.sweep()
    assert table.answer(1)["state"] == "cancelled" and not (tmp_path / "jobs" / "1").exists()
    jobs.open(2, "meshBuild", h, len(data))  # b
    clock.now += 30
    jobs.part(2, 0, data[:10])
    clock.now += 60
    jobs.sweep()
    assert table.answer(2)["state"] == "cancelled" and not (tmp_path / "jobs" / "2").exists()
    _upload(jobs, 3, h, data)  # c
    jobs.close(3, 3, len(data), mesh_inputs.sha(data))
    _wait(lambda: table.answer(3)["state"] == "done")
    jobs.result_part(3, 0)
    clock.now += 59
    jobs.sweep()
    assert (tmp_path / "jobs" / "3").exists()
    clock.now += 1
    jobs.sweep()
    assert not (tmp_path / "jobs" / "3").exists() and jobs.get(3) is None
    _upload(jobs, 4, h, data)  # d
    jobs.close(4, 3, len(data), mesh_inputs.sha(data))
    _wait(lambda: table.answer(4)["state"] == "done")
    clock.now += 599
    jobs.sweep()
    assert (tmp_path / "jobs" / "4").exists()
    clock.now += 1
    jobs.sweep()
    assert not (tmp_path / "jobs" / "4").exists()
    runner = Runner(block=True)  # e
    jobs, table, _ = _jobs(tmp_path / "e", runner, clock=clock)
    _upload(jobs, 5, h, data)
    jobs.close(5, 3, len(data), mesh_inputs.sha(data))
    _wait(lambda: len(runner.calls) == 1)
    table.cancel(5)
    _wait(lambda: table.answer(5)["state"] == "cancelled")
    assert not (tmp_path / "e" / "jobs" / "5").exists()
    jobs, table, _ = _jobs(tmp_path / "f", Runner("memory"), clock=clock)  # f
    _upload(jobs, 6, h, data)
    jobs.close(6, 3, len(data), mesh_inputs.sha(data))
    _wait(lambda: table.answer(6)["state"] == "failed")
    assert table.answer(6)["failure"] == {"kind": "resource", "reason": "memory"}
    assert not (tmp_path / "f" / "jobs" / "6").exists()


def test_ut_2177_concurrency_and_clear(tmp_path: Path) -> None:
    """UT-2177 子は cpu の席(能力の concurrentMax)までで、超えた分は queued で待つ。起動のときに jobs/ の下を全部消す。"""
    runner = Runner(block=True)
    jobs, table, lanes = _jobs(tmp_path, runner, lanes=Lanes(cpu_max=1))
    h, data = _payload()
    for rid in (1, 2):
        _upload(jobs, rid, h, data)
        jobs.close(rid, 3, len(data), mesh_inputs.sha(data))
    _wait(lambda: len(runner.calls) == 1)
    assert table.answer(2)["state"] == "queued"
    runner.gate.set()
    _wait(lambda: table.answer(2)["state"] == "done")
    assert len(runner.calls) == 2
    left = tmp_path / "b" / "jobs"
    for name in ("11", "12"):
        (left / name).mkdir(parents=True)
        (left / name / "input.bin").write_bytes(b"x")
    _jobs(tmp_path / "b")
    assert list(left.iterdir()) == []


def test_ut_w1170_state_branches(tmp_path: Path) -> None:
    """UT-W1170 input_job の状態ごとの分岐(閉じた後の塊・済んだ後の閉じる・取り消した後の結果・範囲の外の結果の seq)。"""
    jobs, table, _ = _jobs(tmp_path)
    h, data = _payload()
    _upload(jobs, 1, h, data)
    jobs.close(1, 3, len(data), mesh_inputs.sha(data))
    _wait(lambda: table.answer(1)["state"] == "done")
    with pytest.raises(JobError):  # a
        jobs.part(1, 3, b"x")
    with pytest.raises(JobError):  # b
        jobs.close(1, 3, len(data), mesh_inputs.sha(data))
    assert table.answer(1)["state"] == "done"
    with pytest.raises(JobError):  # d
        jobs.result_part(1, 1)
    jobs.open(2, "meshBuild", h, len(data))  # c
    table.cancel(2)
    with pytest.raises(JobError):
        jobs.result_part(2, 0)
    assert table.answer(2)["state"] == "cancelled"
    with pytest.raises(JobError):
        jobs.open(3, "meshLod", h, len(data))
    with pytest.raises(JobError):
        jobs.open(3, "meshBuild", {"bad": 1}, len(data))
    with pytest.raises(JobError):
        jobs.open(3, "meshBuild", h, len(data) + 1)

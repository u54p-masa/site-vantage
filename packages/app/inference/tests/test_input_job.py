"""input_job.py の入力を分けて送るジョブ(詳細設計 §17.7.2、機能設計 §16.3.2)。"""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any, Callable

import numpy as np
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
        self.seen: list[tuple[str, int, str]] = []
        self.gate = threading.Event()
        if not block:
            self.gate.set()
        self.body = body

    def __call__(self, job_dir: Path, threads: int, token: Any,
                 on_progress: Callable[[str, float, int | None], None], mode: str) -> ChildReport:
        self.calls.append(job_dir)
        self.seen.append((job_dir.name, threads, mode))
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
    assert lanes.acquire("cpu", 500)  # d: 別の要求が cpu の席を持つ
    runner = Runner()
    jobs, table, lanes = _jobs(tmp_path / "d", runner, lanes=lanes)
    _upload(jobs, 4, h, data)
    jobs.close(4, 3, len(data), mesh_inputs.sha(data))
    assert table.answer(4)["state"] == "queued" and not runner.calls
    lanes.release("cpu", 500)
    _wait(lambda: table.answer(4)["state"] == "done")
    lanes2 = Lanes()  # e: gpu の通り道を pano-depth が持つ
    assert lanes2.acquire("gpu", 600)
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


# ---- タイル化メッシュの meshLod と同時の数(詳細設計 §19.7.3・§19.7.4) ----

def _lod_payload(cells: int = 16) -> tuple[dict, bytes, np.ndarray]:
    from mesh_shapes import square

    fine = square((0.0, 0.0, 0.0), 2, 0.9, cells)
    colors = np.random.default_rng(5).integers(0, 256, (len(fine.vertices), 3)).astype(np.uint8)
    h = mesh_inputs.lod_header(len(fine.vertices), fine.face_count, threads=3)
    return h, mesh_inputs.lod_body(fine.vertices, colors, fine.faces), colors


class InProcessChild:
    """子の代わりに、子の本体(build.main)を同じプロセスで動かす。起動の引数(child_command)と呼ばれた段の関数を控える。"""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from sv_inference.mesh import stages

        self.commands: list[list[str]] = []
        self.stages: list[str] = []
        for name in stages.__all__:
            real = getattr(stages, name)

            def wrapped(*args: Any, _name: str = name, _real: Any = real, **kwargs: Any) -> Any:
                self.stages.append(_name)
                return _real(*args, **kwargs)

            monkeypatch.setattr(stages, name, wrapped)

    def __call__(self, job_dir: Path, threads: int, token: Any, on_progress: Any, mode: str) -> ChildReport:
        import io

        from sv_inference.mesh import build
        from sv_inference.mesh.child import child_command

        self.commands.append(child_command(job_dir, threads, mode))  # type: ignore[arg-type]
        code = build.main(job_dir, threads, io.StringIO(""), io.StringIO(), mode)
        return ChildReport("done" if code == 0 else "modelFailed", 0, code)


def test_ut_2569_mesh_lod_job(harness_factory: Any, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-2569 /v1/mesh-lod-* は種類 meshLod のジョブへ振り分け、mesh-child --mode lod が decimate_lod だけを呼んで
    結果の枠を書く。"""
    from sv_inference import frames, protocol
    from sv_inference.mesh import result as result_frame

    child = InProcessChild(monkeypatch)
    table, lanes = ProgressTable(), Lanes()
    jobs = InputJobs(tmp_path, lanes, table, runner=child, free_bytes=lambda p: 10**15)
    jobs.clear()
    h = harness_factory(None, lanes=lanes, progress=table, jobs=jobs)
    head, data, colors = _lod_payload()
    res = h.send("POST", "/v1/mesh-lod-open", protocol.json_bytes(
        {"requestId": 9, "kind": "meshLod", "header": head, "totalBytes": len(data)}))[0]
    assert res.status == 200 and res.json() == {"requestId": 9}
    assert (tmp_path / "jobs" / "9" / "header.json").is_file()
    half = len(data) // 2
    for seq, part in enumerate((data[:half], data[half:])):
        res = h.send("POST", "/v1/mesh-lod-part", frames.build({"requestId": 9, "seq": seq}, [part]),
                     content_type=frames.CONTENT_TYPE)[0]
        assert res.json() == {"received": seq}
    res = h.send("POST", "/v1/mesh-lod-close", protocol.json_bytes(
        {"requestId": 9, "parts": 2, "totalBytes": len(data), "sha256": mesh_inputs.sha(data)}))[0]
    assert res.json() == {"started": True}
    _wait(lambda: table.answer(9)["state"] == "done", 120)
    assert child.commands[0][-2:] == ["--mode", "lod"] and child.commands[0][child.commands[0].index("--job") + 1] \
        == str(tmp_path / "jobs" / "9")
    assert child.stages == ["decimate_lod"]
    parts = table.answer(9)["result"]["parts"]
    body = b"".join(h.send("GET", f"/v1/mesh-lod-result/9/{k}")[0].body for k in range(parts))
    header, arrays = result_frame.parse(body)
    assert set(header) == {"status", "counts", "libs", "blobs"} and header["status"] == "ok"
    assert set(header["counts"]) == {"l1", "l2", "lod"} and header["libs"]["open3d"]
    fine_vertices = np.frombuffer(data[:head["blobs"][0]["length"]], dtype="<f4").reshape(-1, 3).astype(np.float64)
    from scipy.spatial import cKDTree

    tree = cKDTree(fine_vertices)
    for k in (1, 2):  # 結果の頂点は float32 なので、最も近い距離の 1e-5 m 以内の同点のどれかの色であればよい
        dist, near = tree.query(arrays[f"l{k}-vertices"].astype(np.float64), k=4)
        tie = dist <= dist[:, :1] + 1e-5
        same = (colors[near] == arrays[f"l{k}-colors"][:, None, :]).all(axis=2)
        assert (same & tie).any(axis=1).all()
    # 口が種類を固定する: mesh-open の kind meshLod・mesh-lod-open の kind meshBuild・違う種類のジョブの塊と結果は 400
    for path, kind in (("/v1/mesh-open", "meshLod"), ("/v1/mesh-lod-open", "meshBuild")):
        assert h.send("POST", path, protocol.json_bytes(
            {"requestId": 10, "kind": kind, "header": head, "totalBytes": len(data)}))[0].status == 400
    assert h.send("GET", "/v1/mesh-result/9/0")[0].status == 400
    assert h.send("POST", "/v1/mesh-part", frames.build({"requestId": 9, "seq": 0}, [b"x"]),
                  content_type=frames.CONTENT_TYPE)[0].status == 400


def test_ut_2569_real_child(tmp_path: Path) -> None:
    """UT-2569 の子の起動: run_child(mode lod)が実際の mesh-child --mode lod を起動して結果を書く。"""
    from sv_inference.mesh import result as result_frame
    from sv_inference.mesh.child import run_child
    from sv_inference.progress import CancelToken

    head, data, _ = _lod_payload(8)
    job = mesh_inputs.write_job(tmp_path / "job", head, data)
    stages_seen: list[str] = []
    report = run_child(job, 2, CancelToken(0), lambda s, r, d: stages_seen.append(s), mode="lod")
    assert report.outcome == "done" and set(stages_seen) == {"lod"}
    header, _ = result_frame.parse((job / "result.svf").read_bytes())
    assert set(header["counts"]) == {"l1", "l2", "lod"}


def test_ut_2570_lanes(tmp_path: Path) -> None:
    """UT-2570 子の同時の数は cpu の席で meshBuild と meshLod を合わせて concurrentMax までで、超えた分は queued、
    OMP_NUM_THREADS は見出しのスレッドの数。"""
    runner = Runner(block=True)
    jobs, table, lanes = _jobs(tmp_path, runner, lanes=Lanes(cpu_max=2))
    build_head = mesh_inputs.header(10, threads=3)
    build_data = mesh_inputs.body(build_head)
    for rid in (1, 2):
        _upload(jobs, rid, build_head, build_data)
        jobs.close(rid, 3, len(build_data), mesh_inputs.sha(build_data))
    lod_head, lod_data, _ = _lod_payload()
    jobs.open(3, "meshLod", lod_head, len(lod_data))
    jobs.part(3, 0, lod_data)
    jobs.close(3, 1, len(lod_data), mesh_inputs.sha(lod_data))
    _wait(lambda: len(runner.calls) == 2)
    assert lanes.held("cpu") == 2 and table.answer(3)["state"] == "queued"
    assert lanes.acquire("gpu", 900)  # b: pano-depth は cpu の席に関わらず gpu の通り道で動く
    lanes.release("gpu", 900)
    runner.gate.set()
    _wait(lambda: table.answer(3)["state"] == "done")
    assert sorted(runner.seen) == [("1", 3, "build"), ("2", 3, "build"), ("3", 3, "lod")]
    from sv_inference.mesh.child import run_child
    from sv_inference.progress import CancelToken

    out = tmp_path / "env.json"  # 子の環境の OMP_NUM_THREADS(偽の子で読む)
    import json
    import sys

    fake = Path(__file__).parent / "fakes" / "child.py"
    run_child(tmp_path, 3, CancelToken(0), lambda *_: None, command=[sys.executable, str(fake), "env", str(out)],
              mode="lod")
    assert json.loads(out.read_text())["env"]["OMP_NUM_THREADS"] == "3"


def test_ut_w1361_job_branches(tmp_path: Path) -> None:
    """UT-W1361 input_job.py の meshLod と同時の数の分岐(queued の間の取り消し・子の異常終了・時間切れ・面の番号)。"""
    clock = Clock()
    runner = Runner(block=True)
    jobs, table, lanes = _jobs(tmp_path, runner, lanes=Lanes(cpu_max=1), clock=clock)
    lod_head, lod_data, _ = _lod_payload()
    h, data = _payload()
    _upload(jobs, 1, h, data)
    jobs.close(1, 3, len(data), mesh_inputs.sha(data))
    _wait(lambda: len(runner.calls) == 1)
    jobs.open(2, "meshLod", lod_head, len(lod_data))
    jobs.part(2, 0, lod_data)
    jobs.close(2, 1, len(lod_data), mesh_inputs.sha(lod_data))
    assert table.answer(2)["state"] == "queued"
    table.cancel(2)  # queued の間の取り消し
    assert table.answer(2)["state"] == "cancelled" and not (tmp_path / "jobs" / "2").exists()
    jobs.open(3, "meshLod", lod_head, len(lod_data))
    jobs.part(3, 0, lod_data)
    jobs.close(3, 1, len(lod_data), mesh_inputs.sha(lod_data))
    runner.outcome = "modelFailed"  # 子の異常終了でも席が戻り、queued の次が動く
    runner.gate.set()
    _wait(lambda: table.answer(3)["state"] == "failed")
    assert table.answer(1)["state"] == "failed" and lanes.held("cpu") == 0
    assert [s[2] for s in runner.seen] == ["build", "lod"]
    bad_faces = bytearray(lod_data)  # 面の頂点の番号が頂点の数と同じ: 閉じるで 400 とし、ジョブを消す
    nv = lod_head["blobs"][0]["length"] // 12
    offset = lod_head["blobs"][2]["offset"]
    bad_faces[offset:offset + 4] = np.array([nv], dtype="<u4").tobytes()
    jobs.open(4, "meshLod", lod_head, len(bad_faces))
    jobs.part(4, 0, bytes(bad_faces))
    with pytest.raises(JobError) as err:
        jobs.close(4, 1, len(bad_faces), mesh_inputs.sha(bytes(bad_faces)))
    assert _status(err) == 400 and jobs.get(4) is None and not (tmp_path / "jobs" / "4").exists()
    with pytest.raises(JobError):  # 種類を固定した口: 違う種類のジョブの塊・閉じる・結果
        jobs.part(1, 0, b"x", "meshLod")
    jobs.open(5, "meshLod", lod_head, len(lod_data))
    with pytest.raises(JobError):
        jobs.part(5, 0, lod_data, "meshBuild")
    jobs.part(5, 0, lod_data, "meshLod")
    with pytest.raises(JobError):
        jobs.close(5, 1, len(lod_data), mesh_inputs.sha(lod_data), "meshBuild")
    jobs.close(5, 1, len(lod_data), mesh_inputs.sha(lod_data), "meshLod")
    _wait(lambda: table.answer(5)["state"] == "failed")
    runner.outcome = "done"
    jobs.open(6, "meshLod", lod_head, len(lod_data))
    jobs.part(6, 0, lod_data)
    jobs.close(6, 1, len(lod_data), mesh_inputs.sha(lod_data))
    _wait(lambda: table.answer(6)["state"] == "done")
    with pytest.raises(JobError):
        jobs.result_part(6, 0, "meshBuild")
    assert jobs.result_part(6, 0, "meshLod") == runner.body
    clock.now += 600  # close の後の上限の時間切れ(受け取られない結果は済んでから 10 分で消える)
    jobs.sweep()
    assert jobs.get(6) is None and not (tmp_path / "jobs" / "6").exists()


def test_ut_2195_mask_blob_without_mask(tmp_path: Path) -> None:
    """UT-2195 main の組む形(写り込みのマスクを行わないパノラマにも mask-<n> の塊を置き、見出しの mask は偽)の入力のジョブを開いて閉じられ、マスクは使わない。"""
    from sv_inference.mesh import inputs, schema

    pixels = schema.GRID_PIXELS
    points = 10
    # mesh-input.ts の buildMeshInput と同じ並び(schema.layout を使わずに組む)。
    names = [("positions", points * 12), ("colors", schema.padded(points * 3)),
             ("depth-0", pixels * 4), ("count-0", pixels), ("mask-0", pixels // 8)]
    blobs, offset = [], 0
    for name, length in names:
        blobs.append({"name": name, "offset": offset, "length": length})
        offset += length
    h = mesh_inputs.header(points, panoramas=[
        {"index": 0, "position": [0.0, 0.0, 0.0], "depthSource": "cloud", "mask": False, "estimate": False}],
        hole_fill=False)
    h["blobs"] = blobs
    data = mesh_inputs.body(h)
    assert len(data) == offset
    runner = Runner()
    jobs, table, _ = _jobs(tmp_path, runner)
    _upload(jobs, 9, h, data)  # a: 開く(400 にならない)・塊
    assert jobs.close(9, 3, len(data), mesh_inputs.sha(data)) == {"started": True}
    _wait(lambda: table.answer(9)["state"] == "done")
    parsed = schema.parse_header(h)  # b: 見出しの mask が偽なら塊があっても使わない
    (tmp_path / "input.bin").write_bytes(data)
    loaded = inputs.load(parsed, tmp_path / "input.bin")
    assert loaded.grids[0].mask is None
    short = mesh_inputs.mutate(h, blobs=blobs[:-1])  # c: mask-0 の塊を欠く見出しは 400
    with pytest.raises(JobError) as err:
        jobs.open(10, "meshBuild", short, offset - pixels // 8)
    assert _status(err) == 400

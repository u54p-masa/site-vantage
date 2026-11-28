"""progress.py の要求 ID ごとの表と、/v1/cancel・/v1/job-progress の引き方(詳細設計 §17.7.1・§17.3.4)。"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

import mesh_inputs
from conftest import FakeQwen, FakeSam, face_blob, segment_header
from sv_inference import frames, progress, segment
from sv_inference.protocol import Detection
from sv_inference.residency import Residency
from test_server_mesh import Runner, _harness, _json, _progress, _upload, _wait


def test_ut_2194_table(harness_factory: Any, tmp_path: Path) -> None:
    """UT-2194 progress.py は要求 ID ごとの段・進み・取り消しの印の表を持ち、/v1/cancel と /v1/job-progress がその行を引く。"""
    log: list[str] = []
    gate = threading.Event()

    def sam_script(face: int, prompt: Any) -> list[Detection]:
        gate.wait(20)
        return []

    runner = Runner(block=True)
    h = _harness(harness_factory, tmp_path, runner, Residency(2, "swap", FakeSam(log, sam_script), FakeQwen(log)))
    replies: list[Any] = []
    seg = threading.Thread(target=lambda: replies.append(h.send(
        "POST", "/v1/segment", frames.build(segment_header(3, faces=2), [face_blob(0), face_blob(1)]),
        content_type=frames.CONTENT_TYPE)[0]), daemon=True)
    seg.start()
    _wait(lambda: h.app.progress.get(3) is not None)
    small = mesh_inputs.header(10)
    _upload(h, 7, small, mesh_inputs.body(small))
    _wait(lambda: _progress(h, 7).get("stage") == "poisson")
    assert _json(h, "/v1/cancel", {"requestId": 7}).json() == {"found": True}  # a
    assert h.app.progress.get(7).token.cancelled and not h.app.progress.get(3).token.cancelled
    _wait(lambda: _progress(h, 7)["state"] == "cancelled")
    seven = _progress(h, 7)  # b
    assert seven["stage"] == "poisson" and seven["ratio"] == 0.25
    three = _progress(h, 3)
    assert three["state"] == "running" and three["stage"] == "segment"
    assert _progress(h, 12345) == {"stage": "", "ratio": 0}  # c
    assert _json(h, "/v1/cancel", {"requestId": 12345}).json() == {"found": False}
    gate.set()
    seg.join(10)
    assert replies[0].status == 200
    assert segment.CancelToken is progress.CancelToken and segment.Cancelled is progress.Cancelled  # d


def test_progress_rows() -> None:
    """行の更新・状態・消し方と、取り消しの知らせが 1 回だけ呼ばれること。"""
    table = progress.ProgressTable()
    row = table.add(5, "meshBuild", "queued")
    calls: list[int] = []
    row.token.on_cancel(lambda: calls.append(1))
    table.update(5, stage="normals", ratio=1.5, detail=2)
    assert table.answer(5) == {"state": "queued", "stage": "normals", "ratio": 1.0, "detail": 2}
    table.set_state(5, "failed", failure={"kind": "timeout"})
    assert table.answer(5)["failure"] == {"kind": "timeout"}
    table.cancel(5)
    table.cancel(5)
    row.token.on_cancel(lambda: calls.append(2))  # 付いた後の知らせはすぐ呼ぶ
    assert calls == [1, 2]
    other = table.add(5, "segment")
    table.remove(5, row)  # 置き換わった行は消さない
    assert table.get(5) is other
    table.update(99, stage="x")
    table.set_state(99, "done")
    table.remove(5)
    assert table.get(5) is None and not table.cancel(5)

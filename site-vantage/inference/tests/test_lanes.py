"""lanes.py の通り道と、App.dispatch の cpu・gpu の振り分け(詳細設計 §17.7.1・§17.3.3・§17.3.4)。"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import mesh_inputs
from conftest import FakeQwen, FakeSam
from fakes.depth import FakeDepth
from sv_inference.lanes import Lanes
from sv_inference.residency import Residency
from test_server_mesh import Runner, _frame, _harness, _upload, _wait


def test_ut_2193_lanes(harness_factory: Any, tmp_path: Path) -> None:
    """UT-2193 cpu の要求はモデルの読み込み中(App._not_ready)でも受けて GPU の段を載せ替えず、gpu の通り道は 1 つで
    使用中なら 409 busy。"""
    log: list[str] = []
    runner = Runner(block=True)
    h = _harness(harness_factory, tmp_path, runner, Residency(2, "swap", FakeSam(log), FakeQwen(log),
                                                              FakeDepth(log)), loaded=False)
    assert h.app.state == "loading"
    small = mesh_inputs.header(10)
    data = mesh_inputs.body(small)
    _upload(h, 1, small, data)  # a
    _wait(lambda: runner.calls == 1)
    assert log == []  # 載せ替え・読み込みの呼び出しが 0 回
    h.app.load()
    gate = threading.Event()

    def slow(rgb: np.ndarray) -> np.ndarray:
        gate.wait(20)
        return np.zeros((1024, 2048), dtype=np.float32)

    log2: list[str] = []
    runner2 = Runner(block=True)
    h2 = _harness(harness_factory, tmp_path / "b", runner2,
                  Residency(2, "swap", FakeSam(log2), FakeQwen(log2), FakeDepth(log2, script=slow)))
    body = {"requestId": 60, "width": 2048, "height": 1024}
    first = threading.Thread(target=lambda: _frame(h2, "/v1/pano-depth", body, [bytes(2048 * 1024 * 3)]),
                             daemon=True)
    first.start()
    _wait(lambda: h2.app.lanes.held("gpu") == 1)
    res = _frame(h2, "/v1/pano-depth", {**body, "requestId": 61}, [bytes(2048 * 1024 * 3)])  # b
    assert res.status == 409 and res.json() == {"error": "busy"}
    assert h2.app.state == "busy"
    _upload(h2, 2, small, data)  # c
    _wait(lambda: runner2.calls == 1)
    assert h2.app.lanes.held("cpu") == 1 and h2.app.lanes.held("gpu") == 1
    gate.set()
    runner.gate.set()
    runner2.gate.set()
    first.join(10)


def test_lanes_rules() -> None:
    """席の数・同じ持ち主・空いたときの知らせ。"""
    lanes = Lanes(cpu_max=2)
    released: list[str] = []
    lanes.on_release(released.append)
    assert lanes.try_acquire("cpu", 1) and lanes.try_acquire("cpu", 1) and lanes.try_acquire("cpu", 2)
    assert not lanes.try_acquire("cpu", 3) and lanes.held("cpu") == 2 and lanes.limit("cpu") == 2
    lanes.release("cpu", 9)  # 持っていない持ち主は何もしない
    lanes.release("cpu", 1)
    assert released == ["cpu"] and lanes.busy
    lanes.release("cpu", 2)
    assert not lanes.busy
    with pytest.raises(ValueError):
        Lanes(cpu_max=0)

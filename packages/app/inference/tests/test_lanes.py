"""通り道 lanes.py と server.py の同時の受け付け・cpu と gpu の振り分け(詳細設計 §16.4.2・§17.7.1・§17.3.3・§17.3.4、
機能設計 §15.9)。"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import mesh_inputs
from conftest import (FakeQwen, FakeSam, Gate, face_blob, make_residency, plate_header, read_header,
                      segment_header)
from fakes.depth import FakeDepth
from sv_inference.lanes import Lanes
from sv_inference.protocol import Detection
from sv_inference.residency import Residency
from test_server_mesh import Runner, _frame, _harness, _upload, _wait


def _bg(fn: Any) -> tuple[threading.Thread, dict[str, Any]]:
    box: dict[str, Any] = {}
    thread = threading.Thread(target=lambda: box.update(r=fn()), daemon=True)
    thread.start()
    return thread, box


def test_ut_1966_two_lanes(harness_factory: Any, ocr_factory: Any) -> None:
    """UT-1966 通り道は gpu と cpu を別に持ち、同じ通り道の 2 つ目だけを 409 にする。"""
    read_gate, plates_gate, seg_gate = Gate(), Gate(), Gate()

    def read(prompt: str) -> str:
        read_gate.hold()
        return '{"readable": true, "lines": ["A"], "items": {}}'

    def plates(face: int, prompt: str) -> str:
        plates_gate.hold()
        return "[]"

    def seg(face: int, prompt: Any) -> list[Detection]:
        if prompt == "slow":
            seg_gate.hold()
        return []

    log: list[str] = []
    ocr, place = ocr_factory({"spawns": [{"request": "hold"}], "default": {}})
    # cpu の席を 4 つにしても、OCR の子は 1 つなので ocr の 2 つ目は 409(solo の印。§16.4.2・§19.7.4)
    h = harness_factory(make_residency(log, sam=FakeSam(log, seg), qwen=FakeQwen(log, plates, read=read)), ocr=ocr,
                        lanes=Lanes(cpu_max=4))
    rgb = [bytes(4 * 2 * 3)]
    # a・e: vlm の読みの間に ocr の読みと健康確認
    t_vlm, vlm = _bg(lambda: h.frames_post("/v1/read-text", read_header(1), rgb))
    assert read_gate.entered.wait(10)
    assert h.health()[0].json()["state"] == "busy"  # e
    t_ocr, first_ocr = _bg(lambda: h.frames_post("/v1/read-text", read_header(2, "ocr"), rgb))
    place.wait_file("requests-1")
    # b: ocr の間に ocr
    second = h.frames_post("/v1/read-text", read_header(3, "ocr"), rgb)[0]
    assert second.status == 409 and second.json() == {"error": "busy"}
    place.open_gate(1)
    t_ocr.join(10)
    read_gate.release.set()
    t_vlm.join(10)
    assert vlm["r"][0].status == 200 and first_ocr["r"][0].status == 200  # a
    assert h.health()[0].json()["state"] == "idle"
    # c: plate-detect の間に vlm
    t_plate, plate = _bg(lambda: h.frames_post("/v1/plate-detect", plate_header(4, faces=1), [face_blob(0)]))
    assert plates_gate.entered.wait(10)
    busy = h.frames_post("/v1/read-text", read_header(5), rgb)[0]
    assert busy.status == 409 and busy.json() == {"error": "busy"}
    plates_gate.release.set()
    t_plate.join(10)
    assert plate["r"][0].status == 200
    # d: segment の間に ocr
    t_seg, segment = _bg(lambda: h.segment(segment_header(6, text="slow", faces=1), [face_blob(0)]))
    assert seg_gate.entered.wait(10)
    during = h.frames_post("/v1/read-text", read_header(7, "ocr"), rgb)[0]
    seg_gate.release.set()
    t_seg.join(10)
    assert during.status == 200 and during.json()["status"] == "ok" and segment["r"][0].status == 200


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
    assert lanes.acquire("cpu", 1) and lanes.acquire("cpu", 1) and lanes.acquire("cpu", 2)
    assert not lanes.acquire("cpu", 3) and lanes.held("cpu") == 2 and lanes.limit("cpu") == 2
    lanes.release("cpu", 9)  # 持っていない持ち主は何もしない
    lanes.release("cpu", 1)
    assert released == ["cpu"] and lanes.busy
    lanes.release("cpu", 2)
    assert not lanes.busy
    # solo の印: 同じ印の持ち主は席が空いていても 1 つだけ(OCR の子は 1 つ。§16.4.2)
    assert lanes.acquire("cpu", 4, solo="ocr") and not lanes.acquire("cpu", 5, solo="ocr")
    assert lanes.find(4) == "cpu" and lanes.held() == ["cpu"] and lanes.acquire("cpu", 6)
    lanes.release("cpu", 4)
    lanes.release("cpu", 6)
    assert lanes.acquire("gpu") and not lanes.acquire("gpu", 7)  # 要求 ID の無い席(訳)
    lanes.release("gpu")
    assert not lanes.busy and lanes.find(4) is None
    with pytest.raises(ValueError):
        Lanes(cpu_max=0)

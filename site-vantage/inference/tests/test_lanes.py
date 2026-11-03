"""通り道 lanes.py と server.py の同時の受け付け(詳細設計 §16.4.2、機能設計 §15.9)。"""

from __future__ import annotations

import threading
from typing import Any

from conftest import (FakeQwen, FakeSam, Gate, face_blob, make_residency, plate_header, read_header,
                      segment_header)
from sv_inference.protocol import Detection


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
    h = harness_factory(make_residency(log, sam=FakeSam(log, seg), qwen=FakeQwen(log, plates, read=read)), ocr=ocr)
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

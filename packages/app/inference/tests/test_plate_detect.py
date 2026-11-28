"""plate_detect.py の段取り(詳細設計 §16.4.3)と取り消し(§16.4.2)。"""

from __future__ import annotations

import json
from typing import Any

import numpy as np
import pytest

from conftest import FakeQwen, FakeSam, face_blob, make_residency, mask_with
from sv_inference import plate_detect
from sv_inference.protocol import Detection, PlateDetectRequest, PlateGroup
from sv_inference.residency import GpuMemoryError
from sv_inference.progress import CancelToken, Cancelled

GROUPS = [PlateGroup("room-sign", "room name plates", "room sign"),
          PlateGroup("equipment-nameplate", "equipment nameplates", "nameplate")]


def _request(faces: int = 6, threshold: float = 0.5) -> PlateDetectRequest:
    return PlateDetectRequest(1, GROUPS, threshold, [(f, memoryview(face_blob(f))) for f in range(faces)])


def _reply(*boxes: dict[str, Any]) -> str:
    return json.dumps(list(boxes))


TWO = _reply({"box_2d": [100, 100, 300, 200], "groups": [{"id": "room-sign", "score": 0.9},
                                                       {"id": "equipment-nameplate", "score": 0.5}]},
             {"box_2d": [500, 500, 700, 600], "groups": [{"id": "equipment-nameplate", "score": 0.8}]})


def test_ut_1962_qwen_then_sam_per_box() -> None:
    """UT-1962 全部の面の Qwen3-VL の後に、箱ごとに最も確からしいグループの語で SAM を呼ぶ。"""
    log: list[str] = []

    def sam(face: int, box: list[float], word: str) -> Detection:
        empty = np.zeros((1008, 1008), dtype=bool)
        return Detection(0.9, mask_with((10, 10)) if word == "room sign" else empty)

    qwen = FakeQwen(log, lambda face, prompt: TWO if face == 1 else "[]")
    residency = make_residency(log, sam=FakeSam(log, box_word=sam), qwen=qwen)
    results = plate_detect.run(_request(), residency, CancelToken(1))
    calls = [c for c in log if c.startswith(("qwen.plates", "sam.box"))]
    assert calls == [f"qwen.plates:{f}" for f in range(6)] + ["sam.box:1:room sign", "sam.box:1:nameplate"]
    face1 = results[1]
    assert face1.status == "ok" and face1.boxes_invalid == 1 and len(face1.plates) == 1
    assert face1.plates[0].groups == [("room-sign", 0.9), ("equipment-nameplate", 0.5)]
    assert face1.plates[0].box == [100.0, 100.0, 300.0, 200.0]
    assert [r.status for r in results] == ["ok"] * 6


def test_ut_1963_cancel_between_steps() -> None:
    """UT-1963 面の間と Qwen3-VL と SAM の間で取り消しを見る。"""
    log: list[str] = []
    token = CancelToken(1)

    def qwen_cancel_on_third(face: int, prompt: str) -> str:
        if face == 2:
            token.cancel()
        return TWO

    residency = make_residency(log, qwen=FakeQwen(log, qwen_cancel_on_third))
    with pytest.raises(Cancelled):
        plate_detect.run(_request(), residency, token)
    assert [c for c in log if c.startswith(("qwen.plates", "sam.box"))] == ["qwen.plates:0", "qwen.plates:1",
                                                                            "qwen.plates:2"]
    log2: list[str] = []
    token2 = CancelToken(2)

    def cancel_on_last(face: int, prompt: str) -> str:
        if face == 5:
            token2.cancel()
        return TWO

    residency = make_residency(log2, qwen=FakeQwen(log2, cancel_on_last))
    with pytest.raises(Cancelled):
        plate_detect.run(_request(), residency, token2)
    assert not any(c.startswith(("sam.box", "sam.to_gpu")) for c in log2)  # SAM へ替えない


def test_plate_detect_failures_and_threshold() -> None:
    """面の失敗は種別だけ、しきい値未満は数えずに捨て、SAM の失敗はその面を失敗にする(詳細設計 §16.4.3)。"""
    log: list[str] = []

    def qwen(face: int, prompt: str) -> str:
        if face == 0:
            raise TimeoutError()
        if face == 1:
            raise RuntimeError("x")
        if face == 2:
            return "not json"
        return TWO

    def sam(face: int, box: list[float], word: str) -> Detection:
        if face == 4:
            raise RuntimeError("sam")
        return Detection(0.3 if word == "nameplate" else 0.9, mask_with((5, 5)))

    residency = make_residency(log, sam=FakeSam(log, box_word=sam), qwen=FakeQwen(log, qwen))
    results = plate_detect.run(_request(), residency, CancelToken(1))
    assert [r.status for r in results] == ["timeout", "modelFailed", "badFormat", "ok", "modelFailed", "ok"]
    assert len(results[3].plates) == 1 and results[3].boxes_invalid == 0  # 0.3 は数えずに捨てる
    assert results[4].plates == []
    # 箱が 1 つも無ければ SAM へ替えない
    log2: list[str] = []
    empty = plate_detect.run(_request(faces=2), make_residency(log2), CancelToken(2))
    assert [r.status for r in empty] == ["ok", "ok"] and "sam.to_gpu" not in log2 and "sam.load" not in log2

    def oom(face: int, prompt: str) -> str:
        raise GpuMemoryError()

    with pytest.raises(GpuMemoryError):
        plate_detect.run(_request(), make_residency([], qwen=FakeQwen([], oom)), CancelToken(3))

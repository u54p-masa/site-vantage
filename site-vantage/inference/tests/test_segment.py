"""segment.py の切り出しの段取り(詳細設計 §15.1.3・§15.2.1、機能設計 §14.7)。"""

from __future__ import annotations

import os
import threading
from typing import Any

import pytest

from conftest import FakeQwen, FakeSam, Harness, face_blob, make_residency, mask_with, segment_header
from sv_inference import frames, segment
from sv_inference.protocol import Detection, SegmentRequest
from sv_inference.residency import GpuMemoryError, ModelLoadError

MARK = b"\xab\xcd\xef\x13" * 8


def _request(method: str = "word", faces: int = 6, threshold: float = 0.5, text: str = "chair",
             request_id: int = 1) -> SegmentRequest:
    return SegmentRequest(request_id, method, text, threshold,  # type: ignore[arg-type]
                          [(f, memoryview(face_blob(f))) for f in range(faces)])


def _det(score: float) -> Detection:
    return Detection(score, mask_with((0, 0)))


def test_ut_1727_word_uses_sam_only() -> None:
    """UT-1727 語の指示は面ごとに SAM へ語を渡し、しきい値未満の物を捨てる。"""
    log: list[str] = []
    sam = FakeSam(log, lambda face, phrase: [_det(0.49), _det(0.5), _det(0.9)] if face == 0 else [])
    residency = make_residency(log, sam=sam)
    residency.load()
    log.clear()
    results = segment.run(_request(), residency, segment.CancelToken(1))
    assert log == [f"sam.text:{f}" for f in range(6)]
    assert [o.score for o in results[0].objects] == [0.9, 0.5]
    assert all(o.box is None for o in results[0].objects)
    assert all(r.status == "ok" and r.objects == [] for r in results[1:])


def test_ut_1728_sentence_qwen_then_sam() -> None:
    """UT-1728 文の指示は全部の面の Qwen を済ませてから SAM に替え、箱ごとに切り出す。"""
    log: list[str] = []
    seen: list[Any] = []

    def sam_script(face: int, prompt: Any) -> list[Detection]:
        seen.append(prompt)
        return [_det(0.8) for _ in prompt]

    qwen = FakeQwen(log, lambda face, text: '[{"bbox_2d":[100,200,300,400]},{"bbox_2d":[500,500,1000,1000]}]'
                    if face == 1 else "[]")
    residency = make_residency(log, tier=2, mode="swap", sam=FakeSam(log, sam_script), qwen=qwen)
    residency.load()
    log.clear()
    results = segment.run(_request("sentence"), residency, segment.CancelToken(1))
    assert log == ["sam.to_cpu", "qwen.start", *[f"qwen.boxes:{f}" for f in range(6)], "qwen.stop", "sam.to_gpu",
                   "sam.boxes:1"]
    assert [o.box for o in results[1].objects] == [[100, 200, 300, 400], [500, 500, 1000, 1000]]
    assert seen == [[[100.8, 201.6, 302.4, 403.2], [504.0, 504.0, 1008.0, 1008.0]]]
    assert all(r.status == "ok" for r in results)


def test_ut_1729_objects_capped_at_64() -> None:
    """UT-1729 1 面の物は 64 個までで、確からしさの低い順に捨てる。"""
    log: list[str] = []
    sam = FakeSam(log, lambda face, phrase: [_det(0.5 + i / 200) for i in range(66)])
    residency = make_residency(log, sam=sam)
    results = segment.run(_request(faces=1), residency, segment.CancelToken(1))
    scores = [o.score for o in results[0].objects]
    assert len(scores) == 64 and min(scores) == 0.5 + 2 / 200 and 0.5 not in scores


def test_ut_1730_mask_bits(harness_factory: Any) -> None:
    """UT-1730 マスクの塊は 1 ビットの格子で、行優先・上位ビットが先。"""
    log: list[str] = []
    sam = FakeSam(log, lambda face, phrase: [Detection(0.9, mask_with((0, 0), (7, 0), (8, 0), (0, 1)))])
    h: Harness = harness_factory(make_residency(log, sam=sam))
    res, _ = h.segment(segment_header(faces=1), [face_blob(0)])
    header, blobs = frames.parse(res.body)
    mask = bytes(blobs[header["faces"][0]["objects"][0]["mask"]])
    assert len(mask) == 127_008
    assert mask[0] == 0x81 and mask[1] == 0x80 and mask[126] == 0x80
    assert sum(mask) == 0x81 + 0x80 + 0x80


def test_ut_1731_face_failures_in_status() -> None:
    """UT-1731 面ごとの失敗は 200 の中の status で返し、他の面を続ける。"""
    log: list[str] = []

    def qwen_script(face: int, text: str) -> str:
        if face == 2:
            return "not json"
        if face == 4:
            raise TimeoutError()
        return '[{"bbox_2d":[0,0,500,500]}]'

    def sam_script(face: int, prompt: Any) -> list[Detection]:
        if face == 3:
            raise RuntimeError("sam failed")
        return [_det(0.9)]

    residency = make_residency(log, sam=FakeSam(log, sam_script), qwen=FakeQwen(log, qwen_script))
    results = segment.run(_request("sentence"), residency, segment.CancelToken(1))
    assert [r.status for r in results] == ["ok", "ok", "badFormat", "modelFailed", "timeout", "ok"]
    assert len(results[0].objects) == 1 and results[3].objects == []


def test_ut_1732_cancel_between_steps(harness_factory: Any) -> None:
    """UT-1732 取り消しは面の間と、Qwen と SAM の間で見る。"""
    gate, entered = threading.Event(), threading.Event()
    log: list[str] = []

    def sam_script(face: int, prompt: Any) -> list[Detection]:
        if face == 2:
            entered.set()
            gate.wait(5)
        return []

    h: Harness = harness_factory(make_residency(log, sam=FakeSam(log, sam_script)))
    blobs = [face_blob(f) for f in range(6)]
    out: dict[str, Any] = {}
    worker = threading.Thread(target=lambda: out.update(r=h.segment(segment_header(request_id=11), blobs)))
    worker.start()
    assert entered.wait(5)
    assert h.send("POST", "/v1/cancel", b'{"requestId":99}')[0].json() == {"found": False}  # c
    assert h.send("POST", "/v1/cancel", b'{"requestId":11}')[0].json() == {"found": True}  # a
    gate.set()
    worker.join(5)
    assert out["r"][0].status == 503 and out["r"][0].json() == {"error": "cancelled"}
    assert "sam.text:3" not in log

    # b: Qwen の 6 面の後・SAM の前
    token = segment.CancelToken(5)
    log2: list[str] = []

    def qwen_script(face: int, text: str) -> str:
        if face == 5:
            token.cancel()
        return '[{"bbox_2d":[0,0,500,500]}]'

    residency = make_residency(log2, qwen=FakeQwen(log2, qwen_script))
    with pytest.raises(segment.Cancelled):
        segment.run(_request("sentence", request_id=5), residency, token)
    assert [x for x in log2 if x.startswith("sam.boxes")] == []
    # c の続き: 違う requestId の取り消しでは切り出しが続く
    gate.clear()
    entered.clear()
    gate.set()
    res, _ = h.segment(segment_header(request_id=12), blobs)
    assert res.status == 200


def test_ut_1735_images_not_written(harness_factory: Any, tmp_path: Any, monkeypatch: pytest.MonkeyPatch,
                                    capfd: pytest.CaptureFixture[str], caplog: pytest.LogCaptureFixture) -> None:
    """UT-1735 切り出しの面の画像はファイルとログに書かない。"""
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("TMPDIR", str(tmp_path))
    caplog.set_level("DEBUG")
    log: list[str] = []
    text = "zz-instruction-marker"

    def sam_script(face: int, prompt: Any) -> list[Detection]:
        if face == 1:
            raise RuntimeError(text)
        return [_det(0.9)]

    h: Harness = harness_factory(make_residency(log, sam=FakeSam(log, sam_script)))
    blobs = []
    for f in range(6):
        data = bytearray(face_blob(f))
        data[100:100 + len(MARK)] = MARK
        blobs.append(bytes(data))
    res, _ = h.segment(segment_header(text=text), blobs)
    assert res.status == 200
    out = capfd.readouterr()
    captured = (out.out + out.err + caplog.text).encode("utf-8", "surrogateescape")
    assert MARK not in captured and text.encode() not in captured and MARK.hex().encode() not in captured
    assert MARK not in res.body and text.encode() not in res.body
    assert list(tmp_path.iterdir()) == []
    assert os.listdir(tmp_path) == []


def test_ut_w938_swap_failures(harness_factory: Any) -> None:
    """UT-W938 segment.py と residency.py の分岐。"""
    log: list[str] = []
    calls = {"n": 0}

    def sam_script(face: int, prompt: Any) -> list[Detection]:
        calls["n"] += 1
        if calls["n"] == 1:
            raise GpuMemoryError()
        return []

    sam = FakeSam(log, sam_script)
    qwen = FakeQwen(log, lambda face, text: "[]", fail={"start": RuntimeError("swap")})
    h: Harness = harness_factory(make_residency(log, sam=sam, qwen=qwen))
    blobs = [face_blob(f) for f in range(6)]
    res, _ = h.segment(segment_header(), blobs)
    assert res.status == 503 and res.json() == {"error": "gpuMemory"}  # OOM
    res, _ = h.segment(segment_header(request_id=2, method="sentence"), blobs)
    assert res.status == 503 and res.json() == {"error": "modelFailed"}  # 載せ替えの失敗
    res, _ = h.send("POST", "/v1/translate", b'{"text":"chair"}')
    assert res.status == 503 and res.json() == {"error": "modelFailed"}
    res, _ = h.segment(segment_header(request_id=3), blobs)
    assert res.status == 200  # 次の要求を受けられる
    assert segment.run(_request(faces=0), h.residency, segment.CancelToken(1)) == []  # 面 0 枚
    # 取り消しの直後の新しい要求
    token = segment.CancelToken(4)
    token.cancel()
    with pytest.raises(segment.Cancelled):
        segment.run(_request(request_id=4), h.residency, token)
    assert segment.run(_request(request_id=5), h.residency, segment.CancelToken(5))[0].status == "ok"
    # SAM の箱の切り出しの例外・GPU のメモリ不足・取り消しは面の失敗にしない
    log3: list[str] = []
    boom = FakeSam(log3, lambda face, prompt: (_ for _ in ()).throw(GpuMemoryError()))
    residency = make_residency(log3, sam=boom, qwen=FakeQwen(log3, lambda f, t: '[{"bbox_2d":[0,0,500,500]}]'))
    with pytest.raises(GpuMemoryError):
        segment.run(_request("sentence"), residency, segment.CancelToken(1))
    qwen_oom = FakeQwen(log3, lambda f, t: (_ for _ in ()).throw(GpuMemoryError()))
    with pytest.raises(GpuMemoryError):
        segment.run(_request("sentence"), make_residency(log3, qwen=qwen_oom), segment.CancelToken(1))
    sam_fail = FakeSam(log3, fail={"to_gpu": GpuMemoryError()})
    with pytest.raises(GpuMemoryError):
        make_residency(log3, sam=sam_fail).use_sam()
    sam_bad = FakeSam(log3, fail={"to_cpu": RuntimeError("x")})
    sam_bad.load()
    with pytest.raises(ModelLoadError):
        make_residency(log3, sam=sam_bad).use_qwen()

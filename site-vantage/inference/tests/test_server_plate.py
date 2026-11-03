"""server.py と protocol.py の /v1/plate-detect・/v1/read-text・取り消し(詳細設計 §16.4.2)。"""

from __future__ import annotations

import json
import logging
import socket
import threading
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from conftest import (KEY, PLATE_GROUPS, FakeQwen, FakeSam, Gate, Harness, face_blob, make_residency, mask_with,
                      plate_header, read_header)
from sv_inference import frames
from sv_inference.protocol import FACE_SIZE, MASK_BYTES, Detection

MARK = "zz-plate-marker-5d2a"
PLATES = json.dumps([
    {"box_2d": [100, 100, 300, 200], "groups": [{"id": "room-sign", "score": 0.9}]},
    {"box_2d": [500, 500, 700, 600], "groups": [{"id": "pipe-marker", "score": 0.8}, {"id": "room-sign", "score": 0.3}]},
])
RGB = [bytes(4 * 2 * 3)]


def _plates(face: int, prompt: str) -> str:
    return PLATES if face == 2 else "[]"


def _sam(face: int, box: list[float], word: str) -> Detection:
    return Detection(0.95, mask_with((int(box[0]), int(box[1])), (int(box[2]) - 1, int(box[3]) - 1)))


def _harness(factory: Any, **kwargs: Any) -> Harness:
    log: list[str] = []
    return factory(make_residency(log, sam=FakeSam(log, box_word=_sam), qwen=FakeQwen(log, _plates, **kwargs)))


def test_ut_1964_plate_detect(harness_factory: Any) -> None:
    """UT-1964 /v1/plate-detect は枠の要求を読み、プレートのマスクを塊で返す。"""
    h = _harness(harness_factory)
    blobs = [face_blob(f) for f in range(6)]
    res, nonce = h.frames_post("/v1/plate-detect", plate_header(), blobs)  # a
    assert res.status == 200 and res.signed_by(KEY, nonce)
    assert res.headers["content-type"] == frames.CONTENT_TYPE
    header, masks = frames.parse(res.body)
    assert header["requestId"] == 1 and header["tier"] == 2 and header["precision"] == "fp16"
    assert header["models"] == [{"id": "sam3.1", "revision": "sam-rev"}, {"id": "qwen3-vl-4b", "revision": "qwen-rev"}]
    face2 = header["faces"][2]
    assert face2["status"] == "ok" and face2["boxesInvalid"] == 0 and face2["boxesOverLimit"] == 0
    assert [p["mask"] for p in face2["plates"]] == [0, 1] and len(masks) == 2
    assert all(len(m) == MASK_BYTES == 127_008 for m in masks)
    assert face2["plates"][1]["groups"] == [{"id": "pipe-marker", "score": 0.8}, {"id": "room-sign", "score": 0.3}]
    assert face2["plates"][0]["box"] == [100.0, 100.0, 300.0, 200.0]
    bits = np.unpackbits(np.frombuffer(masks[0], dtype=np.uint8)).reshape(FACE_SIZE, FACE_SIZE)
    assert bits[100, 100] == 1 and bits.sum() == 2
    assert [f["plates"] for i, f in enumerate(header["faces"]) if i != 2] == [[]] * 5
    group = PLATE_GROUPS[0]
    bad = [
        plate_header(groups=[]),  # b
        plate_header(groups=[{**group, "id": f"g{i}"} for i in range(9)]),  # b
        {**plate_header(), "x": 1},  # e
        plate_header(groups=[group, group]),
        plate_header(groups=[{**group, "samWord": "1 bad"}]),
        plate_header(groups=[{**group, "prompt": " "}]),
        plate_header(groups=[{**group, "id": "Bad"}]),
        {**plate_header(), "faceSize": 1007},
        {**plate_header(), "threshold": 1.5},
    ]
    for header_value in bad:
        res, nonce = h.frames_post("/v1/plate-detect", header_value, blobs)
        assert res.status == 400 and res.json() == {"error": "badRequest"} and res.signed_by(KEY, nonce)
    c = plate_header(faces=1)  # c. 面の番号 24
    c["faces"] = [{"face": 24, "blob": 0}]
    assert h.frames_post("/v1/plate-detect", c, blobs[:1])[0].status == 400
    c["faces"] = [{"face": 23, "blob": 0}]
    assert h.frames_post("/v1/plate-detect", c, blobs[:1])[0].status == 200  # 細かく探す 24 面の最後
    assert h.send("POST", "/v1/plate-detect", b"{}")[0].status == 400  # 枠でない
    assert h.send("POST", "/v1/plate-detect", b"SVF1xx", content_type=frames.CONTENT_TYPE)[0].status == 400


def _raw_length(h: Harness, path: str, length: int) -> bytes | None:
    """本文を送らずに見出しだけを送る。応答が来なければ None(本文を待っている)。"""
    sock = socket.create_connection(("127.0.0.1", h.port), timeout=0.5)
    head = [f"POST {path} HTTP/1.1", f"Host: {h.host}", f"X-SV-Time: {h.clock.now}", "X-SV-Nonce: " + "1" * 32,
            "X-SV-Signature: " + "0" * 64, f"Content-Type: {frames.CONTENT_TYPE}", f"Content-Length: {length}"]
    sock.sendall(("\r\n".join(head) + "\r\n\r\n").encode("ascii"))
    try:
        data = sock.recv(100)
    except socket.timeout:
        data = None
    sock.close()
    return data


def test_ut_1964_1965_body_limits(harness: Harness) -> None:
    """UT-1964 d・UT-1965 d 本文の上限は plate-detect 64 MiB・read-text 8 MiB で、+1 は本文を読む前に 413。"""
    assert _raw_length(harness, "/v1/plate-detect", 64 * 1024 * 1024) is None
    assert (_raw_length(harness, "/v1/plate-detect", 64 * 1024 * 1024 + 1) or b"").startswith(b"HTTP/1.1 413 ")
    assert _raw_length(harness, "/v1/read-text", 8 * 1024 * 1024) is None
    assert (_raw_length(harness, "/v1/read-text", 8 * 1024 * 1024 + 1) or b"").startswith(b"HTTP/1.1 413 ")


def test_ut_1965_read_text(harness_factory: Any, ocr_factory: Any) -> None:
    """UT-1965 /v1/read-text は読み手ごとに答え、形の違う要求を 400 にする。"""
    reply = json.dumps({"readable": True, "lines": ["AHU-3F"], "items": {"model": "AHU-3F"}, "arrow": {"kind": "one", "angle": 90}})
    log: list[str] = []
    ocr, _ = ocr_factory()
    h = harness_factory(make_residency(log, qwen=FakeQwen(log, read=lambda prompt: reply)), ocr=ocr)
    vlm_header = read_header(1, items=[{"key": "model", "name": "型式"}], hint="型式は英数字", direction="arrow")
    res, nonce = h.frames_post("/v1/read-text", vlm_header, RGB)  # a
    assert res.status == 200 and res.signed_by(KEY, nonce) and res.headers["content-type"] == "application/json"
    assert res.json() == {"requestId": 1, "status": "ok", "model": {"id": "qwen3-vl-4b", "revision": "qwen-rev"},
                          "vlm": {"readable": True, "lines": ["AHU-3F"], "items": {"model": "AHU-3F"},
                                  "arrow": {"kind": "one", "angleDeg": 90.0}}}
    res, _ = h.frames_post("/v1/read-text", read_header(2, "ocr"), RGB)
    body = res.json()
    assert res.status == 200 and set(body) == {"requestId", "status", "model", "ocr"} and body["status"] == "ok"
    assert body["model"] == {"id": "pp-ocrv5", "revision": "abcdef012345"}
    assert [line["text"] for line in body["ocr"]["lines"]] == ["AHU-3F-01", "空調機"]
    bad = [read_header(3, "other"),  # b
           read_header(4, width=5),  # c
           read_header(5, "ocr", items=[{"key": "model", "name": "型式"}]),  # e
           read_header(6, "ocr", hint="x"), read_header(7, direction="up"), read_header(8, width=1601),
           read_header(9, items=[]), read_header(10, items=[{"key": "Model", "name": "x"}]),
           read_header(11, items=[{"key": "a", "name": "x"}, {"key": "a", "name": "y"}]),
           read_header(12, hint=7), {**read_header(13), "script": "greek"}, {**read_header(14), "vertical": 1},
           {k: v for k, v in read_header(15).items() if k != "width"}, read_header(16, width=0)]
    for header_value in bad:
        res, _ = h.frames_post("/v1/read-text", header_value, RGB)
        assert res.status == 400, header_value
    assert h.frames_post("/v1/read-text", read_header(17), RGB * 2)[0].status == 400
    # vlm の失敗の status は 200 で返し、vlm を持たない
    timeout = harness_factory(make_residency(log, qwen=FakeQwen(log, read=lambda p: (_ for _ in ()).throw(TimeoutError()))))
    res, _ = timeout.frames_post("/v1/read-text", read_header(18), RGB)
    assert res.status == 200 and res.json()["status"] == "timeout" and "vlm" not in res.json()
    # OCR の子の無い推論の部品は ocr を受けない
    assert timeout.frames_post("/v1/read-text", read_header(19, "ocr"), RGB)[0].status == 400


def test_ut_1967_cancel_by_lane(harness_factory: Any, ocr_factory: Any) -> None:
    """UT-1967 取り消しは要求 ID で通り道を引き、cpu の要求は OCR の子を止める。"""
    gate = Gate()

    def slow(prompt: str) -> str:
        gate.hold()
        return '{"readable": true, "lines": [], "items": {}}'

    log: list[str] = []
    ocr, place = ocr_factory({"spawns": [{"request": "hold"}]})
    h = harness_factory(make_residency(log, qwen=FakeQwen(log, read=slow)), ocr=ocr)
    box: dict[str, Any] = {}
    worker = threading.Thread(target=lambda: box.update(r=h.frames_post("/v1/read-text", read_header(41, "ocr"), RGB)))
    worker.start()
    place.wait_file("requests-1")
    assert h.send("POST", "/v1/cancel", b'{"requestId":41}')[0].json() == {"found": True}  # a
    worker.join(10)
    assert box["r"][0].status == 503 and box["r"][0].json() == {"error": "cancelled"}
    res, _ = h.frames_post("/v1/read-text", read_header(42, "ocr"), RGB)
    assert res.status == 200 and place.spawns() == 2  # 次の ocr の要求で起動し直す
    worker = threading.Thread(target=lambda: box.update(v=h.frames_post("/v1/read-text", read_header(43), RGB)))
    worker.start()
    assert gate.entered.wait(10)
    assert h.send("POST", "/v1/cancel", b'{"requestId":43}')[0].json() == {"found": True}  # b
    gate.release.set()
    worker.join(10)
    assert box["v"][0].status == 503 and box["v"][0].json() == {"error": "cancelled"}
    assert h.send("POST", "/v1/cancel", b'{"requestId":99}')[0].json() == {"found": False}  # c


def test_ocr_start_503(harness_factory: Any, ocr_factory: Any) -> None:
    """UT-1973 a の HTTP の側: 続けて 2 回の起動の失敗の後の ocr は 503 ocrStart(詳細設計 §16.4.2)。"""
    ocr, _ = ocr_factory({"default": {"ready": "exit"}})
    h = harness_factory(ocr=ocr)
    res, _ = h.frames_post("/v1/read-text", read_header(1, "ocr"), RGB)
    assert res.status == 200 and res.json()["status"] == "modelFailed" and "ocr" not in res.json()
    for request_id in (2, 3):
        res, nonce = h.frames_post("/v1/read-text", read_header(request_id, "ocr"), RGB)
        assert res.status == 503 and res.json() == {"error": "ocrStart"} and res.signed_by(KEY, nonce)
    loading = harness_factory(loaded=False)
    assert loading.frames_post("/v1/read-text", read_header(4, "ocr"), RGB)[0].json() == {"error": "loading"}


def test_ut_1978_no_images_or_text_in_files_or_logs(harness_factory: Any, ocr_factory: Any, tmp_path: Path,
                                                    capfd: pytest.CaptureFixture[str],
                                                    caplog: pytest.LogCaptureFixture,
                                                    monkeypatch: pytest.MonkeyPatch) -> None:
    """UT-1978 推論の部品と OCR の子は受けた画像と読んだ文字列をファイルとログに書かない。"""
    cwd = tmp_path / "cwd"
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    caplog.set_level(logging.DEBUG)
    reply = json.dumps({"readable": True, "lines": [MARK], "items": {}})
    plates = json.dumps([{"box_2d": [10, 10, 200, 200], "groups": [{"id": "room-sign", "score": 0.9}],
                          "note": MARK}])
    log: list[str] = []
    ocr, _ = ocr_factory({"default": {"lines": [{"text": MARK, "score": 0.9, "poly": [[0, 0], [1, 0], [1, 1], [0, 1]],
                                                 "vertical": False}]}})
    h = harness_factory(make_residency(log, sam=FakeSam(log, box_word=_sam),
                                       qwen=FakeQwen(log, lambda f, p: plates, read=lambda p: reply)), ocr=ocr)
    pixels = bytes([0x5A]) * (4 * 2 * 3)  # 目印の画素
    res, _ = h.frames_post("/v1/read-text", read_header(1), [pixels])
    assert MARK in res.json()["vlm"]["lines"]
    res, _ = h.frames_post("/v1/read-text", read_header(2, "ocr"), [pixels])
    assert res.json()["ocr"]["lines"][0]["text"] == MARK
    assert h.frames_post("/v1/plate-detect", plate_header(3), [face_blob(f, fill=0x5A) for f in range(6)])[0].status == 200
    h.frames_post("/v1/read-text", read_header(4, hint=MARK, width=9), [pixels])  # 形の不正の要求
    out = capfd.readouterr()
    text = out.out + out.err + caplog.text
    assert MARK not in text and "\\u" not in text
    assert bytes([0x5A]) * 16 not in text.encode("utf-8", "replace")
    assert list(cwd.iterdir()) == []


def test_plate_failures_are_kinds_only(harness_factory: Any, ocr_factory: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    """GPU のメモリ不足・載せ替えの失敗・読み込み中・OCR の部品の例外は種別だけの 503(詳細設計 §16.4.2)。"""
    from sv_inference.residency import GpuMemoryError

    def oom(*_: Any) -> str:
        raise GpuMemoryError()

    log: list[str] = []
    h = harness_factory(make_residency(log, qwen=FakeQwen(log, oom, read=oom)))
    blobs = [face_blob(f) for f in range(6)]
    assert h.frames_post("/v1/plate-detect", plate_header(), blobs)[0].json() == {"error": "gpuMemory"}
    assert h.frames_post("/v1/read-text", read_header(2), RGB)[0].json() == {"error": "gpuMemory"}
    broken = harness_factory(make_residency(log, qwen=FakeQwen(log, fail={"start": RuntimeError(MARK)})))
    for res in (broken.frames_post("/v1/plate-detect", plate_header(3), blobs)[0],
                broken.frames_post("/v1/read-text", read_header(4), RGB)[0]):
        assert res.status == 503 and res.json() == {"error": "modelFailed"} and MARK.encode() not in res.body
    loading = harness_factory(loaded=False)
    assert loading.frames_post("/v1/plate-detect", plate_header(5), blobs)[0].json() == {"error": "loading"}
    ocr, _ = ocr_factory()
    with_ocr = harness_factory(ocr=ocr)
    monkeypatch.setattr(ocr, "read", lambda *a: (_ for _ in ()).throw(RuntimeError(MARK)))
    res = with_ocr.frames_post("/v1/read-text", read_header(6, "ocr"), RGB)[0]
    assert res.status == 503 and res.json() == {"error": "modelFailed"}
    # 推論の部品の停止で OCR の子も止める
    stopped: list[str] = []
    monkeypatch.setattr(ocr, "close", lambda: stopped.append("close"))
    with_ocr.server.stop()
    assert stopped == ["close"]

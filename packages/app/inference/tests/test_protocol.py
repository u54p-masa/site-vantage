"""protocol.py の要求と応答の見出しの検証(詳細設計 §15.2.1)。"""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from conftest import face_blob, mask_with, segment_header
from sv_inference import frames, protocol
from sv_inference.protocol import Detection, FaceResult, ProtocolError


def _blobs(n: int = 6) -> list[memoryview]:
    return [memoryview(face_blob(f)) for f in range(n)]


def _req(**overrides: Any) -> dict[str, Any]:
    header = segment_header()
    header["blobs"] = [{"offset": 0, "length": 0}] * 6  # 見出しのキーとして在ればよい
    header.update(overrides)
    return header


def test_ut_1618_segment_header_validation() -> None:
    """UT-1618 切り出しの要求と応答の見出しの検証。"""
    blobs = _blobs()
    ok = [dict(requestId=1), dict(requestId=2**53 - 1), dict(method="word"), dict(method="sentence"),
          dict(faceSize=1008), dict(faces=[{"face": 5 - i, "blob": i} for i in range(6)])]
    for overrides in ok:
        request = protocol.parse_segment(_req(**overrides), blobs)
        assert len(request.faces) == 6
    bad = [dict(requestId=0), dict(requestId=2**53), dict(requestId=1.5), dict(requestId=True),
           dict(method="other"), dict(faceSize=1007), dict(faceSize=1008.0),
           dict(faces=[{"face": 6, "blob": 0}]), dict(faces=[{"face": 0, "blob": 0}, {"face": 0, "blob": 1}]),
           dict(text=""), dict(text="x" * 65), dict(threshold=1.5), dict(threshold="0.5"),
           dict(faces=[]), dict(faces="x"), dict(faces=[{"face": 0}]), dict(faces=[{"face": 0, "blob": 9}]),
           dict(faces=[{"face": 0, "blob": 0}, {"face": 1, "blob": 0}])]
    for overrides in bad:
        n = len(overrides["faces"]) if isinstance(overrides.get("faces"), list) else 6
        with pytest.raises(ProtocolError):
            protocol.parse_segment(_req(**overrides), blobs[:max(n, 1)] if "faces" in overrides else blobs)
    assert protocol.parse_segment(_req(method="sentence", text="x" * 500), blobs).text == "x" * 500
    with pytest.raises(ProtocolError):
        protocol.parse_segment(_req(method="sentence", text="x" * 501), blobs)
    short = [memoryview(b"\0" * (protocol.FACE_BYTES - 1))]  # 3,048,191 バイト
    with pytest.raises(ProtocolError):
        protocol.parse_segment(_req(faces=[{"face": 0, "blob": 0}]), short)
    assert len(protocol.parse_segment(_req(faces=[{"face": 0, "blob": 0}]), blobs[:1]).faces[0][1]) == 3_048_192
    with pytest.raises(ProtocolError):
        protocol.parse_segment({**_req(), "extra": 1}, blobs)  # 未知のキー
    # 2. 応答は確からしさの高い 64 個で、マスクの塊が 127,008 バイト
    objects = [Detection(i / 100, mask_with((i, 0))) for i in range(65)]
    body = protocol.build_segment_response(9, 2, "fp16", [FaceResult(0, "ok", objects)])
    header, out = frames.parse(body)
    scores = [o["score"] for o in header["faces"][0]["objects"]]
    assert len(scores) == 64 and min(scores) == 0.01 and scores == sorted(scores, reverse=True)
    assert all(len(b) == 127_008 for b in out) and len(out) == 64
    assert header["requestId"] == 9 and header["tier"] == 2 and header["precision"] == "fp16"
    assert header["faces"][0]["boxesInvalid"] == 0 and "box" not in header["faces"][0]["objects"][0]
    boxed = FaceResult(1, "ok", [Detection(0.7, mask_with((0, 0)), [1, 2, 3, 4])], boxes_invalid=2, boxes_over_limit=1)
    header, _ = frames.parse(protocol.build_segment_response(9, 2, "bf16", [boxed, FaceResult(2, "badFormat")]))
    assert header["faces"] == [
        {"face": 1, "status": "ok", "objects": [{"score": 0.7, "box": [1.0, 2.0, 3.0, 4.0], "mask": 0}],
         "boxesInvalid": 2, "boxesOverLimit": 1},
        {"face": 2, "status": "badFormat", "objects": [], "boxesInvalid": 0, "boxesOverLimit": 0}]


def test_protocol_json_bodies() -> None:
    """JSON の本文は未知のキー・重複・NaN・UTF-8 でないものを拒む(詳細設計 §15.2.1)。"""
    assert protocol.parse_hello(b'{"challenge":"00112233445566778899aabbccddeeff"}')
    assert protocol.parse_translate('{"text":"消火器"}'.encode()) == "消火器"
    assert protocol.parse_cancel(b'{"requestId":3}') == 3
    for parse, body in ((protocol.parse_hello, b'{"challenge":1}'), (protocol.parse_translate, b'{"text":" "}'),
                        (protocol.parse_translate, b'{"text":"a","text":"b"}'), (protocol.parse_cancel, b'[1]'),
                        (protocol.parse_cancel, b'{"requestId":NaN}'), (protocol.parse_cancel, b"\xff"),
                        (protocol.parse_empty, b"x")):
        with pytest.raises(ProtocolError):
            parse(body)
    assert protocol.media_type("Application/JSON; charset=utf-8") == "application/json"
    assert protocol.media_type(None) == ""
    with pytest.raises(ValueError):
        protocol.pack_mask(np.zeros((2, 2), dtype=bool))

"""frames.py の枠の形 SVF1(詳細設計 §15.2.1)。TS の frames.test.ts(UT-1614〜UT-1616)と同じ規則。"""

from __future__ import annotations

import json
import struct

import pytest

from conftest import Harness
from sv_inference import frames


def _frame(header: bytes, data: bytes = b"", head_len: int | None = None, magic: bytes = b"SVF1") -> bytes:
    return magic + struct.pack("<I", len(header) if head_len is None else head_len) + header + data


def _head(blobs: object) -> bytes:
    return json.dumps({"blobs": blobs}).encode("utf-8")


BROKEN = {
    "a": _frame(_head([]), magic=b"SVF0"),
    "b": b"SVF1\x00\x00\x00",
    "c1": _frame(b'{"blobs":[]}', head_len=999),
    "c2": _frame(b'{"blobs":[]}', head_len=0xFFFFFFFF),
    "d": _frame(b"", head_len=0),
    "e1": _frame(b"not json"),
    "e2": _frame(b'{"blobs":[],"t":"\xff\xfe"}'),
    "f": _frame(_head({"offset": 0, "length": 1}), b"x"),
    "g": _frame(_head([{"offset": 0, "length": 2}, {"offset": 1, "length": 1}]), b"xy"),
    "h": _frame(_head([{"offset": 0, "length": 1}, {"offset": 2, "length": 1}]), b"xyz"),
    "i": _frame(_head([{"offset": 0, "length": 1}]), b"xy"),
    "j": _frame(_head([{"offset": 0, "length": 3}]), b"xy"),
    "k1": _frame(_head([{"offset": -1, "length": 1}]), b"x"),
    "k2": _frame(_head([{"offset": 0.5, "length": 1}]), b"x"),
}


def test_ut_1617_frames_same_rules_as_ts(harness: Harness) -> None:
    """UT-1617 frames.py の組み立てと読みは TS と同じ規則。"""
    header = {"requestId": 1, "text": "消火器と椅子"}
    blob_a, blob_b = b"\x01\x02\x03", b"\x04\x05\x06\x07\x08"
    head = json.dumps({**header, "blobs": [{"offset": 0, "length": 3}, {"offset": 3, "length": 5}]},
                      ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    expected = b"SVF1" + struct.pack("<I", len(head)) + head + blob_a + blob_b
    built = frames.build(header, [blob_a, blob_b])
    assert built == expected
    assert struct.unpack_from("<I", built, 4)[0] == len(head) != len(head.decode("utf-8"))  # 字の数でなくバイトの数
    parsed, blobs = frames.parse(built)
    assert parsed == {**header, "blobs": [{"offset": 0, "length": 3}, {"offset": 3, "length": 5}]}
    assert [bytes(b) for b in blobs] == [blob_a, blob_b]
    one, rest = frames.parse(frames.build({}, [b"end"]))
    assert [bytes(b) for b in rest] == [b"end"] and one == {"blobs": [{"offset": 0, "length": 3}]}
    for name, body in BROKEN.items():
        with pytest.raises(frames.FrameError):
            frames.parse(body)
        res, _ = harness.send("POST", "/v1/segment", body, content_type=frames.CONTENT_TYPE)
        assert res.status == 400 and res.json() == {"error": "badRequest"}, name
    # 他の形の不正: 見出しが配列・塊の項目のキーの違い・NaN
    for body in (_frame(b"[]"), _frame(_head([{"offset": 0}])), _frame(b'{"blobs":[],"x":NaN}')):
        with pytest.raises(frames.FrameError):
            frames.parse(body)

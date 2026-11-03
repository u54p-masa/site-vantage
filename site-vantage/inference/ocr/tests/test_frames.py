"""sv_ocr/frames.py の枠(詳細設計 §16.4.5)。"""

from __future__ import annotations

import io
import struct
from typing import Any

import pytest

from sv_ocr import frames


def test_ut_1975_vectors_round_trip(vectors: dict[str, Any]) -> None:
    """UT-1975 sv_ocr の枠は ocr_proc と同じ試験ベクトルで往復する。"""
    assert vectors["cases"]
    for case in vectors["cases"]:
        blob = bytes.fromhex(case["blob"])
        built = frames.build(case["header"], blob)
        assert built.hex() == case["frame"], case["name"]
        head, got = frames.read_frame(io.BytesIO(built))  # type: ignore[misc]
        assert frames.decode_header(head) == case["header"] and got == blob


def _frame(head_len: int, head: bytes, blob_len: int, blob: bytes) -> bytes:
    return struct.pack("<I", head_len) + head + struct.pack("<I", blob_len) + blob


def test_ut_1975_limits() -> None:
    """UT-1975 見出し 64 KiB と塊 8 MiB までを読み、+1 は読まずに失敗する。"""
    head = b"{" + b'"a":"' + b"x" * (frames.HEADER_MAX - 8) + b'"}'
    assert len(head) == frames.HEADER_MAX
    blob = bytes(frames.BLOB_MAX)
    got = frames.read_frame(io.BytesIO(_frame(len(head), head, len(blob), blob)))
    assert got is not None and len(got[0]) == frames.HEADER_MAX and len(got[1]) == frames.BLOB_MAX

    class Counting(io.BytesIO):
        def __init__(self, data: bytes) -> None:
            super().__init__(data)
            self.asked = 0

        def read(self, size: int | None = -1) -> bytes:  # type: ignore[override]
            self.asked += size if size is not None and size > 0 else 0
            return super().read(size)

    over_head = Counting(struct.pack("<I", frames.HEADER_MAX + 1) + b"x" * 16)
    with pytest.raises(frames.FrameError):
        frames.read_frame(over_head)
    assert over_head.asked == 4  # 長さの 4 バイトだけを読む
    over_blob = Counting(_frame(2, b"{}", frames.BLOB_MAX + 1, b"x" * 16))
    with pytest.raises(frames.FrameError):
        frames.read_frame(over_blob)
    assert over_blob.asked == 4 + 2 + 4
    with pytest.raises(frames.FrameError):
        frames.build({"a": "x" * frames.HEADER_MAX})
    with pytest.raises(frames.FrameError):
        frames.build({}, bytes(frames.BLOB_MAX + 1))


def test_ut_w1083_frames_branches() -> None:
    """UT-W1083 枠の始めの終わり・長さの途中の終わり・塊の長さ 0・見出しの形。"""
    assert frames.read_frame(io.BytesIO(b"")) is None
    for cut in (b"\x02", b"\x02\x00\x00\x00{", _frame(2, b"{}", 3, b"ab"), b"\x02\x00\x00\x00{}\x00"):
        with pytest.raises(frames.FrameError):
            frames.read_frame(io.BytesIO(cut))
    head, blob = frames.read_frame(io.BytesIO(_frame(2, b"{}", 0, b"")))  # type: ignore[misc]
    assert head == b"{}" and blob == b""
    for bad in (b"not json", b"[1]", b"\xff", b'{"a": NaN}'):
        with pytest.raises(frames.FrameError):
            frames.decode_header(bad)

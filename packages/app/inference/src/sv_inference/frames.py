"""画像とマスクを運ぶ本文の枠の形 SVF1 の組み立てと読み(詳細設計 §15.2.1)。

印 `SVF1`(ASCII 4 バイト)、見出しの長さ(u32 LE)、見出し(UTF-8 の JSON)、塊の連なり。
見出しの `blobs` は塊ごとの `{offset, length}`(塊の連なりの先頭から)で、重ならず隙間なく並び、
本文の終わりで尽きる。TS の `src/main/ai/frames.ts` と同じ規則。
"""

from __future__ import annotations

import json
import struct
from typing import Any

MAGIC = b"SVF1"
CONTENT_TYPE = "application/x-sv-frames"
_PREFIX = 8


class FrameError(ValueError):
    """枠の形の不正。文には値を載せない。"""


def build(header: dict[str, Any], blobs: list[bytes]) -> bytes:
    """見出しに `blobs` を足して枠を組み立てる。渡した見出しは変えない。"""
    entries = []
    offset = 0
    for blob in blobs:
        entries.append({"offset": offset, "length": len(blob)})
        offset += len(blob)
    head = json.dumps({**header, "blobs": entries}, ensure_ascii=False, separators=(",", ":"),
                      allow_nan=False).encode("utf-8")
    return b"".join([MAGIC, struct.pack("<I", len(head)), head, *blobs])


def _reject_constant(_: str) -> Any:
    raise FrameError("non-finite number")


def _is_index(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def parse(body: bytes) -> tuple[dict[str, Any], list[memoryview]]:
    """枠を読み、見出しと塊(本文への参照。写さない)を返す。壊れていれば FrameError。"""
    if len(body) < _PREFIX or body[:4] != MAGIC:
        raise FrameError("bad magic")
    (head_len,) = struct.unpack_from("<I", body, 4)
    # 長さは本文と比べてから切り出す(見出しの長さぶんの領域を先に確保しない)
    if head_len == 0 or head_len > len(body) - _PREFIX:
        raise FrameError("bad header length")
    view = memoryview(body)
    try:
        header = json.loads(bytes(view[_PREFIX:_PREFIX + head_len]).decode("utf-8"),
                            parse_constant=_reject_constant)
    except ValueError:  # UnicodeDecodeError と JSONDecodeError を含む。元の文(見出しの断片)をつながない
        raise FrameError("bad header") from None
    if not isinstance(header, dict):
        raise FrameError("header is not an object")
    entries = header.get("blobs")
    if not isinstance(entries, list):
        raise FrameError("blobs is not a list")
    data = view[_PREFIX + head_len:]
    blobs: list[memoryview] = []
    expected = 0
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"offset", "length"}:
            raise FrameError("bad blob entry")
        offset, length = entry["offset"], entry["length"]
        if not _is_index(offset) or not _is_index(length):
            raise FrameError("bad blob entry")
        if offset != expected:  # 重なり・隙間
            raise FrameError("blobs are not contiguous")
        if offset + length > len(data):
            raise FrameError("blob exceeds body")
        blobs.append(data[offset:offset + length])
        expected = offset + length
    if expected != len(data):
        raise FrameError("trailing bytes")
    return header, blobs

"""OCR の子と推論の部品のあいだの長さ付きの枠(詳細設計 §16.4.5)。

1 つの枠は `u32 LE 見出しの長さ`・見出し(UTF-8 の JSON)・`u32 LE 塊の長さ`・塊。見出しは 64 KiB、塊は 8 MiB まで。
長さは読む前に上限と比べ、超えれば中身を読まずに失敗する。推論の部品の側の `sv_inference/ocr_proc.py` と同じ規則で、
両方の pytest が `inference/tests/vectors/ocr-frames.json` の試験ベクトルを読む(sv_inference を import しない)。
"""

from __future__ import annotations

import json
import struct
from typing import IO, Any

HEADER_MAX = 64 * 1024
BLOB_MAX = 8 * 1024 * 1024
_LEN = struct.Struct("<I")


class FrameError(ValueError):
    """枠の形の不正・途中の終わり・上限の超え。文には値を載せない。"""


def encode_header(header: dict[str, Any]) -> bytes:
    return json.dumps(header, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def build(header: dict[str, Any], blob: bytes = b"") -> bytes:
    """枠を組み立てる。上限を超える見出し・塊は組まない。"""
    head = encode_header(header)
    if len(head) > HEADER_MAX or len(blob) > BLOB_MAX:
        raise FrameError("frame too large")
    return b"".join([_LEN.pack(len(head)), head, _LEN.pack(len(blob)), blob])


def _exact(stream: IO[bytes], size: int) -> bytes:
    """ちょうど size バイトを読む。途中で終われば FrameError。"""
    parts: list[bytes] = []
    left = size
    while left > 0:
        chunk = stream.read(left)
        if not chunk:
            raise FrameError("truncated frame")
        parts.append(chunk)
        left -= len(chunk)
    return b"".join(parts)


def _length(stream: IO[bytes], first: bytes = b"") -> int:
    return int(_LEN.unpack(first + _exact(stream, _LEN.size - len(first)))[0])


def read_frame(stream: IO[bytes]) -> tuple[bytes, bytes] | None:
    """枠を 1 つ読み、(見出しのバイト列, 塊) を返す。枠の始めで終わっていれば None(入力の終わり)。"""
    first = stream.read(1)
    if not first:
        return None
    head_len = _length(stream, first)
    if head_len > HEADER_MAX:
        raise FrameError("header too large")
    head = _exact(stream, head_len)
    blob_len = _length(stream)
    if blob_len > BLOB_MAX:
        raise FrameError("blob too large")
    return head, _exact(stream, blob_len)


def _reject_constant(_: str) -> Any:
    raise ValueError("non-finite number")


def decode_header(head: bytes) -> dict[str, Any]:
    """見出しを読む。JSON のオブジェクトでなければ FrameError(元の文をつながない)。"""
    try:
        value = json.loads(head.decode("utf-8"), parse_constant=_reject_constant)
    except ValueError:
        raise FrameError("bad header") from None
    if not isinstance(value, dict):
        raise FrameError("header is not an object")
    return value

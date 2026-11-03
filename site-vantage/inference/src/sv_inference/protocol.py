"""要求と応答の検証と組み立て(詳細設計 §15.2.1)。

JSON の本文は UTF-8 で、未知のキーを拒む。切り出しは枠の形(frames.py)で運ぶ。
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, Literal

import numpy as np

from . import frames

FACE_SIZE = 1008
FACE_BYTES = FACE_SIZE * FACE_SIZE * 3
MASK_BYTES = FACE_SIZE * FACE_SIZE // 8
FACES_MAX = 6
OBJECTS_MAX = 64
WORD_MAX = 64
SENTENCE_MAX = 500
REQUEST_ID_MAX = 2**53 - 1
JSON_TYPE = "application/json"

_CHALLENGE = re.compile(r"[0-9a-f]{32}")
_SEGMENT_KEYS = {"requestId", "method", "text", "threshold", "faceSize", "faces", "blobs"}

FaceStatus = Literal["ok", "badFormat", "timeout", "modelFailed"]


class ProtocolError(ValueError):
    """要求の形の不正(400 badRequest)。文には値を載せない。"""


@dataclass
class Detection:
    """SAM が返す物 1 つ。mask は面の大きさの真偽の 2 次元の配列。box は文の指示の箱(0〜1000)。"""

    score: float
    mask: np.ndarray
    box: list[float] | None = None


@dataclass
class FaceResult:
    face: int
    status: FaceStatus
    objects: list[Detection] = field(default_factory=list)
    boxes_invalid: int = 0
    boxes_over_limit: int = 0


@dataclass
class SegmentRequest:
    request_id: int
    method: Literal["word", "sentence"]
    text: str
    threshold: float
    faces: list[tuple[int, memoryview]]


def _no_duplicates(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in pairs:
        if key in out:
            raise ProtocolError("duplicate key")
        out[key] = value
    return out


def _reject_constant(_: str) -> Any:
    raise ProtocolError("non-finite number")


def media_type(content_type: str | None) -> str:
    return (content_type or "").split(";", 1)[0].strip().lower()


def parse_json(body: bytes, keys: set[str]) -> dict[str, Any]:
    """JSON の本文を読み、キーがちょうど keys であることを確かめる。"""
    try:
        value = json.loads(body.decode("utf-8"), object_pairs_hook=_no_duplicates,
                           parse_constant=_reject_constant)
    except ValueError:  # UnicodeDecodeError と JSONDecodeError と ProtocolError
        raise ProtocolError("bad json") from None
    if not isinstance(value, dict) or set(value) != keys:
        raise ProtocolError("bad keys")
    return value


def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _is_number(value: object) -> bool:
    return (_is_int(value) or isinstance(value, float)) and not isinstance(value, bool)


def parse_hello(body: bytes) -> str:
    challenge = parse_json(body, {"challenge"})["challenge"]
    if not isinstance(challenge, str) or not _CHALLENGE.fullmatch(challenge):
        raise ProtocolError("bad challenge")
    return challenge


def parse_translate(body: bytes) -> str:
    text = parse_json(body, {"text"})["text"]
    if not isinstance(text, str) or not text.strip() or len(text) > WORD_MAX:
        raise ProtocolError("bad text")
    return text


def parse_cancel(body: bytes) -> int:
    request_id = parse_json(body, {"requestId"})["requestId"]
    if not _is_request_id(request_id):
        raise ProtocolError("bad requestId")
    return request_id


def parse_empty(body: bytes) -> None:
    if body:
        raise ProtocolError("unexpected body")


def _is_request_id(value: object) -> bool:
    return _is_int(value) and 1 <= value <= REQUEST_ID_MAX  # type: ignore[operator]


def parse_segment(header: dict[str, Any], blobs: list[memoryview]) -> SegmentRequest:
    """切り出しの要求の見出しと塊を確かめる。"""
    if set(header) != _SEGMENT_KEYS:
        raise ProtocolError("bad keys")
    request_id = header["requestId"]
    if not _is_request_id(request_id):
        raise ProtocolError("bad requestId")
    method = header["method"]
    if method not in ("word", "sentence"):
        raise ProtocolError("bad method")
    text = header["text"]
    limit = WORD_MAX if method == "word" else SENTENCE_MAX
    if not isinstance(text, str) or not text.strip() or len(text) > limit:
        raise ProtocolError("bad text")
    threshold = header["threshold"]
    if not _is_number(threshold) or not 0 <= threshold <= 1:
        raise ProtocolError("bad threshold")
    if header["faceSize"] != FACE_SIZE or not _is_int(header["faceSize"]):
        raise ProtocolError("bad faceSize")
    entries = header["faces"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= FACES_MAX or len(entries) != len(blobs):
        raise ProtocolError("bad faces")
    faces: list[tuple[int, memoryview]] = []
    seen_faces: set[int] = set()
    seen_blobs: set[int] = set()
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"face", "blob"}:
            raise ProtocolError("bad face entry")
        face, blob = entry["face"], entry["blob"]
        if not _is_int(face) or not 0 <= face <= 5 or face in seen_faces:
            raise ProtocolError("bad face")
        if not _is_int(blob) or not 0 <= blob < len(blobs) or blob in seen_blobs:
            raise ProtocolError("bad blob")
        if len(blobs[blob]) != FACE_BYTES:
            raise ProtocolError("bad blob length")
        seen_faces.add(face)
        seen_blobs.add(blob)
        faces.append((face, blobs[blob]))
    return SegmentRequest(request_id, method, text, float(threshold), faces)


def cap_objects(objects: list[Detection]) -> list[Detection]:
    """1 面の物を 64 個までにし、超えた分は確からしさの低い順に捨てる。並びは確からしさの高い順。"""
    return sorted(objects, key=lambda d: d.score, reverse=True)[:OBJECTS_MAX]


def pack_mask(mask: np.ndarray) -> bytes:
    """面のマスクを 1 ビットの格子(行優先・上位ビットが先・1 が物。127,008 バイト)にする。"""
    grid = np.asarray(mask, dtype=bool)
    if grid.shape != (FACE_SIZE, FACE_SIZE):
        raise ValueError("bad mask shape")
    return np.packbits(grid, axis=None, bitorder="big").tobytes()


def build_segment_response(request_id: int, tier: int, precision: str, results: list[FaceResult]) -> bytes:
    """切り出しの応答の枠を組み立てる。マスクは塊にし、objects の mask は塊の番号を指す。"""
    blobs: list[bytes] = []
    faces: list[dict[str, Any]] = []
    for result in results:
        objects: list[dict[str, Any]] = []
        for det in cap_objects(result.objects):
            item: dict[str, Any] = {"score": float(det.score)}
            if det.box is not None:
                item["box"] = [float(v) for v in det.box]
            item["mask"] = len(blobs)
            blobs.append(pack_mask(det.mask))
            objects.append(item)
        faces.append({"face": result.face, "status": result.status, "objects": objects,
                      "boxesInvalid": result.boxes_invalid, "boxesOverLimit": result.boxes_over_limit})
    header = {"requestId": request_id, "tier": tier, "precision": precision, "faces": faces}
    return frames.build(header, blobs)


def json_bytes(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


# ---- メッシュ化の口(詳細設計 §17.3.4) ----

DEPTH_WIDTH, DEPTH_HEIGHT = 2048, 1024
PANO_DEPTH_RGB_MAX = 16 * 1024 * 1024
_SHA256 = re.compile(r"[0-9a-f]{64}")


@dataclass
class PanoDepthRequest:
    request_id: int
    width: int
    height: int
    rgb: memoryview


@dataclass
class CompareRequest:
    request_id: int
    faces: list[tuple[int, memoryview, memoryview]]  # (面, 写真, 描画)


def _non_negative(value: object) -> bool:
    return _is_int(value) and 0 <= value <= REQUEST_ID_MAX  # type: ignore[operator]


def parse_request_id(body: bytes) -> int:
    """`{requestId}` だけの本文(`/v1/cancel`・`/v1/job-progress`)。"""
    return parse_cancel(body)


def parse_mesh_open(body: bytes) -> tuple[int, str, Any, int]:
    value = parse_json(body, {"requestId", "kind", "header", "totalBytes"})
    if not _is_request_id(value["requestId"]) or not isinstance(value["kind"], str) \
            or not _non_negative(value["totalBytes"]):
        raise ProtocolError("bad open")
    return value["requestId"], value["kind"], value["header"], value["totalBytes"]


def parse_mesh_part(header: dict[str, Any], blobs: list[memoryview]) -> tuple[int, int, memoryview]:
    if set(header) != {"requestId", "seq", "blobs"} or len(blobs) != 1:
        raise ProtocolError("bad keys")
    if not _is_request_id(header["requestId"]) or not _non_negative(header["seq"]):
        raise ProtocolError("bad part")
    return header["requestId"], header["seq"], blobs[0]


def parse_mesh_close(body: bytes) -> tuple[int, int, int, str]:
    value = parse_json(body, {"requestId", "parts", "totalBytes", "sha256"})
    if not _is_request_id(value["requestId"]) or not _non_negative(value["parts"]) \
            or not _non_negative(value["totalBytes"]) or not isinstance(value["sha256"], str) \
            or not _SHA256.fullmatch(value["sha256"]):
        raise ProtocolError("bad close")
    return value["requestId"], value["parts"], value["totalBytes"], value["sha256"]


def parse_result_path(path: str) -> tuple[str, tuple[int, int]] | None:
    """`/v1/mesh-result/<requestId>/<seq>`・`/v1/mesh-lod-result/<requestId>/<seq>` の接頭辞(`mesh`・`mesh-lod`)と
    2 つの番号(合わなければ None)。"""
    match = re.fullmatch(r"/v1/(mesh|mesh-lod)-result/([1-9][0-9]{0,15})/(0|[1-9][0-9]{0,8})", path)
    if match is None:
        return None
    request_id = int(match.group(2))
    return (match.group(1), (request_id, int(match.group(3)))) if request_id <= REQUEST_ID_MAX else None


def parse_pano_depth(header: dict[str, Any], blobs: list[memoryview]) -> PanoDepthRequest:
    """深度推定の要求。大きさの違い(2,048 × 1,024 でない)は 200 の badFormat にするので、ここでは形だけを見る。"""
    if set(header) != {"requestId", "width", "height", "blobs"} or len(blobs) != 1:
        raise ProtocolError("bad keys")
    request_id, width, height = header["requestId"], header["width"], header["height"]
    if not _is_request_id(request_id) or not _is_int(width) or not _is_int(height) \
            or not 1 <= width <= 8192 or not 1 <= height <= 8192:
        raise ProtocolError("bad size")
    if len(blobs[0]) != width * height * 3:
        raise ProtocolError("bad rgb length")
    return PanoDepthRequest(request_id, width, height, blobs[0])


def parse_mesh_compare(header: dict[str, Any], blobs: list[memoryview]) -> CompareRequest:
    if set(header) != {"requestId", "faceSize", "faces", "blobs"}:
        raise ProtocolError("bad keys")
    request_id = header["requestId"]
    if not _is_request_id(request_id):
        raise ProtocolError("bad requestId")
    if not _is_int(header["faceSize"]) or header["faceSize"] != FACE_SIZE:
        raise ProtocolError("bad faceSize")
    entries = header["faces"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= FACES_MAX or len(blobs) != 2 * len(entries):
        raise ProtocolError("bad faces")
    faces: list[tuple[int, memoryview, memoryview]] = []
    seen_faces: set[int] = set()
    seen_blobs: set[int] = set()
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"face", "photo", "render"}:
            raise ProtocolError("bad face entry")
        face = entry["face"]
        if not _is_int(face) or not 0 <= face <= 5 or face in seen_faces:
            raise ProtocolError("bad face")
        pair = []
        for key in ("photo", "render"):
            blob = entry[key]
            if not _is_int(blob) or not 0 <= blob < len(blobs) or blob in seen_blobs \
                    or len(blobs[blob]) != FACE_BYTES:
                raise ProtocolError("bad blob")
            seen_blobs.add(blob)
            pair.append(blobs[blob])
        seen_faces.add(face)
        faces.append((face, pair[0], pair[1]))
    return CompareRequest(request_id, faces)

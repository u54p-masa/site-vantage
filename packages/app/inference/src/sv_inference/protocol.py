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
    """`/v1/mesh-result/<requestId>/<seq>`・`/v1/mesh-lod-result/<requestId>/<seq>`・`/v1/bim-result/<requestId>/<seq>`・
    `/v1/bim-objects-result/<requestId>/<seq>` の接頭辞(`mesh`・`mesh-lod`・`bim`・`bim-objects`)と
    2 つの番号(合わなければ None)。"""
    match = re.fullmatch(r"/v1/(mesh-lod|mesh|bim-objects|bim)-result/([1-9][0-9]{0,15})/(0|[1-9][0-9]{0,8})", path)
    if match is None:
        return None
    request_id = int(match.group(2))
    return (match.group(1), (request_id, int(match.group(3)))) if request_id <= REQUEST_ID_MAX else None


def parse_export(body: bytes) -> tuple[int, Any]:
    """書き出しの要求 `{requestId, payload}`(`/v1/ifc-export`・`/v1/glb-export`。詳細設計 §18.3.4)。"""
    value = parse_json(body, {"requestId", "payload"})
    if not _is_request_id(value["requestId"]):
        raise ProtocolError("bad requestId")
    return value["requestId"], value["payload"]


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


# ---- プレートの読み取り(詳細設計 §16.4.1・§16.4.2) ----

PLATE_FACES_MAX = 24  # 面の番号は 6 面の 0〜5 か細かく探す 24 面の 0〜23
PLATE_GROUPS_MAX = 8
PLATE_PROMPT_MAX = 500
READ_LONG_SIDE_MAX = 1600
READ_ITEMS_MAX = 16
READ_ITEM_NAME_MAX = 64
READ_HINT_MAX = 500
SCRIPTS = ("latin", "japanese", "mixed")
DIRECTIONS = ("none", "flow", "arrow")
READERS = ("vlm", "ocr")

_GROUP_ID = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?")
_SAM_WORD = re.compile(r"[A-Za-z][A-Za-z0-9 -]{0,63}")
_ITEM_KEY = re.compile(r"[a-z][a-z0-9_]{0,31}")
_PLATE_KEYS = {"requestId", "faceSize", "faces", "groups", "threshold", "blobs"}
_READ_KEYS = {"requestId", "reader", "width", "height", "script", "vertical", "blobs"}
_READ_VLM_OPTIONAL = {"items", "hint", "direction"}


@dataclass(frozen=True)
class PlateGroup:
    id: str
    prompt: str
    sam_word: str


@dataclass
class PlateDetectRequest:
    request_id: int
    groups: list[PlateGroup]
    threshold: float
    faces: list[tuple[int, memoryview]]


@dataclass
class ReadTextRequest:
    request_id: int
    reader: Literal["vlm", "ocr"]
    width: int
    height: int
    script: str
    vertical: bool
    rgb: memoryview
    items: list[tuple[str, str]] = field(default_factory=list)
    hint: str = ""
    direction: str = "none"


@dataclass
class Plate:
    """プレート 1 つ。box は 0〜1000、groups は (ID, 確からしさ) の高い順、mask は面の大きさの真偽の配列。"""

    box: list[float]
    groups: list[tuple[str, float]]
    mask: np.ndarray


@dataclass
class PlateFace:
    face: int
    status: FaceStatus
    plates: list[Plate] = field(default_factory=list)
    boxes_invalid: int = 0
    boxes_over_limit: int = 0


def _text(value: object, limit: int, *, newline: bool = False) -> bool:
    """前後の空白を除いて 1〜limit 字(コードポイント)。改行は newline のときだけ、他の制御文字は拒む。"""
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        return False
    allowed = {"\n", "\r", "\t"} if newline else {"\t"}
    return not any((ord(ch) < 0x20 or ord(ch) == 0x7F) and ch not in allowed for ch in value)


def _plate_group(entry: object) -> PlateGroup:
    if not isinstance(entry, dict) or set(entry) != {"id", "prompt", "samWord"}:
        raise ProtocolError("bad group")
    group_id, prompt, word = entry["id"], entry["prompt"], entry["samWord"]
    if not isinstance(group_id, str) or not _GROUP_ID.fullmatch(group_id):
        raise ProtocolError("bad group id")
    if not _text(prompt, PLATE_PROMPT_MAX, newline=True):
        raise ProtocolError("bad prompt")
    if not isinstance(word, str) or not _SAM_WORD.fullmatch(word):
        raise ProtocolError("bad samWord")
    return PlateGroup(group_id, prompt, word)


def parse_plate_detect(header: dict[str, Any], blobs: list[memoryview]) -> PlateDetectRequest:
    """プレートを探す要求の見出しと塊を確かめる。"""
    if set(header) != _PLATE_KEYS:
        raise ProtocolError("bad keys")
    request_id = header["requestId"]
    if not _is_request_id(request_id):
        raise ProtocolError("bad requestId")
    if not _is_int(header["faceSize"]) or header["faceSize"] != FACE_SIZE:
        raise ProtocolError("bad faceSize")
    threshold = header["threshold"]
    if not _is_number(threshold) or not 0 <= threshold <= 1:
        raise ProtocolError("bad threshold")
    raw_groups = header["groups"]
    if not isinstance(raw_groups, list) or not 1 <= len(raw_groups) <= PLATE_GROUPS_MAX:
        raise ProtocolError("bad groups")
    groups = [_plate_group(g) for g in raw_groups]
    if len({g.id for g in groups}) != len(groups):
        raise ProtocolError("duplicate group")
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
        if not _is_int(face) or not 0 <= face < PLATE_FACES_MAX or face in seen_faces:
            raise ProtocolError("bad face")
        if not _is_int(blob) or not 0 <= blob < len(blobs) or blob in seen_blobs:
            raise ProtocolError("bad blob")
        if len(blobs[blob]) != FACE_BYTES:
            raise ProtocolError("bad blob length")
        seen_faces.add(face)
        seen_blobs.add(blob)
        faces.append((face, blobs[blob]))
    return PlateDetectRequest(request_id, groups, float(threshold), faces)


def _items(value: object) -> list[tuple[str, str]]:
    if not isinstance(value, list) or not 1 <= len(value) <= READ_ITEMS_MAX:
        raise ProtocolError("bad items")
    out: list[tuple[str, str]] = []
    for entry in value:
        if not isinstance(entry, dict) or set(entry) != {"key", "name"}:
            raise ProtocolError("bad item")
        key, name = entry["key"], entry["name"]
        if not isinstance(key, str) or not _ITEM_KEY.fullmatch(key) or not _text(name, READ_ITEM_NAME_MAX):
            raise ProtocolError("bad item")
        out.append((key, name))
    if len({k for k, _ in out}) != len(out):
        raise ProtocolError("duplicate item")
    return out


def parse_read_text(header: dict[str, Any], blobs: list[memoryview]) -> ReadTextRequest:
    """文字を読む要求の見出しと塊を確かめる。items・hint・direction は vlm だけが持てる。"""
    keys = set(header)
    reader = header.get("reader")
    if reader not in READERS:
        raise ProtocolError("bad reader")
    optional = keys - _READ_KEYS
    if not _READ_KEYS <= keys or (optional and (reader != "vlm" or not optional <= _READ_VLM_OPTIONAL)):
        raise ProtocolError("bad keys")
    request_id = header["requestId"]
    if not _is_request_id(request_id):
        raise ProtocolError("bad requestId")
    width, height = header["width"], header["height"]
    if (not _is_int(width) or not _is_int(height) or not 1 <= width <= READ_LONG_SIDE_MAX
            or not 1 <= height <= READ_LONG_SIDE_MAX):
        raise ProtocolError("bad size")
    if header["script"] not in SCRIPTS or not isinstance(header["vertical"], bool):
        raise ProtocolError("bad script")
    if len(blobs) != 1 or len(blobs[0]) != width * height * 3:
        raise ProtocolError("bad blob")
    items = _items(header["items"]) if "items" in header else []
    hint = header.get("hint", "")
    if not isinstance(hint, str) or len(hint.strip()) > READ_HINT_MAX or (hint.strip() and not _text(hint, READ_HINT_MAX, newline=True)):
        raise ProtocolError("bad hint")
    direction = header.get("direction", "none")
    if direction not in DIRECTIONS:
        raise ProtocolError("bad direction")
    return ReadTextRequest(request_id, reader, width, height, header["script"], header["vertical"], blobs[0],
                           items, hint, direction)


def build_plate_detect_response(request_id: int, tier: int, precision: str, models: list[dict[str, str]],
                                results: list[PlateFace]) -> bytes:
    """プレートを探す応答の枠。マスクは塊にし、plates の mask は塊の番号を指す。"""
    blobs: list[bytes] = []
    faces: list[dict[str, Any]] = []
    for result in results:
        plates: list[dict[str, Any]] = []
        for plate in result.plates[:OBJECTS_MAX]:
            plates.append({"box": [float(v) for v in plate.box],
                           "groups": [{"id": gid, "score": float(score)} for gid, score in plate.groups],
                           "mask": len(blobs)})
            blobs.append(pack_mask(plate.mask))
        faces.append({"face": result.face, "status": result.status, "plates": plates,
                      "boxesInvalid": result.boxes_invalid, "boxesOverLimit": result.boxes_over_limit})
    header = {"requestId": request_id, "tier": tier, "precision": precision, "models": models, "faces": faces}
    return frames.build(header, blobs)

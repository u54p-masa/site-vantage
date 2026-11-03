"""1 要求の切り出しの段取り(詳細設計 §15.1.3、機能設計 §14.7)。

語の指示は面ごとに SAM に語を渡す。文の指示は全部の面の Qwen3-VL を済ませてから SAM へ替え
(載せ替えを 1 枚あたり 1 往復にする。機能設計 §14.2.3)、箱ごとに SAM で切り出す。
取り消しは面の間と、Qwen3-VL と SAM の間で見る。面の画像はファイルとログに書かない。
"""

from __future__ import annotations

import threading

import numpy as np

from . import boxes as box_rules
from .protocol import FACE_SIZE, Detection, FaceResult, SegmentRequest, cap_objects
from .residency import GpuMemoryError, Residency


class Cancelled(Exception):
    """取り消しの完了(503 cancelled)。"""


class CancelToken:
    """切り出し 1 要求の取り消しの印。/v1/cancel が別の接続から立てる。"""

    def __init__(self, request_id: int) -> None:
        self.request_id = request_id
        self._event = threading.Event()

    def cancel(self) -> None:
        self._event.set()

    def check(self) -> None:
        if self._event.is_set():
            raise Cancelled()


def _image(blob: memoryview) -> np.ndarray:
    return np.frombuffer(blob, dtype=np.uint8).reshape(FACE_SIZE, FACE_SIZE, 3)


def _face_failure(exc: Exception) -> str:
    """面ごとの失敗の種別。GPU のメモリ不足と取り消しは呼び手が要求ごと止める。"""
    if isinstance(exc, (GpuMemoryError, Cancelled)):
        raise exc
    return "timeout" if isinstance(exc, TimeoutError) else "modelFailed"


def run(request: SegmentRequest, residency: Residency, token: CancelToken) -> list[FaceResult]:
    """面ごとの結果を返す。GpuMemoryError・ModelLoadError・Cancelled は外へ出す。"""
    if not request.faces:
        return []
    if request.method == "word":
        return _run_word(request, residency, token)
    return _run_sentence(request, residency, token)


def _keep(detections: list[Detection], threshold: float) -> list[Detection]:
    return cap_objects([d for d in detections if d.score >= threshold])


def _run_word(request: SegmentRequest, residency: Residency, token: CancelToken) -> list[FaceResult]:
    sam = residency.use_sam()
    results: list[FaceResult] = []
    for face, blob in request.faces:
        token.check()
        try:
            found = sam.segment_text(_image(blob), request.text)
        except Exception as exc:  # noqa: BLE001 — 面の失敗は種別だけにする
            results.append(FaceResult(face, _face_failure(exc)))  # type: ignore[arg-type]
            continue
        results.append(FaceResult(face, "ok", _keep(found, request.threshold)))
    return results


def _run_sentence(request: SegmentRequest, residency: Residency, token: CancelToken) -> list[FaceResult]:
    qwen = residency.use_qwen()
    results: list[FaceResult] = []
    found_boxes: list[list[list[float]]] = []
    for face, blob in request.faces:
        token.check()
        try:
            parsed = box_rules.parse_boxes(qwen.ask_boxes(_image(blob), request.text))
        except Exception as exc:  # noqa: BLE001
            results.append(FaceResult(face, _face_failure(exc)))  # type: ignore[arg-type]
            found_boxes.append([])
            continue
        results.append(FaceResult(face, parsed.status, [], parsed.invalid, parsed.over_limit))
        found_boxes.append(parsed.boxes)
    token.check()
    sam = residency.use_sam()
    for index, (_, blob) in enumerate(request.faces):
        result = results[index]
        if result.status != "ok" or not found_boxes[index]:
            continue
        token.check()
        normalized = found_boxes[index]
        try:
            found = sam.segment_boxes(_image(blob), [box_rules.to_pixels(b, FACE_SIZE) for b in normalized])
        except Exception as exc:  # noqa: BLE001
            result.status = _face_failure(exc)  # type: ignore[assignment]
            continue
        tagged = [Detection(d.score, d.mask, box) for d, box in zip(found, normalized)]
        result.objects = _keep(tagged, request.threshold)
    return results

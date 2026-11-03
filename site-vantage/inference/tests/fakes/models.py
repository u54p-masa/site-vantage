"""E2E の偽の SAM・Qwen3-VL(色で決める。`e2e/fake-inference/` と同じ筋書き。詳細設計 §17.8)。

residency.py の `SamModel`・`QwenModel` の口だけを持つ(実物に無いメソッドを生やさない)。

- 写り込みのマスク(SAM の語の指示): 画素の色が `MASK_COLOR`(マゼンタ)の所を 1 つの物として返す。
- 指摘(Qwen3-VL の見比べ): 写真と描画の差の絶対値の和が大きい画素を囲む箱を 1 つ返す(差が無ければ空)。
"""

from __future__ import annotations

import json

import numpy as np

from sv_inference.protocol import Detection
from sv_inference.residency import Place

MASK_COLOR = (255, 0, 255)
DIFF_MIN = 60
POINTED_TEXT = "missing object"


class ColorSam:
    model_id = "sam3.1"
    revision = "fake"
    precision = "bf16"

    def __init__(self) -> None:
        self._place: Place = "none"

    @property
    def place(self) -> Place:
        return self._place

    def load(self) -> None:
        self._place = "gpu"

    def to_gpu(self) -> None:
        self._place = "gpu"

    def to_cpu(self) -> None:
        self._place = "cpu"

    def segment_text(self, image: np.ndarray, phrase: str) -> list[Detection]:
        mask = np.all(image == np.asarray(MASK_COLOR, dtype=np.uint8), axis=-1)
        return [Detection(0.9, mask)] if mask.any() else []

    def segment_boxes(self, image: np.ndarray, boxes: list[list[float]]) -> list[Detection]:
        out = []
        for x1, y1, x2, y2 in boxes:
            mask = np.zeros(image.shape[:2], dtype=bool)
            mask[int(y1):int(y2), int(x1):int(x2)] = True
            out.append(Detection(0.9, mask))
        return out


class ColorQwen:
    model_id = "qwen3-vl-4b"
    revision = "fake"

    def __init__(self) -> None:
        self._place: Place = "none"

    @property
    def place(self) -> Place:
        return self._place

    def start(self) -> None:
        self._place = "gpu"

    def stop(self) -> None:
        self._place = "none"

    def ask_boxes(self, image: np.ndarray, sentence: str) -> str:
        return "[]"

    def ask_compare(self, photo: np.ndarray, render: np.ndarray) -> str:
        diff = np.abs(photo.astype(np.int32) - render.astype(np.int32)).sum(axis=-1) > DIFF_MIN
        if not diff.any():
            return "[]"
        rows, cols = np.nonzero(diff)
        h, w = diff.shape
        box = [int(cols.min() * 1000 / w), int(rows.min() * 1000 / h), int((cols.max() + 1) * 1000 / w),
               int((rows.max() + 1) * 1000 / h)]
        return json.dumps([{"box_2d": box, "label": POINTED_TEXT}])

    def translate(self, text: str) -> str:
        return text

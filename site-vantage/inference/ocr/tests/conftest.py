"""sv_ocr の pytest の共通の部品(詳細設計 §16.13)。engine.py は偽の読み手に替える。

偽の読み手は worker.py の `Reader` の口(`models`・`read`)だけを持つ。枠の試験ベクトルは推論の部品の側と同じ
`inference/tests/vectors/ocr-frames.json` を読む。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

VECTORS = Path(__file__).resolve().parents[2] / "tests" / "vectors" / "ocr-frames.json"


class FakeReader:
    """Reader の偽。読み込みと読みのときに print を呼び、受けた引数を控える。"""

    def __init__(self, lines: list[dict[str, Any]] | None = None, *, fail: BaseException | None = None) -> None:
        print("fake reader: loading models")  # 標準出力の付け替えの確かめに使う
        self.models = [{"id": "fake-det", "revision": "r1"}]
        self.calls: list[dict[str, Any]] = []
        self._lines = lines if lines is not None else [
            {"text": "AHU-3F", "score": 0.9, "poly": [[0, 0], [2, 0], [2, 1], [0, 1]], "vertical": False}]
        self._fail = fail

    def read(self, image: np.ndarray, *, script: str, vertical: bool) -> list[dict[str, Any]]:
        print("fake reader: reading")
        self.calls.append({"shape": image.shape, "script": script, "vertical": vertical})
        if self._fail is not None:
            raise self._fail
        return self._lines


@pytest.fixture
def vectors() -> dict[str, Any]:
    return json.loads(VECTORS.read_text(encoding="utf-8"))

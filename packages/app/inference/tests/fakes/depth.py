"""偽の深度推定(residency.py の `DepthModel` の口だけを持つ。実物に無いメソッドを生やさない)。

既定の推定は「色で決める」: 画素の R の値 ÷ 25.5(0〜10 m)。E2E の偽のパノラマ(`e2e/fake-inference/`)と同じ筋書き。
"""

from __future__ import annotations

from typing import Callable

import numpy as np

from sv_inference.residency import Place


def depth_from_color(rgb: np.ndarray) -> np.ndarray:
    return (np.asarray(rgb)[..., 0].astype(np.float32) / np.float32(25.5)).astype(np.float32)


class FakeDepth:
    def __init__(self, log: list[str], *, fail: BaseException | None = None,
                 script: Callable[[np.ndarray], np.ndarray] = depth_from_color, precision: str = "fp16") -> None:
        self.model_id = "fake-depth"
        self.revision = "depth-rev"
        self.precision = precision
        self._log = log
        self._fail = fail
        self._script = script
        self._place: Place = "none"

    @property
    def place(self) -> Place:
        return self._place

    def to_gpu(self) -> None:
        self._log.append("depth.to_gpu")
        self._place = "gpu"

    def to_cpu(self) -> None:
        self._log.append("depth.to_cpu")
        self._place = "cpu"

    def estimate(self, rgb: np.ndarray) -> np.ndarray:
        self._log.append("depth.estimate")
        if self._fail is not None:
            raise self._fail
        return self._script(rgb)

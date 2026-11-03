"""GPU と CPU の 2 つの通り道の占有(詳細設計 §16.4.2、機能設計 §15.9)。

`segment`・`translate`・`plate-detect`・`read-text` の `vlm` は `gpu`、`read-text` の `ocr` は `cpu` を取る。
同じ通り道が使用中なら取れない(409 busy)。取り消しは要求 ID で通り道を引く。
"""

from __future__ import annotations

import threading
from typing import Literal

Lane = Literal["gpu", "cpu"]
LANES: tuple[Lane, ...] = ("gpu", "cpu")


class Lanes:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._held: dict[Lane, int | None] = {}

    def acquire(self, lane: Lane, request_id: int | None = None) -> bool:
        """空いていれば取って真。要求 ID は取り消しで引くためのもの(訳のように ID の無い要求は None)。"""
        with self._lock:
            if lane in self._held:
                return False
            self._held[lane] = request_id
            return True

    def release(self, lane: Lane) -> None:
        """返す。取っていない通り道を返しても何もしない。"""
        with self._lock:
            self._held.pop(lane, None)

    def find(self, request_id: int) -> Lane | None:
        """その要求 ID が今持つ通り道。"""
        with self._lock:
            return next((lane for lane, held in self._held.items() if held == request_id), None)

    @property
    def busy(self) -> bool:
        with self._lock:
            return bool(self._held)

    def held(self) -> list[Lane]:
        with self._lock:
            return [lane for lane in LANES if lane in self._held]

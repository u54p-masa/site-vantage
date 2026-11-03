"""通り道 `gpu`・`cpu` の占有(詳細設計 §17.7.1。形は site-vantage-plate ブランチのプレートの読み取りの設計に合わせた)。

`gpu` は 1 つ(GPU のモデルを使う要求)、`cpu` は能力の `concurrentMax` まで(面張りの子)。取れなければ呼び手が
409 `busy` を返すか(1 回の投入の要求)、`queued` で待つ(入力を分けて送るジョブ)。席が空いたら知らせを呼ぶ。
"""

from __future__ import annotations

import threading
from typing import Callable, Literal

Lane = Literal["gpu", "cpu"]
CPU_CONCURRENT_MAX = 1


class Lanes:
    def __init__(self, cpu_max: int = CPU_CONCURRENT_MAX) -> None:
        if cpu_max < 1:
            raise ValueError("cpu_max")
        self._limits: dict[Lane, int] = {"gpu": 1, "cpu": cpu_max}
        self._holders: dict[Lane, set[int]] = {"gpu": set(), "cpu": set()}
        self._lock = threading.Lock()
        self._listeners: list[Callable[[Lane], None]] = []

    def limit(self, lane: Lane) -> int:
        return self._limits[lane]

    def try_acquire(self, lane: Lane, owner: int) -> bool:
        """席を 1 つ取る。同じ持ち主がもう持っていれば真(取り直さない)。"""
        with self._lock:
            holders = self._holders[lane]
            if owner in holders:
                return True
            if len(holders) >= self._limits[lane]:
                return False
            holders.add(owner)
            return True

    def release(self, lane: Lane, owner: int) -> None:
        with self._lock:
            if owner not in self._holders[lane]:
                return
            self._holders[lane].discard(owner)
            listeners = list(self._listeners)
        for listener in listeners:
            listener(lane)

    def held(self, lane: Lane) -> int:
        with self._lock:
            return len(self._holders[lane])

    @property
    def busy(self) -> bool:
        with self._lock:
            return any(self._holders[lane] for lane in self._holders)

    def on_release(self, listener: Callable[[Lane], None]) -> None:
        with self._lock:
            self._listeners.append(listener)

"""通り道 `gpu`・`cpu` の占有(詳細設計 §16.4.2、機能設計 §15.9。席の数はメッシュ化の詳細設計 §17.7.1・§19.7.4)。

`gpu` は席 1 つ(`segment`・`translate`・`plate-detect`・`read-text` の `vlm`・`pano-depth`・`mesh-compare`)。
`cpu` は席 `cpu_max` まで(推論の部品は論理コアの数にする)で、面張りの子(`meshBuild`・`meshLod`)と
`read-text` の `ocr` が取る。OCR の子は 1 つなので、`ocr` は `solo` の印で `cpu` の中でも 1 つずつにする。
取れなければ呼び手が 409 `busy` を返すか(1 回の投入の要求)、`queued` で待つ(入力を分けて送るジョブ)。
取り消しは要求 ID で通り道を引く。席が空いたら知らせを呼ぶ。
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from typing import Callable, Literal, overload

Lane = Literal["gpu", "cpu"]
LANES: tuple[Lane, ...] = ("gpu", "cpu")
CPU_CONCURRENT_MAX = 1


@dataclass(frozen=True)
class _Holder:
    request_id: int | None
    solo: str | None


class Lanes:
    def __init__(self, cpu_max: int = CPU_CONCURRENT_MAX) -> None:
        if cpu_max < 1:
            raise ValueError("cpu_max")
        self._limits: dict[Lane, int] = {"gpu": 1, "cpu": cpu_max}
        self._holders: dict[Lane, list[_Holder]] = {"gpu": [], "cpu": []}
        self._lock = threading.Lock()
        self._listeners: list[Callable[[Lane], None]] = []

    def limit(self, lane: Lane) -> int:
        return self._limits[lane]

    def acquire(self, lane: Lane, request_id: int | None = None, *, solo: str | None = None) -> bool:
        """席を 1 つ取って真。同じ要求 ID がもう持っていれば真(取り直さない)。席が埋まっている・同じ `solo` の印の
        持ち主が居れば偽。要求 ID の無い要求(訳)は None。"""
        with self._lock:
            holders = self._holders[lane]
            if request_id is not None and any(h.request_id == request_id for h in holders):
                return True
            if len(holders) >= self._limits[lane]:
                return False
            if solo is not None and any(h.solo == solo for h in holders):
                return False
            holders.append(_Holder(request_id, solo))
            return True

    def release(self, lane: Lane, request_id: int | None = None) -> None:
        """その要求 ID の席を返す(None は要求 ID の無い席)。持っていなければ何もしない。"""
        with self._lock:
            holders = self._holders[lane]
            index = next((i for i, h in enumerate(holders) if h.request_id == request_id), None)
            if index is None:
                return
            del holders[index]
            listeners = list(self._listeners)
        for listener in listeners:
            listener(lane)

    def find(self, request_id: int) -> Lane | None:
        """その要求 ID が今持つ通り道。"""
        with self._lock:
            return next((lane for lane in LANES if any(h.request_id == request_id for h in self._holders[lane])),
                        None)

    @overload
    def held(self) -> list[Lane]: ...

    @overload
    def held(self, lane: Lane) -> int: ...

    def held(self, lane: Lane | None = None) -> list[Lane] | int:
        """通り道を渡せばその席の使用数、渡さなければ使用中の通り道の並び。"""
        with self._lock:
            if lane is not None:
                return len(self._holders[lane])
            return [name for name in LANES if self._holders[name]]

    @property
    def busy(self) -> bool:
        with self._lock:
            return any(self._holders[lane] for lane in LANES)

    def on_release(self, listener: Callable[[Lane], None]) -> None:
        with self._lock:
            self._listeners.append(listener)

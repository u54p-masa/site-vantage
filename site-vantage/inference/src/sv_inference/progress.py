"""要求 ID ごとの段・進み・取り消しの印の表(詳細設計 §17.7.1・§17.3.4)。

`/v1/cancel` と `/v1/job-progress` は要求の種類を問わずこの表の行を引く(`App._current` の 1 つを置き換えた)。
`CancelToken`・`Cancelled` は切り出し(segment.py)から移したもので、面張りの子の取り消しの伝えにも使う。
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from typing import Any, Callable, Literal

State = Literal["queued", "running", "done", "failed", "cancelled"]
STATES: tuple[State, ...] = ("queued", "running", "done", "failed", "cancelled")


class Cancelled(Exception):
    """取り消しの完了(503 cancelled)。"""


class CancelToken:
    """1 要求の取り消しの印。/v1/cancel が別の接続から立てる。印を付けたときの知らせは 1 回だけ呼ぶ。"""

    def __init__(self, request_id: int) -> None:
        self.request_id = request_id
        self._event = threading.Event()
        self._lock = threading.Lock()
        self._listeners: list[Callable[[], None]] = []

    @property
    def cancelled(self) -> bool:
        return self._event.is_set()

    def cancel(self) -> None:
        with self._lock:
            if self._event.is_set():
                return
            self._event.set()
            listeners = list(self._listeners)
        for listener in listeners:
            listener()

    def on_cancel(self, listener: Callable[[], None]) -> None:
        """印が付いたら 1 回だけ呼ぶ(既に付いていればすぐ呼ぶ)。"""
        with self._lock:
            if not self._event.is_set():
                self._listeners.append(listener)
                return
        listener()

    def check(self) -> None:
        if self._event.is_set():
            raise Cancelled()


@dataclass
class Row:
    kind: str
    token: CancelToken
    state: State = "running"
    stage: str = ""
    ratio: float = 0.0
    detail: int | None = None
    result: dict[str, Any] | None = None
    failure: dict[str, Any] | None = None
    extra: dict[str, Any] = field(default_factory=dict)


class ProgressTable:
    """要求 ID → 行。行は持ち主(server・input_job)が足して消す。"""

    def __init__(self) -> None:
        self._rows: dict[int, Row] = {}
        self._lock = threading.Lock()

    def add(self, request_id: int, kind: str, state: State = "running") -> Row:
        """行を足す(同じ ID の行があれば置き換える)。"""
        row = Row(kind, CancelToken(request_id), state)
        with self._lock:
            self._rows[request_id] = row
        return row

    def get(self, request_id: int) -> Row | None:
        with self._lock:
            return self._rows.get(request_id)

    def remove(self, request_id: int, row: Row | None = None) -> None:
        """行を消す。row を渡したときは、その行がまだ表にあるときだけ消す。"""
        with self._lock:
            if row is None or self._rows.get(request_id) is row:
                self._rows.pop(request_id, None)

    def update(self, request_id: int, *, stage: str | None = None, ratio: float | None = None,
               detail: int | None = None) -> None:
        with self._lock:
            row = self._rows.get(request_id)
            if row is None:
                return
            if stage is not None:
                row.stage = stage
            if ratio is not None:
                row.ratio = min(1.0, max(0.0, float(ratio)))
            row.detail = detail

    def set_state(self, request_id: int, state: State, *, result: dict[str, Any] | None = None,
                  failure: dict[str, Any] | None = None) -> None:
        with self._lock:
            row = self._rows.get(request_id)
            if row is None:
                return
            row.state = state
            row.result = result
            row.failure = failure

    def cancel(self, request_id: int) -> bool:
        """行の取り消しの印を付ける。行が無ければ偽。"""
        row = self.get(request_id)
        if row is None:
            return False
        row.token.cancel()
        return True

    def answer(self, request_id: int) -> dict[str, Any]:
        """`/v1/job-progress` の答え(§17.3.4)。表に無い要求 ID は state を持たない `{stage, ratio}`。"""
        with self._lock:
            row = self._rows.get(request_id)
            if row is None:
                return {"stage": "", "ratio": 0}
            out: dict[str, Any] = {"state": row.state, "stage": row.stage, "ratio": row.ratio}
            if row.detail is not None:
                out["detail"] = row.detail
            if row.state == "done" and row.result is not None:
                out["result"] = dict(row.result)
            if row.state == "failed" and row.failure is not None:
                out["failure"] = dict(row.failure)
            return out
